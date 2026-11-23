---
sessionId: session-261119-190337-1weq
---

# Requirements

### Overview & Goals
Convert the existing AI Copilot into a production-ready autonomous AI receptionist for **"Alty – The Art of the Skin"** PMU CRM. The system will automatically ingest, process, and respond to incoming Instagram Direct and WhatsApp messages without requiring manual approval for eligible conversations, while enforcing strict Italian language policies, studio-scoped permanent makeup knowledge base verification, medical safety guardrails, and human takeover controls.

### Scope
- **In Scope**:
  - Exclusively Italian customer-facing replies regardless of the client's input language (Russian, English, Italian, etc.).
  - PostgreSQL-backed, studio-scoped, versioned PMU knowledge base (brows, lips, eyeliner, touch-ups, removals, consultations, aftercare, pricing, and appointment policies).
  - Per-studio and per-conversation auto-reply modes: `AUTO`, `HUMAN`, `PAUSED`.
  - Automatic suspension of AI replies upon human staff intervention.
  - Medical safety escalation (contraindications, pregnancy, anticoagulants, allergies, keloids, diabetes).
  - Meta/WhatsApp 24-hour messaging window enforcement and echo/delivery event filtering.
  - Reliable background event processing with retry, backoff, and deduplication via transactional Outbox.
  - Operator controls: studio settings, emergency kill switch, knowledge base management, and audit log.
- **Out of Scope**:
  - Live AI replies active by default during development.
  - Autonomous creation of financial debts, medical clearances, or signed consent agreements.
  - Modifying external provider credentials outside server environment variables (`OPENAI_API_KEY`, Meta tokens).

### User Stories
- **As a Studio Owner ("Alty – The Art of the Skin")**, I want incoming customer inquiries on Instagram and WhatsApp to receive instant, natural, professional Italian responses based on our approved PMU knowledge and pricing, so that our lead response time is minimized 24/7.
- **As an Administrator**, I want an emergency kill switch and editable knowledge base in the CRM, so that I can update prices or pause AI replies immediately without code deployments.
- **As a PMU Master/Staff Member**, I want manual replies to automatically switch a conversation to `HUMAN` mode and medical questions to create escalation tasks, so that AI never competes with human staff or gives unauthorized clinical advice.
- **As a Customer**, I want clear, accurate aftercare, procedure information, and consultation advice in Italian regardless of the language I write in.

### Functional Requirements
1. **Language Policy**:
   - Customer-facing messages must be strictly in natural, professional Italian.
   - Internal metadata, failure reasons, and audit trails remain in English.
   - Pre-dispatch validation rejects and flags non-Italian output.
2. **Knowledge Base**:
   - Studio-isolated, versioned entries for PMU treatments (powder brows, lip blush, eyeliner, laser/chemical removal, touch-ups), preparation, aftercare, pricing rules, and booking policies.
   - Full CRUD for studio administrators; no hallucinated prices or unapproved promotions.
3. **Conversation Memory**:
   - Retrieve bounded conversation history (last N messages) and customer context (active cycle, past appointments, medical clearance status).
   - Strict tenant (`studioId`) isolation.
4. **Auto-Reply Modes**:
   - Global studio setting: `autoReplyEnabled` (defaults to false).
   - Per-conversation status: `AUTO`, `HUMAN`, `PAUSED`.
   - Manual outbound message from staff transitions conversation to `HUMAN`.
5. **Safety & Guardrails**:
   - Refuse medical diagnosis or clearance; flag contraindications and create urgent staff tasks.
   - Validate Meta 24-hour messaging window before dispatch.
   - Ignore echo messages, delivery receipts, internal notes, and duplicate webhooks.
6. **Durable Pipeline**:
   - Webhook -> signature check -> deduplication -> message persistence -> outbox job -> context/knowledge retrieval -> OpenAI generation -> Italian & safety validation -> provider dispatch -> delivery record.
   - No external HTTP calls inside database transactions.

# Technical Design

### Current Implementation
- **Inbound Webhooks**:
  - `src/features/instagram/server/orchestrator.ts` processes Instagram webhook events, deduplicates message IDs, resolves the active studio, and records messages.
  - `src/features/whatsapp/server/orchestrator.ts` processes WhatsApp webhooks via `getWhatsAppClient()`.
- **AI Infrastructure**:
  - `src/features/ai/server/service.ts` coordinates prompt generation, rate limiting (`globalAiRateLimiter`), and execution logging in `ai_runs`.
  - `src/features/ai/providers/production-adapter.ts` interfaces with OpenAI using `OPENAI_API_KEY`.
  - `src/features/ai/domain/guardrails.ts` filters prohibited clinical actions.
