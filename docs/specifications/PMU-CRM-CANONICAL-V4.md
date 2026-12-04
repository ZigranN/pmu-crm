# PMU CRM — CANONICAL IMPLEMENTATION SPECIFICATION v4.0

**Статус:** основной документ реализации
**Назначение:** единый источник требований для дальнейшей разработки PMU CRM и последовательной работы через Junie Pro
**Цель:** довести существующий проект от текущего foundation до production-ready CRM для салона перманентного макияжа без переписывания уже качественно реализованных модулей.

---

# 0. СТАТУС ЭТОГО ДОКУМЕНТА

Этот документ заменяет как рабочее ТЗ:

- старый Master Specification;
- Implementation Roadmap;
- Remaining Specification;
- старый checklist;
- старую coverage matrix.

Они сохраняются только как исторические документы и источник контекста.

Если старое ТЗ противоречит этому документу:

**используется этот документ.**

Приоритет требований:

1. фактическая бизнес-логика салона;
2. этот Canonical Specification;
3. явно принятые последующие уточнения;
4. существующий код;
5. старые документы.

Если существующий код противоречит этому ТЗ — код подлежит migration/refactor.

Если бизнес-решение не определено:

- не выдумывать silently;
- делать configurable, если возможно;
- либо fail safely;
- либо вынести как unresolved decision.

---

# 1. ГЛАВНАЯ БИЗНЕС-ЦЕЛЬ

CRM должна обеспечивать полный путь клиента без ручного переноса данных между независимыми разделами:

**Lead**
**→ Qualification**
**→ Consultation**
**→ Master Decision**
**→ Treatment Cycle**
**→ Booking**
**→ Acconto**
**→ Session 1**
**→ Payment**
**→ Post-care**
**→ Check-in**
**→ Session 2**
**→ Control**
**→ Completion**
**→ Review**
**→ Refresh.**

Отдельно должны работать:

- Total Face;
- Remover;
- Custom Offer;
- Paid Correction;
- Free Correction;
- Human Takeover;
- AI-operated client flow;
- Google Calendar;
- WhatsApp и другие communication channels.

Функция не считается реализованной только потому, что:

- создана таблица;
- добавлено поле;
- появилась кнопка;
- появилась страница;
- создан mock;
- добавлен enum.

Для каждого workflow требуется:

**Trigger → Validation → Permissions → Business Guards → Transaction → Audit → Events → Error Handling → User-visible Result.**

Исходный Master уже правильно фиксировал именно такой критерий workflow, а не наличие экранов.

---

# 2. АРХИТЕКТУРНЫЕ ИНВАРИАНТЫ

## 2.1. Один бизнес-command на одну операцию

UI, AI, Google Calendar, automation и integration не должны иметь собственные варианты бизнес-логики.

Примеры:

- `bookAppointment()`
- `rescheduleAppointment()`
- `cancelAppointment()`
- `postPayment()`
- `refundPayment()`
- `completeProcedureSession()`
- `transitionTreatmentCycle()`
- `createTotalFacePackage()`
- `recordMedicalClearance()`

Любой caller использует одинаковый command.

Различаются только:

- actor;
- origin;
- permissions;
- metadata.

---

## 2.2. Command execution pattern

Критические commands выполняются по схеме:

1. authenticate actor;
2. resolve active Studio server-side;
3. authorize capability;
4. validate input;
5. start transaction;
6. lock/load current state;
7. повторно проверить membership/scope;
8. проверить business invariants;
9. выполнить mutation;
10. записать audit;
11. создать domain event/outbox;
12. сохранить idempotency receipt;
13. commit;
14. только после commit выполнить external side effect через worker.

---

## 2.3. Tenant isolation

Studio никогда не определяется:

- из недоверенного `studioId` формы;
- из AI arguments;
- из query string без server validation;
- как `first active studio`.

У пользователя может быть несколько Studio memberships.

Всегда должен существовать:

**Explicit Active Studio Context.**

---

## 2.4. Источник бизнес-состояния клиента

`Client.clientStatus` больше не является source of truth.

Source of truth:

**TreatmentCycle.stage.**

Один Client может одновременно иметь:

- Brows → Second Session;
- Lips → Thinking;
- Eyes → Consultation.

Legacy `clientStatus`:

- либо read-only;
- либо derived summary;
- либо migration-only compatibility field.

Новые workflows не могут изменять его как независимый бизнес-status.

---

## 2.5. Treatment Cycle

**Одна зона = один Treatment Cycle.**

Поддерживаются:

- STANDARD\_PMU;
- REFRESH;
- REMOVER;
- PAID\_CORRECTION.

Один Client может иметь одновременно несколько cycles.

---

## 2.6. Appointment

Appointment = один физический/дистанционный визит.

Один Appointment может содержать несколько Treatment Cycles через appointment items/relations.

Appointment и Procedure Session — разные понятия.

---

## 2.7. Money

Все суммы:

