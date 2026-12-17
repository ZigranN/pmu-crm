import { describe, it, expect, beforeEach, beforeAll, afterAll } from "vitest";
import { createTestDatabase } from "../support/database";
import * as s from "@/db/schema";
import { eq, and } from "drizzle-orm";
import { randomUUID } from "crypto";
import {
  assembleReceptionistContext,
  ContextRedactor,
} from "@/features/ai/domain/context-assembler";
import { buildReceptionistReplyPrompt } from "@/features/ai/prompts/receptionist-reply.prompt";
import { validateItalianResponse } from "@/features/ai/domain/italian-validator";
import {
  seedDefaultStudioKnowledge,
} from "@/features/ai/server/knowledge-base";
import { generateReceptionistReply } from "@/features/ai/server/service";
import { getOrCreateClientConversation, recordInboundMessage } from "@/features/conversations/server/service";

describe("AI Receptionist Context & Italian Knowledge Memory", () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let db: any;
  let studioAId: string;
  let studioBId: string;
  let staffUserId: string;

  beforeAll(async () => {
    database = await createTestDatabase();
    db = database.db;
  });

  afterAll(async () => {
    await database?.close();
  });

  beforeEach(async () => {
    studioAId = randomUUID();
    studioBId = randomUUID();
    staffUserId = randomUUID();

    // 1. Seed Studios
    await db.insert(s.studios).values([
      {
        id: studioAId,
        name: "Alty – The Art of the Skin",
        slug: `alty-studio-${studioAId.slice(0, 6)}`,
        phone: "+393331112233",
        whatsappNumber: "+393331112233",
        currency: "EUR",
        timezone: "Europe/Rome",
      },
      {
        id: studioBId,
        name: "Competitor Studio Milano",
        slug: `competitor-${studioBId.slice(0, 6)}`,
        phone: "+393339998877",
        currency: "EUR",
        timezone: "Europe/Rome",
      },
    ]);

    // 2. Seed User & Staff Member
    const roleRows = await db.select().from(s.roles);
    const adminRoleId = roleRows.find((r: any) => r.code === "ADMIN")?.id || (await db.insert(s.roles).values({ code: "ADMIN", name: "Admin" }).returning())[0].id;

    await db.insert(s.user).values({
      id: staffUserId,
      name: "Staff Admin",
      email: `staff-${staffUserId.slice(0, 6)}@alty.it`,
      emailVerified: false,
      role: "STUDIO_ADMIN",
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await db.insert(s.studioMembers).values({
      studioId: studioAId,
      userId: staffUserId,
      roleId: adminRoleId,
      isActive: true,
    });

    // 3. Seed Knowledge Base for Studio A
    await seedDefaultStudioKnowledge(studioAId, db);
    await db.insert(s.studioKnowledgeBase).values({
      studioId: studioAId,
      category: "brows",
      title: "Sopracciglia test approvato",
      contentIt: "Informazioni approvate sulle sopracciglia.",
      keywords: ["powder", "brows"],
      isApproved: true,
    });
  });

  it("1. Assembles multi-turn conversation context in strict chronological order with verified CRM facts", async () => {
    // Create client in Studio A
    const [client] = await db
      .insert(s.clients)
      .values({
        studioId: studioAId,
        firstName: "Giulia",
        lastName: "Rossi",
        fullName: "Giulia Rossi",
        phone: "+393334445566",
        whatsapp: "+393334445566",
        clientStatus: "new_lead",
        interest: "Powder Brows",
        treatmentZone: "brows",
        reportedPreviousPmu: false,
      })
      .returning();

    // Create medical profile with sanitized alerts
    await db.insert(s.clientMedicalProfiles).values({
      clientId: client.id,
      studioId: studioAId,
      allergies: "Nessuna allergia nota",
      contraindications: "Nessuna",
      hasDiabetes: false,
      isPregnant: false,
    });

    // Create conversation
    const conv = await getOrCreateClientConversation(db, { studioId: studioAId, userId: staffUserId }, client.id);

    // Ingest first inbound message
    await recordInboundMessage(db, {
      studioId: studioAId,
      clientId: client.id,
      conversationId: conv.id,
      channel: "WHATSAPP",
      body: "Buongiorno, vorrei informazioni sulle sopracciglia a effetto polvere.",
      sentAt: new Date(Date.now() - 30 * 60 * 1000),
    });

    // Ingest studio outbound message
    await db.insert(s.conversationMessages).values({
      studioId: studioAId,
      conversationId: conv.id,
      clientId: client.id,
      direction: "OUTBOUND",
      channel: "WHATSAPP",
      body: "Gentile Giulia, buongiorno! Il nostro trattamento di Powder Brows crea una sfumatura naturale e definita.",
      providerMetadata: { sentViaApi: true },
      sentAt: new Date(Date.now() - 20 * 60 * 1000),
    });

    // Ingest follow-up inbound message (second turn)
    await recordInboundMessage(db, {
      studioId: studioAId,
      clientId: client.id,
      conversationId: conv.id,
      channel: "WHATSAPP",
      body: "E quanto dura l'effetto? È doloroso?",
      sentAt: new Date(Date.now() - 5 * 60 * 1000),
    });

    // Assemble Receptionist Context
    const context = await assembleReceptionistContext(db, studioAId, conv.id);

    expect(context.studioName).toBe("Alty – The Art of the Skin");
    expect(context.clientName).toBe("Giulia Rossi");
    expect(context.channel).toBe("WHATSAPP");
    expect(context.isOngoingConversation).toBe(true);
    expect(context.recentMessages.length).toBe(3);

    // Verify chronological ordering
    expect(context.recentMessages[0].body).toContain("informazioni sulle sopracciglia");
    expect(context.recentMessages[1].body).toContain("sfumatura naturale e definita");
    expect(context.recentMessages[2].body).toContain("quanto dura l'effetto");

    // Verify knowledge snippets matched eyebrows/duration
    expect(context.knowledgeBaseSnippets.length).toBeGreaterThan(0);
    const hasBrowsKnowledge = context.knowledgeBaseSnippets.some(
      (kb) => kb.category === "brows" || kb.title.toLowerCase().includes("sopracciglia")
    );
    expect(hasBrowsKnowledge).toBe(true);

    // Verify CRM facts
    expect(context.customerContext?.clientStatus).toBe("new_lead");
    expect(context.customerContext?.serviceName).toBe("Powder Brows");
  });

  it("2. Prohibits repetitive greetings in ongoing conversations via prompt instructions", () => {
    const promptInput = {
      studioName: "Alty – The Art of the Skin",
      clientName: "Chiara Bianchi",
      channel: "WHATSAPP" as const,
      isOngoingConversation: true,
      recentMessages: [
        {
          direction: "INBOUND" as const,
          senderName: "Chiara",
          body: "Salve, quanto costa il ritocco labbra?",
          sentAt: "2026-11-30 10:00",
        },
        {
          direction: "OUTBOUND" as const,
          senderName: "Studio",
          body: "Gentile Chiara, il ritocco labbra entro 60 giorni ha un costo di €100-€150.",
          sentAt: "2026-11-30 10:05",
        },
        {
          direction: "INBOUND" as const,
          senderName: "Chiara",
          body: "E serve l'acconto anche per il ritocco?",
          sentAt: "2026-11-30 10:10",
        },
      ],
      knowledgeBaseSnippets: [
        {
          category: "pricing",
          title: "Listino Trattamenti",
          contentIt: "Per confermare l'appuntamento è richiesto un acconto di €50.",
        },
      ],
    };

    const { systemPrompt, prompt } = buildReceptionistReplyPrompt(promptInput);

    // Prohibits repeated greeting
    expect(systemPrompt).toContain("Questa conversazione è GIÀ AVVIATA");
    expect(systemPrompt).toContain("NON iniziare con saluti formali come 'Buongiorno', 'Salve', 'Ciao'");
    expect(prompt).toContain('isOngoing="true"');
    expect(prompt).toContain("E serve l'acconto anche per il ritocco?");
  });

  it("3. Strictly enforces Italian language validation even if customer writes in Russian or English", () => {
    const italianText =
      "Gentile cliente, il trattamento di trucco permanente per labbra ha una durata di circa 12-24 mesi. Per confermare la seduta è richiesto un acconto di 50 euro.";
    const russianText =
      "Здравствуйте! Перманентный макияж держится 1-2 года. Предоплата составляет 50 евро.";
    const mixedText =
      "Gentile cliente, abbiamo ricevuto il vostro messaggio. Пожалуйста, напишите нам когда вам удобно.";

    const resItalian = validateItalianResponse(italianText);
    expect(resItalian.isValid).toBe(true);

    const resRussian = validateItalianResponse(russianText);
    expect(resRussian.isValid).toBe(false);
    expect(resRussian.detectedForeignPatterns).toBeDefined();

    const resMixed = validateItalianResponse(mixedText);
    expect(resMixed.isValid).toBe(false);
  });

  it("4. Prevents cross-studio context leakage and guarantees multi-tenant isolation", async () => {
    // Client in Studio B
    const [clientB] = await db
      .insert(s.clients)
      .values({
        studioId: studioBId,
        firstName: "Martina",
        fullName: "Martina Studio B",
        phone: "+393338887766",
        clientStatus: "new_lead",
      })
      .returning();

    const [convB] = await db
      .insert(s.conversations)
      .values({
        studioId: studioBId,
        clientId: clientB.id,
        channel: "WHATSAPP",
        status: "OPEN",
        autoReplyMode: "AUTO",
      })
      .returning();

    // Trying to assemble context for Studio B's conversation using Studio A credentials MUST fail
    await expect(
      assembleReceptionistContext(db, studioAId, convB.id)
    ).rejects.toThrow(`Conversation ${convB.id} not found in studio ${studioAId}`);
  });

  it("rejects receptionist context for a deleted client", async () => {
    const [client] = await db.insert(s.clients).values({
      studioId: studioAId,
      firstName: "Synthetic",
      fullName: "Synthetic Deleted",
      phone: "+390000000001",
      clientStatus: "new_lead",
      deletedAt: new Date(),
    }).returning();
    const [conversation] = await db.insert(s.conversations).values({
      studioId: studioAId,
      clientId: client.id,
    }).returning();

    await expect(assembleReceptionistContext(db, studioAId, conversation.id)).rejects.toThrow();
  });

  it("5. Redacts payment card details and secret tokens from untrusted customer messages", () => {
    const rawMessage = "Ecco la mia carta 4532 0150 1234 5678 e la mia password token: secret_abc1234567890123456";
    const redacted = ContextRedactor.redactSensitivePatterns(rawMessage);

    expect(redacted).not.toContain("4532 0150 1234 5678");
    expect(redacted).toContain("[REDACTED_PAYMENT_CARD]");
    expect(redacted).not.toContain("secret_abc1234567890123456");
    expect(redacted).toContain("[REDACTED_SECRET]");
  });

  it("6. Generates valid Italian receptionist reply via service layer with guardrails and telemetry", async () => {
    const [client] = await db
      .insert(s.clients)
      .values({
        studioId: studioAId,
        firstName: "Francesca",
        fullName: "Francesca Neri",
        phone: "+393335556677",
        clientStatus: "new_lead",
        interest: "Labbra Aquarelle",
      })
      .returning();

    const conv = await getOrCreateClientConversation(db, { studioId: studioAId, userId: staffUserId }, client.id);

    await recordInboundMessage(db, {
      studioId: studioAId,
      clientId: client.id,
      conversationId: conv.id,
      channel: "WHATSAPP",
      body: "Buongiorno, vorrei sapere come prepararmi alla seduta di labbra.",
    });

    const replyOutput = await generateReceptionistReply(
      db,
      { studioId: studioAId, userId: staffUserId },
      conv.id,
      `test-req-${randomUUID()}`
    );

    expect(replyOutput).toBeDefined();
    expect(replyOutput.replyText).toBeDefined();
    expect(replyOutput.replyText.length).toBeGreaterThan(10);
    expect(replyOutput.confidenceScore).toBeGreaterThanOrEqual(0);

    // Verify AI run telemetry recorded in database
    const [run] = await db
      .select()
      .from(s.aiRuns)
      .where(and(eq(s.aiRuns.studioId, studioAId), eq(s.aiRuns.feature, "receptionist_reply")));

    expect(run).toBeDefined();
    expect(run.status).toBe("completed");
    expect(run.entityId).toBe(conv.id);
  });
});