- **Job Engine**:
  - `src/server/events/outbox.ts` and `src/server/events/worker.ts` provide transactional outbox job queuing and execution via `src/server/events/registry.ts`.

### Key Decisions
1. **Transactional Outbox Event Pipeline**:
   - Inbound webhooks persist incoming messages and enqueue an `ai.generate-auto-reply.v1` outbox job in the same transaction.
   - The job worker executes OpenAI API calls, Italian validation, and Meta dispatch outside DB transactions with automatic retry and backoff.
2. **PostgreSQL Studio Knowledge Base**:
   - Store PMU knowledge in a dedicated `studio_knowledge_base` table with category indexing and version tracking, enabling runtime updates without redeployment.
3. **Explicit Multi-Tenant Mode Hierarchy**:
   - Auto-reply triggers only if `studios.ai_settings.autoReplyEnabled = true` AND `conversations.autoReplyMode = 'AUTO'` AND `emergencyKillSwitch = false`.
   - Staff outbound message automatically sets `conversations.autoReplyMode = 'HUMAN'`.

### Architecture Diagram
```mermaid
graph TD
    A[Inbound Webhook: WhatsApp / Instagram] --> B[Signature Verification & Deduplication]
    B --> C[Persist Inbound Message in DB]
    C --> D[Enqueue Outbox Job: ai.generate-auto-reply.v1]
    D --> E[Worker Polls Outbox Job]
    E --> F[Check Studio AI Settings & Conv Mode]
    F -->|AUTO Mode & Kill Switch Off| G[Assemble Context & Match PMU Knowledge]
    F -->|HUMAN / PAUSED / Kill Switch On| H[Skip AI Dispatch]
    G --> I[OpenAI Receptionist Generation]
    I --> J[Italian Language & Safety Guardrail Check]
    J -->|Contraindication Detected| K[Create Human Escalation Task]
    J -->|Passed & Italian Validated| L[Check 24h Messaging Window & Dispatch]
    L --> M[Persist Outbound Message in DB]
```

### Proposed Changes & File Structure

#### Database Schema (`src/db/schema.ts`)
- Add `studioKnowledgeBase`:
  - `id`: uuid, primary key
  - `studioId`: uuid, references `studios.id`
  - `category`: text (`brows`, `lips`, `eyeliner`, `touch_up`, `removal`, `consultation`, `aftercare`, `pricing`, `policies`)
  - `title`: text
  - `contentIt`: text (approved Italian content)
  - `keywords`: text array / jsonb
  - `isApproved`: boolean
  - `version`: integer
  - `createdAt`, `updatedAt`: timestamps
- Add `studioAiSettings`:
  - `id`: uuid, primary key
  - `studioId`: uuid, references `studios.id`, unique
  - `autoReplyEnabled`: boolean, default false
  - `emergencyKillSwitch`: boolean, default false
  - `defaultMode`: text (`AUTO`, `HUMAN`, `PAUSED`), default `HUMAN`
  - `italianStrictValidation`: boolean, default true
  - `allowedQuoteServices`: text array
- Add columns to `conversations`:
  - `autoReplyMode`: text (`AUTO`, `HUMAN`, `PAUSED`), default `AUTO`
  - `lastStaffInterventionAt`: timestamp with time zone

#### AI Receptionist & Knowledge Base (`src/features/ai/`)
- `src/features/ai/prompts/receptionist-reply.prompt.ts`: Specialized prompt for "Alty – The Art of the Skin" Italian PMU receptionist.
- `src/features/ai/domain/italian-validator.ts`: Heuristic and NLP validator ensuring response is exclusively natural Italian.
- `src/features/ai/domain/safety-evaluator.ts`: Detects medical contraindications, unverified pricing, and requests human escalation.
- `src/features/ai/server/knowledge-base.ts`: CRUD, semantic/keyword matching, and seed importer for approved PMU knowledge.
- `src/features/ai/server/auto-reply-worker.ts`: Worker execution handler for `ai.generate-auto-reply.v1`.
- `src/features/ai/server/auto-reply-dispatcher.ts`: Messaging window verification and channel dispatch (Instagram/WhatsApp).

#### Webhook Integration (`src/features/instagram/` & `src/features/whatsapp/`)
- Connect `src/features/instagram/server/orchestrator.ts` and `src/features/whatsapp/server/orchestrator.ts` to enqueue `ai.generate-auto-reply.v1` upon valid inbound message creation.

