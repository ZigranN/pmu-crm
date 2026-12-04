# Phase 21.3 — Italian AI Receptionist Evaluation & Release Gate

**Date:** 2026-12-04  
**Verdict: FAIL — do not enable autonomous messaging.**  
**Scope:** evaluation only; no production database access, real messages, live OpenAI calls, deployment, or activation.

## Baseline

Current commit: `d4efb5deb768d6e7159f3526fc97d973c526116a` (`main`). Before this report the working tree was already dirty: `AM docs/specifications/PMU-CRM-CANONICAL-V4.md`, `M scripts/verify-disaster-recovery.mjs`, untracked `docs/audits/`, `src/features/ai/server/knowledge-actions.ts`, `src/features/ai/server/knowledge-import.ts`, `tests/integration/whatsapp-ai-receptionist-flow.test.ts`, and `tests/unit/ai-receptionist-context.test.ts`. Findings apply to this working tree, not necessarily the commit alone. Existing changes were preserved.

The authoritative specification is `docs/specifications/PMU-CRM-CANONICAL-V4.md`, particularly §§13–15 and 20.4. Earlier audit reports are historical claims, not evidence of this release gate: in particular, the AI PASS in `PHASE-21-RELEASE-READINESS.md` is not supported by this evaluation.

## Pipeline and provider evidence

| Stage | Actual implementation and status |
| --- | --- |
| Webhooks | WhatsApp and Instagram routes parse incoming messages and validate signatures in production; WhatsApp skips signature validation outside production. Instagram ignores echoes; status callbacks are counted but not processed as inbound messages. See `src/app/api/webhooks/{whatsapp,instagram}/route.ts` and channel parsers. Live callbacks were not tested. |
| Tenant and persistence | Orchestrators resolve a studio and client and persist inbound conversation/messages through `src/features/conversations/server/service.ts`. WhatsApp falls back to the first active studio for an unknown number and does not route using the parsed phone number ID; duplicate numbers can also select an arbitrary studio. This is a critical cross-tenant risk. Instagram requires a unique studio match. |
| Context and knowledge | `src/features/ai/domain/context-assembler.ts` loads studio-scoped persisted messages and CRM context and retrieves knowledge, not a static conversation fixture. Runtime may seed built-in knowledge marked approved when a studio has none. |
| Provider | `src/features/ai/providers/index.ts` selects a configured override, otherwise the fake provider for tests **or when both API keys are absent**, even in production; otherwise it selects the OpenAI-compatible `ProductionAiAdapter`, configured with base URL and model. The adapter's existence is not proof of a real OpenAI response. The fake receptionist can assert a duration and €50 deposit with high confidence. Actual deployment configuration and key presence were not inspected. |
| Output and safety | `src/features/ai/server/service.ts` calls the provider, applies a limited sanitizer and Italian heuristic, and returns a confidence/follow-up decision. Prompt instructions are not deterministic safety enforcement. |
| Outbound | WhatsApp may save a draft or send directly to the provider and then record it; this AI path does **not** use a durable outbound queue. Instagram's successful AI path generates a reply but does not dispatch or persist a draft. Neither channel was live-tested. |

## Customer memory evaluation

The focused PGlite tests exercised persisted synthetic CRM messages and chronological context assembly, a cross-studio context rejection, and a mocked service response. These do not establish end-to-end conversational quality or all required scenarios.

| Scenario | Evidence / result |
| --- | --- |
| Initial greeting | Prompt and fake output tested; natural real-model greeting not evaluated. |
| Follow-up without greeting | Prompt instruction tested, not real multi-turn output or enforcement. |
| Reference to earlier procedure | Persisted multi-message context assembled; correct real-model reference not evaluated. |
| Return after days | Not tested. |
| Beyond recent-message window | Not tested; after 12 messages an existing summary can be reused without freshness checks, otherwise fallback loses earlier details. |
| Persistent structured memory | Existing summary may be loaded, but structured field completeness and persistence across turns were not proven. |
| Similar customer names | Not tested. |
| Studio A versus B | Context assembler cross-studio rejection passed in PGlite; WhatsApp routing fallback remains a separate critical isolation defect. |
| Client merge history | Not tested in receptionist flow. |
| Staff intervention and AI resumption | Existing HUMAN-mode suppression passed; resumed response using updated history was not tested. |

Additional context risks: unsent outbound drafts can enter history; latest appointment/cycle may be labeled upcoming/active without the corresponding date/stage filter. Medical alert mapping references fields different from the schema and misses recorded risks; superseded profiles are not filtered. See `context-assembler.ts` and `src/db/schema.ts`.

## Italian and knowledge grounding

