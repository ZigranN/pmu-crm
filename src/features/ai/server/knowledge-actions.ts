"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { requireBrowserStudioPermission } from "@/server/auth/context";
import { PERMISSIONS } from "@/lib/permissions";
import {
  parseChatGPTExport,
  previewKnowledgeImport,
  commitApprovedKnowledgeItems,
} from "./knowledge-import";
import {
  upsertKnowledgeEntry,
  deleteKnowledgeEntry,
} from "./knowledge-base";
import { z } from "zod";

const CommitApprovedItemsSchema = z.object({
  items: z.array(
    z.object({
      category: z.enum([
        "brows",
        "lips",
        "eyeliner",
        "touch_up",
        "removal",
        "pricing",
        "aftercare",
        "consultation",
        "policies",
      ]),
      title: z.string().min(1),
      contentIt: z.string().min(1),
      keywords: z.array(z.string()).optional(),
    })
  ),
});

const UpsertKnowledgeItemSchema = z.object({
  id: z.string().uuid().optional(),
  category: z.enum([
    "brows",
    "lips",
    "eyeliner",
    "touch_up",
    "removal",
    "pricing",
    "aftercare",
    "consultation",
    "policies",
  ]),
  title: z.string().min(1),
  contentIt: z.string().min(1),
  keywords: z.array(z.string()).optional(),
  isApproved: z.boolean().optional(),
});

/**
 * Server action to parse and preview candidate knowledge items from uploaded ChatGPT export JSON.
 */
export async function previewKnowledgeImportAction(rawJsonText: string) {
  const context = await requireBrowserStudioPermission(PERMISSIONS.AI_USE);

  const parsed = parseChatGPTExport(rawJsonText);
  const preview = await previewKnowledgeImport(context.studioId, parsed.candidateItems, db);

  return {
    totalAnalyzed: parsed.totalAnalyzed,
    detectedCategories: parsed.detectedCategories,
    candidateItems: preview,
  };
}

/**
 * Server action to commit approved knowledge items into the studio knowledge base.
 */
export async function commitApprovedKnowledgeImportAction(input: z.infer<typeof CommitApprovedItemsSchema>) {
  const context = await requireBrowserStudioPermission(PERMISSIONS.AI_USE);
  const validated = CommitApprovedItemsSchema.parse(input);

  const count = await commitApprovedKnowledgeItems(
    context.studioId,
    validated.items,
    db
  );

  revalidatePath("/settings");
  return { committedCount: count };
}

/**
 * Server action to manually create or update a knowledge base entry.
 */
export async function upsertKnowledgeBaseItemAction(input: z.infer<typeof UpsertKnowledgeItemSchema>) {
  const context = await requireBrowserStudioPermission(PERMISSIONS.AI_USE);
  const validated = UpsertKnowledgeItemSchema.parse(input);

  const result = await upsertKnowledgeEntry(context.studioId, validated, db);
  revalidatePath("/settings");
  return result;
}

/**
 * Server action to delete a knowledge base entry.
 */
export async function deleteKnowledgeBaseItemAction(id: string) {
  const context = await requireBrowserStudioPermission(PERMISSIONS.AI_USE);

  const success = await deleteKnowledgeEntry(context.studioId, id, db);
  revalidatePath("/settings");
  return { success };
}
