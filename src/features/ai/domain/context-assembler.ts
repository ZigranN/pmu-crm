import {
  clients,
  treatmentCycles,
  appointments,
  ledgerEntries,
  conversationMessages,
  conversations,
  clientMedicalProfiles,
  cycleConsents,
  cycleMedicalClearances,
  studios,
  aiRuns,
} from "@/db/schema";
import { eq, and, desc, asc } from "drizzle-orm";
import type { ClientSummaryPromptInput } from "../prompts/client-summary.prompt";
import type { ConversationSummaryPromptInput } from "../prompts/conversation-summary.prompt";
import type { ReplyDraftPromptInput } from "../prompts/reply-draft.prompt";
import type { NextActionPromptInput } from "../prompts/next-action.prompt";
import type { ReceptionistReplyPromptInput } from "../prompts/receptionist-reply.prompt";
import { findRelevantKnowledge, getStudioAiSettings } from "../server/knowledge-base";

export class ContextRedactor {
  static redactSensitivePatterns(text: string): string {
    if (!text) return "";
    return text
      // Redact credit cards
      .replace(/\b(?:\d[ -]*?){13,16}\b/g, "[REDACTED_PAYMENT_CARD]")
      // Redact potential auth tokens / api keys / secrets
      .replace(/(?:bearer\s+|token[:=]\s*|key[:=]\s*|secret[:=]\s*)[a-zA-Z0-9_\-\.]{16,}/gi, "[REDACTED_SECRET]")
      // Redact base64 image data payloads / signatures
      .replace(/data:image\/[^;]+;base64,[a-zA-Z0-9+/=]{50,}/g, "[REDACTED_SIGNATURE_PAYLOAD]");
  }

  static sanitizeMedicalProfile(profile: any): string[] {
    if (!profile) return [];
    const alerts: string[] = [];
    if (
      profile.allergies &&
      typeof profile.allergies === "string" &&
      profile.allergies.trim() &&
      !/^(none|нет|no|n\/a)$/i.test(profile.allergies.trim())
    ) {
      alerts.push(`Allergies reported: ${this.redactSensitivePatterns(profile.allergies.trim())}`);
    }
    if (
      profile.contraindications &&
      typeof profile.contraindications === "string" &&
      profile.contraindications.trim() &&
      !/^(none|нет|no|n\/a)$/i.test(profile.contraindications.trim())
    ) {
      alerts.push(`Reported contraindications: ${this.redactSensitivePatterns(profile.contraindications.trim())}`);
    }
    if (profile.hasDiabetes) alerts.push("Reported condition: Diabetes");
    if (profile.hasKeloids) alerts.push("Reported condition: Keloid tendency");
    if (profile.isPregnant) alerts.push("Reported condition: Pregnancy/Nursing");
    if (profile.hasSkinDiseases) alerts.push("Reported condition: Skin conditions");
    if (profile.mergeReviewRequired) alerts.push("Medical profile requires staff merge review");
    return alerts;
  }
}

export interface ReceptionistContextData {
  studioName?: string;
  clientName?: string;
  inboundSenderName?: string;
  channel?: ReceptionistReplyPromptInput["channel"];
  messages: Array<{
    direction: "INBOUND" | "OUTBOUND";
    body: string | null;
    sentAt: Date | string | null;
  }>;
  isOngoingConversation?: boolean;
  conversationSummary?: string;
  customerContext?: ReceptionistReplyPromptInput["customerContext"];
  knowledgeBaseSnippets: ReceptionistReplyPromptInput["knowledgeBaseSnippets"];
  allowedQuoteServices?: string[];
}

export function assembleReceptionistPromptInput(data: ReceptionistContextData): ReceptionistReplyPromptInput {
  return {
    studioName: data.studioName,
    clientName: data.clientName,
    channel: data.channel,
    isOngoingConversation: data.isOngoingConversation ?? (data.messages.length > 1 || data.messages.some((m) => m.direction === "OUTBOUND")),
    conversationSummary: data.conversationSummary,
    recentMessages: data.messages.map((m) => ({
      direction: m.direction,
      senderName: m.direction === "INBOUND" ? data.inboundSenderName || data.clientName || "Cliente" : "Staff Studio",
      body: ContextRedactor.redactSensitivePatterns((m.body || "").slice(0, 2000)),
      sentAt: m.sentAt ? new Date(m.sentAt).toISOString() : "unknown",
    })),
    knowledgeBaseSnippets: data.knowledgeBaseSnippets.map((kb) => ({ category: kb.category, title: kb.title, contentIt: kb.contentIt })),
    customerContext: data.customerContext,
    allowedQuoteServices: data.allowedQuoteServices,
  };
}

