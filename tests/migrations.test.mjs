import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";

const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));
const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));
// Verified against the read-only Neon migration journal on 2026-09-12.
// Preserve applied history; append future migrations instead of editing these.
const deployedHashes = [
  "2a69d9c73b08542f9314754839615f4f97d31c09a94688981bbcea8b5e238501",
  "561a13c58337d1e58fa50c65cd1d36af507213cf084e1e866dff14c1a4797f72",
  "375530a134520709f555bcc994706cb44cbffbfdc4d0480f18c137ef9f64ae8d",
  "0565454bb96666200a5161ae920cbb5f8cac1b46be028aba7983d4106f6713d3",
];
const clientFields = [
  "referred_by_name", "interest", "treatment_zone",
  "next_contact_at", "campaign_tag", "service_tag",
];

test("QA persistence enforces scope, ordering and cascading reset", async (t) => {
  const engine = new PGlite();
  t.after(() => engine.close());
  await migrate(drizzle(engine), { migrationsFolder });
  await engine.exec(`
    insert into studios (id, name, slug) values
      ('00000000-0000-0000-0000-000000000001', 'A', 'qa-a'),
      ('00000000-0000-0000-0000-000000000002', 'B', 'qa-b');
    insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") values
      ('qa-a', 'A', 'qa-a@example.com', true, now(), now()),
      ('qa-b', 'B', 'qa-b@example.com', true, now(), now());
    insert into qa_sessions (id, studio_id, owner_user_id, synthetic_profile, structured_memory) values
      ('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'qa-a', '{"name":"Synthetic"}', '{"intent":"brows"}');
  `);
  const insert = (studio, owner, sequence, role = "user") => engine.query(
    `insert into qa_messages (session_id, studio_id, owner_user_id, sequence, role, content)
     values ('00000000-0000-0000-0000-000000000003', $1, $2, $3, $4, 'test')`,
    [studio, owner, sequence, role],
  );
  const studio = "00000000-0000-0000-0000-000000000001";
  await insert(studio, "qa-a", 2, "assistant");
  await insert(studio, "qa-a", 1);
  await assert.rejects(insert("00000000-0000-0000-0000-000000000002", "qa-a", 3));
  await assert.rejects(insert(studio, "qa-b", 3));
  await assert.rejects(insert(studio, "qa-a", 1));
  await assert.rejects(insert(studio, "qa-a", 0));
  await assert.rejects(insert(studio, "qa-a", 3, "system"));
  await assert.rejects(engine.exec(`update qa_sessions set structured_memory = '[]'::jsonb`));
  assert.deepEqual((await engine.query("select sequence from qa_messages order by sequence")).rows.map((r) => r.sequence), [1, 2]);
  await engine.exec("delete from qa_sessions where owner_user_id = 'qa-a'");
  assert.equal((await engine.query("select * from qa_messages")).rows.length, 0);
});

test("migration history is readable and preserves deployed SQL hashes", () => {
  const migrations = readMigrationFiles({ migrationsFolder });
  assert.ok(migrations.length >= deployedHashes.length);
  assert.deepEqual(migrations.slice(0, deployedHashes.length).map((m) => m.hash), deployedHashes);
});

test("every journal entry has a linked snapshot and increasing timestamp", async () => {
  const journal = await readJson(path.join(migrationsFolder, "meta/_journal.json"));
  let previous;
  let previousTime = 0;
  const ids = new Set();
  for (const [index, entry] of journal.entries.entries()) {
    assert.equal(entry.idx, index);
    assert.ok(entry.when > previousTime);
    assert.match(entry.tag, new RegExp(`^${String(index).padStart(4, "0")}_`));
    assert.ok((await readFile(path.join(migrationsFolder, `${entry.tag}.sql`), "utf8")).trim());
    const snapshot = await readJson(path.join(
      migrationsFolder, "meta", `${String(index).padStart(4, "0")}_snapshot.json`,
    ));
    assert.equal(snapshot.dialect, "postgresql");
    assert.match(snapshot.id, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);
    assert.ok(!ids.has(snapshot.id));
    ids.add(snapshot.id);
    if (previous) assert.equal(snapshot.prevId, previous.id);
    previous = snapshot;
    previousTime = entry.when;
  }
});