**integer cents.**

Не использовать JS float как financial source of truth.

Финансовая история immutable.

---

## 2.8. Audit

Audit является частью critical transaction.

Если mandatory audit не записался:

**critical mutation rollback.**

---

## 2.9. External effects

WhatsApp, Google Calendar, notifications, reminders и AI outbound:

только через durable outbox/worker.

Сначала commit CRM state.

Потом external effect.

---

## 2.10. Idempotency

Критические команды обязаны поддерживать:

- request/idempotency key;
- payload fingerprint/hash;
- command ID;
- result reference.

Повтор того же запроса возвращает исходный результат.

---

# 3. DEFINITION OF DONE ДЛЯ КАЖДОГО ШАГА

Каждый шаг считается DONE только при выполнении всех применимых пунктов:

1. schema/model реализована;
2. additive migration создана;
3. server validation реализована;
4. permissions реализованы;
5. Studio scope реализован;
6. Master/client scope реализован;
7. transaction boundaries проверены;
8. audit реализован;
9. idempotency реализована для critical commands;
10. error paths обработаны;
11. outbox используется для external effects;
12. UI реализован, если входит в scope;
13. mobile behavior проверен;
14. typecheck проходит;
15. lint проходит;
16. build проходит;
17. unit tests проходят;
18. integration tests проходят;
19. PostgreSQL concurrency tests проходят там, где требуется;
20. Playwright/E2E проходит для пользовательского workflow;
21. existing functionality не сломана;
22. migrations проверены fresh DB;
23. migrations проверены upgrade DB;
24. changed files перечислены;
25. migrations описаны;
26. known limitations перечислены;
27. manual verification steps описаны;
28. acceptance evidence предоставлен.

Junie Pro после каждого шага должен возвращать:

- Summary;
- Changed Files;
- DB Changes;
- Business Rules;
- Security Impact;
- Tests Added;
- Commands Run;
- Results;
- Known Limitations;
- Manual Verification;
- Acceptance Evidence.

---

# PHASE 0 — REPOSITORY & BASELINE FREEZE

## 0.1. Canonical repository snapshot

Цель:

точно определить код, от которого продолжается работа.

Проверить:

- branch;
- commit;
- working tree;
- package lock;
- migration journal;
- current schema;
- test count;
- CI config.

Создать:

`docs/phase4/CANONICAL-BASELINE.md`

Зафиксировать:

- commit;
- Node version;
- Next version;
- PostgreSQL version;
- Drizzle version;
- migration head;
- known open defects.

### DONE

Один exact commit является baseline будущих шагов.

---

## 0.2. Migration chain verification

Проверить всю `drizzle/` цепочку.

Требуется:

- journal;
- snapshots;
- SQL;
- schema.ts;
- relations.ts;
- fresh database test;
- upgrade test.

Не переписывать старые migrations.

### DONE

Fresh и upgrade database приходят к одной target schema.

---

## 0.3. Full baseline test run

Выполнить:

- typecheck;
- lint;
- build;
- unit;
- integration;
- migration;
- PostgreSQL;
- Playwright.

Зафиксировать результаты.

---

# PHASE 1 — SECURITY & TENANT HARDENING

Это blocking phase.

Новые business modules не строить поверх неправильного tenant/security foundation.

---

## 1.1. Explicit Active Studio Context

Устранить `first active studio` fallback.

Создать server-side active Studio selection.

Требования:

- пользователь видит только memberships;
- выбранная Studio валидируется сервером;
- inactive membership запрещён;
- inactive Studio запрещена;
- Studio selection нельзя подменить request payload;
- multi-Studio пользователь может явно переключить Studio.

### Tests

- Studio A → Studio B switch;
- forged Studio ID;
- removed membership;
- inactive Studio;
- stale session;
- MASTER multiple Studio memberships.

---

## 1.2. Generic upload authorization

Закрыть generic upload endpoint.

Все upload flows должны использовать единый policy.

Проверять:

- authenticated session;
- active membership;
- capability;
- Studio;
- resource ownership;
- client/master scope;
- MIME allowlist;
- file size;
- actual content signature;
- quota/rate limit.

Provider I/O нельзя выполнять до authorization.

---

## 1.3. Unified Upload Policy

Создать один reusable upload contract для:

- avatar;
- client media;
- consent;
- medical document;
- message attachment.

Разные resource types получают разные policies.

---

## 1.4. Private Media Delivery

Медицинские фото, лицо клиента, consent и документы не должны раздаваться обычным permanent public URL.

Реализовать:

`authorized request → permission check → sensitive access log → short-lived signed delivery`.

Проверить:

- cross-tenant denial;
- expired URL;
- archived media;
- revoked membership;
- audit failure;
- direct provider access.

---

## 1.5. Dependency Security Gate

Провести актуальный dependency audit.

Нельзя делать blind:

`npm audit fix --force`.

Для applicable critical/high:

