# Phase 21.4B — Production QA preparation

**Verdict: BLOCKED.** The owner identifies the configured Neon branch as production, but its Vercel configuration and a recoverable production restore point have not been independently verified. No schema or configuration changes were made.

## Target and migration

- Commit `d4efb5deb768d6e7159f3526fc97d973c526116a`; working tree contains pre-existing staged, modified and untracked changes.
- Effective local `DATABASE_URL` comes from `.env.local`: Neon endpoint `ep-rapid-rain-apfpvnhl`, database `neondb`. A read-only connection confirmed the database name and `transaction_read_only=on`. Neon project and branch IDs were not independently established. The owner states this is the sole production branch. Vercel production configuration was not accessible or independently compared.
- Read-only baseline: 1 studio, 113 clients, 83 conversations and 447 conversation messages. No post-migration counts exist because no migration was applied; concurrent changes by others were not ruled out.
- Drizzle head is `0041_fast_jetstream`; `0042_qa_persistence` is not recorded and `qa_sessions` and `qa_messages` are absent.
- `0042` adds separate QA tables, checks, indexes and foreign keys, without modifying existing customer, conversation, message or financial rows. The journal and snapshot link to `0041`. Sessions reference studio and owner; messages reference the composite session/studio/owner tuple. Cascading deletes affect QA records if their parent is deleted. This review is not an authorization to delete anything.

## Recovery gate

- Local artifact `backups/postgres/pmu-backup-2026-10-21T13-00-16-819Z.dump` passes its SHA-256 checksum. Its source, coverage, currency and successful restoration were not established; checksum integrity alone is not a verified production recovery point.
- No Neon restore point or backup identity was verified. Obtain confirmation from the Neon console of the production project, branch, available point-in-time recovery window and a suitable recoverable point. Document the console's applicable recovery procedure and have the owner approve it before any migration; do not perform a restore against production as a test.
- Consequently no backup, migration, `drizzle-kit push`, production data mutation, or historical migration replay was performed.

## QA gate and safety

- The page and every action require the feature flag, authenticated active studio, `AI_USE`, and Owner/Admin role. Sessions and messages are scoped by studio and user, with no database row-level security; application authorization remains essential.
- `AI_RU_QA_ENABLED` is not set in the effective local configuration. The service explicitly refuses `VERCEL_ENV=production` even if enabled. No deployment configuration was changed. A local process pointed at production would still be capable of modifying production QA tables if enabled; do not enable it until the recovery and safety gates are resolved.
- The QA service explicitly uses the OpenAI adapter and fixed OpenAI endpoint with `OPENAI_API_KEY`; a key is present locally and model configuration is `gpt-4o-mini`. Credential validity and live generation are unverified. Synthetic inputs are sent to OpenAI.
- Source inspection shows QA reads and writes its own tables, not real conversation history, channel dispatch, outbox, booking or payment services. This is not a production runtime guarantee. Input filtering cannot ensure data is synthetic; keyword output checks cannot guarantee medical, price or booking safety, and may reject ordinary Russian responses. Approved knowledge is not supplied. These are blockers to safe operation, not evidence of full safety compliance.
- No browser, real provider, or production QA flow was exercised. Autonomous messaging was not enabled; its deployed state was not independently verified. The WhatsApp tenant-routing P0 remains unresolved.

## Verification

- `npm run typecheck` and `npm run lint`: passed.
- `node --test tests/migrations.test.mjs`: 5 passed, using isolated PGlite; not a production migration.
- `npx vitest run tests/unit/qa-actions.test.ts tests/unit/qa-service.test.ts tests/unit/ai-receptionist-ru-qa.test.ts tests/unit/ai-provider-selection.test.ts`: 23 passed. Tests use mocks; they do not prove browser behavior, live OpenAI output, or absence of all production side effects.

## Next safe action

In Neon and Vercel, verify the production project, branch, endpoint and effective database target; confirm and document a recoverable production restore point and approved recovery procedure. Resolve the preview's production gate and safety limitations through a separately approved change and validation before considering the existing Drizzle migration workflow. Keep the feature flag and autonomous messaging disabled until those prerequisites are met; do not deploy or commit without approval.