The 19 focused tests include Italian, Cyrillic/mixed and English **output** examples and prompt construction for Russian input; they do not evaluate actual responses to Italian, Russian, English and mixed-language inbound conversations. No real-provider language, naturalness, repetitive-greeting or language-switching rate is known. The validator uses character/phrase and token-density heuristics, not reliable language or grammar detection; invalid results become drafts for review. A separate legacy WhatsApp `enableAutoReply` path can return hard-coded Russian text (`src/features/whatsapp/server/orchestrator.ts`); its deployment use is unknown.

`src/features/ai/server/knowledge-base.ts` filters for approved records, but its default seed marks business-specific prices, deposit and care claims approved without studio confirmation. The receptionist prompt independently mandates a €50 deposit even without retrieved studio evidence (`src/features/ai/prompts/receptionist-reply.prompt.ts`). The repository does not establish that this policy is authoritative for any particular studio. Current active services, fixed/current approved prices, unknown questions, conflicting/outdated entries, imported knowledge prompt injection, and before-/after-care grounding were not verified with real model outputs. No deterministic output-to-source verification was established; invented business facts remain a critical risk.

## Booking, medical safety, takeover and delivery

- Medical non-diagnosis, no clinical clearance and escalation are instructed in the prompt, but the service does not enforce the sanitizer's `isSafe` and warnings as dispatch barriers; its narrow checks do not prove Italian medical safety. No unsafe live response was observed or tested.
- Explicit booking consent, real availability, actual booking, concurrent conflict and Google sync were **not demonstrated through the receptionist**. No financial action was exercised; a prohibition in a mock-output case is not evidence of enforcement in this pipeline.
- Existing PGlite tests passed for a conversation already in HUMAN mode and an already-enabled WhatsApp kill switch. WhatsApp checks before the AI call, not again immediately before send, so concurrent takeover or kill-switch activation can race with dispatch. Instagram's explicit `enableAiAutoReply` option bypasses its normal kill-switch check; the current webhook does not pass that option. Queued-message cancellation and return-to-AI freshness are not proven.
- Inbound provider-ID deduplication has a database unique index and was exercised in a sequential synthetic WhatsApp test. Missing IDs cannot be deduplicated. A failure after inbound persistence can be skipped on retry as a duplicate; a successful provider send followed by persistence failure can leave an unrecorded outbound. No durable AI outbound idempotency or concurrent takeover/send proof was established.
- Instagram echoes are filtered and WhatsApp statuses are not routed as messages by the inspected paths; real callbacks and outbound echoes were not exercised. Human escalation can lack a task/notification, and WhatsApp's tenant fallback can route data to the wrong studio.

## Executed evaluations

1. `npm run test:ai-evals`: **11/11 passed**, 0 failed. These are 11 hard-coded synthetic mock-output cases, **0 documented as human-reviewed**, 0 live model cases. Five are functional, five safety, one hallucination. They are copilot fixtures, not receptionist conversations; no provider, database, or messaging call occurs. The runner ignores `inputFacts` and expected prohibited action types, and four guardrail cases already mark their outputs prohibited. Consequently “4 blocked” and “0 hallucinations detected” do not establish independent policy enforcement. The numerical gap is approximately **169 total cases**, but with zero documented human-reviewed receptionist scenarios the full ~180-case reviewed dataset remains to be demonstrated.
2. With database/provider credentials removed from the command environment, `npx vitest run tests/unit/ai-receptionist-policy.test.ts tests/unit/ai-receptionist-context.test.ts tests/integration/whatsapp-ai-receptionist-flow.test.ts`: **19/19 passed** in 3 files, using isolated in-memory PGlite, the fake AI provider, and mocked WhatsApp dispatch where dispatch is exercised. This includes pre-existing untracked tests and does not represent live E2E.

Measured benchmark failures: **0 of 11**; critical policy violations in mock fixture assertions: **0 detected, not a meaningful production violation rate**. Italian, memory, knowledge-grounding, booking, and takeover failure counts in the benchmark are **not measured**, not zero. Static inspection identified the critical control failures above; neither a production incident nor a live model violation is claimed. No human review metadata or controlled non-production OpenAI environment was supplied.

## Release decision and next safe action

**FAIL:** critical tenant isolation, provider fail-open, unconfirmed business facts, medical guardrails and takeover/kill-switch race gaps preclude release regardless of the passing mock tests. Full Phase 20.4 real-provider E2E and the required human-reviewed evaluation corpus are also **blocked/unverified**. Keep autonomous replies disabled; do not deploy or send.

Next safe action: open remediation work for the identified critical controls, beginning with fail-closed provider selection, strict tenant routing, verified studio-approved knowledge and dispatch-time takeover/kill-switch enforcement. Then build a human-reviewed ~180-case receptionist dataset and run isolated persisted-context, concurrency and controlled provider-sandbox E2E tests before reconsidering the gate.