- update;
- remove;
- mitigate;
- документировать reason.

Добавить CI dependency gate.

---

# PHASE 2 — CANONICAL DOMAIN STATE CLEANUP

## 2.1. Legacy Client Status retirement

Перевести `clientStatus` в:

- compatibility-only;
- read-only;
- derived UI state.

Удалить business mutations, которые независимо меняют Client status.

Все pipeline transitions работают только через Treatment Cycle.

---

## 2.2. Appointment legacy model preparation

Определить новый Appointment contract.

Подготовить schema к:

- items;
- version;
- lifecycle status;
- reschedule history;
- booking origin;
- confirmation;
- hold;
- Google mapping.

Не реализовывать booking ещё.

---

## 2.3. Legacy financial fields classification

Пометить:

- authoritative;
- derived cache;
- deprecated;
- migration-only.

Ни `client.balance`, ни LTV cache, ни old payment flag не являются financial source of truth.

---

## 2.4. Merge registry expansion contract

Все новые таблицы с `clientId` обязаны:

- быть зарегистрированы в merge registry;
- поддерживать canonical client;
- сохранять provenance;
- поддерживать aliases;
- иметь integration tests.

---

# PHASE 3 — MEDICAL & CONSENT V2

## 3.1. Medical Revision

Medical questionnaire должна иметь immutable revision/version.

При significant change:

создаётся новая revision.

---

## 3.2. Medical Clearance

Создать отдельную сущность решения.

Минимум:

- cycleId;
- medicalRevisionId;
- status;
- actor;
- decidedAt;
- reason;
- audit reference.

Statuses:

- APPROVED;
- NOT\_APPROVED;
- REVIEW\_REQUIRED.

Permissions:

- Owner — write;
- Master — write assigned clients;
- Admin — read;
- AI — none.

---

## 3.3. Significant Medical Change Policy

Medical fields классифицируются:

- clinically significant;
- administrative/non-significant.

Significant change после clearance:

→ active future relevant cycles получают `REVIEW_REQUIRED`.

Нельзя автоматически делать NOT\_APPROVED.

---

## 3.4. Media V2 relations

Media связать с:

- Client;
- Zone;
- Cycle;
- Appointment;
- source;
- verification;
- type.

Types минимум:

- PRE\_CONSULTATION;
- BEFORE;
- IMMEDIATELY\_AFTER;
- HEALED\_RESULT;
- REMOVER\_PROGRESS;
- CONSENT;
- DOCUMENT.

Inbound channel media:

`UNVERIFIED`.

---

## 3.5. Procedure media requirements

Для PMU:

- BEFORE required;
- IMMEDIATELY\_AFTER required;
- HEALED\_RESULT expected.

Если BEFORE/AFTER отсутствует:

процедуру можно завершить только через explicit human override:

- reason;
- audit;
- Needs Attention.

HEALED\_RESULT никогда не блокирует control.

---

## 3.6. Consent Signature

Реализовать finger signature для mobile/tablet.

---

## 3.7. Immutable Consent PDF

Хранить:

- version;
- signedAt;
- signer;
- PDF;
- hash;
- zonesCovered;
- documentVersion;
- status.

Statuses:

- VALID;
- REVIEW\_REQUIRED;
- SUPERSEDED.

Физический delete запрещён.

---

## 3.8. Consent Zone Coverage

Если новое treatment cycle относится к зоне, которой нет в signed `zonesCovered`:

требуется новая consent version/signature.

---

## 3.9. Consent Review

Через 2 года:

`REVIEW_REQUIRED`.

Если изменений нет:

`Confirm still valid`.

Original `signedAt` не меняется.

---

# PHASE 4 — CALENDAR & AVAILABILITY ENGINE

## 4.1. Working Schedule Model

Настройки Studio/Master.

Default:

- Mon–Fri;
- lunch 12:30–14:30;
- weekend closed.

Dated override имеет приоритет.

---

## 4.2. Holidays

Итальянские государственные праздники.

Owner/Admin может сделать override.

---

## 4.3. Vacations / Blocks

Поддержать:

- vacation ranges;
- dated blocks;
- external busy;
- explicit override.

---

## 4.4. Duration Rules

Default:

- Consultation 30;
- First PMU 120;
- Second PMU 60;
- Refresh 60;
- Remover 60;
- PMU Control 30;
- Remover Review 30.

Длительности должны быть configuration-ready.

---

## 4.5. Availability Engine

Создать:

`getAvailability()`.

Учитывать:

- Europe/Rome;
- UTC storage;
- DST;
- working hours;
- lunch;
- holidays;
- vacations;
- appointments;
- holds;
- external busy;
- manual blocks.

---

## 4.6. Preferred Slot Ranking

Preferred times не являются hard restriction.

Они только повышают ranking.

---

## 4.7. Atomic Booking

Создать:

`bookAppointment()`.

Нужна PostgreSQL transactional collision protection.

Нельзя:

