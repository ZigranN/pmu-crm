---
sessionId: session-261119-191644-162i
---

# Requirements

### Overview & Goals
The production environment of PMU CRM is throwing `PostgreSQL error 42703: column conversations.auto_reply_mode does not exist` when accessing `/conversations`. This prevents operators from viewing and managing conversations.

The objective is to safely apply pending migration `0041_fast_jetstream.sql` to the production database pointed to by Vercel `DATABASE_URL`, restoring `/conversations` with zero message loss and without affecting active WhatsApp and Instagram messaging channels.

### Scope
- **In Scope**:
  - Inspecting `drizzle/0041_fast_jetstream.sql` and `drizzle/meta/_journal.json`.
  - Providing non-destructive, read-only diagnostic SQL queries to identify the target database and migration state without exposing credentials.
  - Formulating a safe backup procedure using `scripts/backup-postgres.mjs`.
  - Executing forward-only Drizzle migration (`0041_fast_jetstream.sql`).
  - Validating schema, row preservation, and `/conversations` UI functionality.
- **Out of Scope**:
  - Modifying WhatsApp or Instagram API client code.
  - Enabling AI automated replies in production.
  - Modifying migration SQL files or altering historical migration journals.
  - Executing `drizzle-kit push` or running destructive database commands.

### User Stories & Acceptance Criteria
- **Operator View**: As a studio operator, I want to access `/conversations` without database query crashes so that I can read customer messages and send replies.
- **Data Safety**: As a system administrator, I want existing conversations and messages to remain completely intact across schema updates.
- **Integration Stability**: As an administrator, I want WhatsApp and Instagram webhook handling and outbound sending to continue operating seamlessly without regression.

# Technical Design

### Current Implementation & Root Cause
1. **Root Cause**:
   - In `src/features/conversations/server/queries.ts`, the query `listConversationsForContext` executes `select({ conversation: conversations, ... })`.
   - Drizzle expands `conversations` into a full column list, including `conversations.auto_reply_mode` and `conversations.last_staff_intervention_at`.
   - While migration `0041_fast_jetstream.sql` was generated in the codebase, it was never executed against the specific database connected to Vercel's production `DATABASE_URL`.
   - This database mismatch mirrors a previous occurrence with `instagram_connections` where migrations were applied in a Neon branch or development environment rather than Vercel's production database.

2. **Expected Schema Artifacts in `0041_fast_jetstream.sql`**:
   - **`conversations` modifications**:
     - `ALTER TABLE "conversations" ADD COLUMN "auto_reply_mode" text DEFAULT 'AUTO' NOT NULL;`
     - `ALTER TABLE "conversations" ADD COLUMN "last_staff_intervention_at" timestamp with time zone;`
     - `ALTER TABLE "conversations" ADD CONSTRAINT "conversations_auto_reply_mode_check" CHECK ("conversations"."auto_reply_mode" in ('AUTO', 'HUMAN', 'PAUSED'));`
   - **New table `studio_ai_settings`**:
     - Columns: `id` (UUID PK), `studio_id` (UUID FK studios), `auto_reply_enabled` (boolean, default false), `emergency_kill_switch` (boolean, default false), `default_mode` (text, default 'HUMAN'), `italian_strict_validation` (boolean, default true), `allowed_quote_services` (jsonb, default '[]'), `created_at`, `updated_at`.
     - Constraints: Unique index on `studio_id`, check on `default_mode in ('AUTO', 'HUMAN', 'PAUSED')`.
   - **New table `studio_knowledge_base`**:
     - Columns: `id` (UUID PK), `studio_id` (UUID FK studios), `category` (text), `title` (text), `content_it` (text), `keywords` (jsonb, default '[]'), `is_approved` (boolean, default true), `version` (int, default 1), `created_at`, `updated_at`.
     - Constraints: Checks on `category` and `version > 0`, indices on `(studio_id, category)` and `(studio_id, is_approved)`.

### Key Decisions
- **Strictly Forward-Only Migration via `drizzle-kit migrate`**: Do not use `drizzle-kit push` (which bypasses migration journaling) and do not hand-edit SQL.
- **Zero-Downtime Safe DDL**: In PostgreSQL 11+, adding a column with a constant `DEFAULT ... NOT NULL` is an instantaneous metadata-only catalog operation without table rewrites or exclusive lock delays.
- **Sanitized Pre-Flight & Post-Flight Probing**: Database identity, host endpoint, and schema status are queried via parameterized/read-only SQL statements that never print credentials.

### Data Flow Architecture
```mermaid
graph TD
    A[Vercel Production Environment] -->|DATABASE_URL| B[Neon Production Database]
    C[drizzle-kit migrate / Runner] -->|Applies 0041_fast_jetstream.sql| B
    B -->|Records Hash in| D[__drizzle_migrations]
    E[Conversations Page Query] -->|SELECT auto_reply_mode, etc.| B
```

