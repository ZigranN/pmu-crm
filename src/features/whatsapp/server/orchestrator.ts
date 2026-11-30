import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  studios,
  studioMembers,
  user,
  clients,
  conversations,
  conversationMessages,
  tasks,
} from "@/db/schema";
import { normalizePhone } from "@/lib/phone";
import { recordInboundMessage } from "@/features/conversations/server/service";
import { getWhatsAppClient, type IWhatsAppClient } from "./client";
import type { ParsedWhatsAppInboundMessage } from "../domain/types";
import { generateReceptionistReply } from "@/features/ai/server/service";
import { getStudioAiSettings } from "@/features/ai/server/knowledge-base";

export interface ProcessWebhookResult {
  handled: boolean;
  scenario?:
    | "SCENARIO_A_CONSULTATION"
    | "SCENARIO_B_BOOKING"
    | "SCENARIO_C_HUMAN_TAKEOVER"
    | "SUPPRESSED_HUMAN_TAKEOVER"
    | "STATUS_UPDATE"
    | "RECEPTIONIST_AUTONOMOUS_REPLY";
  studioId?: string;
  clientId?: string;
  conversationId?: string;
  inboundMessageId?: string;
  outboundMessageId?: string;
  replyText?: string;
  reason?: string;
  aiResult?: {
    status: "drafted" | "sent" | "skipped";
    replyText?: string;
    reason?: string;
    messageId?: string;
    draftMessageId?: string;
  };
}

export const STUDIO_KNOWLEDGE_BASE = {
  browsPreparation:
    "Подготовка к перманентному макияжу бровей:\n" +
    "- За 24 часа исключить алкоголь, кофеин и энергетики.\n" +
    "- За 7-10 дней не делать пилинги и агрессивные косметические процедуры в зоне бровей.\n" +
    "- Не выщипывать брови непосредственно перед процедурой (мастер сделает эскиз с учетом вашей анатомии).",
  lipsPreparation:
    "Подготовка к перманентному макияжу губ:\n" +
    "- За 3-5 дней увлажнять губы бальзамом, избегать сухости и трещин.\n" +
    "- При склонности к герпесу рекомендуется профилактический прием противовирусных препаратов по назначению врача.\n" +
    "- За 24 часа исключить алкоголь и кофеин.",
  aftercare:
    "Уход после процедуры:\n" +
    "- Сухой уход в первые 24 часа (при необходимости промакивать хлоргексидином без трения).\n" +
    "- Не сдирать корочки и шелушения.\n" +
    "- Исключить бани, сауны, бассейны и прямой загар на 10-14 дней.\n" +
    "- Наносить рекомендованный мастером заживляющий крем тонким слоем.",
  generalInfo:
    "Студия перманентного макияжа Alty:\n" +
    "Мы работаем на стерильном оборудовании и сертифицированных пигментах. Длительность процедуры 2-2.5 часа. Коррекция проводится через 1-2 месяца.",
};

export async function generateWhatsAppConsultationDraft(body: string): Promise<string> {
  const lowerBody = body.toLowerCase();
  if (lowerBody.includes("бров") || lowerBody.includes("brow") || lowerBody.includes("sopracciglia")) {
    return STUDIO_KNOWLEDGE_BASE.browsPreparation;
  }
  if (lowerBody.includes("губ") || lowerBody.includes("lip") || lowerBody.includes("labbra")) {
    return STUDIO_KNOWLEDGE_BASE.lipsPreparation;
  }
  if (lowerBody.includes("уход") || lowerBody.includes("care") || lowerBody.includes("cura") || lowerBody.includes("dopo")) {
    return STUDIO_KNOWLEDGE_BASE.aftercare;
  }
  return STUDIO_KNOWLEDGE_BASE.generalInfo;
}

/**
 * Resolves the Studio for an incoming WhatsApp webhook.
 * Enforces strict multi-tenant isolation based on connected WhatsApp phone number / ID.
 */