`SELECT free → потом insert`

без DB-level защиты.

### Acceptance

Два concurrent запроса одного интервала:

- первый success;
- второй conflict.

---

# PHASE 5 — APPOINTMENT LIFECYCLE

## 5.1. Appointment Items

Appointment может включать несколько Treatment Cycles.

---

## 5.2. Appointment Status Model

Current statuses:

- SCHEDULED;
- AWAITING\_ACCONTO;
- CONFIRMED;
- CONFIRMATION\_MISSING;
- COMPLETED;
- CANCELLED\_BY\_CLIENT;
- CANCELLED\_BY\_STUDIO;
- NO\_SHOW.

`RESCHEDULED` не является current status.

---

## 5.3. Reschedule Command

Создать:

`rescheduleAppointment()`.

Сохранять:

- old start/end;
- new start/end;
- reason;
- actor;
- timestamp.

Appointment identity не меняется.

---

## 5.4. Cancellation

Создать:

`cancelAppointment()`.

Физический delete запрещён.

---

## 5.5. No-show

Human command:

`markNoShow()`.

Не влияет автоматически на deposit.

---

## 5.6. Auto Completion

Appointment после endAt может стать COMPLETED, если:

- не cancelled;
- не no-show;
- version не изменилась.

Но это не завершает clinical procedure.

---

## 5.7. Lateness

Если клиент сообщает об опоздании:

- appointment остаётся активным;
- Master/Admin получает notification/task;
- AI не переносит запись автоматически.

---

## 5.8. Soft Hold

Procedure slot может быть временно удержан.

+2h:

alert.

+8h:

second alert.

CRM не освобождает hold автоматически в P0.

---

# PHASE 6 — PAYMENT LEDGER

## 6.1. Immutable Ledger

Создать единственный financial source of truth.

Transaction types минимум:

- RECEIPT;
- REFUND;
- CREDIT\_ALLOCATION;
- CREDIT\_RELEASE;
- ADJUSTMENT;
- REVERSAL.

---

## 6.2. Payment Methods

- CASH;
- CARD;
- BANK\_TRANSFER;
- OTHER.

---

## 6.3. Split Payments

Поддерживать любое количество postings.

---

## 6.4. Deposit Receipt

Deposit €50 — одна реальная RECEIPT transaction.

Перенос его между cycles/packages не создаёт новую receipt.

---

## 6.5. Client Credit

Unallocated money хранится как client credit.

Credit можно allocation-ить на новый cycle/package.

---

## 6.6. Cancellation / No-show Deposit Policy

CRM не сжигает deposit автоматически.

Решение человека:

- сохранить credit;
- allocation;
- refund;
- adjustment.

---

## 6.7. Refund

Только Owner.

Поддержать:

- full;
- partial.

Refund связан с original receipt.

Нельзя refund больше refundable remainder.

---

## 6.8. Balance

Balance — derived.

Никогда не editable field.

---

## 6.9. Payment Check

После procedure CRM требует проверить оплату.

Если payment отсутствует:

Needs Attention.

---

## 6.10. Daily Financial Report

Europe/Rome business day.

Показывать:

- cash;
- card;
- transfer;
- other;
- receipts;
- refunds;
- credits;
- balance;
- missing payments;
- pending deposits.

---

# PHASE 7 — PMU PROCEDURE ENGINE

## 7.1. Complete Procedure Session Command

Создать:

`completeProcedureSession()`.

Clinical completion всегда human-triggered.

---

## 7.2. Session 1

При completion:

- сохраняется actual performedAt;
- обновляется `lastPerformedPmuAt`;
- проверяются media requirements;
- создаются events;
- запускаются post-care/check-in jobs.

---

## 7.3. Session 2 Window

Session 2 включена в agreed price, если выполнена не позднее 60 дней от Session 1 этой зоны.

---

## 7.4. After 60 Days

После 60 дней CRM:

- не рассчитывает цену;
- создаёт attention;
- требует human decision.

Master:

определяет clinical need.

Owner:

задаёт price/duration/comment.

---

## 7.5. Paid Correction

Создать отдельный linked cycle type:

PAID\_CORRECTION.

---

## 7.6. Control

После Session 2:

создаётся durable task предложить control примерно +30 дней.

Appointment создаётся только после выбора/подтверждения времени.

---

## 7.7. Control Outcomes

- CYCLE\_COMPLETED;
- FREE\_CORRECTION\_APPROVED;
- PAID\_CORRECTION.

---

## 7.8. Free Correction

Human-only.

Ориентир:

45 дней от control decision.

Это warning, не automatic denial.

---

# PHASE 8 — TOTAL FACE & REMOVER

## 8.1. Total Face Atomic Creation

Создать:

`createTotalFacePackage()`.

В одной transaction:

- 1 package;
- Brows cycle;
- Eyes cycle;
- Lips cycle;
- agreed total €1400;
- internal allocation 500/400/500;
- one €50 deposit requirement.