export async function assembleClientSummaryContext(
  dbInstance: any,
  studioId: string,
  clientId: string
): Promise<ClientSummaryPromptInput> {
  // 1. Client profile scoped by studioId
  const client = await dbInstance.query.clients.findFirst({
    where: and(eq(clients.id, clientId), eq(clients.studioId, studioId)),
  });

  if (!client) {
    throw new Error(`Client ${clientId} not found in studio ${studioId}`);
  }

  // 2. Active Treatment Cycles
  const cycles = await dbInstance.query.treatmentCycles.findMany({
    where: and(eq(treatmentCycles.clientId, clientId), eq(treatmentCycles.studioId, studioId)),
    orderBy: [desc(treatmentCycles.createdAt)],
    limit: 5,
  });

  const cycleSummaries = cycles.map((c: any) => ({
    zone: c.zoneCode || "general",
    kind: c.kind || "pmu",
    stage: c.stage,
    stageEnteredAt: c.stageEnteredAt ? new Date(c.stageEnteredAt).toISOString().split("T")[0] : undefined,
  }));

  // 3. Appointments summary (last 5)
  const appts = await dbInstance.query.appointments.findMany({
    where: and(eq(appointments.clientId, clientId), eq(appointments.studioId, studioId)),
    orderBy: [desc(appointments.startAt)],
    limit: 5,
  });

  const recentAppointments = appts.map((a: any) => ({
    date: a.startAt ? new Date(a.startAt).toISOString().split("T")[0] : "unknown",
    serviceName: a.serviceSnapshot?.name || "Service",
    status: a.status,
  }));

  // 4. Financial summary: aggregate payments and charges without raw transaction secrets
  const entries = await dbInstance.query.ledgerEntries.findMany({
    where: and(eq(ledgerEntries.clientId, clientId), eq(ledgerEntries.studioId, studioId)),
  });

  let totalPaidCents = 0;
  let totalChargedCents = 0;
  for (const entry of entries) {
    if (entry.entryType === "PAYMENT" || entry.entryType === "DEPOSIT") {
      totalPaidCents += entry.amountCents || 0;
    } else if (entry.entryType === "CHARGE") {
      totalChargedCents += entry.amountCents || 0;
    } else if (entry.entryType === "REFUND") {
      totalPaidCents -= entry.amountCents || 0;
    }
  }
  const outstandingBalanceCents = Math.max(0, totalChargedCents - totalPaidCents);

  // 5. Medical alerts summary (minimized, no biometric/signature data)
  const medicalProfile = await dbInstance.query.clientMedicalProfiles.findFirst({
    where: eq(clientMedicalProfiles.clientId, clientId),
  });
  const medicalAlertsSummary = ContextRedactor.sanitizeMedicalProfile(medicalProfile);

  // 6. Needs attention reasons (basic deterministic flags)
  const needsAttentionReasons: string[] = [];
  if (client.clientStatus === "requires_attention") {
    needsAttentionReasons.push("Client status is flagged as requiring attention");
  }
  if (medicalProfile?.mergeReviewRequired) {
    needsAttentionReasons.push("Medical profile flagged for merge review");
  }

  // 7. Recent conversation snippets (minimized)
  const recentMsgs = await dbInstance.query.conversationMessages.findMany({
    where: and(eq(conversationMessages.clientId, clientId), eq(conversationMessages.studioId, studioId)),
    orderBy: [desc(conversationMessages.sentAt)],
    limit: 3,
  });

  const recentConversationHighlights = recentMsgs.map((m: any) =>
    ContextRedactor.redactSensitivePatterns(m.body)
  );

  return {
    clientName: client.fullName || `${client.firstName || "Client"}`,
    clientStatus: client.clientStatus,
    cycleSummaries,
    recentAppointments,
    financialSummary: {
      totalPaidCents,
      outstandingBalanceCents,
    },
    needsAttentionReasons,
    medicalAlertsSummary,
    recentConversationHighlights,
  };
}

