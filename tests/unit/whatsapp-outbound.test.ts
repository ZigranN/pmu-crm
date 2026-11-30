import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createTestDatabase } from "../support/database";
import { studioFixture } from "../fixtures/studio";
import * as s from "@/db/schema";
import {
  setWhatsAppClient,
  WhatsAppApiError,
  type IWhatsAppClient,
  classifyWhatsAppError,
  MetaWhatsAppCloudApiClient,
} from "@/features/whatsapp/server/client";
import type {
  SendWhatsAppTextMessageInput,
  SendWhatsAppTemplateMessageInput,
  WhatsAppSendMessageResponse,
  WhatsAppServiceWindowStatus,
} from "@/features/whatsapp/domain/types";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: typeof import("@/db").db;

let getOrCreateClientConversation: typeof import("../../src/features/conversations/server/service").getOrCreateClientConversation;
let sendManualMessage: typeof import("../../src/features/conversations/server/service").sendManualMessage;
let recordInboundMessage: typeof import("../../src/features/conversations/server/service").recordInboundMessage;
let resolveCanonicalRecipientPhone: typeof import("../../src/features/conversations/server/service").resolveCanonicalRecipientPhone;
let sendManualMessageAction: typeof import("../../src/features/conversations/server/actions").sendManualMessageAction;

let studioId: string;
let staffUserId: string;
let validClientId: string;
let placeholderClientId: string;
let noPhoneClientId: string;