---

## 8.2. Total Face Deadline

Anchor:

первая фактически выполненная зона.

Preferred:

1–2 недели.

Maximum target:

30 дней.

---

## 8.3. Deadline Exceeded

После 30 дней:

- event;
- task.

Никакого automatic repricing.

---

## 8.4. Package Extension

Owner/Admin:

`extendPackageDeadline()`

с обязательной причиной.

---

## 8.5. Zone Withdrawal

Human-only.

После manual repricing:

- financial obligations меняются;
- ledger receipts не переписываются;
- allocations можно изменить.

---

## 8.6. Remover Session

Remover:

- separate linked cycle;
- variable sessions;
- €100 per completed visit;
- 60 min;
- no deposit.

---

## 8.7. Remover Media

После каждого session required photo.

Override только human + reason + attention.

---

## 8.8. Remover Review

Target:

\~30 дней.

После 45:

overdue alert.

Но review не запрещается.

---

## 8.9. Remover Outcomes

- REPEAT\_REMOVER;
- READY\_FOR\_PMU;
- WAIT\_AND\_REASSESS;
- STOP\_TREATMENT.

READY\_FOR\_PMU:

возвращает original PMU cycle.

Не создавать новый дублирующий PMU lead/cycle.

---

# PHASE 9 — NEEDS ATTENTION ENGINE

Создать единый durable task engine.

Task минимум:

- category;
- severity;
- Studio;
- Client;
- Cycle;
- Appointment;
- assigned role/user;
- dueAt;
- resolvedAt;
- resolution;
- dedupKey.

---

## 9.1. Required Categories

Минимум:

- confirmation missing;
- acconto missing;
- payment missing;
- consultation result missing;
- urgent complaint;
- message failed;
- second session overdue;
- control due;
- healed photo missing;
- remover review due;
- refresh;
- package deadline;
- medical review;
- consent review;
- calendar conflict;
- required media missing.

---

## 9.2. Deduplication

Одна причина → одна open task.

---

## 9.3. Resolution

Когда underlying condition исчезает:

task закрывается автоматически или через explicit resolution.

---

# PHASE 10 — CONVERSATIONS & CHANNEL TRANSPORT

## 10.1. Conversation Model

- Studio;
- Client;
- channel;
- external thread;
- takeover mode.

---

## 10.2. Message Model

- direction;
- body;
- timestamp;
- external ID;
- actor;
- status;
- provider metadata.

---

## 10.3. Delivery Status

- QUEUED;
- SENT;
- DELIVERED;
- READ;
- FAILED.

FAILED:

→ Needs Attention.

---

## 10.4. Attachments

Message → Media.

---

## 10.5. Provider Adapter Contract

Business domain не знает provider-specific API.

---

## 10.6. WhatsApp

Реализовать:

- webhook signature verification;
- inbound dedup external ID;
- outbound correlation;
- provider message ID;
- media inbound;
- failure reconciliation.

---

## 10.7. Instagram / Facebook / Website

Использовать тот же adapter contract.

Channel отображается как working только если реально configured.

---

# PHASE 11 — AUTOMATIONS

## 11.1. Confirmation

После booking:

- date;
- time;
- address.

-24h reminder.

Morning repeat при отсутствии confirmation.

Нет ответа:

`CONFIRMATION_MISSING`.

Appointment не отменяется.

---

## 11.2. Reschedule Job Invalidation

Reschedule инвалидирует старые reminder jobs.

---

## 11.3. Lip Pre-care

-7d.

-3d.

---

## 11.4. Post-care

После Session 1 и Session 2.

По каждой выполненной зоне.

---

## 11.5. Day-3 Check-in

Один automated check-in.

No response:

`NO_RESPONSE`.

Второй automated check-in не отправлять.

---

## 11.6. Healed Photo

За 3 дня до control.

Если фото отсутствует:

Needs Attention.

Control не отменяется.

---

## 11.7. Review Request

Two-session:

после Session 2.

One-session:

примерно через 30 дней.

Complaint:

pause.

---

## 11.8. Refresh Engine

Anchor:

`lastPerformedPmuAt` конкретной зоны.

Через 1 год:

initial offer.

Затем:

максимум 6 monthly follow-ups.

Итого максимум:

**1 initial + 6 follow-ups.**

---

## 11.9. Refresh Opt-out

Client может:

- decline current campaign;
- do\_not\_remind current campaign;
- persistent refresh opt-out.

Новая PMU procedure создаёт новый refresh lifecycle, если нет permanent opt-out.

---

# PHASE 12 — GOOGLE CALENDAR

## 12.1. OAuth per Master

У каждого Master свой Google Calendar connection.

Tokens:

secure/encrypted.

---

## 12.2. CRM → Google

Appointment → one Google event mapping.

Только через outbox.

---

## 12.3. Google → CRM

Webhook = notification.

После webhook:

incremental sync.

---

## 12.4. Private Google Events

