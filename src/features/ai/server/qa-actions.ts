"use server";

import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { roles, studioMembers } from "@/db/schema";
import { PERMISSIONS } from "@/lib/permissions";
import { requireBrowserStudioPermission } from "@/server/auth/context";
import { assertQaEnabled, clearQaPreview, readQaPreview, updateQaTakeover, writeQaMessage } from "./qa-service";

async function requireQaScope() {
  assertQaEnabled(process.env);
  const context = await requireBrowserStudioPermission(PERMISSIONS.AI_USE);
  const [membership] = await db.select({ role: roles.code }).from(studioMembers).innerJoin(roles, eq(studioMembers.roleId, roles.id)).where(and(eq(studioMembers.id, context.membershipId), eq(studioMembers.studioId, context.studioId), eq(studioMembers.userId, context.userId), eq(studioMembers.isActive, true))).limit(1);
  if (!membership || (membership.role !== "OWNER" && membership.role !== "ADMIN")) throw new Error("QA access denied");
  return { studioId: context.studioId, userId: context.userId };
}

export async function getQaPreview() { return readQaPreview(await requireQaScope()); }
export async function sendQaMessage(text: string) { await writeQaMessage(await requireQaScope(), text); }
export async function resetQaPreview() { await clearQaPreview(await requireQaScope()); }
export async function setQaTakeover(enabled: boolean) { await updateQaTakeover(await requireQaScope(), enabled); }