vi.mock("@/server/auth/context", () => ({
  requireBrowserStudioContext: vi.fn(async () => ({
    studioId,
    userId: staffUserId,
  })),
  readSession: vi.fn(async () => ({
    user: { id: staffUserId, email: `${staffUserId}@studio.com` },
  })),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

class MockWaOutboundClient implements IWhatsAppClient {
  public sentTexts: SendWhatsAppTextMessageInput[] = [];
  public sentTemplates: SendWhatsAppTemplateMessageInput[] = [];
  public shouldFail = false;
  public failError: Error = new WhatsAppApiError("Meta WhatsApp API Internal Server Error", 500);
  public configured = true;

  isConfigured(): boolean {
    return this.configured;
  }

  async sendTextMessage(input: SendWhatsAppTextMessageInput): Promise<WhatsAppSendMessageResponse> {
    if (!this.configured) {
      throw new WhatsAppApiError("Missing WhatsApp credentials", 503);
    }
    if (this.shouldFail) {
      throw this.failError;
    }
    this.sentTexts.push(input);
    return {
      messagingProduct: "whatsapp",
      contacts: [{ input: input.to, wa_id: input.to.replace(/\D/g, "") }],
      messages: [{ id: `wamid.outbound.text.${randomUUID()}` }],
    };
  }

  async sendTemplateMessage(input: SendWhatsAppTemplateMessageInput): Promise<WhatsAppSendMessageResponse> {
    if (!this.configured) {
      throw new WhatsAppApiError("Missing WhatsApp credentials", 503);
    }
    if (this.shouldFail) {
      throw this.failError;
    }
    this.sentTemplates.push(input);
    return {
      messagingProduct: "whatsapp",
      contacts: [{ input: input.to, wa_id: input.to.replace(/\D/g, "") }],
      messages: [{ id: `wamid.outbound.template.${randomUUID()}` }],
    };
  }

  checkServiceWindow(lastInboundAt: Date | null | undefined): WhatsAppServiceWindowStatus {
    if (!lastInboundAt) {
      return { isWithin24hWindow: false, lastInboundAt: null, windowExpiresAt: null };
    }
    const expiresAt = new Date(lastInboundAt.getTime() + 24 * 60 * 60 * 1000);
    const isWithin = expiresAt.getTime() > Date.now();
    return { isWithin24hWindow: isWithin, lastInboundAt, windowExpiresAt: expiresAt };
  }
}

let mockClient: MockWaOutboundClient;

beforeAll(async () => {
  database = await createTestDatabase();
  vi.doMock("@/db", () => ({ db: database.db }));
  db = (await import("@/db")).db;

  const convService = await import("../../src/features/conversations/server/service");
  const convActions = await import("../../src/features/conversations/server/actions");
  getOrCreateClientConversation = convService.getOrCreateClientConversation;
  sendManualMessage = convService.sendManualMessage;
  recordInboundMessage = convService.recordInboundMessage;
  resolveCanonicalRecipientPhone = convService.resolveCanonicalRecipientPhone;
  sendManualMessageAction = convActions.sendManualMessageAction;

  // 1. Studio
  const [st] = await db
    .insert(s.studios)
    .values([
      {
        ...studioFixture(),
        name: "WhatsApp Outbound Test Studio",
        slug: `wa-outbound-studio-${randomUUID()}`,
      },
    ])
    .returning();
  studioId = st.id;

  const roleRows = await db.select().from(s.roles);
  const adminRoleId = roleRows.find((r) => r.code === "ADMIN")!.id;

  // 2. Staff user
  staffUserId = `staff-${randomUUID()}`;
  await db.insert(s.user).values({
    id: staffUserId,
    email: `${staffUserId}@studio.com`,
    name: "Studio Admin",
    emailVerified: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  await db.insert(s.studioMembers).values({
    studioId,
    userId: staffUserId,
    roleId: adminRoleId,
    isActive: true,
  });

  // 3. Client with valid E.164 phone
  const [client1] = await db
    .insert(s.clients)
    .values({
      studioId,
      firstName: "Анна",
      lastName: "Иванова",
      fullName: "Анна Иванова",
      phone: "+393331234567",
      whatsapp: "+393331234567",
      clientStatus: "new_lead",
    })
    .returning();
  validClientId = client1.id;

  // 4. Client with placeholder phone
  const [client2] = await db
    .insert(s.clients)
    .values({
      studioId,
      firstName: "Фейк",
      lastName: "Клиент",
      fullName: "Фейк Клиент",
      phone: "+00000000000",
      whatsapp: "+00000000000",
      clientStatus: "new_lead",
    })
    .returning();
  placeholderClientId = client2.id;

  // 5. Client with invalid phone string
  const [client3] = await db
    .insert(s.clients)
    .values({
      studioId,
      firstName: "Невалидный",
      lastName: "Телефона",
      fullName: "Невалидный Телефона",
      phone: "+11111111111",
      whatsapp: "+11111111111",
      clientStatus: "new_lead",
    })
    .returning();
  noPhoneClientId = client3.id;
});

beforeEach(() => {
  mockClient = new MockWaOutboundClient();
  setWhatsAppClient(mockClient);
});

afterEach(() => {
  setWhatsAppClient(null);
});

describe("Manual WhatsApp Outbound Messaging from CRM Inbox", () => {
  it("1. Successfully sends free-form WhatsApp text message within 24-hour service window", async () => {
    const conv = await getOrCreateClientConversation(db, { studioId, userId: staffUserId }, validClientId);

    // Record recent inbound message from client (5 minutes ago)
    const inboundTime = new Date(Date.now() - 5 * 60 * 1000);
    await recordInboundMessage(db, {
      studioId,
      clientId: validClientId,
      conversationId: conv.id,
      channel: "WHATSAPP",
      body: "Здравствуйте! Подскажите стоимость процедуры?",
      providerMessageId: `wamid.inbound.${randomUUID()}`,
      sentAt: inboundTime,
      providerMetadata: { from: "+393331234567" },
    });

    const res = await sendManualMessage(
      db,
      { studioId, userId: staffUserId },
      {
        clientId: validClientId,
        conversationId: conv.id,
        channel: "WHATSAPP",
        body: "Добрый день! Стоимость перманентного макияжа бровей — 12 000 руб.",
      }
    );

    expect(res.message).toBeDefined();
    expect(res.message.channel).toBe("WHATSAPP");
    expect(res.message.direction).toBe("OUTBOUND");
    expect(res.message.providerMessageId).toMatch(/^wamid\.outbound\.text\./);
    expect(res.message.providerMetadata).toMatchObject({
      recipientPhone: "+393331234567",
      sentViaApi: true,
      deliveryStatus: "sent",
      isTemplate: false,
    });

    expect(mockClient.sentTexts.length).toBe(1);
    expect(mockClient.sentTexts[0]).toEqual({
      to: "+393331234567",
      text: "Добрый день! Стоимость перманентного макияжа бровей — 12 000 руб.",
    });
  });

  it("2. Successfully sends approved template message outside 24-hour window", async () => {
    const [templateClient] = await db
      .insert(s.clients)
      .values({
        studioId,
        firstName: "Ольга",
        fullName: "Ольга Шаблонова",
        phone: "+393335554433",
        whatsapp: "+393335554433",
        clientStatus: "new_lead",
      })
      .returning();

    const conv = await getOrCreateClientConversation(db, { studioId, userId: staffUserId }, templateClient.id);

    // Expired inbound (30 hours ago)
    const oldInboundTime = new Date(Date.now() - 30 * 60 * 60 * 1000);
    await recordInboundMessage(db, {
      studioId,
      clientId: templateClient.id,
      conversationId: conv.id,
      channel: "WHATSAPP",
      body: "Старый запрос",
      providerMessageId: `wamid.inbound.template.${randomUUID()}`,
      sentAt: oldInboundTime,
      providerMetadata: { from: "+393335554433" },
    });

    const res = await sendManualMessage(
      db,
      { studioId, userId: staffUserId },
      {
        clientId: templateClient.id,
        conversationId: conv.id,
        channel: "WHATSAPP",
        body: "Напоминаем о вашей консультации",
        templateName: "appointment_reminder",
        templateLanguage: "ru",
        templateComponents: [{ type: "body", parameters: [{ type: "text", text: "Ольга" }] }],
      }
    );

    expect(res.message).toBeDefined();
    expect(res.message.providerMessageId).toMatch(/^wamid\.outbound\.template\./);
    expect(res.message.providerMetadata).toMatchObject({
      recipientPhone: "+393335554433",
      sentViaApi: true,
      deliveryStatus: "sent",
      isTemplate: true,
      templateName: "appointment_reminder",
    });

    expect(mockClient.sentTemplates.length).toBe(1);
    expect(mockClient.sentTemplates[0]).toEqual({
      to: "+393335554433",
      templateName: "appointment_reminder",
      languageCode: "ru",
      components: [{ type: "body", parameters: [{ type: "text", text: "Ольга" }] }],
    });
  });

  it("3. Handles 24-hour service window expiry safely without throwing 500", async () => {
    const [expiredClient] = await db
      .insert(s.clients)
      .values({
        studioId,
        firstName: "Елена",
        fullName: "Елена Тестова",
        phone: "+393339998877",
        whatsapp: "+393339998877",
        clientStatus: "new_lead",
      })
      .returning();

    const conv = await getOrCreateClientConversation(db, { studioId, userId: staffUserId }, expiredClient.id);

    // Inbound message sent 48 hours ago (outside 24h window)
    const oldInboundTime = new Date(Date.now() - 48 * 60 * 60 * 1000);
    await recordInboundMessage(db, {
      studioId,
      clientId: expiredClient.id,
      conversationId: conv.id,
      channel: "WHATSAPP",
      body: "Старое сообщение",
      providerMessageId: `wamid.inbound.old.${randomUUID()}`,
      sentAt: oldInboundTime,
      providerMetadata: { from: "+393339998877" },
    });

    const res = await sendManualMessage(
      db,
      { studioId, userId: staffUserId },
      {
        clientId: expiredClient.id,
        conversationId: conv.id,
        channel: "WHATSAPP",
        body: "Привет, вы еще думаете о записи?",
      }
    );

    expect(res.message).toBeDefined();
    expect(res.message.providerMessageId).toBeNull();
    expect(res.message.providerMetadata).toMatchObject({
      sentViaApi: false,
      deliveryStatus: "failed",
      errorCode: "WINDOW_EXPIRED",
      failureStage: "preflight_validation",
    });

    expect(mockClient.sentTexts.length).toBe(0);
    expect(mockClient.sentTemplates.length).toBe(0);
  });

  it("4. Handles Meta Error 190 (Invalid / Expired Token) safely and persists failed message", async () => {
    const conv = await getOrCreateClientConversation(db, { studioId, userId: staffUserId }, validClientId);

    // Inbound within 24h
    await recordInboundMessage(db, {
      studioId,
      clientId: validClientId,
      conversationId: conv.id,
      channel: "WHATSAPP",
      body: "Тест токена",
      providerMessageId: `wamid.inbound.${randomUUID()}`,
      sentAt: new Date(),
      providerMetadata: { from: "+393331234567" },
    });

    mockClient.shouldFail = true;
    mockClient.failError = new WhatsAppApiError(
      "Error validating access token: Session has expired on Nov 19. Bearer EAAtestsecrettoken123",
      401,
      { code: 190, subcode: 463, fbtraceId: "fb_wa_trace_190" }
    );

    const res = await sendManualMessage(
      db,
      { studioId, userId: staffUserId },
      {
        clientId: validClientId,
        conversationId: conv.id,
        channel: "WHATSAPP",
        body: "Сообщение при истекшем токене",
      }
    );

    expect(res.message).toBeDefined();
    expect(res.message.providerMessageId).toBeNull();
    const metadata = res.message.providerMetadata as Record<string, unknown>;
    expect(metadata.sentViaApi).toBe(false);
    expect(metadata.deliveryStatus).toBe("failed");
    expect(metadata.errorCode).toBe("190");
    expect(metadata.errorSubcode).toBe("463");
    expect(metadata.failureStage).toBe("provider_dispatch");
    expect(String(metadata.sendError)).toContain("Code 190, Subcode 463");
    expect(String(metadata.sendError)).not.toContain("EAAtestsecrettoken123");
    expect(String(metadata.sendError)).toContain("[REDACTED_TOKEN]");
  });

  it("5. Handles Meta Error 131047 (Re-engagement message / 24h window policy) safely", async () => {
    const conv = await getOrCreateClientConversation(db, { studioId, userId: staffUserId }, validClientId);

    await recordInboundMessage(db, {
      studioId,
      clientId: validClientId,
      conversationId: conv.id,
      channel: "WHATSAPP",
      body: "Тест 131047",
      providerMessageId: `wamid.inbound.${randomUUID()}`,
      sentAt: new Date(),
      providerMetadata: { from: "+393331234567" },
    });

    mockClient.shouldFail = true;
    mockClient.failError = new WhatsAppApiError(
      "Message failed to send because more than 24 hours have passed since the customer last replied to this number.",
      400,
      { code: 131047, fbtraceId: "fb_wa_trace_131047" }
    );

    const res = await sendManualMessage(
      db,
      { studioId, userId: staffUserId },
      {
        clientId: validClientId,
        conversationId: conv.id,
        channel: "WHATSAPP",
        body: "Сообщение вне окна на стороне Meta",
      }
    );

    expect(res.message).toBeDefined();
    expect(res.message.providerMessageId).toBeNull();
    const metadata = res.message.providerMetadata as Record<string, unknown>;
    expect(metadata.sentViaApi).toBe(false);
    expect(metadata.deliveryStatus).toBe("failed");
    expect(metadata.errorCode).toBe("131047");
    expect(metadata.failureStage).toBe("provider_dispatch");
  });

  it("6. Handles invalid or placeholder recipient phone numbers safely", async () => {
    const convPlaceholder = await getOrCreateClientConversation(
      db,
      { studioId, userId: staffUserId },
      placeholderClientId
    );

    const resPlaceholder = await sendManualMessage(
      db,
      { studioId, userId: staffUserId },
      {
        clientId: placeholderClientId,
        conversationId: convPlaceholder.id,
        channel: "WHATSAPP",
        body: "Тест для фейкового номера",
      }
    );

    expect(resPlaceholder.message.providerMetadata).toMatchObject({
      sentViaApi: false,
      deliveryStatus: "failed",
      errorCode: "INVALID_RECIPIENT_PHONE",
      failureStage: "preflight_validation",
    });

    const convNoPhone = await getOrCreateClientConversation(
      db,
      { studioId, userId: staffUserId },
      noPhoneClientId
    );

    const resNoPhone = await sendManualMessage(
      db,
      { studioId, userId: staffUserId },
      {
        clientId: noPhoneClientId,
        conversationId: convNoPhone.id,
        channel: "WHATSAPP",
        body: "Тест для клиента с невалидным номером",
      }
    );

    expect(resNoPhone.message.providerMetadata).toMatchObject({
      sentViaApi: false,
      deliveryStatus: "failed",
      errorCode: "INVALID_RECIPIENT_PHONE",
      failureStage: "preflight_validation",
    });

    expect(mockClient.sentTexts.length).toBe(0);
  });

  it("7. Handles unconfigured WhatsApp credentials safely", async () => {
    mockClient.configured = false;

    const conv = await getOrCreateClientConversation(db, { studioId, userId: staffUserId }, validClientId);

    const res = await sendManualMessage(
      db,
      { studioId, userId: staffUserId },
      {
        clientId: validClientId,
        conversationId: conv.id,
        channel: "WHATSAPP",
        body: "Тест не настроенного клиента",
      }
    );

    expect(res.message.providerMetadata).toMatchObject({
      sentViaApi: false,
      deliveryStatus: "failed",
      errorCode: "AUTH_NOT_CONFIGURED",
      failureStage: "auth_configuration",
    });

    expect(mockClient.sentTexts.length).toBe(0);
  });

  it("8. Protects against duplicate message sends using requestKey", async () => {
    const conv = await getOrCreateClientConversation(db, { studioId, userId: staffUserId }, validClientId);

    await recordInboundMessage(db, {
      studioId,
      clientId: validClientId,
      conversationId: conv.id,
      channel: "WHATSAPP",
      body: "Запрос на повторную отправку",
      providerMessageId: `wamid.inbound.dupe.${randomUUID()}`,
      sentAt: new Date(),
      providerMetadata: { from: "+393331234567" },
    });

    const requestKey = randomUUID();

    const firstRes = await sendManualMessageAction({
      clientId: validClientId,
      conversationId: conv.id,
      channel: "WHATSAPP",
      body: "Первая отправка с ключом идемпотентности",
      requestKey,
    });

    expect(firstRes.message.providerMetadata).toMatchObject({
      sentViaApi: true,
      deliveryStatus: "sent",
    });
    expect(mockClient.sentTexts.length).toBe(1);

    const secondRes = await sendManualMessageAction({
      clientId: validClientId,
      conversationId: conv.id,
      channel: "WHATSAPP",
      body: "Первая отправка с ключом идемпотентности",
      requestKey,
    });

    expect(secondRes.message.id).toBe(firstRes.message.id);
    expect(secondRes.message.providerMessageId).toBe(firstRes.message.providerMessageId);
    expect(mockClient.sentTexts.length).toBe(1);
  });

  it("9. Handles database failure gracefully", async () => {
    const brokenDb = {
      ...db,
      select: vi.fn(() => {
        throw new Error("DB_FATAL_CONNECTION_POOL_EXHAUSTED");
      }),
      transaction: vi.fn(async () => {
        throw new Error("DB_FATAL_CONNECTION_POOL_EXHAUSTED");
      }),
    } as any;

    await expect(
      sendManualMessage(
        brokenDb,
        { studioId, userId: staffUserId },
        {
          clientId: validClientId,
          channel: "WHATSAPP",
          body: "Тест ошибки БД",
        }
      )
    ).rejects.toThrow("DB_FATAL_CONNECTION_POOL_EXHAUSTED");
  });

  it("10. Sanitizes sensitive credentials and phone numbers in error classification", () => {
    const rawError = new WhatsAppApiError(
      "Failed to call Meta API with access_token=EAAB1234567890abcdef and secret=client_secret=mysupersecret and phone +393331234567",
      400,
      { code: 100 }
    );

    const classified = classifyWhatsAppError(rawError);
    expect(classified.sanitizedMessage).not.toContain("EAAB1234567890abcdef");
    expect(classified.sanitizedMessage).not.toContain("mysupersecret");
    expect(classified.sanitizedMessage).not.toContain("+393331234567");
    expect(classified.sanitizedMessage).toContain("[REDACTED_TOKEN]");
    expect(classified.sanitizedMessage).toContain("[REDACTED_SECRET]");
    expect(classified.sanitizedMessage).toContain("[REDACTED_PHONE]");
    expect(classified.errorType).toBe("INVALID_PARAMETER");
  });

  it("11. MetaWhatsAppCloudApiClient dispatches real POST request to Meta Graph API", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        messaging_product: "whatsapp",
        contacts: [{ input: "393331234567", wa_id: "393331234567" }],
        messages: [{ id: "wamid.HBgLMzkzMzMxMjM0NTY3FQIAERgSQTA5RjQ1NkE3MkEyNDAwOTk3AA==" }],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new MetaWhatsAppCloudApiClient({
      accessToken: "test-meta-access-token",
      phoneNumberId: "109876543210987",
      apiVersion: "v21.0",
    });

    const res = await client.sendTextMessage({
      to: "+39 333 1234567",
      text: "Ciao! Confermiamo il tuo appuntamento.",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://graph.facebook.com/v21.0/109876543210987/messages");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      Authorization: "Bearer test-meta-access-token",
      "Content-Type": "application/json",
    });

    const body = JSON.parse(init.body);
    expect(body).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "393331234567",
      type: "text",
      text: {
        preview_url: false,
        body: "Ciao! Confermiamo il tuo appuntamento.",
      },
    });

    expect(res.messages[0].id).toBe("wamid.HBgLMzkzMzMxMjM0NTY3FQIAERgSQTA5RjQ1NkE3MkEyNDAwOTk3AA==");
    expect(res.contacts[0].wa_id).toBe("393331234567");

    vi.unstubAllGlobals();
  });

  it("12. MetaWhatsAppCloudApiClient does not invent mock message IDs on empty responses", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        messaging_product: "whatsapp",
        contacts: [],
        messages: [],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new MetaWhatsAppCloudApiClient({
      accessToken: "test-meta-access-token",
      phoneNumberId: "109876543210987",
    });

    const res = await client.sendTextMessage({
      to: "+393331234567",
      text: "Test empty message array",
    });

    expect(res.messages).toEqual([]);
    expect(res.contacts).toEqual([]);

    vi.unstubAllGlobals();
  });

  it("13. Resolves Italian phone formats accurately and rejects invalid/placeholder strings", () => {
    // 1. Meta WhatsApp webhook format (numeric without +)
    expect(resolveCanonicalRecipientPhone("393331234567")).toBe("+393331234567");
    expect(resolveCanonicalRecipientPhone("390612345678")).toBe("+390612345678"); // Rome landline
    expect(resolveCanonicalRecipientPhone("390212345678")).toBe("+390212345678"); // Milan landline
    expect(resolveCanonicalRecipientPhone("390669812345")).toBe("+390669812345"); // Vatican landline

    // 2. Canonical E.164 format with +
    expect(resolveCanonicalRecipientPhone("+393331234567")).toBe("+393331234567");
    expect(resolveCanonicalRecipientPhone("+39 333 123 4567")).toBe("+393331234567");
    expect(resolveCanonicalRecipientPhone("+39 06 1234 5678")).toBe("+390612345678");

    // 3. International 00 prefix
    expect(resolveCanonicalRecipientPhone("00393331234567")).toBe("+393331234567");
    expect(resolveCanonicalRecipientPhone("0039 333 1234567")).toBe("+393331234567");

    // 4. Other valid international numbers
    expect(resolveCanonicalRecipientPhone("79991234567")).toBe("+79991234567");
    expect(resolveCanonicalRecipientPhone("+7 999 123-45-67")).toBe("+79991234567");
    expect(resolveCanonicalRecipientPhone("12025550101")).toBe("+12025550101");

    // 5. Placeholders and invalid formats (must return null)
    expect(resolveCanonicalRecipientPhone("0000000000")).toBeNull();
    expect(resolveCanonicalRecipientPhone("+00000000000")).toBeNull();
    expect(resolveCanonicalRecipientPhone("11111111111")).toBeNull();
    expect(resolveCanonicalRecipientPhone("+11111111111")).toBeNull();
    expect(resolveCanonicalRecipientPhone("1234567890")).toBeNull();
    expect(resolveCanonicalRecipientPhone("")).toBeNull();
    expect(resolveCanonicalRecipientPhone("   ")).toBeNull();
    expect(resolveCanonicalRecipientPhone(null)).toBeNull();
    expect(resolveCanonicalRecipientPhone(undefined)).toBeNull();
    expect(resolveCanonicalRecipientPhone("call +393331234567")).toBeNull();
    expect(resolveCanonicalRecipientPhone("invalid_phone")).toBeNull();
  });

  it("14. End-to-end: Authenticated Meta webhook sender (from: '393331234567') maps directly to outbound recipient", async () => {
    // Client created with Meta webhook format (no plus sign in msg.from)
    const [metaClient] = await db
      .insert(s.clients)
      .values({
        studioId,
        firstName: "Giulia",
        lastName: "Rossi",
        fullName: "Giulia Rossi",
        phone: "+393401234567",
        whatsapp: "+393401234567",
        clientStatus: "new_lead",
      })
      .returning();

    const conv = await getOrCreateClientConversation(db, { studioId, userId: staffUserId }, metaClient.id);

    // Ingest inbound message with raw Meta webhook payload (from: "393401234567" without plus)
    const inboundTime = new Date(Date.now() - 2 * 60 * 1000);
    await recordInboundMessage(db, {
      studioId,
      clientId: metaClient.id,
      conversationId: conv.id,
      channel: "WHATSAPP",
      body: "Buongiorno, vorrei informazioni per il trucco permanente sopracciglia.",
      providerMessageId: `wamid.HBgLMzkzNDAxMjM0NTY3FQIAERgSQTA5RjQ1NkE3MkEyNDAwOTk3AA==`,
      sentAt: inboundTime,
      providerMetadata: {
        from: "393401234567",
        id: "wamid.HBgLMzkzNDAxMjM0NTY3FQIAERgSQTA5RjQ1NkE3MkEyNDAwOTk3AA==",
        timestamp: "1732000000",
        type: "text",
        text: { body: "Buongiorno, vorrei informazioni per il trucco permanente sopracciglia." },
      },
    });

    const res = await sendManualMessage(
      db,
      { studioId, userId: staffUserId },
      {
        clientId: metaClient.id,
        conversationId: conv.id,
        channel: "WHATSAPP",
        body: "Buongiorno Giulia! Il trattamento PMU sopracciglia viene personalizzato in base alla fisionomia.",
      }
    );

    expect(res.message).toBeDefined();
    expect(res.message.channel).toBe("WHATSAPP");
    expect(res.message.direction).toBe("OUTBOUND");
    expect(res.message.providerMessageId).toMatch(/^wamid\.outbound\.text\./);
    expect(res.message.providerMetadata).toMatchObject({
      recipientPhone: "+393401234567",
      sentViaApi: true,
      deliveryStatus: "sent",
    });

    expect(mockClient.sentTexts.length).toBe(1);
    expect(mockClient.sentTexts[0].to).toBe("+393401234567");
    expect(mockClient.sentTexts[0].text).toContain("Buongiorno Giulia!");
  });

  it("15. Prevents outbound message dispatch to merged or soft-deleted client records", async () => {
    const [targetClient] = await db
      .insert(s.clients)
      .values({
        studioId,
        firstName: "Master",
        fullName: "Master Record",
        phone: "+393339998877",
        whatsapp: "+393339998877",
        clientStatus: "new_lead",
      })
      .returning();

    const [mergedClient] = await db
      .insert(s.clients)
      .values({
        studioId,
        firstName: "Duplicate",
        fullName: "Duplicate Record",
        phone: "+393339998877",
        whatsapp: "+393339998877",
        clientStatus: "new_lead",
        mergedIntoId: targetClient.id,
        deletedAt: new Date(),
      })
      .returning();

    await expect(
      sendManualMessage(
        db,
        { studioId, userId: staffUserId },
        {
          clientId: mergedClient.id,
          channel: "WHATSAPP",
          body: "Messaggio a cliente unito",
        }
      )
    ).rejects.toThrow(/Client not found in this studio|Client has been merged/);
  });

  it("16. Enforces strict studio isolation on WhatsApp outbound messaging", async () => {
    // Create another studio
    const [otherStudio] = await db
      .insert(s.studios)
      .values([
        {
          ...studioFixture(),
          name: "Other Studio Milan",
          slug: `other-studio-${randomUUID()}`,
        },
      ])
      .returning();

    const [otherClient] = await db
      .insert(s.clients)
      .values({
        studioId: otherStudio.id,
        firstName: "Milano",
        fullName: "Milano Client",
        phone: "+393337776655",
        whatsapp: "+393337776655",
        clientStatus: "new_lead",
      })
      .returning();

    await expect(
      sendManualMessage(
        db,
        { studioId, userId: staffUserId }, // Attempting to access otherStudio client from current studio context
        {
          clientId: otherClient.id,
          channel: "WHATSAPP",
          body: "Messaggio cross-studio",
        }
      )
    ).rejects.toThrow("Client not found in this studio");
  });

  it("17. Differentiates genuine MANUAL internal notes from WHATSAPP outbound delivery", async () => {
    const [testClient] = await db
      .insert(s.clients)
      .values({
        studioId,
        firstName: "Elena",
        fullName: "Elena Manual Test",
        phone: "+393331112233",
        whatsapp: "+393331112233",
        clientStatus: "new_lead",
      })
      .returning();

    const conv = await getOrCreateClientConversation(db, { studioId, userId: staffUserId }, testClient.id);

    // Initial outbound send in MANUAL mode
    const res = await sendManualMessage(
      db,
      { studioId, userId: staffUserId },
      {
        clientId: testClient.id,
        conversationId: conv.id,
        channel: "MANUAL",
        body: "Заметка оператора во внутренней хронологии CRM",
      }
    );

    expect(res.message).toBeDefined();
    expect(res.message.channel).toBe("MANUAL");
    expect(res.message.direction).toBe("OUTBOUND");
    expect(res.message.providerMessageId).toBeNull();
    expect(res.message.providerMetadata).toBeNull();
    // No external WhatsApp client call was made
    expect(mockClient.sentTexts.filter((t) => t.text.includes("Заметка оператора")).length).toBe(0);
  });

  it("18. Correctly captures failed WhatsApp sends with sanitized error metadata and sentViaApi=false", async () => {
    const [testClient] = await db
      .insert(s.clients)
      .values({
        studioId,
        firstName: "Marco",
        fullName: "Marco Error Test",
        phone: "+393334445566",
        whatsapp: "+393334445566",
        clientStatus: "new_lead",
      })
      .returning();

    const conv = await getOrCreateClientConversation(db, { studioId, userId: staffUserId }, testClient.id);

    // Ingest inbound message within 24h window
    await recordInboundMessage(db, {
      studioId,
      clientId: testClient.id,
      conversationId: conv.id,
      channel: "WHATSAPP",
      body: "Buongiorno",
      providerMessageId: `wamid.HBgL.${randomUUID()}`,
      sentAt: new Date(Date.now() - 5 * 60 * 1000),
      providerMetadata: { from: "393334445566" },
    });

    // Make mock client fail with Meta rate limit error 80007
    mockClient.shouldFail = true;
    mockClient.failError = new WhatsAppApiError(
      "Meta WhatsApp Rate Limit Exceeded",
      429,
      { code: 80007 }
    );

    const res = await sendManualMessage(
      db,
      { studioId, userId: staffUserId },
      {
        clientId: testClient.id,
        conversationId: conv.id,
        channel: "WHATSAPP",
        body: "Messaggio soggetto a errore Meta",
      }
    );

    mockClient.shouldFail = false;

    expect(res.message).toBeDefined();
    expect(res.message.channel).toBe("WHATSAPP");
    expect(res.message.providerMessageId).toBeNull();
    expect((res.message.providerMetadata as any)?.sentViaApi).toBe(false);
    expect((res.message.providerMetadata as any)?.deliveryStatus).toBe("failed");
    expect((res.message.providerMetadata as any)?.sendError).toContain("Rate Limit Exceeded");
    expect((res.message.providerMetadata as any)?.errorCode).toBe("80007");
  });
});