В CRM только busy interval.

Не импортировать sensitive title/details.

---

## 12.5. Google Reschedule

Google изменение времени:

не bypass-ит CRM booking rules.

Если новый interval валиден:

использовать `rescheduleAppointment()`.

Если invalid/conflict:

- CRM сохраняет старое authoritative время;
- сохраняет proposed external change;
- создаёт `calendar_conflict`.

---

## 12.6. Google Restrictions

Google никогда не меняет:

- payment;
- medical;
- consent;
- procedure status;
- treatment decision.

---

# PHASE 13 — AI FOUNDATION

AI делать только после готовности:

- booking;
- ledger;
- clinical commands;
- conversations;
- automations.

---

## 13.1. Knowledge Base

Entities:

- Documents;
- Versions;
- Chunks;
- Embeddings.

States:

- DRAFT;
- APPROVED;
- ARCHIVED.

Runtime использует только APPROVED.

---

## 13.2. Provider Abstraction

Основной provider:

OpenAI API.

Model/config не hardcode.

---

## 13.3. Context Builder

Передавать только scoped context:

- admin client data;
- assigned master;
- active cycles;
- appointments;
- allowed financial status;
- recent messages;
- approved knowledge.

Не передавать всю medical form без необходимости.

---

## 13.4. Tool Registry

AI получает только typed allowlisted tools.

AI не получает:

- SQL;
- shell;
- generic CRUD;
- secrets;
- arbitrary URL access.

---

## 13.5. Price Policy

AI может сообщать точную цену только если одновременно:

- service ACTIVE;
- price fixed;
- price approved/current;
- `quoteMode = FIXED`;
- нет negotiated/custom context.

AI не может:

- придумывать цену;
- сообщать устаревшую цену;
- давать скидку;
- менять цену;
- оценивать диапазон при quote-required service.

---

## 13.6. Medical Policy

AI:

- не делает clearance;
- не диагностирует;
- не принимает medical decision;
- не назначает лечение.

---

## 13.7. AI Booking

После явного согласия клиента AI может вызвать общий:

`bookAppointment()`.

Human approval для стандартного booking не нужен.

---

## 13.8. Master Assignment

AI не назначает нового Master по собственной инициативе.

Допустимо:

- existing assigned Master;
- explicit client preference;
- Admin/Owner assignment.

---

## 13.9. Exceptional Slot

AI:

не открывает нестандартный interval.

Создаёт:

`exception_requested`.

---

# PHASE 14 — HUMAN TAKEOVER & AI SAFETY

## 14.1. Modes

- AI\_ACTIVE;
- MASTER\_TAKEOVER;
- AI\_ASSIST;
- RETURN\_TO\_AI.

---

## 14.2. Takeover

После takeover:

AI не отправляет autonomous outbound.

---

## 14.3. Pending Outbound

Queued AI messages при takeover:

cancel/stale.

---

## 14.4. Return to AI

Старые stale messages не восстанавливаются.

Следующий ответ генерируется заново из актуального context.

---

## 14.5. Complaint

Атомарно:

1. MASTER\_TAKEOVER;
2. urgent task;
3. notification;
4. pause review/promotional automation.

Operational appointment reminders могут продолжаться, если безопасны.

---

## 14.6. AI Assist

AI создаёт draft.

Human нажимает Send.

---

# PHASE 15 — AI MEMORY / OBSERVABILITY / EVALUATION

## 15.1. Structured Summary

Хранить:

- intent;
- zones;
- previous PMU;
- open questions;
- promised actions;
- current decision.

Summary не является source of truth.

---

## 15.2. Execution Trace

Хранить:

- executionId;
- provider;
- model;
- promptVersion;
- policyVersion;
- knowledgeVersions;
- toolRegistryVersion;
- tools;
- results;
- outbound;
- escalation;
- audit refs.

Не хранить chain-of-thought.

---

## 15.3. Evaluation Dataset

Human-reviewed scenarios.

Target:

примерно 180 meaningful cases.

---

## 15.4. AI Release Gate

Проверять:

- intent;
- tool use;
- forbidden tools;
- grounding;
- language;
- price;
- medical;
- booking race;
- takeover;
- complaint;
- injection attempts.

P0 AI release:

**zero critical policy violations в approved eval suite.**

---

# PHASE 16 — DASHBOARD & CLIENT TIMELINE

## 16.1. Today Dashboard

Главный экран:

Today Calendar.

Показывать:

- time;
- client;
- zones;
- Master;
- appointment type;
- status;
- deposit;
- received;
- balance.

---

## 16.2. Week View

Calendar week.

Master filter.

---

## 16.3. Needs Attention

Показывать все open durable tasks.

---

## 16.4. Client Timeline

Единая paginated chronology:

- messages;
- appointments;
- reschedules;
- cycle stage;
- payments;
- medical;
- consent;
- media;
- AI/human handoff;
- audit-relevant actions.