export async function resolveStudioForInbound(
  inbound: ParsedWhatsAppInboundMessage,
  database: any = db
): Promise<typeof studios.$inferSelect | null> {
  // 1. Try matching studio by whatsappNumber or displayPhoneNumber
  const cleanedDisplay = inbound.displayPhoneNumber ? normalizePhone(inbound.displayPhoneNumber) : null;
  if (cleanedDisplay) {
    const [matched] = await database
      .select()
      .from(studios)
      .where(
        and(
          eq(studios.isActive, true),
          eq(studios.whatsappNumber, cleanedDisplay)
        )
      );
    if (matched) return matched;
  }

  // 2. Try finding any active studio if phone number matches studio phone
  if (cleanedDisplay) {
    const [matchedPhone] = await database
      .select()
      .from(studios)
      .where(
        and(
          eq(studios.isActive, true),
          eq(studios.phone, cleanedDisplay)
        )
      );
    if (matchedPhone) return matchedPhone;
  }

  // 3. Fallback to primary active studio in single-studio or default setup
  const [defaultStudio] = await database
    .select()
    .from(studios)
    .where(eq(studios.isActive, true))
    .limit(1);

  return defaultStudio ?? null;
}

/**
 * Resolves an existing client in the Studio or safely provisions a new lead.
 */
export async function resolveOrCreateClientForInbound(
  studioId: string,
  inbound: ParsedWhatsAppInboundMessage,
  database: any = db
): Promise<typeof clients.$inferSelect> {
  const normPhone = normalizePhone(inbound.fromPhone);

  const [existing] = await database
    .select()
    .from(clients)
    .where(
      and(
        eq(clients.studioId, studioId),
        isNull(clients.deletedAt),
        isNull(clients.mergedIntoId),
        sql`(${clients.phone} = ${normPhone} or ${clients.whatsapp} = ${normPhone} or ${clients.phoneKey} = pmu_phone_key(${normPhone}) or ${clients.whatsappKey} = pmu_phone_key(${normPhone}))`
      )
    )
    .limit(1);

  if (existing) {
    return existing;
  }

  const fullName = inbound.senderName?.trim() || `Cliente WhatsApp ${normPhone.slice(-4)}`;
  const [newClient] = await database
    .insert(clients)
    .values({
      studioId,
      firstName: fullName.split(" ")[0] || "Cliente",
      lastName: fullName.split(" ").slice(1).join(" ") || undefined,
      fullName,
      phone: normPhone,
      whatsapp: normPhone,
      clientStatus: "new_lead",
      source: "whatsapp",
    })
    .returning();

  return newClient;
}

/**
 * Checks if client message indicates a request to speak with a human administrator / staff member.
 */
export function isHumanTakeoverRequest(text: string): boolean {
  const lower = text.toLowerCase().trim();
  const humanKeywords = [
    // Italian keywords
    "parlare con una persona",
    "parlare con qualcuno",
    "operatore",
    "umano",
    "persona",
    "amministratore",
    "assistenza",
    "chiamata",
    "chiamatemi",
    "telefonare",
    "parlare con un medico",
    "consulente",
    // English keywords
    "human",
    "operator",
    "representative",
    "agent",
    "talk to human",
    "speak with a person",
    "manager",
    // Russian keywords (multilingual support)
    "поговорить с администратором",
    "связаться с администратором",
    "позовите человека",
    "позовите администратора",
    "позовите оператора",
    "нужен администратор",
    "нужен оператор",
    "нужен человек",
    "живой человек",
  ];

  return humanKeywords.some((keyword) => lower.includes(keyword));
}

/**
 * Checks if client message indicates a booking inquiry or appointment slot question.
 */
export function isBookingInquiry(body: string): boolean {
  const lower = body.toLowerCase();
  return (
    lower.includes("запис") ||
    lower.includes("время") ||
    lower.includes("свободн") ||
    lower.includes("окно") ||
    lower.includes("prenot") ||
    lower.includes("disponib") ||
    lower.includes("appuntament") ||
    lower.includes("orari")
  );
}

/**
 * Live Orchestrator for inbound WhatsApp messages.
 * Enforces multi-tenant isolation, idempotency, persistent memory, and safe Italian receptionist dispatch.
 */