### Risk Assessment & Mitigations
- **Risk**: Running migration against wrong Neon branch/endpoint.
  - *Mitigation*: Run read-only database identity probe prior to migration; compare endpoint host with Vercel Production Environment settings.
- **Risk**: Data loss or table lock during DDL.
  - *Mitigation*: Perform a full logical pg_dump (`scripts/backup-postgres.mjs`) with SHA-256 verification before applying DDL. All statements in 0041 are non-destructive and metadata-only.
- **Risk**: Unintended AI auto-replies.
  - *Mitigation*: `studio_ai_settings.auto_reply_enabled` defaults to `false`, and default mode is `HUMAN`. AI auto-replies remain inactive.

# Testing

### Validation Approach
1. **Read-Only Database Identity & Schema Probe (Pre-Migration)**:
   ```sql
   -- 1. Database & User Identity
   SELECT current_database(), current_user, inet_server_addr(), version();

   -- 2. Check Applied Migrations
   SELECT id, hash, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at DESC LIMIT 10;

   -- 3. Check conversations columns
   SELECT column_name, data_type, is_nullable, column_default 
   FROM information_schema.columns 
   WHERE table_name = 'conversations' AND column_name IN ('auto_reply_mode', 'last_staff_intervention_at');

   -- 4. Check Phase A tables
   SELECT table_name 
   FROM information_schema.tables 
   WHERE table_schema = 'public' AND table_name IN ('studio_ai_settings', 'studio_knowledge_base', 'instagram_connections');

   -- 5. Baseline Row Counts
   SELECT count(*) AS total_conversations FROM conversations;
   SELECT count(*) AS total_messages FROM conversation_messages;
   ```

2. **Pre-Migration Backup Command**:
   ```bash
   DATABASE_URL="<VERIFIED_VERCEL_PROD_URL>" node scripts/backup-postgres.mjs
   ```

3. **Safe Migration Command**:
   ```bash
   DATABASE_URL="<VERIFIED_VERCEL_PROD_URL>" npx drizzle-kit migrate
   ```

4. **Post-Migration Verification**:
   - Re-run queries 2, 3, 4, and 5 from Step 1.
   - Confirm `0041_fast_jetstream` is recorded in `__drizzle_migrations`.
   - Confirm `auto_reply_mode` exists with default `'AUTO'` and `last_staff_intervention_at` exists.
   - Confirm row counts match the baseline exactly.

5. **Application Smoke Test**:
   - Load `https://<production-crm-domain>/conversations`.
   - Verify HTTP 200 and successful rendering of inbox conversations list.
   - Verify conversation selection and message timeline display.
   - Verify manual message dispatch (WhatsApp / Instagram) operates without errors.

# Delivery Steps

### ✓ Step 1: Verify Production Database Identity and Schema State
Verify the active target database connection without exposing secrets.

- Run sanitized SQL identity probes (`current_database()`, `current_user`, server version, host endpoint).
- Query `drizzle.__drizzle_migrations` to check the last applied migration entry and hash.
- Query `information_schema.columns` for `conversations.auto_reply_mode` and `conversations.last_staff_intervention_at`.
- Query `information_schema.tables` for `studio_ai_settings` and `studio_knowledge_base`.
- Record baseline row counts for `conversations` and `conversation_messages` to guarantee zero data loss.

### ✓ Step 2: Execute and Validate Production Logical Backup
Create a timestamped logical backup of the production database prior to schema changes.

- Execute `node scripts/backup-postgres.mjs` with the production connection.
- Verify custom-format archive generation (`-Fc`) and SHA-256 checksum generation.
- Ensure the backup file is non-empty and stored safely.

### ✓ Step 3: Apply Migration 0041 (Fast Jetstream)
Apply forward-only migration 0041 to the verified production database.

- Apply migration using `npx drizzle-kit migrate` (or `npm run db:migrate`) using the verified production `DATABASE_URL`.
- Verify the atomic execution of `0041_fast_jetstream.sql`.
- Do not use `drizzle-kit push`, reset tables, or delete existing schema.

### ✓ Step 4: Post-Migration Schema and Data Integrity Validation
Confirm schema structure and data integrity on the production database.

- Verify `auto_reply_mode` (DEFAULT 'AUTO') and `last_staff_intervention_at` exist on `conversations`.
- Verify `studio_ai_settings` and `studio_knowledge_base` tables exist with primary keys and foreign keys.
- Confirm row counts in `conversations` and `conversation_messages` match pre-migration counts.
- Verify `drizzle.__drizzle_migrations` contains entry `0041_fast_jetstream`.

### ✓ Step 5: Smoke-Test Conversations UI and Messaging
Verify `/conversations` functionality in production without modifying messaging channels.

- Navigate to `/conversations` and verify HTTP 200 without PostgreSQL error 42703.
- Verify conversation inbox loads conversations, client information, and message timelines.
- Confirm manual WhatsApp and Instagram messaging remain fully functional.
- Ensure AI automatic replies remain inactive (`auto_reply_enabled: false`).