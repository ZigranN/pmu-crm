import assert from "node:assert/strict";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";

// Only a privately initialized local cluster; never accept a database URL.
const root = path.resolve(".j001-pg");
const folder = path.resolve("drizzle");

test("disposable PostgreSQL fresh and 0042 upgrade", async (t) => {
  const connect = (database) => postgres({ host: path.join(root, "socket"), port: 55439, database, max: 1 });
  const fresh = connect("j001_fresh"), upgrade = connect("j001_upgrade");
  t.after(async () => { await fresh.end(); await upgrade.end(); });
  const legacy = path.join(root, "legacy");
  await mkdir(path.join(legacy, "meta"), { recursive: true });
  const journal = JSON.parse(await readFile(path.join(folder, "meta/_journal.json"), "utf8"));
  const entries = journal.entries.filter((entry) => entry.idx <= 42);
  await writeFile(path.join(legacy, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
  for (const entry of entries) await copyFile(path.join(folder, `${entry.tag}.sql`), path.join(legacy, `${entry.tag}.sql`));
  await migrate(drizzle(fresh), { migrationsFolder: folder });
  await migrate(drizzle(upgrade), { migrationsFolder: legacy });
  const [studio] = await upgrade`insert into studios (name,slug) values ('Test','j001') returning id`;
  const [client] = await upgrade`insert into clients (studio_id,first_name,full_name,phone,client_status) values (${studio.id},'Test','Test','123','new_lead') returning *`;
  const [payment] = await upgrade`insert into payments (studio_id,client_id,total_amount_cents,balance_amount_cents) values (${studio.id},${client.id},100,100) returning *`;
  await migrate(drizzle(upgrade), { migrationsFolder: folder });
  await migrate(drizzle(upgrade), { migrationsFolder: folder });
  assert.deepEqual(Array.from(await upgrade`select * from clients where id = ${client.id}`), [client]);
  assert.deepEqual(Array.from(await upgrade`select * from payments where id = ${payment.id}`), [payment]);
  const history = await upgrade`select hash from drizzle.__drizzle_migrations order by created_at`;
  assert.deepEqual(history.map((row) => row.hash), readMigrationFiles({ migrationsFolder: folder }).map((m) => m.hash));
  assert.equal((await fresh`select count(*)::int as count from drizzle.__drizzle_migrations`)[0].count, journal.entries.length);
  const insert = () => upgrade`insert into receptionist_memories (studio_id,client_id,memory_type,memory_key,value,source) values (${studio.id},${client.id},'interest','zone','{"text":"brows"}','customer')`;
  await insert();
  await assert.rejects(insert());
  await assert.rejects(upgrade`insert into receptionist_memories (studio_id,client_id,memory_type,memory_key,value,source) values (${studio.id},gen_random_uuid(),'interest','x','{"text":"x"}','customer')`);
  await assert.rejects(upgrade.begin(async (tx) => {
    await tx`insert into receptionist_memories (studio_id,client_id,memory_type,memory_key,value,source) values (${studio.id},${client.id},'interest','rolled-back','{"text":"x"}','customer')`;
    throw new Error("rollback");
  }));
  assert.equal((await upgrade`select count(*)::int as count from receptionist_memories where memory_key = 'rolled-back'`)[0].count, 0);
});