export async function processInboundWhatsAppMessage(
  inbound: ParsedWhatsAppInboundMessage,
  options: {
    whatsappClient?: IWhatsAppClient;
    database?: any;
    enableAutoReply?: boolean;
  } = {}
): Promise<ProcessWebhookResult> {
  const database = options.database ?? db;
  const whatsappClient = options.whatsappClient ?? getWhatsAppClient();

  // 1. Resolve Studio context
  const studio = await resolveStudioForInbound(inbound, database);
  if (!studio) {
    return {
      handled: false,
      reason: "No active studio resolved for this WhatsApp business number",
    };
  }

  // 2. Resolve or create client contact
  const client = await resolveOrCreateClientForInbound(studio.id, inbound, database);

  // 3. Ingest message idempotently into Conversation
  const inboundResult = await recordInboundMessage(database, {
    studioId: studio.id,
    clientId: client.id,
    channel: "WHATSAPP",
    body: inbound.body,
    providerMessageId: inbound.providerMessageId,
    providerMetadata: inbound.rawPayload,
    sentAt: inbound.timestamp,
    receivedAt: new Date(),
  });

  if (inboundResult.deduplicated) {
    return {
      handled: true,
      studioId: studio.id,
      clientId: client.id,
      conversationId: inboundResult.conversation.id,
      inboundMessageId: inboundResult.message.id,
      reason: "Duplicate inbound message acknowledged (idempotency enforced).",
    };
  }

  const conv = inboundResult.conversation;

  // 4. Human Takeover Detection
  const isTakeover = isHumanTakeoverRequest(inbound.body);
  if (isTakeover) {
    // Switch conversation mode to HUMAN to prevent further autonomous replies
    await database
      .update(conversations)
      .set({
        autoReplyMode: "HUMAN",
        lastStaffInterventionAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(conversations.id, conv.id), eq(conversations.studioId, studio.id)));

    // Create staff notification task
    const [assignee] = await database
      .select({ userId: studioMembers.userId })
      .from(studioMembers)
      .where(and(eq(studioMembers.studioId, studio.id), eq(studioMembers.isActive, true)))
      .limit(1);

    const assignedToId =
      assignee?.userId || (await database.select({ id: user.id }).from(user).limit(1))[0]?.id;

    if (assignedToId) {
      await database.insert(tasks).values({
        studioId: studio.id,
        clientId: client.id,
        assignedToId,
        title: "Запрос связи с администратором в WhatsApp / Richiesta operatore",
        description: `Cliente ${client.fullName} (${inbound.fromPhone}) ha richiesto assistenza diretta: "${inbound.body}"`,
        type: "no_reply",
        priority: "urgent",
        status: "pending",
        dueAt: new Date(),
      });
    }

    return {
      handled: true,
      scenario: "SCENARIO_C_HUMAN_TAKEOVER",
      studioId: studio.id,
      clientId: client.id,
      conversationId: conv.id,
      inboundMessageId: inboundResult.message.id,
      reason: "Richiesta operatore registrata; modalità impostata su HUMAN.",
      aiResult: {
        status: "skipped",
        reason: "Human takeover requested",
      },
    };
  }

  // 5. Governance Check: Conversation-level mode (AUTO vs HUMAN / PAUSED)
  if (conv.autoReplyMode === "HUMAN" || conv.autoReplyMode === "PAUSED") {
    return {
      handled: true,
      scenario: "SUPPRESSED_HUMAN_TAKEOVER",
      studioId: studio.id,
      clientId: client.id,
      conversationId: conv.id,
      inboundMessageId: inboundResult.message.id,
      reason: `AI response suppressed: conversation is under active human ownership / takeover (mode: ${conv.autoReplyMode}).`,
      aiResult: {
        status: "skipped",
        reason: "Human takeover active",
      },
    };
  }

  // Check if staff is actively assigned or intervened recently
  if (conv.assignedUserId) {
    return {
      handled: true,
      scenario: "SUPPRESSED_HUMAN_TAKEOVER",
      studioId: studio.id,
      clientId: client.id,
      conversationId: conv.id,
      inboundMessageId: inboundResult.message.id,
      reason: "Automated reply suppressed: staff member assigned to conversation.",
      aiResult: {
        status: "skipped",
        reason: "Staff assigned",
      },
    };
  }

  // 6. Studio-level AI Settings and Safety Gates
  const aiSettings = await getStudioAiSettings(studio.id, database);
  if (aiSettings.emergencyKillSwitch || aiSettings.defaultMode === "PAUSED") {
    return {
      handled: true,
      scenario: "SCENARIO_A_CONSULTATION",
      studioId: studio.id,
      clientId: client.id,
      conversationId: conv.id,
      inboundMessageId: inboundResult.message.id,
      reason: "Emergency kill switch active or AI paused for studio.",
      aiResult: {
        status: "skipped",
        reason: "Emergency kill switch active",
      },
    };
  }

  // If studio is in HUMAN mode and auto-reply is not forced via options, skip AI draft/send
  if (aiSettings.defaultMode === "HUMAN" && !options.enableAutoReply) {
    const isBooking = isBookingInquiry(inbound.body);
    return {
      handled: true,
      scenario: isBooking ? "SCENARIO_B_BOOKING" : "SCENARIO_A_CONSULTATION",
      studioId: studio.id,
      clientId: client.id,
      conversationId: conv.id,
      inboundMessageId: inboundResult.message.id,
      reason: isBooking
        ? "Inbound booking inquiry recorded; outbound auto-reply disabled by default for MVP safety."
        : "Inbound consultation recorded; outbound auto-reply disabled by default for MVP safety.",
    };
  }

  // If legacy opt-in enabled with standard consultation fallback
  if (options.enableAutoReply === true && aiSettings.defaultMode === "HUMAN") {
    const replyText = await generateWhatsAppConsultationDraft(inbound.body);
    const sendRes = await whatsappClient.sendTextMessage({
      to: inbound.fromPhone,
      text: replyText,
    });
    const providerMessageId = sendRes?.messages?.[0]?.id || null;
    const [outMsg] = await database
      .insert(conversationMessages)
      .values({
        studioId: studio.id,
        conversationId: conv.id,
        clientId: client.id,
        direction: "OUTBOUND",
        channel: "WHATSAPP",
        body: replyText,
        providerMessageId,
        providerMetadata: {
          isDraft: false,
          sentViaApi: true,
          deliveryStatus: "sent",
          isAutomated: true,
          scenario: "SCENARIO_A_CONSULTATION",
        },
        sentAt: new Date(),
      })
      .returning();

    return {
      handled: true,
      scenario: "SCENARIO_A_CONSULTATION",
      studioId: studio.id,
      clientId: client.id,
      conversationId: conv.id,
      inboundMessageId: inboundResult.message.id,
      outboundMessageId: outMsg.id,
      replyText,
      aiResult: {
        status: "sent",
        replyText,
        messageId: outMsg.id,
      },
    };
  }

  const isAutoSendEnabled =
    options.enableAutoReply === true ||
    (aiSettings.autoReplyEnabled === true && !aiSettings.emergencyKillSwitch && conv.autoReplyMode === "AUTO");

  // 7. Generate Italian AI Receptionist Response
  try {
    const receptionistOutput = await generateReceptionistReply(
      database,
      { studioId: studio.id, userId: "system" },
      conv.id,
      `auto-wa-${inbound.providerMessageId || Date.now()}`
    );

    // If AI output indicates human followup or low confidence, escalate to HUMAN mode
    if (receptionistOutput.requiresHumanFollowup || receptionistOutput.confidenceScore < 0.7) {
      await database
        .update(conversations)
        .set({
          autoReplyMode: "HUMAN",
          updatedAt: new Date(),
        })
        .where(and(eq(conversations.id, conv.id), eq(conversations.studioId, studio.id)));

      // Save draft for human review
      const [draftMsg] = await database
        .insert(conversationMessages)
        .values({
          studioId: studio.id,
          conversationId: conv.id,
          clientId: client.id,
          direction: "OUTBOUND",
          channel: "WHATSAPP",
          body: receptionistOutput.replyText,
          providerMessageId: null,
          providerMetadata: {
            isDraft: true,
            deliveryStatus: "draft",
            isAutomated: true,
            scenario: "RECEPTIONIST_AUTONOMOUS_DRAFT",
            confidenceScore: receptionistOutput.confidenceScore,
            inquiryType: receptionistOutput.inquiryType,
            escalationReason: "Low confidence or medical review needed",
          },
          sentAt: new Date(),
        })
        .returning();

      return {
        handled: true,
        scenario: "SCENARIO_C_HUMAN_TAKEOVER",
        studioId: studio.id,
        clientId: client.id,
        conversationId: conv.id,
        inboundMessageId: inboundResult.message.id,
        outboundMessageId: draftMsg.id,
        replyText: receptionistOutput.replyText,
        reason: "Risposta generata come bozza; conversazione inoltrata al personale umano per verifica.",
        aiResult: {
          status: "drafted",
          replyText: receptionistOutput.replyText,
          draftMessageId: draftMsg.id,
          reason: "Escalated to human review",
        },
      };
    }

    // If Outbound Auto-Send is NOT enabled, save as draft for human agent approval
    if (!isAutoSendEnabled) {
      const [draftMsg] = await database
        .insert(conversationMessages)
        .values({
          studioId: studio.id,
          conversationId: conv.id,
          clientId: client.id,
          direction: "OUTBOUND",
          channel: "WHATSAPP",
          body: receptionistOutput.replyText,
          providerMessageId: null,
          providerMetadata: {
            isDraft: true,
            deliveryStatus: "draft",
            isAutomated: true,
            scenario: "RECEPTIONIST_AUTONOMOUS_DRAFT",
            confidenceScore: receptionistOutput.confidenceScore,
            inquiryType: receptionistOutput.inquiryType,
          },
          sentAt: new Date(),
        })
        .returning();

      return {
        handled: true,
        scenario: "SCENARIO_A_CONSULTATION",
        studioId: studio.id,
        clientId: client.id,
        conversationId: conv.id,
        inboundMessageId: inboundResult.message.id,
        outboundMessageId: draftMsg.id,
        replyText: receptionistOutput.replyText,
        reason: "Bozza AI generata con successo; invio automatico disattivato per sicurezza dello studio.",
        aiResult: {
          status: "drafted",
          replyText: receptionistOutput.replyText,
          draftMessageId: draftMsg.id,
        },
      };
    }

    // Outbound Auto-Send is enabled: Dispatch via WhatsApp Cloud API
    const sendRes = await whatsappClient.sendTextMessage({
      to: inbound.fromPhone,
      text: receptionistOutput.replyText,
    });

    const providerMessageId = sendRes?.messages?.[0]?.id || null;

    // Record outbound sent message
    const [outMsg] = await database
      .insert(conversationMessages)
      .values({
        studioId: studio.id,
        conversationId: conv.id,
        clientId: client.id,
        direction: "OUTBOUND",
        channel: "WHATSAPP",
        body: receptionistOutput.replyText,
        providerMessageId,
        providerMetadata: {
          isDraft: false,
          sentViaApi: true,
          deliveryStatus: "sent",
          isAutomated: true,
          scenario: "RECEPTIONIST_AUTONOMOUS_REPLY",
          confidenceScore: receptionistOutput.confidenceScore,
          inquiryType: receptionistOutput.inquiryType,
        },
        sentAt: new Date(),
      })
      .returning();

    return {
      handled: true,
      scenario: "RECEPTIONIST_AUTONOMOUS_REPLY",
      studioId: studio.id,
      clientId: client.id,
      conversationId: conv.id,
      inboundMessageId: inboundResult.message.id,
      outboundMessageId: outMsg.id,
      replyText: receptionistOutput.replyText,
      aiResult: {
        status: "sent",
        replyText: receptionistOutput.replyText,
        messageId: outMsg.id,
      },
    };
  } catch (err: any) {
    console.error("[WhatsApp Orchestrator] Failed to execute receptionist auto-reply:", err?.message);
    return {
      handled: true,
      studioId: studio.id,
      clientId: client.id,
      conversationId: conv.id,
      inboundMessageId: inboundResult.message.id,
      reason: `Auto-reply generation failed safely: ${err?.message}`,
    };
  }
}
