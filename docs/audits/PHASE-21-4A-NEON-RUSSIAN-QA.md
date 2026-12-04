# Phase 21.4A — Neon Russian QA

**Verdict: BLOCKED.** The configured Neon database contains existing CRM records, and its branch and production status are not independently established. The owner's authorization to use Neon does not resolve that safety condition.

## Read-only database inspection

- Configured endpoint: `ep-rapid-rain-apfpvnhl`, database `neondb`; Neon project and branch identities are unverified. Endpoint identity alone does not establish isolation or whether the database is production.
- Connected with `default_transaction_read_only=on` and a read-only transaction; PostgreSQL reported `transaction_read_only=on`. No customer record contents were read.
- Counts at inspection: 1 studio, 113 clients, 83 conversations, and 447 conversation messages. These counts do not establish whether the records are real or synthetic.
- Drizzle migration history contains 42 entries; its latest hash matches local `0041_fast_jetstream`. Neither the local `0042` hash nor its journal timestamp is present. `qa_sessions` and `qa_messages` do not exist.
- No backup was created or verified, no migration was applied, and no post-migration counts exist. Existing counts are baseline observations, not proof against concurrent external changes.

## Migration and configuration

`drizzle/0042_qa_persistence.sql` creates two QA tables, indexes, checks and foreign keys. It has no explicit drops, deletes, existing-record updates, or changes to financial, medical, or channel behavior. Its foreign keys include cascades from studio/user and session deletion to QA records; this is not an instruction to delete those records. The migration is additive by inspection, but target suitability and backup safety remain unresolved. `drizzle.config.ts` reads `.env.local`; the local journal lists `0042` after `0041`. No historical migration was rerun and `drizzle-kit push` was not used.

The local configuration has an OpenAI key present and model `gpt-4o-mini`; the key was not disclosed or validated. `AI_RU_QA_ENABLED` remains unset. No configuration was changed. The QA source requires an active studio, Owner/Admin and `AI_USE`, plus the feature flag; authorization was not verified in a browser.

## Acceptance status

- Genuine OpenAI generation, Russian output, multi-turn memory, reload persistence, scoped reset and browser access: **NOT VERIFIED**. No live OpenAI request was made.
- Source inspection shows the QA service writes isolated QA tables and does not invoke WhatsApp, Instagram, outbox, customer message, appointment or financial mutation services. This is not runtime proof; the QA flow was not executed.
- No migration, QA session, channel send, autonomous reply activation, deployment or commit was performed in this phase. Production automation state was not independently audited.
- The QA service does not provide verified approved knowledge, and its keyword safety filters are incomplete and may reject ordinary answers. WhatsApp tenant-routing P0 remains unresolved.

## Next safe action

Identify the endpoint's project and branch in the Neon console and establish whether it is shared production. Prefer a separate explicitly identified staging branch/database, confirm its backup or recovery point and intended QA environment, then check its migration history and run the existing Drizzle migration workflow only after those prerequisites are met. Configure the QA flag only in that non-production environment, provision an authorized test account and synthetic studio as needed, and perform controlled live and browser acceptance without channel sends. If this endpoint is shared production, separately review deployment and backup implications before any migration.