export async function assembleConversationContext(
  dbInstance: any,
  studioId: string,
  conversationId: string
): Promise<ConversationSummaryPromptInput> {
  const conv = await dbInstance.query.conversations.findFirst({
    where: and(eq(conversations.id, conversationId), eq(conversations.studioId, studioId)),
    with: {
      client: true,
    },
  });

  if (!conv) {
    throw new Error(`Conversation ${conversationId} not found in studio ${studioId}`);
  }

  const msgs = await dbInstance.query.conversationMessages.findMany({
    where: and(
      eq(conversationMessages.conversationId, conversationId),
      eq(conversationMessages.studioId, studioId),
      eq(conversationMessages.clientId, conv.clientId)
    ),
    orderBy: [conversationMessages.sentAt],
    limit: 30,
  });

  const messages = msgs.map((m: any) => ({
    id: m.id,
    direction: m.direction as "inbound" | "outbound",
    senderName: m.direction === "inbound" ? conv.client?.fullName : "Staff",
    body: ContextRedactor.redactSensitivePatterns(m.body),
    sentAt: m.sentAt ? new Date(m.sentAt).toISOString() : "unknown",
  }));

  return {
    clientName: conv.client?.fullName || "Client",
    messages,
  };
}

export async function assembleReplyDraftContext(
  dbInstance: any,
  studioId: string,
  conversationId: string,
  tone?: "professional" | "empathetic" | "concise"
): Promise<ReplyDraftPromptInput> {
  const convContext = await assembleConversationContext(dbInstance, studioId, conversationId);
  const conv = await dbInstance.query.conversations.findFirst({
    where: and(eq(conversations.id, conversationId), eq(conversations.studioId, studioId)),
  });

  let relevantContext: ReplyDraftPromptInput["relevantContext"] = undefined;
  if (conv?.clientId) {
    const nextAppt = await dbInstance.query.appointments.findFirst({
      where: and(
        eq(appointments.clientId, conv.clientId),
        eq(appointments.studioId, studioId)
      ),
      orderBy: [desc(appointments.startAt)],
    });

    relevantContext = {
      nextAppointment: nextAppt?.startAt ? new Date(nextAppt.startAt).toLocaleString() : undefined,
      serviceName: nextAppt?.serviceSnapshot?.name,
    };
  }

  return {
    clientName: convContext.clientName,
    tone,
    recentMessages: convContext.messages.slice(-10),
    relevantContext,
  };
}

export async function assembleNextActionContext(
  dbInstance: any,
  studioId: string,
  clientId: string,
  cycleId?: string | null
): Promise<NextActionPromptInput> {
  const client = await dbInstance.query.clients.findFirst({
    where: and(eq(clients.id, clientId), eq(clients.studioId, studioId)),
  });

  if (!client) {
    throw new Error(`Client ${clientId} not found in studio ${studioId}`);
  }

  let cycle: any = null;
  if (cycleId) {
    cycle = await dbInstance.query.treatmentCycles.findFirst({
      where: and(eq(treatmentCycles.id, cycleId), eq(treatmentCycles.studioId, studioId)),
    });
  } else {
    cycle = await dbInstance.query.treatmentCycles.findFirst({
      where: and(eq(treatmentCycles.clientId, clientId), eq(treatmentCycles.studioId, studioId)),
      orderBy: [desc(treatmentCycles.createdAt)],
    });
  }

  // Medical clearance status
  let medicalEligibility: NextActionPromptInput["medicalEligibility"] = "UNKNOWN";
  if (cycle?.id) {
    const clearance = await dbInstance.query.cycleMedicalClearances.findFirst({
      where: and(eq(cycleMedicalClearances.cycleId, cycle.id), eq(cycleMedicalClearances.studioId, studioId)),
      orderBy: [desc(cycleMedicalClearances.createdAt)],
    });
    if (clearance) {
      medicalEligibility = clearance.status === "CLEARED" ? "ELIGIBLE" : clearance.status === "REVIEW_REQUIRED" ? "REVIEW_REQUIRED" : "INELIGIBLE";
    }
  }

  // Consent status
  let consentStatus: NextActionPromptInput["consentStatus"] = "PENDING";
  if (cycle?.id) {
    const consent = await dbInstance.query.cycleConsents.findFirst({
      where: and(eq(cycleConsents.cycleId, cycle.id), eq(cycleConsents.studioId, studioId)),
      orderBy: [desc(cycleConsents.createdAt)],
    });
    if (consent) {
      consentStatus = consent.status === "COMPLETED" ? "SIGNED" : "PENDING";
    }
  }

  // Upcoming appointment
  const nextAppt = await dbInstance.query.appointments.findFirst({
    where: and(
      eq(appointments.clientId, clientId),
      eq(appointments.studioId, studioId)
    ),
    orderBy: [desc(appointments.startAt)],
  });

  return {
    clientName: client.fullName || client.firstName || "Client",
    stage: cycle?.stage,
    medicalEligibility,
    consentStatus,
    hasUpcomingAppointment: Boolean(nextAppt && nextAppt.status !== "cancelled"),
    upcomingAppointmentDate: nextAppt?.startAt ? new Date(nextAppt.startAt).toLocaleString() : undefined,
    needsAttentionReasons: client.clientStatus === "requires_attention" ? ["Client requires attention"] : [],
    unreadInboundMessagesCount: 0,
    balanceCents: 0,
  };
}

