#!/usr/bin/env node
/**
 * PMU CRM — Production Database Identity & Schema Probe Tool
 *
 * Provides non-destructive, read-only diagnostic SQL queries:
 * 1. Database & User Identity (sanitized host, user, database, PG version)
 * 2. Applied Migrations from drizzle.__drizzle_migrations
 * 3. Schema inspection for conversations and Phase A AI tables
 * 4. Row counts for critical tables (conversations, messages, clients, studios)
 */

import postgres from "postgres";

export function sanitizeUrl(rawUrl) {
  if (!rawUrl) return "[UNDEFINED]";
  try {
    const parsed = new URL(rawUrl);
    if (parsed.password) {
      parsed.password = "***";
    }
    return parsed.toString();
  } catch {
    return "[MALFORMED_URL]";
  }
}

export async function probeDatabase(databaseUrl) {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required to probe database.");
  }

  const safeUrl = sanitizeUrl(databaseUrl);
  console.log(`\n=================================================================`);
  console.log(`PMU CRM — DATABASE IDENTITY & SCHEMA PROBE`);
  console.log(`Target: ${safeUrl}`);
  console.log(`=================================================================\n`);

  const sql = postgres(databaseUrl, {
    max: 1,
    ssl: { rejectUnauthorized: false },
    connect_timeout: 10,
  });

  try {
    // 1. Identity Probe
    console.log(`[1/5] Checking Database & User Identity...`);
    const identityRows = await sql`
      SELECT 
        current_database() AS db_name,
        current_user AS user_name,
        inet_server_addr() AS server_ip,
        version() AS pg_version
    `;
    const identity = identityRows[0];
    console.log(`  - Database:    ${identity.db_name}`);
    console.log(`  - User:        ${identity.user_name}`);
    console.log(`  - Server IP:   ${identity.server_ip ?? "cloud/socket"}`);
    console.log(`  - Version:     ${identity.pg_version.split(",")[0]}`);

    // 2. Applied Migrations
    console.log(`\n[2/5] Checking Migration History (drizzle.__drizzle_migrations)...`);
    let migrationEntries = [];
    try {
      migrationEntries = await sql`
        SELECT id, hash, created_at 
        FROM drizzle.__drizzle_migrations 
        ORDER BY created_at DESC 
        LIMIT 10
      `;
      console.log(`  - Total recent migration records found: ${migrationEntries.length}`);
      for (const m of migrationEntries) {
        console.log(`    * ID ${m.id} | Hash: ${m.hash.substring(0, 16)}... | Created: ${new Date(Number(m.created_at)).toISOString()}`);
      }
    } catch (e) {
      console.log(`  - Notice: drizzle.__drizzle_migrations query returned: ${e.message}`);
    }

    // 3. Check conversations columns
    console.log(`\n[3/5] Inspecting 'conversations' table columns...`);
    const conversationCols = await sql`
      SELECT column_name, data_type, is_nullable, column_default 
      FROM information_schema.columns 
      WHERE table_schema = 'public' 
        AND table_name = 'conversations' 
        AND column_name IN ('auto_reply_mode', 'last_staff_intervention_at')
      ORDER BY column_name ASC
    `;
    if (conversationCols.length === 0) {
      console.log(`  - MISSING: Neither 'auto_reply_mode' nor 'last_staff_intervention_at' exist on 'conversations'.`);
      console.log(`    (This explains PostgreSQL error 42703 on /conversations)`);
    } else {
      for (const col of conversationCols) {
        console.log(`  - Column '${col.column_name}': type=${col.data_type}, nullable=${col.is_nullable}, default=${col.column_default}`);
      }
    }

    // 4. Check Phase A Tables
    console.log(`\n[4/5] Inspecting Phase A AI & Messaging Tables...`);
    const tables = await sql`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' 
        AND table_name IN ('studio_ai_settings', 'studio_knowledge_base', 'instagram_connections', 'conversations', 'conversation_messages')
      ORDER BY table_name ASC
    `;
    const foundTables = tables.map((t) => t.table_name);
    console.log(`  - Existing public tables: ${foundTables.join(", ")}`);
    const missingTables = ['studio_ai_settings', 'studio_knowledge_base'].filter((t) => !foundTables.includes(t));
    if (missingTables.length > 0) {
      console.log(`  - Pending tables to be created by 0041: ${missingTables.join(", ")}`);
    } else {
      console.log(`  - All Phase A tables are present in the database.`);
    }

    // 5. Baseline Row Counts
    console.log(`\n[5/5] Measuring Baseline Row Counts...`);
    const counts = {};
    for (const tbl of ['studios', 'clients', 'conversations', 'conversation_messages']) {
      try {
        const countRes = await sql.unsafe(`SELECT count(*)::int AS cnt FROM "${tbl}"`);
        counts[tbl] = countRes[0]?.cnt ?? 0;
        console.log(`  - Table '${tbl}': ${counts[tbl]} rows`);
      } catch (err) {
        console.log(`  - Table '${tbl}': query error (${err.message})`);
      }
    }

    console.log(`\n=================================================================`);
    console.log(`PROBE SUMMARY:`);
    const is0041Applied = conversationCols.some((c) => c.column_name === 'auto_reply_mode');
    console.log(`- Migration 0041 (fast_jetstream) applied: ${is0041Applied ? "YES" : "NO"}`);
    console.log(`- Ready for migration: ${!is0041Applied ? "YES (safe forward-only apply required)" : "ALREADY_APPLIED"}`);
    console.log(`=================================================================\n`);

    return {
      identity,
      migrationEntries,
      conversationCols,
      foundTables,
      counts,
      is0041Applied,
    };
  } finally {
    await sql.end();
  }
}

export function parseArgs(argv = process.argv.slice(2)) {
  const options = {
    databaseUrl: process.env.DATABASE_URL || process.env.TEST_DATABASE_URL || null,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--database-url" || arg === "-d") {
      options.databaseUrl = argv[++i];
    } else if (arg === "--help" || arg === "-h") {
      console.log(`
PMU CRM — Production Database Identity & Schema Probe Tool

Recommended Usage (Secure - prevents exposing credentials in shell history/process listings):
  DATABASE_URL="<connection_string>" node scripts/verify-production-schema.mjs

Options:
  -d, --database-url <url>   PostgreSQL connection string (optional override)
  -h, --help                 Display this help message
`);
      process.exit(0);
    } else if (!arg.startsWith("-") && !options.databaseUrl) {
      // Legacy positional argument support
      options.databaseUrl = arg;
    }
  }

  return options;
}

const isDirectRun = process.argv[1] && process.argv[1].endsWith("verify-production-schema.mjs");
if (isDirectRun) {
  const options = parseArgs();
  const targetUrl = options.databaseUrl;
  if (!targetUrl) {
    console.error(`[ERROR] DATABASE_URL is not set in environment or arguments.

Recommended (Secure):
  DATABASE_URL="<connection_string>" node scripts/verify-production-schema.mjs

Alternatively, provide via option:
  node scripts/verify-production-schema.mjs --database-url "<connection_string>"
`);
    process.exit(1);
  }
  probeDatabase(targetUrl).catch((err) => {
    console.error(`[PROBE_FATAL] ${err.message}`);
    process.exit(1);
  });
}