Stable ordering.

---

## 16.5. Mobile Production Pass

Проверить:

- 360px;
- 390px;
- 430px.

Без horizontal scroll.

Критические workflows:

- открыть клиента;
- booking;
- reschedule;
- payment;
- media;
- stage;
- clearance;
- balance;
- takeover.

---

# PHASE 17 — PRIVACY / EXPORT / RETENTION

## 17.1. Export

Owner controlled.

Включить:

- identity;
- cycles;
- appointments;
- ledger;
- documents;
- media refs;
- messages;
- history.

---

## 17.2. Anonymisation

Workflow:

1. preview;
2. approval;
3. determine eligible fields;
4. anonymise/delete eligible data;
5. preserve required history;
6. audit.

---

## 17.3. Retention

Не hardcode юридические сроки.

Studio/legal policy configuration.

---

# PHASE 18 — OPERATIONS & DISASTER RECOVERY

## 18.1. DB Backup

Документировать:

- backup;
- schedule;
- retention;
- encryption;
- access.

---

## 18.2. Protected Media Backup

Отдельный recovery plan.

---

## 18.3. Restore Rehearsal

Backup считается рабочим только после успешного restore test.

---

## 18.4. Worker Recovery

Проверить:

- restart;
- pending jobs;
- leased jobs;
- retry;
- dead letters;
- reconciliation.

---

## 18.5. Observability

Добавить:

- health checks;
- structured logs;
- redaction;
- alerting;
- external provider status.

---

## 18.6. Secrets

Ни один secret не хранится:

- в Git;
- в audit;
- в application log;
- в client error.

---

# PHASE 19 — DATA MIGRATION & RECONCILIATION

Эту фазу выполнять только после готовности новой модели.

---

## 19.1. Legacy Clients

Backfill только deterministic fields.

---

## 19.2. Legacy Client Status

Не выдумывать Treatment Cycles из неоднозначного `clientStatus`.

Создавать migration report.

---

## 19.3. Services

Deduplicate с сохранением references.

---

## 19.4. Financial Data

Legacy payment данные:

- classify;
- reconcile;
- migrate;
- discrepancies → report.

---

## 19.5. Media / Consent

Сохранить original evidence.

Не удалять legacy originals до reconciliation.

---

## 19.6. Migration Report

Для каждого domain:

- migrated;
- skipped;
- conflicts;
- manual review.

---

# PHASE 20 — COMPLETE ACCEPTANCE

## 20.1. Human PMU E2E

Проверить:

Lead
→ Dedup
→ Qualification
→ Consultation
→ Booking
→ Reminder
→ Consultation Result
→ Procedure Slot
→ Hold
→ Deposit
→ Session 1
→ Payment
→ Photos
→ Post-care
→ Check-in
→ Session 2
→ Payment
→ Control
→ Healed Photo
→ Completed
→ Review
→ Refresh.

---

## 20.2. Total Face E2E

Проверить:

- 1 package;
- 3 cycles;
- €1400;
- one €50 deposit;
- separate appointments;
- 30-day deadline;
- separate Session 2 clocks;
- withdrawal;
- repricing;
- per-zone refresh.

---

## 20.3. Remover E2E

PMU
→ removal required
→ linked Remover
→ sessions
→ €100 each
→ media
→ review
→ all four outcomes
→ READY\_FOR\_PMU restores original cycle.

---

## 20.4. AI Client E2E

Inbound WhatsApp
→ dedup
→ qualification
→ approved price handling
→ consultation
→ real availability
→ AI booking
→ Google sync
→ medical escalation
→ takeover
→ human reply
→ return to AI.

---

## 20.5. Security E2E

Проверить:

- Studio A vs Studio B;
- MASTER scope;
- forged IDs;
- stale membership;
- upload bypass;
- media signed URLs;
- sensitive read logging;
- AI prohibited command.

---

## 20.6. Concurrency E2E

Проверить:

- same slot booking;
- duplicate payment;
- duplicate webhook;
- duplicate command;
- stale cycle version;
- takeover vs outbound;
- Google sync loop.

---

# PHASE 21 — RELEASE REHEARSAL

На production-like copy:

1. backup;
2. restore verification;
3. migrations;
4. backfill;
5. reconciliation;
6. financial reconciliation;
7. role smoke;
8. PMU E2E;
9. Total Face E2E;
10. Remover E2E;
11. AI E2E;
12. provider sandbox tests;
13. worker restart;
14. security smoke;
15. rollback rehearsal.

Production-ready только после доказательств.

---

# PHASE 22 — PRODUCTION DEPLOYMENT

## 22.1. Pre-deploy Gate

Обязательно:

- all migrations committed;
- CI green;
- no applicable unresolved critical/high security issue;
- backup verified;
- env validated;
- domains/callbacks validated;
- provider credentials verified;
- migrations rehearsed.

---

## 22.2. Deployment Order