test("0043 snapshot changes only memory tables and supporting indexes", async () => {
  const before = await readJson(path.join(migrationsFolder, "meta/0042_snapshot.json"));
  const after = await readJson(path.join(migrationsFolder, "meta/0043_snapshot.json"));
  assert.equal(after.prevId, before.id);
  for (const name of ["public.receptionist_memories", "public.receptionist_memory_sources"]) {
    assert.ok(after.tables[name]);
    delete after.tables[name];
  }
  for (const [table, index] of [["public.conversations", "conversations_memory_identity"], ["public.conversation_messages", "conversation_messages_memory_identity"]]) {
    assert.equal(after.tables[table].indexes[index].isUnique, true);
    delete after.tables[table].indexes[index];
  }
  after.id = before.id;
  after.prevId = before.prevId;
  assert.deepEqual(after, before);
});

test("0042 to 0043 preserves data and enforces scoped memory constraints", async (t) => {
  const engine = new PGlite();
  t.after(() => engine.close());
  const folder = await mkdtemp(path.join(process.cwd(), ".migration-0042-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await mkdir(path.join(folder, "meta"));
  const journal = await readJson(path.join(migrationsFolder, "meta/_journal.json"));
  const entries = journal.entries.filter((entry) => entry.idx <= 42);
  await writeFile(path.join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
  for (const entry of entries) await copyFile(path.join(migrationsFolder, `${entry.tag}.sql`), path.join(folder, `${entry.tag}.sql`));
  await migrate(drizzle(engine), { migrationsFolder: folder });
  await engine.exec(`
    insert into studios (id,name,slug) values ('00000000-0000-0000-0000-000000000001','A','upgrade-a'),('00000000-0000-0000-0000-000000000002','B','upgrade-b');
    insert into clients (id,studio_id,first_name,full_name,phone,client_status) values
      ('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000001','A','A','111','new_lead'),
      ('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000002','B','B','222','new_lead');
    insert into payments (studio_id,client_id,total_amount_cents,balance_amount_cents) values ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000011',100,100);
    insert into audit_logs (studio_id,action,entity_type,entity_id,metadata,contract_version) values ('00000000-0000-0000-0000-000000000001','legacy_custom_event','client','00000000-0000-0000-0000-000000000011','{"preserve":true}',0);
    insert into "user" (id,name,email,"emailVerified","createdAt","updatedAt") values ('migration-user','Test','migration-user@example.test',false,now(),now());
    insert into services (id,studio_id,name,category,procedure_type,price_cents,duration_minutes) values ('00000000-0000-0000-0000-000000000031','00000000-0000-0000-0000-000000000001','Test','brows','brows',100,60);
    insert into masters (id,studio_id,display_name) values ('00000000-0000-0000-0000-000000000032','00000000-0000-0000-0000-000000000001','Test');
    insert into appointments (studio_id,client_id,master_id,service_id,start_at,end_at,source,created_by_id,service_snapshot,client_snapshot,master_snapshot,price_snapshot_cents,duration_snapshot_minutes)
      values ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000032','00000000-0000-0000-0000-000000000031','2026-10-10 10:00','2026-10-10 11:00','other','migration-user','{}','{}','{}',100,60);
    insert into conversations (id,studio_id,client_id) values ('00000000-0000-0000-0000-000000000021','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000012');
  `);
  const tables = ["clients", "appointments", "payments", "audit_logs"];
  const before = await Promise.all(tables.map(async (table) => (await engine.query(`select * from ${table} order by id`)).rows));
  await migrate(drizzle(engine), { migrationsFolder });
  await migrate(drizzle(engine), { migrationsFolder });
  assert.deepEqual(await Promise.all(tables.map(async (table) => (await engine.query(`select * from ${table} order by id`)).rows)), before);
  const history = (await engine.query("select hash from drizzle.__drizzle_migrations order by created_at")).rows;
  assert.deepEqual(history.map((row) => row.hash), readMigrationFiles({ migrationsFolder }).map((migration) => migration.hash));
  const insert = (studio, client, conversation, key, value = '{"text":"brows"}') => engine.query(
    `insert into receptionist_memories (studio_id,client_id,conversation_id,memory_type,memory_key,value,source) values ($1,$2,$3,'interest',$4,$5::jsonb,'customer')`,
    [studio, client, conversation, key, value],
  );
  const a = "00000000-0000-0000-0000-000000000001", ca = "00000000-0000-0000-0000-000000000011";
  await insert(a, ca, null, "zone");
  await assert.rejects(insert(a, ca, null, "zone"));
  await assert.rejects(insert(a, "00000000-0000-0000-0000-000000000012", null, "cross"));
  await assert.rejects(insert(a, ca, "00000000-0000-0000-0000-000000000021", "cross"));
  await assert.rejects(insert(a, ca, null, "bad", "{}"));
  await engine.exec("begin");
  await insert(a, ca, null, "rollback");
  await engine.exec("rollback");
  assert.equal((await engine.query("select id from receptionist_memories where memory_key = 'rollback'")).rows.length, 0);
  assert.equal((await engine.query("select to_regclass('public.receptionist_memory_sources') as name")).rows[0].name, "receptionist_memory_sources");
});

test("recovered snapshot changes only the six missing client columns", async () => {
  const before = await readJson(path.join(migrationsFolder, "meta/0001_snapshot.json"));
  const after = await readJson(path.join(migrationsFolder, "meta/0002_snapshot.json"));
  const columns = after.tables["public.clients"].columns;
  for (const field of clientFields) {
    assert.equal(columns[field].notNull, false);
    assert.equal(columns[field].type, field === "next_contact_at" ? "timestamp" : "text");
    delete columns[field];
  }
  after.id = before.id;
  after.prevId = before.prevId;
  assert.deepEqual(after, before);
});

// Isolated PostgreSQL WASM engines: no application URL, sockets or shared DB.
test("fresh install, upgrade with data, and repeated migrate converge", async (t) => {
  function createDatabase() {
    const engine = new PGlite();
    t.after(() => engine.close());
    const query = async (parts, ...values) => {
      const text = parts.reduce((result, part, index) =>
        result + (index ? `$${index}` : "") + part, "");
      return (await engine.query(text, values)).rows;
    };
    return { engine, query };
  }
  async function catalog(sql) {
    return {
      columns: Array.from(await sql`
        select table_name, column_name, udt_name, is_nullable, column_default
        from information_schema.columns where table_schema = 'public'
        order by table_name, ordinal_position`),
      enums: Array.from(await sql`
        select t.typname, e.enumlabel, e.enumsortorder
        from pg_type t join pg_enum e on e.enumtypid = t.oid
        join pg_namespace n on t.typnamespace = n.oid
        where n.nspname = 'public' order by t.typname, e.enumsortorder`),
      constraints: Array.from(await sql`
        select c.relname as table_name, co.conname, co.contype,
          pg_get_constraintdef(co.oid) as definition
        from pg_constraint co join pg_class c on co.conrelid = c.oid
        join pg_namespace n on c.relnamespace = n.oid
        where n.nspname = 'public' order by 1, 2`),
      indexes: Array.from(await sql`
        select tablename, indexname, indexdef from pg_indexes
        where schemaname = 'public' order by 1, 2`),
    };
  }
  const freshDatabase = createDatabase();
  const fresh = freshDatabase.query;
  await migrate(drizzle(freshDatabase.engine), { migrationsFolder });
  const upgradedDatabase = createDatabase();
  const upgraded = upgradedDatabase.query;
  const legacyFolder = await mkdtemp(path.join(tmpdir(), "pmu-legacy-migrations-"));
  t.after(() => rm(legacyFolder, { recursive: true, force: true }));
  await mkdir(path.join(legacyFolder, "meta"));
  const journal = await readJson(path.join(migrationsFolder, "meta/_journal.json"));
  const legacy = { ...journal, entries: journal.entries.slice(0, 2) };
  await writeFile(path.join(legacyFolder, "meta/_journal.json"), JSON.stringify(legacy));
  for (const entry of legacy.entries) {
    await copyFile(path.join(migrationsFolder, `${entry.tag}.sql`),
      path.join(legacyFolder, `${entry.tag}.sql`));
  }
  await migrate(drizzle(upgradedDatabase.engine), { migrationsFolder: legacyFolder });
  const [studio] = await upgraded`
    insert into studios (name, slug) values ('Migration test', 'migration-test') returning id`;
  const [client] = await upgraded`
    insert into clients (studio_id, first_name, full_name, phone, client_status, notes)
    values (${studio.id}, 'Fixture', 'Fixture Client', '+39 (000) 000-0000', 'new_lead', 'Preserve me')
    returning *`;
  const [legacyMedical] = await upgraded`insert into client_medical_profiles (client_id, allergies) values (${client.id}, 'Preserved allergy') returning *`;
  const [role] = await upgraded`insert into roles (code, name) values ('TEST', 'Test') returning id`;
  const [permission] = await upgraded`insert into permissions (code, name) values ('TEST', 'Test') returning id`;
  const [originalGrant] = await upgraded`insert into role_permissions (role_id, permission_id, created_at)
    values (${role.id}, ${permission.id}, '2026-01-01') returning id`;
  await upgraded`insert into role_permissions (role_id, permission_id, created_at)
    values (${role.id}, ${permission.id}, '2026-01-02')`;
  await upgraded`insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
    values ('override-test', 'Test', 'override@example.test', false, now(), now())`;
  await upgraded`insert into user_custom_permissions (user_id, studio_id, permission_id, effect)
    values ('override-test', ${studio.id}, ${permission.id}, 'allow'),
    ('override-test', ${studio.id}, ${permission.id}, 'deny'),
    ('override-test', ${studio.id}, ${permission.id}, 'deny')`;
  const [legacyService] = await upgraded`insert into services (studio_id,name,category,procedure_type,price_cents,duration_minutes,buffer_before_minutes)
    values (${studio.id},'Legacy service','brows','brows',77777,150,15) returning *`;
  const [legacyMaster] = await upgraded`insert into masters (studio_id,display_name) values (${studio.id},'Migration master') returning id`;
  const [legacyVisit] = await upgraded`insert into appointments (studio_id,client_id,master_id,service_id,start_at,end_at,source,created_by_id,service_snapshot,client_snapshot,master_snapshot,price_snapshot_cents,duration_snapshot_minutes)
    values (${studio.id},${client.id},${legacyMaster.id},${legacyService.id},'2026-10-10 10:00','2026-10-10 12:30','other','override-test','{"legacy":true}','{}','{}',77777,150) returning *`;
  const [legacyProcedure] = await upgraded`insert into procedure_sessions (studio_id,client_id,appointment_id,master_id,service_id,procedure_area,procedure_type,session_type)
    values (${studio.id},${client.id},${legacyVisit.id},${legacyMaster.id},${legacyService.id},'brows','brows','primary_session') returning *`;
  const [legacyAudit] = await upgraded`insert into audit_logs (studio_id, action, entity_type, entity_id, metadata)
    values (${studio.id}, 'legacy_custom_event', 'client', ${client.id}, '{"preserve":true}') returning *`;
  await migrate(drizzle(upgradedDatabase.engine), { migrationsFolder });
  const [preservedService] = await upgraded`select * from services where id = ${legacyService.id}`;
  for (const [key, value] of Object.entries(legacyService)) assert.deepEqual(preservedService[key], value);
  assert.equal(preservedService.catalog_version, 0);
  assert.equal(preservedService.catalog_code, null);
  assert.deepEqual(await upgraded`select * from appointments where id = ${legacyVisit.id}`, [{...legacyVisit, cancelled_at: null, cancelled_by_id: null}]);
  assert.deepEqual(await upgraded`select * from procedure_sessions where id = ${legacyProcedure.id}`, [{
    ...legacyProcedure,
    cycle_id: null,
    status: "COMPLETED",
    started_at: null,
    completed_at: null,
    aborted_at: null,
    abort_reason: null,
    command_id: null,
    service_snapshot: null,
    master_snapshot: null,
    client_snapshot: null,
  }]);
  assert.deepEqual(await upgraded`select id from treatment_cycles`, []);
  assert.deepEqual(await upgraded`select id from treatment_packages`, []);
  assert.deepEqual(await upgraded`select id from appointment_cycles`, []);
  const [preservedAudit] = await upgraded`select * from audit_logs where id = ${legacyAudit.id}`;
  for (const [key, value] of Object.entries(legacyAudit)) assert.deepEqual(preservedAudit[key], value);
  assert.equal(preservedAudit.contract_version, 0);
  await assert.rejects(upgraded`insert into audit_logs (studio_id, action, entity_type, entity_id)
    values (${studio.id}, 'client_updated', 'client', ${client.id})`);

  assert.deepEqual(await upgraded`select effect from user_custom_permissions where user_id = 'override-test'`, [{ effect: 'deny' }]);
  await assert.rejects(upgraded`insert into user_custom_permissions (user_id, studio_id, permission_id, effect)
    values ('override-test', ${studio.id}, ${permission.id}, 'allow')`);
  assert.deepEqual(await upgraded`select id from role_permissions where role_id = ${role.id}`, [originalGrant]);
  await assert.rejects(upgraded`insert into role_permissions (role_id, permission_id) values (${role.id}, ${permission.id})`);
  const [medical] = await upgraded`select * from client_medical_profiles where id = ${legacyMedical.id}`;
  for (const [key,value] of Object.entries(legacyMedical)) assert.deepEqual(medical[key],value);
  assert.equal(medical.superseded_at, null);
  assert.equal(medical.merge_review_required, false);
  const [preserved] = await upgraded`select * from clients where id = ${client.id}`;
  for (const [key, value] of Object.entries(client)) assert.deepEqual(preserved[key], value);
  assert.equal(preserved.phone_key, "+390000000000");
  assert.equal(preserved.name_key, "fixture client");
  assert.equal(preserved.email_key, null);
  assert.equal(preserved.instagram_key, null);
  for (const field of clientFields) assert.equal(preserved[field], null);
  for (const field of ["language", "interested_zones", "client_kind", "reported_previous_pmu", "preferred_master_id"]) assert.equal(preserved[field], null);
  await upgraded`update clients set referred_by_name = 'Fixture source', interest = 'PMU',
    treatment_zone = 'brows', next_contact_at = '2026-09-15 09:30:00',
    campaign_tag = 'test-campaign', service_tag = 'test-service' where id = ${client.id}`;
  const beforeRepeat = await upgraded`select * from clients where id = ${client.id}`;
  const history = await upgraded`select * from drizzle.__drizzle_migrations order by created_at`;
  await migrate(drizzle(upgradedDatabase.engine), { migrationsFolder });
  assert.deepEqual(await upgraded`select effect from user_custom_permissions where user_id = 'override-test'`, [{ effect: 'deny' }]);
  await assert.rejects(upgraded`insert into user_custom_permissions (user_id, studio_id, permission_id, effect)
    values ('override-test', ${studio.id}, ${permission.id}, 'allow')`);
  assert.deepEqual(await upgraded`select * from clients where id = ${client.id}`, beforeRepeat);
  assert.deepEqual(await upgraded`select * from drizzle.__drizzle_migrations order by created_at`, history);
  assert.deepEqual(await catalog(upgraded), await catalog(fresh));
  assert.equal(history.length, journal.entries.length);
  assert.deepEqual(history.map((row) => row.hash),
    readMigrationFiles({ migrationsFolder }).map((migration) => migration.hash));
});
