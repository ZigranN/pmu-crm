import { describe, it, expect, beforeEach, beforeAll, afterAll, vi } from "vitest";
import { createTestDatabase } from "../support/database";
import * as s from "@/db/schema";
import { eq, and } from "drizzle-orm";
import { randomUUID } from "crypto";
import { processInboundWhatsAppMessage } from "@/features/whatsapp/server/orchestrator";
import { seedDefaultStudioKnowledge } from "@/features/ai/server/knowledge-base";
import type { ParsedWhatsAppInboundMessage } from "@/features/whatsapp/domain/types";
import type { IWhatsAppClient } from "@/features/whatsapp/server/client";

describe("WhatsApp Inbound Pipeline with AI Receptionist Integration", () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let db: any;
  let studioId: string;
  let studioPhoneNumberId: string;
  let studioWhatsappNumber: string;
  let adminUserId: string;

  beforeAll(async () => {
    database = await createTestDatabase();
    db = database.db;
  });

  afterAll(async () => {
    await database?.close();
  });

  beforeEach(async () => {
    studioId = randomUUID();
    studioPhoneNumberId = `pn_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    studioWhatsappNumber = `+39333${Math.floor(1000000 + Math.random() * 9000000)}`;
    adminUserId = randomUUID();

    // 1. Seed Studio
    await db.insert(s.studios).values({
      id: studioId,
      name: "Alty Studio Test",
      slug: `alty-test-${studioId.slice(0, 8)}`,
      whatsappNumber: studioWhatsappNumber,
      phone: studioWhatsappNumber,
      timezone: "Europe/Rome",
      isActive: true,
    });

    // 2. Seed User & Admin Role
    const roleRows = await db.select().from(s.roles);
    const adminRoleId =
      roleRows.find((r: any) => r.code === "ADMIN")?.id ||
      (await db.insert(s.roles).values({ code: "ADMIN", name: "Admin" }).returning())[0].id;

    await db.insert(s.user).values({
      id: adminUserId,
      name: "Studio Admin",
      email: `admin-${adminUserId.slice(0, 6)}@alty.it`,
      emailVerified: false,
      role: "STUDIO_ADMIN",
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await db.insert(s.studioMembers).values({
      studioId,
      userId: adminUserId,
      roleId: adminRoleId,
      isActive: true,
    });

    // 3. Seed Studio AI settings
    await db.insert(s.studioAiSettings).values({
      studioId,
      autoReplyEnabled: false, // Default safe mode: creates drafts without auto-dispatching
      emergencyKillSwitch: false,
      defaultMode: "AUTO",
      italianStrictValidation: true,
      allowedQuoteServices: ["brows", "lips", "eyes"],
    });

    // 4. Seed Studio Knowledge Base
    await seedDefaultStudioKnowledge(studioId, db);
  });

  it("1. Generates Italian AI draft safely without auto-dispatching when autoReplyEnabled is false", async () => {
    const mockSendTextMessage = vi.fn().mockResolvedValue({
      messages: [{ id: "wamid.out.123" }],
    });

    const mockClient: IWhatsAppClient = {
      isConfigured: () => true,
      sendTextMessage: mockSendTextMessage,
      sendTemplateMessage: vi.fn(),
      checkServiceWindow: () => ({ isWithin24hWindow: true, lastInboundAt: new Date(), windowExpiresAt: null }),
    };

    const inboundMsg: ParsedWhatsAppInboundMessage = {
      providerMessageId: `wamid.in.${randomUUID()}`,
      fromPhone: "+393331234567",
      phoneNumberId: studioPhoneNumberId,
      displayPhoneNumber: studioWhatsappNumber,
      timestamp: new Date(),
      body: "Buongiorno, vorrei informazioni sul trattamento di trucco permanente per le sopracciglia.",
      senderName: "Chiara",
      rawPayload: {},
    };

    const result = await processInboundWhatsAppMessage(inboundMsg, {
      database: db,
      whatsappClient: mockClient,
    });

    expect(result.handled).toBe(true);
    expect(result.aiResult).toBeDefined();
    expect(result.aiResult?.status).toBe("drafted");
    expect(result.aiResult?.replyText).toBeDefined();
    expect(result.aiResult?.replyText?.length).toBeGreaterThan(10);

    // Verify WhatsApp send client was NOT called (safe draft mode)
    expect(mockSendTextMessage).not.toHaveBeenCalled();

    // Verify drafted message exists in database with draft metadata
    const messages = await db
      .select()
      .from(s.conversationMessages)
      .where(
        and(
          eq(s.conversationMessages.conversationId, result.conversationId!),
          eq(s.conversationMessages.direction, "OUTBOUND")
        )
      );

    expect(messages.length).toBe(1);
    expect((messages[0].providerMetadata as any)?.isDraft).toBe(true);
    expect(messages[0].body).toBe(result.aiResult?.replyText);
  });

  it("2. Ensures webhook idempotency: duplicate inbound webhook does not re-trigger AI", async () => {
    const duplicateMessageId = `wamid.in.duplicate.${randomUUID()}`;
    const inboundMsg: ParsedWhatsAppInboundMessage = {
      providerMessageId: duplicateMessageId,
      fromPhone: "+393337778899",
      phoneNumberId: studioPhoneNumberId,
      displayPhoneNumber: studioWhatsappNumber,
      timestamp: new Date(),
      body: "Salve, quanto costa il trattamento labbra?",
      senderName: "Elena",
      rawPayload: {},
    };

    // First delivery
    const result1 = await processInboundWhatsAppMessage(inboundMsg, { database: db });
    expect(result1.handled).toBe(true);
    expect(result1.aiResult?.status).toBe("drafted");

    // Second delivery (duplicate webhook retry from Meta)
    const result2 = await processInboundWhatsAppMessage(inboundMsg, { database: db });
    expect(result2.handled).toBe(true);
    expect(result2.reason).toContain("Duplicate inbound message acknowledged");
    expect(result2.aiResult).toBeUndefined();

    // Verify only 1 inbound message was recorded
    const inboundMessages = await db
      .select()
      .from(s.conversationMessages)
      .where(eq(s.conversationMessages.providerMessageId, duplicateMessageId));
    expect(inboundMessages.length).toBe(1);
  });

  it("3. Respects human takeover: skips AI generation when conversation is in HUMAN mode", async () => {
    const inboundMsg1: ParsedWhatsAppInboundMessage = {
      providerMessageId: `wamid.in.human.${randomUUID()}`,
      fromPhone: "+393334445566",
      phoneNumberId: studioPhoneNumberId,
      displayPhoneNumber: studioWhatsappNumber,
      timestamp: new Date(),
      body: "Vorrei parlare con un operatore.",
      senderName: "Marco",
      rawPayload: {},
    };

    const result1 = await processInboundWhatsAppMessage(inboundMsg1, { database: db });
    expect(result1.handled).toBe(true);

    // Switch conversation to HUMAN mode (human takeover)
    await db
      .update(s.conversations)
      .set({ autoReplyMode: "HUMAN" })
      .where(eq(s.conversations.id, result1.conversationId!));

    // Next inbound message from client
    const inboundMsg2: ParsedWhatsAppInboundMessage = {
      providerMessageId: `wamid.in.human2.${randomUUID()}`,
      fromPhone: "+393334445566",
      phoneNumberId: studioPhoneNumberId,
      displayPhoneNumber: studioWhatsappNumber,
      timestamp: new Date(),
      body: "Ci siete?",
      senderName: "Marco",
      rawPayload: {},
    };

    const result2 = await processInboundWhatsAppMessage(inboundMsg2, { database: db });
    expect(result2.handled).toBe(true);
    expect(result2.aiResult?.status).toBe("skipped");
    expect(result2.aiResult?.reason).toBe("Human takeover active");
  });

  it("4. Respects emergency kill switch: skips AI generation when emergencyKillSwitch is true", async () => {
    // Activate emergency kill switch
    await db
      .update(s.studioAiSettings)
      .set({ emergencyKillSwitch: true })
      .where(eq(s.studioAiSettings.studioId, studioId));

    const inboundMsg: ParsedWhatsAppInboundMessage = {
      providerMessageId: `wamid.in.kill.${randomUUID()}`,
      fromPhone: "+393332223344",
      phoneNumberId: studioPhoneNumberId,
      displayPhoneNumber: studioWhatsappNumber,
      timestamp: new Date(),
      body: "Salve, vorrei prenotare una consulenza.",
      senderName: "Silvia",
      rawPayload: {},
    };

    const result = await processInboundWhatsAppMessage(inboundMsg, { database: db });
    expect(result.handled).toBe(true);
    expect(result.aiResult?.status).toBe("skipped");
    expect(result.aiResult?.reason).toBe("Emergency kill switch active");
  });

  it("5. Auto-dispatches outbound WhatsApp reply when autoReplyEnabled is true and response is valid", async () => {
    // Enable auto-dispatch
    await db
      .update(s.studioAiSettings)
      .set({ autoReplyEnabled: true })
      .where(eq(s.studioAiSettings.studioId, studioId));

    const mockSendTextMessage = vi.fn().mockResolvedValue({
      messages: [{ id: "wamid.out.sent.999" }],
    });

    const mockClient: IWhatsAppClient = {
      isConfigured: () => true,
      sendTextMessage: mockSendTextMessage,
      sendTemplateMessage: vi.fn(),
      checkServiceWindow: () => ({ isWithin24hWindow: true, lastInboundAt: new Date(), windowExpiresAt: null }),
    };

    const inboundMsg: ParsedWhatsAppInboundMessage = {
      providerMessageId: `wamid.in.autosend.${randomUUID()}`,
      fromPhone: "+393339990011",
      phoneNumberId: studioPhoneNumberId,
      displayPhoneNumber: studioWhatsappNumber,
      timestamp: new Date(),
      body: "Quali sono le controindicazioni principali per il trucco permanente?",
      senderName: "Paola",
      rawPayload: {},
    };

    const result = await processInboundWhatsAppMessage(inboundMsg, {
      database: db,
      whatsappClient: mockClient,
    });

    expect(result.handled).toBe(true);
    expect(result.aiResult?.status).toBe("sent");
    expect(result.aiResult?.replyText).toBeDefined();

    // Verify WhatsApp send client WAS called with Italian reply
    expect(mockSendTextMessage).toHaveBeenCalledTimes(1);
    expect(mockSendTextMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "+393339990011",
        text: result.aiResult?.replyText,
      })
    );

    // Verify sent message recorded in DB as sent (not draft)
    const sentMessages = await db
      .select()
      .from(s.conversationMessages)
      .where(
        and(
          eq(s.conversationMessages.conversationId, result.conversationId!),
          eq(s.conversationMessages.direction, "OUTBOUND")
        )
      );

    expect(sentMessages.length).toBe(1);
    expect((sentMessages[0].providerMetadata as any)?.isDraft).toBe(false);
    expect(sentMessages[0].body).toBe(result.aiResult?.replyText);
  });
});