/**
 * Assembles persistent context for the Italian AI Receptionist (Phase A & B).
 * Combines chronological conversation messages, bounded window memory,
 * verified CRM client facts (cycles, appointments, sanitized medical alerts),
 * and relevant approved studio knowledge snippets.
 */
export async function assembleReceptionistContext(
  dbInstance: any,
  studioId: string,
  conversationId: string,
  options?: { maxRecentMessages?: number }
): Promise<ReceptionistReplyPromptInput> {
  // 1. Fetch conversation with strict studio isolation
  const conv = await dbInstance.query.conversations.findFirst({
    where: and(eq(conversations.id, conversationId), eq(conversations.studioId, studioId)),
    with: {
      client: true,
    },
  });

  if (!conv) {
    throw new Error(`Conversation ${conversationId} not found in studio ${studioId}`);
  }

  const client = conv.client;
  if (!client || client.studioId !== studioId || client.id !== conv.clientId || client.deletedAt) {
    throw new Error(`Client associated with conversation ${conversationId} not found in studio ${studioId}`);
  }

  // 2. Fetch studio details
  const studio = await dbInstance.query.studios.findFirst({
    where: eq(studios.id, studioId),
  });
  const studioName = studio?.name || "Alty – The Art of the Skin";

  // 3. Fetch studio AI settings
  const aiSettings = await getStudioAiSettings(studioId, dbInstance);

  // 4. Fetch all messages in strict chronological order
  const maxRecent = options?.maxRecentMessages || 12;
  const allMsgs = await dbInstance.query.conversationMessages.findMany({
    where: and(
      eq(conversationMessages.conversationId, conversationId),
      eq(conversationMessages.studioId, studioId),
      eq(conversationMessages.clientId, client.id)
    ),
    orderBy: [asc(conversationMessages.sentAt)],
  });
  const rawMsgs = allMsgs.filter((message: any) =>
    message.direction === "INBOUND" || message.channel === "MANUAL" ||
    message.providerMetadata?.sentViaApi === true || Boolean(message.providerMessageId)
  );

  // Extract channel from the most recent message or fallback to WhatsApp
  const lastMsg = rawMsgs[rawMsgs.length - 1];
  const activeChannel = (lastMsg?.channel || "WHATSAPP") as
    | "WHATSAPP"
    | "INSTAGRAM"
    | "MANUAL"
    | "SMS"
    | "EMAIL";

  // 5. Memory & Bounded Window:
  // If there are more messages than maxRecent, find or compute summary
  let conversationSummary: string | undefined = undefined;
  let recentSlice = rawMsgs;

  if (rawMsgs.length > maxRecent) {
    const earlierMsgs = rawMsgs.slice(0, rawMsgs.length - maxRecent);
    recentSlice = [...earlierMsgs.filter((m: any) => m.direction === "INBOUND").slice(0, 8), ...rawMsgs.slice(-maxRecent)];

    // Look for recent completed summary run
    const lastSummaryRun = await dbInstance.query.aiRuns.findFirst({
      where: and(
        eq(aiRuns.studioId, studioId),
        eq(aiRuns.feature, "conversation_summary"),
        eq(aiRuns.entityId, conversationId),
        eq(aiRuns.status, "completed")
      ),
      orderBy: [desc(aiRuns.createdAt)],
    });

    if (lastSummaryRun?.result && typeof lastSummaryRun.result === "object" && (lastSummaryRun.result as any).summary) {
      conversationSummary = (lastSummaryRun.result as any).summary;
    }
  }


  // Ongoing check: True if there is more than 1 message or at least 1 outbound message already sent
  const hasOutbound = rawMsgs.some((m: any) => m.direction === "OUTBOUND");
  const isOngoingConversation = rawMsgs.length > 1 || hasOutbound;

  // 6. Verified CRM facts (Active Treatment Cycles, Appointments, Medical Profile)
  const activeCycle = await dbInstance.query.treatmentCycles.findFirst({
    where: and(eq(treatmentCycles.clientId, client.id), eq(treatmentCycles.studioId, studioId)),
    orderBy: [desc(treatmentCycles.createdAt)],
  });

  const nextAppt = await dbInstance.query.appointments.findFirst({
    where: and(
      eq(appointments.clientId, client.id),
      eq(appointments.studioId, studioId)
    ),
    orderBy: [desc(appointments.startAt)],
  });

  // Sanitized medical alerts
  const medProfile = await dbInstance.query.clientMedicalProfiles.findFirst({
    where: eq(clientMedicalProfiles.clientId, client.id),
  });
  const medicalAlerts = ContextRedactor.sanitizeMedicalProfile(medProfile);

  // Client memory highlights
  const clientMemoryHighlights: string[] = [];
  if (client.interest) clientMemoryHighlights.push(`Interesse principale: ${client.interest}`);
  if (client.treatmentZone) clientMemoryHighlights.push(`Zona di trattamento: ${client.treatmentZone}`);
  if (client.interestedZones && client.interestedZones.length > 0) {
    clientMemoryHighlights.push(`Zone di interesse: ${client.interestedZones.join(", ")}`);
  }
  if (client.reportedPreviousPmu) {
    clientMemoryHighlights.push("Ha riferito precedente trucco permanente eseguito altrove (valutare eventuale cover-up o rimozione).");
  }
  if (client.tags) clientMemoryHighlights.push(`Tag cliente: ${client.tags}`);

  // 7. Dynamic knowledge base snippet retrieval
  // Build search query from latest inbound message + client interest
  const latestInbound = [...rawMsgs].reverse().find((m: any) => m.direction === "INBOUND");
  const searchTerms = [
    latestInbound?.body || "",
    client.interest || "",
    client.treatmentZone || "",
    activeCycle?.zoneCode || "",
  ]
    .filter(Boolean)
    .join(" ");

  const knowledgeBaseSnippets = await findRelevantKnowledge(
    studioId,
    searchTerms || "pmu trattamenti prezzi aftercare",
    5,
    dbInstance
  );

  return assembleReceptionistPromptInput({
    studioName,
    clientName: client.fullName || client.firstName || "Cliente",
    inboundSenderName: client.fullName || "Cliente",
    channel: activeChannel,
    isOngoingConversation,
    conversationSummary,
    messages: recentSlice,
    knowledgeBaseSnippets: knowledgeBaseSnippets.map((kb) => ({
      category: kb.category,
      title: kb.title,
      contentIt: kb.contentIt,
    })),
    customerContext: {
      clientStatus: client.clientStatus,
      cycleStage: activeCycle?.stage,
      serviceName: activeCycle?.zoneCode || nextAppt?.serviceSnapshot?.name || client.interest || undefined,
      lastVisitDate: client.lastVisitDate ? new Date(client.lastVisitDate).toISOString().split("T")[0] : undefined,
      upcomingAppointment:
        nextAppt && nextAppt.status !== "cancelled" && nextAppt.startAt
          ? `${new Date(nextAppt.startAt).toLocaleString()} (${nextAppt.serviceSnapshot?.name || "Trattamento"})`
          : undefined,
      hasActiveCycle: Boolean(activeCycle),
      medicalAlerts,
      clientMemoryHighlights,
    },
    allowedQuoteServices: (aiSettings.allowedQuoteServices as string[]) || [],
  });
}