#### Operator Controls & UI (`src/features/ai/components/` & `src/features/conversations/components/`)
- `studio-ai-settings-card.tsx`: Master toggle, emergency kill switch, default conversation mode.
- `knowledge-base-manager.tsx`: Studio PMU knowledge base editor.
- `conversation-mode-selector.tsx`: Per-conversation mode switcher (`AUTO` / `HUMAN` / `PAUSED`).
- `ai-response-audit-table.tsx`: Execution logs, token costs, safety flags, and escalations.

### Risks & Mitigations
- **Meta 24h Window Expiration**: Outbox worker checks message timestamp against 24h window before calling Meta APIs; logs expiration without retrying indefinitely.
- **Competing AI and Staff Responses**: Immediate mode transition to `HUMAN` on staff reply, with optimistic lock and `lastStaffInterventionAt` check before AI dispatch.
- **Medical Misinformation**: Strict prompt guardrails + post-generation safety validator automatically diverting contraindications to human tasks.

# Testing

### Validation Approach
Automated testing using Vitest covering database isolation, language policies, knowledge matching, outbox pipeline reliability, safety guardrails, and operator controls.

### Key Scenarios
1. **Italian-Only Response Generation**:
   - Inbound message in Russian: "Сколько держится перманент бровей и больно ли это?" -> Output is verified to be 100% natural Italian explaining powder brows longevity and comfort.
   - Inbound message in English: "Can I get lip blush if I had fillers last week?" -> Output is in Italian explaining the 4-week post-filler waiting period.
2. **PMU Knowledge Retrieval**:
   - Inquiries about eyeliner aftercare return approved studio aftercare instructions.
   - Pricing inquiries quote only approved catalog prices when permitted by studio rules.
3. **Medical Escalation**:
   - Inquiries mentioning pregnancy, blood thinners, keloid scarring, or active herpes trigger immediate `HUMAN` handoff and urgent staff task creation.
4. **Auto/Human/Paused Mode Transitions**:
   - `AUTO` sends message automatically.
   - Staff manual reply switches conversation to `HUMAN` and suppresses further AI replies.
   - `PAUSED` mode skips AI dispatch.
   - `emergencyKillSwitch` instantly suppresses all automated sending.
5. **Webhook Deduplication & Echo Suppression**:
   - Duplicate webhook delivery payloads are deduplicated without generating duplicate replies.
   - Outbound delivery status updates and self-echo events produce zero AI trigger jobs.

### Edge Cases
- **Meta 24-Hour Window Expiration**: Inbound message older than 24 hours fails gracefully without spamming the provider.
- **Provider Outage / HTTP 429**: Outbox worker executes exponential backoff and marks job failed after max attempts without crashing the webhook endpoint.
- **Multi-Tenant Isolation**: Studio B cannot access Studio A's knowledge base entries or conversation summaries.

# Delivery Steps

### ✓ Step 1: Phase A: PMU Knowledge Base & Italian Response Policy
Establish the PostgreSQL schema extensions, Italian receptionist prompt templates, language verification guardrails, and studio-scoped PMU knowledge base repository.

- Create database schema migrations in `src/db/schema.ts` for:
  - `studioKnowledgeBase`: table with `id`, `studioId`, `category` (e.g. `brows`, `lips`, `eyeliner`, `touch_up`, `removal`, `consultation`, `aftercare`, `pricing`, `policies`), `title`, `contentIt`, `keywords`, `isApproved`, `version`, `createdAt`, `updatedAt`.
  - `studioAiSettings`: table with `id`, `studioId`, `autoReplyEnabled`, `emergencyKillSwitch`, `defaultMode` (`AUTO` | `HUMAN` | `PAUSED`), `italianStrictValidation`, `allowedQuoteServices`, `createdAt`, `updatedAt`.
  - Add `autoReplyMode` (`AUTO` | `HUMAN` | `PAUSED`) column and `lastStaffInterventionAt` to `conversations` table.
- Implement PMU knowledge base service in `src/features/ai/server/knowledge-base.ts` supporting studio-scoped lookup, keyword matching, versioning, and approved historical knowledge seeding for "Alty – The Art of the Skin".
- Build Italian receptionist prompt in `src/features/ai/prompts/receptionist-reply.prompt.ts` with strict studio persona, tone, and Italian-only response constraints.
- Implement Italian language validator in `src/features/ai/domain/italian-validator.ts` verifying that AI output is exclusively in Italian before dispatch.
- Add unit tests for knowledge retrieval and Italian language validation in `tests/unit/ai-receptionist-policy.test.ts`.

###   Step 2: Phase B: Persistent AI Job Pipeline & Conversation Memory
Build the background event pipeline and conversation memory retrieval system using the transactional outbox.

