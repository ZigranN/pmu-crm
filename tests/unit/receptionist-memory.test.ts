import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import { createTestDatabase } from "../support/database";
import * as s from "@/db/schema";
import { createMemory, getMemoryProvenance, invalidateMemory, listMemories, updateMemory } from "@/features/ai/server/memory-repository";

describe("receptionist memory storage (database)", () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let db: any;
  const studioId = randomUUID(), otherStudio = randomUUID(), clientId = randomUUID(), otherClient = randomUUID(), conversationId = randomUUID(), messageId = randomUUID();
  const context = { studioId, userId: randomUUID() };
  const input = { memoryType: "interest" as const, memoryKey: "zone", value: { text: "brows" }, source: "customer" as const, status: "unverified" as const, sourceMessageIds: [messageId] };

  beforeAll(async () => {
    database = await createTestDatabase(); db = database.db;
    await db.insert(s.studios).values([{ id: studioId, name: "A", slug: `a-${studioId}` }, { id: otherStudio, name: "B", slug: `b-${otherStudio}` }]);
    await db.insert(s.user).values({ id: context.userId, name: "Owner", email: `${context.userId}@example.test`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() });
    const [role] = await db.select().from(s.roles).where(eq(s.roles.code, "OWNER"));
    await db.insert(s.studioMembers).values({ studioId, userId: context.userId, roleId: role.id, isActive: true });
    await db.insert(s.clients).values([{ id: clientId, studioId, firstName: "A", fullName: "A", phone: "123", clientStatus: "new_lead" }, { id: otherClient, studioId: otherStudio, firstName: "B", fullName: "B", phone: "456", clientStatus: "new_lead" }]);
    await db.insert(s.conversations).values({ id: conversationId, studioId, clientId });
    await db.insert(s.conversationMessages).values({ id: messageId, studioId, clientId, conversationId, direction: "INBOUND", channel: "MANUAL", body: "Brows" });
  });
  afterAll(async () => { await database?.close(); });

  it("enforces isolation, uniqueness, revision, provenance, expiry and invalidation", async () => {
    const memory = await createMemory(db, context, clientId, input);
    expect((await listMemories(db, context, clientId))[0].value).toEqual({ text: "brows" });
    expect(await getMemoryProvenance(db, context, clientId, memory.id)).toEqual([{ messageId }]);
    await expect(createMemory(db, context, clientId, input)).rejects.toThrow();
    await expect(createMemory(db, context, otherClient, input)).rejects.toThrow();
    await expect(listMemories(db, { ...context, studioId: otherStudio }, otherClient)).rejects.toThrow();
    await expect(listMemories(db, { ...context, userId: randomUUID() }, clientId)).rejects.toThrow();
    const updated = await updateMemory(db, context, clientId, memory.id, 1, { ...input, value: { text: "lips" } });
    expect(updated.version).toBe(2);
    await expect(updateMemory(db, context, clientId, memory.id, 1, input)).rejects.toThrow();
    const competing = await Promise.allSettled([
      updateMemory(db, context, clientId, memory.id, 2, input),
      updateMemory(db, context, clientId, memory.id, 2, input),
    ]);
    expect(competing.filter(result => result.status === "fulfilled")).toHaveLength(1);
    await invalidateMemory(db, context, clientId, memory.id, 3);
    await createMemory(db, context, clientId, { ...input, expiresAt: new Date(0) });
    expect(await listMemories(db, context, clientId, true)).toEqual([]);
    expect(await listMemories(db, context, clientId)).toHaveLength(2);
    await db.update(s.clients).set({ deletedAt: new Date() }).where(eq(s.clients.id, clientId));
    await expect(listMemories(db, context, clientId)).rejects.toThrow();
  });
  it("enforces foreign keys and structured values at database level", async () => {
    const base = { studioId, clientId, memoryType: "fact", memoryKey: "x", value: { text: "ok" }, source: "staff", status: "unverified" };
    const localClient = randomUUID(), localConversation = randomUUID();
    await db.insert(s.clients).values({ id: localClient, studioId, firstName: "C", fullName: "C", phone: "789", clientStatus: "new_lead" });
    await db.insert(s.conversations).values({ id: localConversation, studioId, clientId: localClient });
    await expect(db.insert(s.receptionistMemories).values({ ...base, clientId: otherClient })).rejects.toThrow();
    await expect(db.insert(s.receptionistMemories).values({ ...base, conversationId: randomUUID() })).rejects.toThrow();
    await expect(db.insert(s.receptionistMemories).values({ ...base, conversationId: localConversation })).rejects.toThrow();
    await expect(db.insert(s.receptionistMemories).values({ ...base, value: {} })).rejects.toThrow();
    const [localMemory] = await db.insert(s.receptionistMemories).values({ ...base, clientId: localClient }).returning();
    await expect(db.insert(s.receptionistMemorySources).values({ memoryId: localMemory.id, studioId, clientId: localClient, messageId })).rejects.toThrow();
  });
});

it("persists memory across a file-backed PGlite close and reopen", async () => {
  const dir = await mkdtemp(join(process.cwd(), ".memory-test-"));
  let engine: PGlite | undefined;
  try {
    engine = new PGlite(dir);
    await migrate(drizzle(engine), { migrationsFolder: "drizzle" });
    const studio = randomUUID(), client = randomUUID(), memory = randomUUID();
    await engine.query("insert into studios (id, name, slug) values ($1, 'synthetic', $2)", [studio, studio]);
    await engine.query("insert into clients (id, studio_id, first_name, full_name, phone, client_status) values ($1, $2, 'A', 'A', '123', 'new_lead')", [client, studio]);
    await engine.query("insert into receptionist_memories (id, studio_id, client_id, memory_type, memory_key, value, source) values ($1, $2, $3, 'interest', 'zone', '{\"text\":\"brows\"}', 'customer')", [memory, studio, client]);
    await engine.close();
    engine = new PGlite(dir);
    const result = await engine.query<{ value: { text: string } }>("select value from receptionist_memories where id = $1", [memory]);
    expect(result.rows[0].value).toEqual({ text: "brows" });
  } finally {
    await engine?.close();
    await rm(dir, { recursive: true, force: true });
  }
});