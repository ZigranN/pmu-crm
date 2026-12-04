# Phase 21.4 — Russian QA acceptance

**Verdict: BLOCKED.** The configured database is hosted on Neon, but there is no evidence that it is isolated test infrastructure. Its production status is unknown; `.env.local` is not proof of a development environment. The required stop condition applies.

## Environment and migration

- Commit: `d4efb5deb768d6e7159f3526fc97d973c526116a`. The working tree was dirty before this report: the canonical specification was staged and modified, seven tracked files were modified, and multiple audit, migration, QA and test files were untracked. These pre-existing changes were not discarded.
- `.env.local` has a PostgreSQL `DATABASE_URL` pointing to a redacted `*.neon.tech` host and database `neondb`; neither the branch nor its isolation was verified. No `TEST_DATABASE_URL` was present in the inspected configuration or process environment. No database connection was made.
- `OPENAI_API_KEY` is present in `.env.local`; validity and ownership were not tested. `AI_RU_QA_ENABLED` is absent. `OPENAI_MODEL` is `gpt-4o-mini`; `OPENAI_BASE_URL` is absent. The process environment did not override these settings.
- `drizzle/0042_qa_persistence.sql` exists locally. Its applied state, database tables and indexes are **NOT VERIFIED**; no migration or backup was attempted. Earlier in this session five isolated PGlite migration tests passed; this does not establish the Neon database's migration state.
- `qa-service.ts` directly constructs `ProductionAiAdapter` with the OpenAI API endpoint and requires `OPENAI_API_KEY`; the adapter uses the configured model or defaults to `gpt-4o-mini`. This is source inspection, not proof of a successful provider call.

## Acceptance results

| Check | Result | Evidence / limitation |
| --- | --- | --- |
| Genuine OpenAI call | NOT VERIFIED | No live request was made under the stop condition. |
| Russian examples and four-turn memory | NOT VERIFIED | No model output was generated; no examples can be reported. |
| Browser access and denial | NOT VERIFIED | No browser or application was started. Source checks require active studio permission, Owner/Admin and opt-in. |
| Reload persistence and reset | NOT VERIFIED | Source reads tenant- and owner-scoped QA tables and resets the latest session; there is no session selector. No database or browser test was performed. |
| Provider error display | NOT VERIFIED | Source converts provider errors to a generic error; browser behavior was not tested. |
| WhatsApp, Instagram and outbound jobs | NOT VERIFIED at runtime | The inspected QA service calls the OpenAI adapter and QA tables, not channel dispatch or outbox services. No QA flow was executed. |
| Real customer messages and appointments | NOT VERIFIED at runtime | The inspected QA service writes only QA session/message tables; no QA flow was executed. |
| Autonomous production replies | NOT VERIFIED globally | This acceptance attempt did not enable automation, send messages, mutate a database, or deploy. Existing deployment state was not inspected. |

Earlier in this session, 14 focused QA tests passed with mocked provider/database behavior; they do not prove live generation, transport isolation at runtime, or browser acceptance. Typecheck and lint also passed earlier, not as part of this stopped acceptance attempt.

## Remaining blockers

- No positively identified isolated PostgreSQL target, verified migration state, or authorized test account/studio.
- Live provider, Russian response quality, multi-turn memory, reload, authorization and reset are unverified.
- Knowledge provenance remains unverified; the QA service supplies no approved knowledge. Keyword-based safety checks are incomplete and may reject ordinary answers containing words such as “процедура” or “цена”, including plausible answers to the requested scenarios. They cannot guarantee detection of all unsafe claims.
- The WhatsApp tenant-routing P0 remains unresolved; keep production autonomous messaging disabled.

## Next safe action

Provision and positively identify an isolated disposable PostgreSQL instance, such as the local PostgreSQL 17 service in `compose.test.yml` (its database uses `tmpfs` and loses data on restart). Explicitly set `DATABASE_URL` to that verified test instance in the test process; `drizzle.config.ts` reads `.env.local`, so verify the effective target before any migration and do not rely on that file's name. Back up any useful test data, inspect migration state, and only then use `npm run db:migrate` against the verified target. Set `AI_RU_QA_ENABLED=true` only in that isolated environment, provision a synthetic studio and authorized Owner/Admin with `AI_USE`, and rerun the controlled four-turn OpenAI and browser acceptance checks with synthetic data. Do not use the Neon URL until its isolation is independently established.