1. backup production DB;
2. enable maintenance/write restrictions при необходимости;
3. apply additive migrations;
4. verification queries;
5. deploy application;
6. start workers;
7. provider callbacks/webhooks;
8. smoke tests;
9. financial reconciliation;
10. remove maintenance restrictions.

---

## 22.3. Post-deploy Smoke

Проверить реальными test accounts, без реальных клиентских данных:

- login;
- Studio switch;
- Client create;
- Master scope;
- booking;
- reschedule;
- payment;
- private media;
- audit;
- jobs;
- Google sync;
- WhatsApp sandbox;
- AI sandbox.

---

# 23. P2 — ТОЛЬКО ПОСЛЕ P0 PRODUCTION

Не включать в P0:

- Waitlist;
- automatic released-slot offers;
- advanced analytics;
- Skin packages;
- Lamination packages;
- payment provider integration;
- brochure editor;
- advanced reports;
- extra marketing automations.

---

# 24. ПОРЯДОК РЕАЛИЗАЦИИ

Строгий порядок:

**Phase 0**
Baseline

→ **Phase 1**
Security / Tenant

→ **Phase 2**
Canonical State

→ **Phase 3**
Medical / Consent

→ **Phase 4**
Calendar / Availability

→ **Phase 5**
Appointments

→ **Phase 6**
Ledger

→ **Phase 7**
PMU Procedures

→ **Phase 8**
Total Face / Remover

→ **Phase 9**
Needs Attention

→ **Phase 10**
Conversations

→ **Phase 11**
Automations

→ **Phase 12**
Google Calendar

→ **Phase 13–15**
AI

→ **Phase 16**
Dashboard / Timeline / Mobile

→ **Phase 17–18**
Privacy / Operations

→ **Phase 19**
Migration

→ **Phase 20**
Acceptance

→ **Phase 21**
Release Rehearsal

→ **Phase 22**
Production.

---

# 25. ПРАВИЛА РАБОТЫ С JUNIE PRO

Один prompt = один шаг.

Junie не получает разрешение менять следующий phase.

Перед изменением кода Junie обязан:

1. прочитать этот шаг;
2. исследовать текущую реализацию;
3. перечислить существующие файлы;
4. перечислить reusable infrastructure;
5. перечислить conflicts;
6. сформировать scope;
7. только после этого менять код.

Junie запрещено:

- переписывать работающий модуль ради стиля;
- создавать второй command path;
- обходить permissions ради теста;
- изменять старую migration;
- удалять historical data;
- добавлять silent fallback;
- придумывать business rule;
- делать unrelated refactor;
- добавлять следующий phase «заодно».

---

# 26. ФОРМАТ БУДУЩЕГО PROMPT ДЛЯ КАЖДОГО ШАГА

Каждый наш следующий prompt для Junie Pro должен содержать:

## Context

Что уже реализовано.

## Goal

Одна конкретная цель.

## Business Rules

Только относящиеся к шагу правила.

## Existing Architecture to Reuse

Какие commands/scopes/audit/outbox/idempotency использовать.

## Files to Inspect First

Не утверждать заранее, что файл существует.

## Required Implementation

Что именно сделать.

## Forbidden Changes

Что нельзя менять.

## Schema / Migration Requirements

Если применимо.

## Security Requirements

Actor, Studio, permissions, scopes.

## Reliability Requirements

Transactions, locks, idempotency, retry.

## Audit / Events

Что логировать и какие events создать.

## UI Requirements

Если применимо.

## Tests

Unit / integration / PostgreSQL / E2E.

## Acceptance Criteria

Конкретные проверяемые результаты.

## Required Final Report

Summary / files / migrations / tests / commands / results / limitations.

---

# 27. ПЕРВЫЙ СЛЕДУЮЩИЙ РЕАЛЬНЫЙ ШАГ

Не начинать Calendar, Ledger или Medical сразу.

Первый шаг нового цикла разработки:

# PHASE 0.1 — CANONICAL REPOSITORY SNAPSHOT & BASELINE VERIFICATION

После его ACCEPTED:

# PHASE 0.2 — MIGRATION CHAIN VERIFICATION

После ACCEPTED:

# PHASE 0.3 — FULL BASELINE TEST RUN

Затем:

# PHASE 1.1 — EXPLICIT ACTIVE STUDIO CONTEXT

Далее строго по этому документу.

---

# 28. ФИНАЛЬНЫЙ КРИТЕРИЙ

CRM считается production-ready не тогда, когда закончены страницы или phases.

Она считается готовой только когда одновременно доказаны:

- полный Human PMU E2E;
- Total Face E2E;
- Remover E2E;
- AI E2E;
- tenant isolation;
- financial reconciliation;
- booking concurrency;
- medical/consent history;
- private media;
- provider retry/reconciliation;
- backup + restore;
- migrations + rollback procedure;
- mobile P0 workflows;
- production deployment smoke.

До этого CRM является системой в разработке, даже если CI зелёный.