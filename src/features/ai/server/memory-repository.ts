import "server-only";
import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { receptionistMemories as memories, receptionistMemorySources as sources } from "@/db/schema";
import { lockClient, type Transaction } from "@/server/commands/ownership";
import { hasPermission } from "@/lib/permissions";

const memoryInput = z.object({
  conversationId: z.string().uuid().nullable().default(null),
  memoryType: z.enum(["preference", "interest", "question", "fact", "request", "continuity", "correction", "staff_context"]),
  memoryKey: z.string().trim().min(1).max(100),
  value: z.object({ text: z.string().trim().min(1).max(2000) }).strict(),
  source: z.enum(["customer", "staff", "inference"]),
  status: z.enum(["verified", "unverified"]),
  confidence: z.number().int().min(0).max(100).nullable().default(null),
  expiresAt: z.date().nullable().default(null),
  sourceMessageIds: z.array(z.string().uuid()).max(50).default([]),
}).strict().refine(v => v.status !== "verified" || v.source !== "inference");

type Context = { studioId: string; userId: string };
type Database = typeof db;
type Input = z.input<typeof memoryInput>;

// Context must originate from server authentication, never from request data.
async function authorize(tx: Transaction, context: Context, clientId: string) {
  await lockClient(tx, clientId, context.studioId, context.userId, false, "CLIENT_READ");
  if (!await hasPermission(tx, context.userId, context.studioId, "AI_USE")) throw new Error("Permission denied");
}

const scoped = (context: Context, clientId: string) => and(eq(memories.studioId, context.studioId), eq(memories.clientId, clientId));

export async function createMemory(database: Database, context: Context, clientId: string, input: Input) {
  const data = memoryInput.parse(input);
  return database.transaction(async tx => {
    await authorize(tx, context, clientId);
    const [memory] = await tx.insert(memories).values({
      studioId: context.studioId, clientId, conversationId: data.conversationId,
      memoryType: data.memoryType, memoryKey: data.memoryKey, value: data.value,
      source: data.source, status: data.status, confidence: data.confidence,
      expiresAt: data.expiresAt, verifiedAt: data.status === "verified" ? new Date() : null,
    }).returning();
    if (data.sourceMessageIds.length) await tx.insert(sources).values(data.sourceMessageIds.map(messageId => ({
      memoryId: memory.id, studioId: context.studioId, clientId, messageId,
    })));
    return memory;
  });
}

export async function listMemories(database: Database, context: Context, clientId: string, activeOnly = false) {
  return database.transaction(async tx => {
    await authorize(tx, context, clientId);
    return tx.select().from(memories).where(and(scoped(context, clientId), activeOnly ? isNull(memories.invalidatedAt) : undefined,
      activeOnly ? or(isNull(memories.expiresAt), gt(memories.expiresAt, new Date())) : undefined));
  });
}

export async function getMemoryProvenance(database: Database, context: Context, clientId: string, memoryId: string) {
  z.string().uuid().parse(memoryId);
  return database.transaction(async tx => {
    await authorize(tx, context, clientId);
    return tx.select({ messageId: sources.messageId }).from(sources).where(and(eq(sources.studioId, context.studioId), eq(sources.clientId, clientId), eq(sources.memoryId, memoryId)));
  });
}

export async function updateMemory(database: Database, context: Context, clientId: string, memoryId: string, expectedVersion: number, input: Input) {
  const data = memoryInput.parse(input);
  z.string().uuid().parse(memoryId);
  z.number().int().positive().parse(expectedVersion);
  return database.transaction(async tx => {
    await authorize(tx, context, clientId);
    const [updated] = await tx.update(memories).set({
      conversationId: data.conversationId, memoryType: data.memoryType, memoryKey: data.memoryKey,
      value: data.value, source: data.source, status: data.status, confidence: data.confidence,
      expiresAt: data.expiresAt, verifiedAt: data.status === "verified" ? new Date() : null,
      updatedAt: new Date(), version: sql`${memories.version} + 1`,
    }).where(and(scoped(context, clientId), eq(memories.id, memoryId), eq(memories.version, expectedVersion), isNull(memories.invalidatedAt))).returning();
    if (!updated) throw new Error("Memory not found or version conflict");
    await tx.delete(sources).where(and(eq(sources.memoryId, memoryId), eq(sources.studioId, context.studioId), eq(sources.clientId, clientId)));
    if (data.sourceMessageIds.length) await tx.insert(sources).values(data.sourceMessageIds.map(messageId => ({ memoryId, studioId: context.studioId, clientId, messageId })));
    return updated;
  });
}

export async function invalidateMemory(database: Database, context: Context, clientId: string, memoryId: string, expectedVersion: number) {
  z.string().uuid().parse(memoryId);
  z.number().int().positive().parse(expectedVersion);
  return database.transaction(async tx => {
    await authorize(tx, context, clientId);
    const [updated] = await tx.update(memories).set({ invalidatedAt: new Date(), updatedAt: new Date(), version: sql`${memories.version} + 1` })
      .where(and(scoped(context, clientId), eq(memories.id, memoryId), eq(memories.version, expectedVersion), isNull(memories.invalidatedAt))).returning();
    if (!updated) throw new Error("Memory not found or version conflict");
    return updated;
  });
}