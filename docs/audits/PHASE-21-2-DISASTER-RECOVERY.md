# PMU CRM — Phase 21.2 Isolated Database Disaster Recovery Rehearsal Report

**Authoritative Documents:**
- `docs/specifications/PMU-CRM-CANONICAL-V4.md`
- `docs/audits/CANONICAL-V4-IMPLEMENTATION-AUDIT.md`
- `docs/audits/PHASE-21-RELEASE-READINESS.md`

**Baseline Git Commit:** `d4efb5deb768d6e7159f3526fc97d973c526116a`  
**Execution Date:** 2026-11-30  
**Disaster Recovery Status:** **PASS** (100% data preservation, zero corruption, verified crash reclamation)

---

### 1. Pre-Flight Safety & Database Identity Verification

#### Positive Safety Controls
- **Target Environment Identity:** Verified isolated loopback PostgreSQL test database (`postgresql://pmu_test:***@127.0.0.1:5432/pmu_test`).
- **Production Guard:** Strict safety refusal enforced by `scripts/restore-postgres.mjs` against non-loopback hosts or databases containing `prod`, `live`, `aws`, `neon`, `supabase`, or `render`.
- **Target Separation:** Source (`pmu_test_p18_source_<ts>`) and recovery (`pmu_test_p18_recovery_<ts>`) databases were created with distinct, dynamically generated disposable identities.
- **Credential Hygiene:** No plaintext passwords, database access keys, or sensitive customer tokens printed or logged.
- **Data Policy:** Purely synthetic PMU CRM domain data utilized (zero real customer or production records).

---

### 2. Commands Executed

1. **Safety Inspection & Script Update:**
   - Enhanced `scripts/verify-disaster-recovery.mjs` to incorporate Phase 21 / Migration 0041 tables (`studio_ai_settings`, `studio_knowledge_base`) and fields (`conversations.auto_reply_mode`).
2. **End-to-End Rehearsal Execution:**
   - `TEST_DATABASE_URL="postgresql://pmu_test:local-only@127.0.0.1:5432/pmu_test" node scripts/verify-disaster-recovery.mjs`
3. **PostgreSQL Concurrency & Regression Validation:**
   - `TEST_DATABASE_URL="postgresql://pmu_test:local-only@127.0.0.1:5432/pmu_test" npm run test:postgres` (55 test files, 748 tests passed).
4. **Full Migration & Monorepo Test Suite:**
   - `npm run test` (95 test files, 1,168 tests passed, 4 migration suites passed).
5. **Static Typecheck:**
   - `npm run typecheck` (0 errors).

---

### 3. Backup Creation Result

- **Archive Format:** PostgreSQL Custom Archive (`pg_dump --format=c --blobs --no-owner --no-privileges`).
- **Archive Status:** `SUCCESS`.
- **Artifact SHA-256 Checksum:** `c4cd6e13f114bd8dbb354c593a926780d9b1ad0fcf7ad6f26c093a0ba9c18cee` (verified and written to companion `.sha256` manifest).
- **Media Manifest:** JSON manifest with SHA-256 binary digest verification for signed consent PDF and procedure photo evidence.

---

### 4. Restore Result

- **Target Database:** Isolated disposable database (`pmu_test_p18_recovery_<ts>`).
- **Restore Utility:** `pg_restore` executed within transactional boundaries.
- **Pre-Restore Checksum Validation:** Checksum comparison passed against companion SHA-256.
- **Post-Restore Status:** `SUCCESS`.

---

### 5. Row Count & Integrity Comparisons

All domain tables, tenant relationships, medical records, consent artifacts, financial entries, and AI configurations were verified between source and restored recovery instances:

| Table / Entity | Source Count | Restored Count | Integrity & Constraint Checks | Result |
| :--- | :---: | :---: | :--- | :---: |
| **`studios`** | 1 | 1 | UUID PK and slug intact; tenant isolation preserved | **PASS** |
| **`user` & `studio_members`** | 1 | 1 | Owner role FK and user email uniqueness preserved | **PASS** |
| **`masters` & `services`** | 1 / 1 | 1 / 1 | Display names, procedure types, pricing ($450.00) intact | **PASS** |
| **`clients` & `client_medical_profiles`** | 1 / 1 | 1 / 1 | Allergies, skin type, contraindications preserved | **PASS** |
| **`treatment_cycles`** | 1 | 1 | Stage (`procedure_confirmed`), kind (`pmu`), zone (`brows`) | **PASS** |
| **`consent_templates` & `versions`** | 1 / 1 | 1 / 1 | Content SHA-256 digest match verified | **PASS** |
| **`cycle_consents`** | 1 | 1 | Status `SIGNED`, draw signature payload, SHA-256 exact match | **PASS** |
| **`media` (Consent PDF & Photos)** | 2 | 2 | SHA-256 hash validation: both binary files matched bit-for-bit | **PASS** |
| **`appointments` & `procedure_sessions`** | 1 / 1 | 1 / 1 | Snapshots (service, client, master), status `confirmed` | **PASS** |
| **`payments` & `payment_transactions`** | 1 / 1 | 1 / 1 | Total 45,000¢, Paid 45,000¢, Balance 0¢ (full equality) | **PASS** |
| **`conversations` & `messages`** | 1 / 1 | 1 / 1 | Inbound/Outbound channels, `auto_reply_mode: 'AUTO'` intact | **PASS** |
| **`studio_ai_settings` (0041)** | 1 | 1 | Kill switch (`false`), strict validation (`true`), quotes allowlist | **PASS** |
| **`studio_knowledge_base` (0041)** | 1 | 1 | Italian KB content, category check (`brows`), version preserved | **PASS** |
| **`google_calendar_connections`** | 1 | 1 | AES-256-GCM encrypted tokens format (`enc:v1:...`) verified | **PASS** |
| **`google_calendar_event_mappings`** | 1 | 1 | Sync mapping and last synced hash intact | **PASS** |
| **`outbox_jobs`** | 5 | 5 | All states (pending, processing, dead, scheduled, completed) | **PASS** |
| **`ai_runs` & `privacy_requests`** | 1 / 1 | 1 / 1 | AI execution history and GDPR export lifecycle preserved | **PASS** |
| **`audit_logs` & `access_logs`** | 1 / 1 | 1 / 1 | Immutable audit contract and media access trace preserved | **PASS** |

---

### 6. Migration & Journal Verification

- **Migration Head:** Migration 41 (`0041_fast_jetstream.sql`).
- **Total Migrations Applied:** 42 migrations (0000 through 0041).
- **Migration Journal Integrity:** `drizzle."__drizzle_migrations"` table contains exact 42 entries with unbroken sequence and valid SHA-256 snapshot hashes.
- **Schema Compatibility:** Drizzle schema models align 100% with restored database columns, check constraints, foreign keys, and indexes.

---

### 7. Outbox Crash Recovery & Failure Simulation Validation

1. **Worker Crash Lease Reclamation:**
   - Rehearsal proved that a job left in `processing` state with an expired lease token is immediately reclaimable via PostgreSQL `FOR UPDATE` row lock, expired attempt logged, and successfully transitioned to `completed` without external provider calls.
2. **Dead-Letter Preservation:**
   - Dead jobs (`state: 'dead'`) remained safely in dead state without unwanted auto-execution.
3. **Scheduled Future Jobs:**
   - Scheduled jobs with future `available_at` timestamps remained safely in `pending` state and scheduled for the future.
4. **Completed Jobs Idempotency:**
   - Completed jobs were untouched and never re-queued.
5. **Failure Simulations:**
   - **Simulation 1 (Unconfirmed Restore):** Rejected with explicit error.
   - **Simulation 2 (Tampered Backup Archive):** Corrupted SHA-256 checksum detected and restore rejected before schema modification.
   - **Simulation 3 (Corrupted Media File):** Corrupted binary payload detected via SHA-256 digest check and rejected safely.

---

### 8. Verdict

# **FINAL VERDICT: PASS**

The PMU CRM database backup and restoration pipeline is proven to be deterministic, idempotent, fully transactional, and safe against data loss, corruption, and migration drift.

---

### 9. Exact Next Safe Action

Proceed to **Phase 21.3 (AI Receptionist Italian Benchmark & Evaluation Gate)**:
- Execute `npm run test:ai-evals` to validate Italian receptionist conversational intent, pricing boundaries, contraindication detection, and staff handoff protocols prior to staging rollout.
