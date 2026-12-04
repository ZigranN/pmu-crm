import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { studioKnowledgeBase } from "@/db/schema";
import type { PmuKnowledgeCategory } from "./knowledge-base";
import { ContextRedactor } from "../domain/context-assembler";

export interface KnowledgeCandidate {
  id: string;
  category: PmuKnowledgeCategory;
  title: string;
  contentIt: string;
  keywords: string[];
  provenance: {
    source: "chatgpt_export" | "curated_file" | "manual_admin";
    sourceConversationId?: string;
    sourceTitle?: string;
    importedAt: string;
  };
  isDuplicate?: boolean;
  duplicateReason?: string;
}

export interface KnowledgeImportPreview {
  totalAnalyzed: number;
  candidateItems: KnowledgeCandidate[];
  detectedCategories: Record<string, number>;
}

/**
 * Validates and normalizes category.
 */
function normalizeCategory(categoryStr: string): PmuKnowledgeCategory {
  const lower = (categoryStr || "").toLowerCase().trim();
  if (lower.includes("brow") || lower.includes("sopraccigli") || lower.includes("polvere")) return "brows";
  if (lower.includes("lip") || lower.includes("labbr") || lower.includes("aquarelle")) return "lips";
  if (lower.includes("eye") || lower.includes("infracigli") || lower.includes("occhi")) return "eyeliner";
  if (lower.includes("touch") || lower.includes("ritocc") || lower.includes("seconda seduta")) return "touch_up";
  if (lower.includes("remov") || lower.includes("rimozion") || lower.includes("laser") || lower.includes("remover")) return "removal";
  if (lower.includes("pric") || lower.includes("prezz") || lower.includes("cost") || lower.includes("acconto")) return "pricing";
  if (lower.includes("aftercare") || lower.includes("cura") || lower.includes("post") || lower.includes("guarigione")) return "aftercare";
  if (lower.includes("consult") || lower.includes("consulenz") || lower.includes("morfologic") || lower.includes("progetto")) return "consultation";
  if (lower.includes("polic") || lower.includes("regol") || lower.includes("disdett") || lower.includes("cancellazion")) return "policies";
  return "consultation";
}

/**
 * Extracts searchable keywords from title and content.
 */