- Define outbox job handler `ai.generate-auto-reply.v1` in `src/server/events/registry.ts`.
- Implement conversation context assembler in `src/features/ai/domain/context-assembler.ts` to retrieve bounded conversation history, customer profile, and active treatment cycle context while strictly isolating tenant `studioId`.
- Implement background job worker execution logic in `src/features/ai/server/auto-reply-worker.ts`:
  - Fetch conversation context and relevant PMU knowledge base entries.
  - Acquire distributed lock / idempotency check per conversation to prevent concurrent duplicate AI generations.
  - Call OpenAI via `ProductionAiAdapter` with structured output schema (`ReplyGenerationResult`).
- Hook inbound webhook orchestrators (`src/features/instagram/server/orchestrator.ts` and `src/features/whatsapp/server/orchestrator.ts`) to enqueue `ai.generate-auto-reply.v1` upon persisting new inbound customer messages if studio and conversation are eligible.
- Add unit and integration tests for outbox enqueueing, conversation history summarization, and studio isolation in `tests/integration/ai-auto-reply-pipeline.test.ts`.

###   Step 3: Phase C: Automatic Sending & Safety Guardrails
Implement automatic outbound message dispatching, messaging window checks, medical contraindication escalations, and human takeover suspensions.

- Implement safety evaluator in `src/features/ai/domain/safety-evaluator.ts`:
  - Detect medical contraindications (pregnancy, anticoagulants, keloids, diabetes, allergies, acute skin conditions) and trigger human escalation tasks.
  - Detect prohibited commitments (unverified pricing, booking confirmations, diagnosis).
- Implement outbound dispatch service in `src/features/ai/server/auto-reply-dispatcher.ts`:
  - Verify Meta 24-hour messaging window for WhatsApp / Instagram.
  - Validate conversation mode is `AUTO` and studio `emergencyKillSwitch` is false.
  - Check that no manual staff reply was sent after the inbound message (`lastStaffInterventionAt`).
  - Dispatch message via `getWhatsAppClient().sendTextMessage()` or Instagram Send API.
  - Persist outbound `conversationMessages` with `direction: "OUTBOUND"` and `providerMetadata: { isAutomated: true, promptVersion }`.
- Automatically transition conversation `autoReplyMode` to `HUMAN` when staff sends a manual reply in `src/features/conversations/server/service.ts`.
- Add integration tests for medical escalation, messaging window expiry, and staff takeover suspension in `tests/integration/ai-safety-rules.test.ts`.

###   Step 4: Phase D: Admin Settings & Operator Controls
Build operator CRM controls for studio AI configuration, conversation mode toggling, knowledge base management, and audit logs.

- Implement server actions in `src/features/ai/server/actions.ts`:
  - `updateStudioAiSettings(settings)`
  - `toggleEmergencyKillSwitch(studioId, enabled)`
  - `updateConversationAutoReplyMode(conversationId, mode)`
  - `upsertKnowledgeBaseEntry(entry)`
  - `deleteKnowledgeBaseEntry(id)`
- Create CRM settings UI components:
  - `StudioAiSettingsCard` in `src/features/ai/components/studio-ai-settings-card.tsx` (global auto-reply toggle, emergency kill switch, default mode).
  - `ConversationAutoReplyBadge` & Mode Selector in `src/features/conversations/components/conversation-mode-selector.tsx`.
  - `KnowledgeBaseManager` in `src/features/ai/components/knowledge-base-manager.tsx` (editable approved PMU topics, pricing, aftercare).
  - `AiResponseAuditTable` in `src/features/ai/components/ai-response-audit-table.tsx` displaying run history, token usage, safety flags, and escalation reasons.
- Add permissions check (`PERMISSIONS.STUDIO_SETTINGS_UPDATE`) to ensure only authorized studio administrators can update knowledge and settings.

###   Step 5: Phase E: End-to-End Tests & Production Rollout
Execute full end-to-end test suite and verification covering all channels, languages, edge cases, and safety rules.

- Write end-to-end integration tests in `tests/integration/pmu-ai-receptionist-e2e.test.ts`:
  - Inbound Russian and English queries receiving natural Italian responses.
  - Knowledge retrieval accuracy for PMU brows, lips, eyeliner, touch-ups, aftercare, and pricing.
  - Webhook deduplication and prevention of duplicate outbound responses.
  - Out-of-window Meta messaging rejection handling.
  - Emergency kill switch and conversation `PAUSED`/`HUMAN` mode suppression.
  - Medical symptom escalation creating urgent staff tasks.
  - Ignored echo messages, delivery receipts, and internal notes.
- Verify zero regressions across existing WhatsApp and Instagram manual messaging and treatment cycle workflows.
- Run typecheck (`tsc --noEmit`), lint (`npm run lint`), and full test suite (`npm run test`).