function extractKeywords(title: string, content: string): string[] {
  const combined = `${title} ${content}`.toLowerCase();
  const tokens = combined
    .replace(/[.,/#!$%^&*;:{}=\-_`~()?"'«»]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !/^(che|non|per|con|del|della|degli|alle|allo|delle|sono|come|dove|quando|questo|questa)$/i.test(t));

  return Array.from(new Set(tokens)).slice(0, 15);
}

/**
 * Parses user-authorized ChatGPT data export files (conversations.json) or curated PMU Q&A JSON.
 *
 * NOTE: The OpenAI API is a stateless developer API without access to private ChatGPT account
 * web history. Therefore, knowledge must be imported via exported data files and vetted by an admin.
 */
export function parseChatGPTExport(
  rawInput: string | unknown
): KnowledgeImportPreview {
  let parsed: any;
  if (typeof rawInput === "string") {
    try {
      parsed = JSON.parse(rawInput);
    } catch {
      throw new Error("Invalid JSON format in knowledge import file.");
    }
  } else {
    parsed = rawInput;
  }

  const candidateItems: KnowledgeCandidate[] = [];
  const detectedCategories: Record<string, number> = {};

  // Case 1: Standard ChatGPT Export (array of conversation objects)
  if (Array.isArray(parsed)) {
    for (const conv of parsed) {
      const convTitle = conv.title || "Conversazione PMU";
      let extractedText = "";

      // Standard ChatGPT export schema: mapping -> message -> content -> parts
      if (conv.mapping && typeof conv.mapping === "object") {
        for (const nodeId of Object.keys(conv.mapping)) {
          const node = conv.mapping[nodeId];
          const msg = node?.message;
          if (msg && msg.author?.role === "assistant" && msg.content?.parts) {
            const partsText = msg.content.parts.filter((p: any) => typeof p === "string").join("\n");
            if (partsText.trim().length > 20) {
              extractedText += `${partsText}\n\n`;
            }
          }
        }
      } else if (conv.messages && Array.isArray(conv.messages)) {
        // Alternative structured Q&A export
        for (const msg of conv.messages) {
          if (msg.role === "assistant" || msg.contentIt || msg.answer) {
            extractedText += `${msg.contentIt || msg.answer || msg.content || ""}\n\n`;
          }
        }
      } else if (conv.contentIt || conv.content) {
        // Direct knowledge item array format
        extractedText = conv.contentIt || conv.content;
      }

      if (!extractedText.trim()) continue;

      // Filter: only include PMU-relevant knowledge, discard irrelevant chatter or personal notes
      const pmuKeywords = [
        "sopracciglia",
        "brows",
        "labbra",
        "lips",
        "eyeliner",
        "infracigliare",
        "trucco permanente",
        "pmu",
        "micropigmentazione",
        "aftercare",
        "ritocco",
        "acconto",
        "guarigione",
        "pigmenti",
        "consulenza",
        "cura",
        "rimozione",
      ];

      const isPmuRelevant = pmuKeywords.some(
        (kw) =>
          convTitle.toLowerCase().includes(kw) ||
          extractedText.toLowerCase().includes(kw)
      );

      if (!isPmuRelevant) continue;

      const category = normalizeCategory(conv.category || convTitle);
      const cleanContent = ContextRedactor.redactSensitivePatterns(extractedText.trim());

      const candidate: KnowledgeCandidate = {
        id: `cand-${Math.random().toString(36).substring(2, 9)}`,
        category,
        title: convTitle.slice(0, 100),
        contentIt: cleanContent,
        keywords: conv.keywords || extractKeywords(convTitle, cleanContent),
        provenance: {
          source: "chatgpt_export",
          sourceConversationId: conv.id || conv.conversation_id,
          sourceTitle: convTitle,
          importedAt: new Date().toISOString(),
        },
      };

      candidateItems.push(candidate);
      detectedCategories[category] = (detectedCategories[category] || 0) + 1;
    }
  } else if (parsed && typeof parsed === "object" && parsed.items && Array.isArray(parsed.items)) {
    // Case 2: Curated knowledge batch export { items: [...] }
    for (const item of parsed.items) {
      const category = normalizeCategory(item.category || item.title || "general");
      const title = item.title || "PMU Knowledge Item";
      const cleanContent = ContextRedactor.redactSensitivePatterns((item.contentIt || item.content || "").trim());

      if (cleanContent.length > 10) {
        candidateItems.push({
          id: `cand-${Math.random().toString(36).substring(2, 9)}`,
          category,
          title: title.slice(0, 100),
          contentIt: cleanContent,
          keywords: item.keywords || extractKeywords(title, cleanContent),
          provenance: {
            source: "curated_file",
            sourceTitle: title,
            importedAt: new Date().toISOString(),
          },
        });
        detectedCategories[category] = (detectedCategories[category] || 0) + 1;
      }
    }
  }

  return {
    totalAnalyzed: Array.isArray(parsed) ? parsed.length : (parsed?.items?.length || 1),
    candidateItems,
    detectedCategories,
  };
}

/**
 * Previews knowledge candidates against the target Studio database to detect existing duplicates.
 */
export async function previewKnowledgeImport(
  studioId: string,
  candidates: KnowledgeCandidate[],
  database: typeof db = db
): Promise<KnowledgeCandidate[]> {
  const existingEntries = await database
    .select({
      id: studioKnowledgeBase.id,
      title: studioKnowledgeBase.title,
      category: studioKnowledgeBase.category,
      contentIt: studioKnowledgeBase.contentIt,
    })
    .from(studioKnowledgeBase)
    .where(eq(studioKnowledgeBase.studioId, studioId));

  return candidates.map((cand) => {
    // Check for exact title match
    const exactTitleMatch = existingEntries.find(
      (e) => e.title.toLowerCase().trim() === cand.title.toLowerCase().trim()
    );

    if (exactTitleMatch) {
      return {
        ...cand,
        isDuplicate: true,
        duplicateReason: `Titolo già esistente nella categoria ${exactTitleMatch.category}: "${exactTitleMatch.title}"`,
      };
    }

    // Check for high content overlap
    const contentMatch = existingEntries.find((e) => {
      const candSnippet = cand.contentIt.slice(0, 80).toLowerCase();
      return e.contentIt.toLowerCase().includes(candSnippet);
    });

    if (contentMatch) {
      return {
        ...cand,
        isDuplicate: true,
        duplicateReason: `Contenuto molto simile alla voce esistente "${contentMatch.title}"`,
      };
    }

    return {
      ...cand,
      isDuplicate: false,
    };
  });
}

/**
 * Commits approved knowledge candidates into the studio knowledge base.
 * Enforces studio isolation and version initialization.
 */
export async function commitApprovedKnowledgeItems(
  studioId: string,
  approvedItems: Array<{
    category: PmuKnowledgeCategory;
    title: string;
    contentIt: string;
    keywords?: string[];
  }>,
  database: typeof db = db
): Promise<number> {
  if (approvedItems.length === 0) return 0;

  const values = approvedItems.map((item) => ({
    studioId,
    category: item.category,
    title: item.title.trim(),
    contentIt: item.contentIt.trim(),
    keywords: item.keywords || extractKeywords(item.title, item.contentIt),
    isApproved: true,
    version: 1,
  }));

  const inserted = await database
    .insert(studioKnowledgeBase)
    .values(values)
    .returning({ id: studioKnowledgeBase.id });

  return inserted.length;
}
