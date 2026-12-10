# Architecture Decision Records — JAMB Examination Intelligence Platform

This document tracks significant architectural and engineering decisions, the alternatives considered, and their trade-offs across performance, security, and maintainability.

---

## ADR-001: Clean Architecture Layering & Dependency Rule

- **Status:** Accepted (Phase 0)
- **Problem:** Examination analytics platforms grow across UI workflows, syllabus/scoring rules, background processing, and external services. Without explicit boundaries, business rules leak into React components and database/API code, making changes risky and unit testing slow.
- **Chosen Approach:** Partition `src/` into four unidirectional layers:
  1. `src/domain/` — Pure entities, value objects, domain rules, typed errors, and `Result` types. Zero framework or external SDK imports.
  2. `src/application/` — Use-case orchestrators and port interfaces (repositories, logger, external service contracts). Depends only on `src/domain/`.
  3. `src/infrastructure/` — Concrete adapters (environment config, structured logger, HTTP/database/AI clients). Implements `src/application/` ports.
  4. `src/presentation/` — React UI components, pages, hooks, and error boundaries.
     Dependency boundaries are enforced automatically via ESLint `no-restricted-imports` rules.
- **Alternatives Considered:** Flat feature-less directories (`components/`, `utils/`, `api/`); full Nx monorepo with separate workspace packages.
- **Rationale:** Enforced folder boundaries deliver the isolation and testability benefits of Clean Architecture without the build tooling overhead of a monorepo during initial phases.
- **Performance Implications:** Zero runtime overhead; module boundaries improve tree-shaking and future route-level code splitting.
- **Security Implications:** Isolates secrets, config parsing, and untrusted I/O inside `infrastructure/`, preventing accidental leakage into domain logic or UI components.
- **Maintenance Implications:** Any developer can locate business rules predictably and swap infrastructure adapters without rewriting domain code.

---

## ADR-002: Strict TypeScript Configuration & Static Analysis

- **Status:** Accepted (Phase 0)
- **Problem:** Loose TypeScript settings allow null/undefined dereferences, unchecked array indexing, implicit `any`, and inconsistent formatting to reach production.
- **Chosen Approach:** Enable `strict`, `noUncheckedIndexedAccess`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noUnusedLocals`, `noUnusedParameters`, `verbatimModuleSyntax`, and `forceConsistentCasingInFileNames` in `tsconfig.json`. Pair `tsc --noEmit` (TypeScript 7.0) with ESLint flat config (`@eslint/js`, `@babel/eslint-parser` with `@babel/preset-typescript` and `@babel/preset-react`, `eslint-plugin-react-hooks`, `eslint-config-prettier`) and Prettier.
- **Alternatives Considered:** `typescript-eslint` (currently rejects TypeScript 7.0 at runtime until TS >= 7.1 support ships); downgrading TypeScript to 5.x/6.x; Biome.
- **Rationale:** Keeping native TypeScript 7.0 for strict type-checking while using `@babel/eslint-parser` lets us run ESLint's React Hooks checks and custom `no-restricted-imports` Clean Architecture rules without downgrading the compiler. `noUncheckedIndexedAccess` prevents common out-of-bounds bugs in question banks and statistical arrays.
- **Performance Implications:** Minor compile-time check duration; zero runtime cost.
- **Security Implications:** Eliminates whole classes of unsafe type coercions and unused variable bugs.
- **Maintenance Implications:** Enforces consistency over individual developer preference across automated checks (`npm run check`).

---

## ADR-003: Typed Error Hierarchy & Result Pattern

- **Status:** Accepted (Phase 0)
- **Problem:** Throwing raw strings or generic `Error` objects leads to inconsistent HTTP status mapping, leaked stack traces, and unclear distinction between expected domain failures and unexpected system faults.
- **Chosen Approach:** Define a pure `AppError` hierarchy (`src/domain/errors/app-error.ts`) with machine-readable `ErrorCode` enums, HTTP status codes, an `isOperational` flag, optional `correlationId`, and `toPayload()` serialization that masks internal messages/details for non-operational errors. Pair with a `Result<T, E>` discriminated union (`src/domain/errors/result.ts`) for expected domain failures, and a React `ErrorBoundary` at the presentation root.
- **Alternatives Considered:** Third-party libraries (`neverthrow`, `effect`); plain `try/catch` with untyped `Error`.
- **Rationale:** A small, zero-dependency error and `Result` module satisfies every Phase 0 requirement without locking the codebase into a heavy functional runtime.
- **Performance Implications:** Negligible; returning `Result` objects avoids stack-trace capture costs on expected validation paths.
- **Security Implications:** Non-operational errors automatically redact internal messages and metadata before crossing API or UI boundaries; stack traces are never serialized in payloads.
- **Maintenance Implications:** Uniform error shape across domain, backend API responses, logging, and frontend UI handling.

---

## ADR-004: Environment-Specific Configuration with Fail-Fast Validation

- **Status:** Accepted (Phase 0)
- **Problem:** Scattered `import.meta.env` / `process.env` reads with silent fallbacks cause subtle bugs across `development`, `staging`, `test`, and `production` environments.
- **Chosen Approach:** Centralize client environment parsing in `src/infrastructure/config/env.ts` via a pure `parseClientEnv()` function returning an immutable (`Object.freeze`) `ClientConfig`. Invalid environments, log levels, or non-HTTP(S) API URLs throw `ConfigurationError` immediately at startup. Document all keys without secrets in `.env.example`.
- **Alternatives Considered:** Adding `zod` or `envalid` immediately in Phase 0; reading `import.meta.env` directly inside components.
- **Rationale:** Keeps Phase 0 dependency-free while guaranteeing deterministic validation and unit testability. Schema validation libraries can be adopted cleanly when complex API/form schemas are introduced in later phases.
- **Performance Implications:** Parsed once and memoized (`O(1)` subsequent lookups).
- **Security Implications:** Rejects dangerous URL protocols (e.g., `javascript:`) and ensures only `VITE_`-prefixed public configuration is exposed to the browser bundle.
- **Maintenance Implications:** Single source of truth for runtime configuration.

---

## ADR-005: Automated Testing Infrastructure (`node:test` + `tsx`)

- **Status:** Accepted (Phase 0)
- **Problem:** The project requires reliable automated unit testing from Phase 0 without introducing unnecessary dependencies or peer-dependency conflicts with Vite 8 and TypeScript 7.
- **Chosen Approach:** Use Node.js 22's built-in `node:test` runner and `node:assert/strict` executed via the already-installed `tsx` runtime (`npm test`, `npm run test:watch`). Place unit tests alongside their modules in `__tests__/*.test.ts`.
- **Alternatives Considered:** Jest; Vitest + jsdom + React Testing Library.
- **Rationale:** Honors the Phase 0 constraint ("Do not introduce unnecessary dependencies") with instant startup and zero peer-dependency friction. Component/DOM testing tooling can be layered in when interactive UI workflows are built in subsequent phases.
- **Performance Implications:** Sub-second test execution with minimal memory footprint.
- **Security Implications:** Reduces third-party `node_modules` supply-chain surface area.
- **Maintenance Implications:** Uses standard Node APIs with straightforward migration compatibility if Vitest is added later.

---

## ADR-006: Git Branching & Conventional Commits Strategy

- **Status:** Accepted (Phase 0)
- **Problem:** Unstructured branches and vague commit messages obscure history, hinder release tracking, and slow code reviews.
- **Chosen Approach:** Trunk-friendly branching (`main` always releasable, short-lived `feat/*`, `fix/*`, `refactor/*`, `docs/*`, `test/*`, `chore/*` branches) paired with Conventional Commits (`<type>(<scope>): <imperative summary>`). Full standards are documented in `docs/CODING_CONVENTIONS.md`.
- **Alternatives Considered:** Full GitFlow with long-lived release/hotfix branches; free-form commit messages.
- **Rationale:** Minimizes merge conflicts while enabling clear changelogs and traceable history.
- **Performance Implications:** None at runtime.
- **Security Implications:** Supports auditable change history and pull-request review gates.
- **Maintenance Implications:** Consistent expectations for all contributors.

---

## ADR-007: Modular Monolith with Independently Deployable Python Analytics Service

- **Status:** Accepted (Phase 1)
- **Problem:** Early microservices add network hops, distributed transactions, and operational complexity, yet Python-based statistical modelling has a fundamentally different runtime and CPU profile from the Node/TypeScript transactional API.
- **Chosen Approach:** Keep identity, RBAC, audit logging, subjects, and hierarchical syllabus management inside a single **Modular Monolith** with explicit port interfaces (`src/application/ports/`), dependency injection (`src/infrastructure/di/container.ts`), and an in-process `EventBus`. Define `PythonAnalyticsServicePort` and an isolated `analytics_snapshots` table so the Python analytics service can be deployed and scaled independently.
- **Alternatives Considered:** Multi-service microservices split from day one; embedding statistical forecasting directly in Node.js request handlers.
- **Rationale:** Minimizes latency and deployment overhead while preserving clean module boundaries that can be extracted later if needed.
- **Performance Implications:** Transactional reads/writes stay in-process with zero RPC overhead; analytics snapshots never lock transactional tables.
- **Security Implications:** Single centralized auth/RBAC enforcement boundary across all `/api/v1` endpoints.
- **Maintenance Implications:** Documented in `docs/MODULE_DEPENDENCIES.md` and enforced via ESLint import rules.

---

## ADR-008: Supabase PostgreSQL + Drizzle ORM with Adjacency List & Recursive CTEs

- **Status:** Accepted (Phase 2)
- **Problem:** Syllabus topics form variable-depth trees (up to 6 levels, depth 0–5), versions must guarantee at most one active draft and one published version per subject, and list endpoints must scale without offset drift.
- **Chosen Approach:** Use **Drizzle ORM** targeting **Supabase PostgreSQL** (`src/db/schema.ts`, `drizzle/0000_initial.sql`). Model `syllabus_topics` as a normalized **adjacency list** (`parent_topic_id` self-FK with `ON DELETE CASCADE`) queried via a bounded parameterized recursive CTE (`WITH RECURSIVE topic_tree AS ...`). Enforce `CHECK` constraints, `lock_version` optimistic locking, composite indexes, **partial unique indexes** (`WHERE status = 'draft'` and `WHERE status = 'published'`), and `(sortValue, id)` keyset cursor pagination.
- **Alternatives Considered:** Materialized paths (`ltree`); nested sets; offset/limit pagination.
- **Rationale:** Adjacency lists preserve strict relational referential integrity and make topic reordering/re-parenting O(1) writes; recursive CTEs over bounded 50–500 topic trees execute in sub-millisecond time with `(syllabus_version_id, parent_topic_id, sort_order)`. Materialized paths can be added later only if `EXPLAIN ANALYZE` shows a real bottleneck.
- **Performance Implications:** Batch queries in `DrizzleSubjectRepository.listPaginated` eliminate N+1 lookups; partial indexes keep active-session and draft-uniqueness indexes compact.
- **Security Implications:** All SQL parameters flow through Drizzle typed builders or `sql` tagged templates (no string concatenation).
- **Maintenance Implications:** Repository port interfaces allow running `InMemory*Repository` in unit tests and zero-config preview without altering service code.

---

## ADR-009: Server-Authoritative RBAC, `scrypt` Hashing & In-Memory Opaque Sessions

- **Status:** Accepted (Phase 3)
- **Problem:** Curriculum publishing and user role updates require strict backend authorization, brute-force resistance, and safe session token handling without hardcoded admin credentials.
- **Chosen Approach:** Implement a centralized `ROLE_PERMISSIONS` matrix (`src/domain/auth/rbac.ts`) across 5 roles (`student`, `analyst`, `reviewer`, `curriculum_admin`, `super_admin`). Hash passwords with Node's native `crypto.scrypt` (per-user 16-byte random salt, verified via `crypto.timingSafeEqual`). Issue 256-bit opaque bearer tokens stored only as SHA-256 hashes in `sessions` and kept strictly in React memory on the client (never `localStorage`). Add sliding-window rate limiting, 5-attempt / 15-minute account lockout, append-only `audit_logs`, and a one-time self-locking first-run admin bootstrap route.
- **Alternatives Considered:** Stateless JWTs stored in `localStorage`; hardcoded demo admin passwords.
- **Rationale:** Opaque hashed sessions support instant server-side revocation (e.g., on logout or user deactivation), and keeping tokens out of Web Storage mitigates token theft via XSS.
- **Performance Implications:** Single indexed lookup on `idx_sessions_active_token` partial index per authenticated request.
- **Security Implications:** Zero hardcoded credentials, least-privilege public registration (`student`), and backend-only permission authority.
- **Maintenance Implications:** UI components read server-returned permission sets via `useAuth().can(permission)` rather than scattering role string comparisons.

---

## ADR-010: Design Token System & Lazy-Loaded Feature Architecture

- **Status:** Accepted (Phase 4)
- **Problem:** Enterprise academic tools become inconsistent, inaccessible, and bundle-heavy when visual styling is ad-hoc, modal/form focus management is incomplete, and all administrative views load eagerly.
- **Chosen Approach:** Define semantic Tailwind v4 `@theme` tokens (`src/index.css`) with a 60-30-10 cool-neutral palette, WCAG AA contrast-verified `--color-muted` (`#505967`) and semantic status/amber/surface/shadow tokens, `Plus Jakarta Sans` + `Public Sans` + `IBM Plex Mono` (`tabular-nums`), reduced-motion rules, and zero-pill metadata restraint. Build accessible shared primitives (`Button` with `loading`/`aria-busy`, `Field` context automatically wiring `aria-invalid` and `aria-describedby` to inputs, depth-aware stacked `Modal` and `Drawer` with focus trapping, `Escape` handling, scroll lock, and trigger focus restoration, `ConfirmDialog`, `AccessDeniedState`, and accessible `SkeletonRows`) under `src/presentation/design-system/primitives.tsx` paired with route-level `React.lazy` code splitting.
- **Alternatives Considered:** Heavy component library suites; single monolithic dashboard component.
- **Rationale:** Keeps bundle sizes lean, maintains full WCAG 2.2 AA contrast and keyboard focus discipline, and separates page composition from API communication.
- **Performance Implications:** Non-active workspace routes load on demand; tree rendering flattens only expanded nodes; `ContentBlockRenderer` and `ExamTimer` isolate expensive math rendering and 1-second timer ticks.
- **Security Implications:** Safe React text bindings everywhere (`dangerouslySetInnerHTML` used strictly for synchronous KaTeX MathML/HTML output from parsed LaTeX expressions inside a `try/catch` boundary with plain-text fallback).
- **Maintenance Implications:** Updating a color, radius, or font token updates the entire interface consistently.

---

## ADR-011: Immutable Published Syllabus Versions, Strategy Pattern Import & Versioned Caching

- **Status:** Accepted (Phase 5)
- **Problem:** Historical JAMB past-question mappings break if published syllabuses are edited in place; curriculum teams also need bulk topic onboarding in both JSON and CSV formats while keeping published tree reads fast.
- **Chosen Approach:** Enforce strict immutability on `published` and `archived` versions in `syllabus-version.service.ts` (`assertVersionEditable`). Publish drafts inside atomic database transactions that archive any prior published version, compute a deterministic 64-bit FNV-1a checksum, write an audit log, emit `curriculum.syllabus_version_published`, and bump the subject's cache namespace version (`VersionedMemoryCache`). Use the Strategy Pattern (`JsonSyllabusImportStrategy`, `CsvSyllabusImportStrategy`) to validate bulk imports, reject cycles/duplicates/>100% weight, and topologically order parents before children.
- **Alternatives Considered:** Mutable in-place syllabus editing; manual cache-key enumeration on invalidation.
- **Rationale:** Namespace-versioned caching invalidates stale published trees in O(1) time without complex key tracking; immutable versions guarantee reproducible historical analytics.
- **Performance Implications:** Published tree reads serve in O(1) from cache with 10-minute TTL; bulk imports insert in a single transaction.
- **Security Implications:** Import payload size bounded (500 rows / 500 KB), depth capped at 5, and `topicCode` validated against strict regex.
- **Maintenance Implications:** Adding future import formats (e.g., official Excel/XML exports) requires adding one new `SyllabusImportStrategy` class without modifying `CurriculumService`.

---

## ADR-012: Server-Authoritative CBT State Machine & Deterministic Question Selection

- **Status:** Accepted (Phase 9)
- **Problem:** Client-side exam timers and score calculations can be tampered with or lost on unstable mobile networks, and mock benchmarks require reproducible question ordering across attempts.
- **Chosen Approach:** Model `exam_sessions` with an explicit state machine (`CREATED` -> `IN_PROGRESS` -> `SUBMITTED` | `EXPIRED` -> `GRADED`), enforce `expiresAt` strictly on the server clock during both read and answer-autosave requests, select questions deterministically via Mulberry32 PRNG (`selectDeterministicQuestions`), isolate answer autosaves with `idempotencyKey` + `lockVersion`, and compute final scores transactionally from server-stored `correctOption` values.
- **Alternatives Considered:** Client-calculated scoring submitted on finish; random `ORDER BY RANDOM()` sampling without seeds.
- **Rationale:** Deterministic seeded selection enables fair cohort comparisons, while transactional server grading and idempotent autosaves eliminate duplicate-submission race conditions.
- **Performance Implications:** Indexed lookups on `(session_id, question_id)` keep autosave latency low; solutions remain omitted from session payloads until `GRADED`.
- **Security Implications:** Zero answer keys or client-submitted scores are trusted before exam finalization.
- **Maintenance Implications:** State transition rules live in `src/domain/cbt/state-machine.ts` with comprehensive unit coverage.

---

## ADR-013: Decoupled Python Pandas/NumPy Analytics Service & Missing-Year Traceability

- **Status:** Accepted (Phase 10)
- **Problem:** Recalculating multi-year UTME topic distributions on every dashboard load wastes CPU, while silent zero-filling of disrupted or missing examination years (e.g., 2020) distorts statistical trends.
- **Chosen Approach:** Package vectorized Pandas/NumPy aggregation inside an independently deployable `python_analytics/` microservice (`Dockerfile` + HTTP endpoint) accessed through `PythonAnalyticsServicePort`, backed by an identical TypeScript group-by fallback when `ANALYTICS_SERVICE_URL` is unset. Persist versioned `analytics_datasets` and `historical_topic_metrics` snapshots tagged with `datasetVersion`, `calculationVersion`, `sourceChecksum`, and explicit `MISSING_EXPLICIT` year markers.
- **Alternatives Considered:** On-the-fly SQL scans per request; zero-imputation of missing years.
- **Rationale:** Precomputed versioned snapshots serve dashboards in O(1) while preserving full auditability and mathematical accuracy across missing years.
- **Performance Implications:** Reads hit `VersionedMemoryCache` and indexed snapshot rows without touching question-bank tables.
- **Security Implications:** Batch analytics tables never lock transactional syllabus or exam tables.
- **Maintenance Implications:** Statistical invariants are tested independently in both Python (`python_analytics/tests/`) and TypeScript.

---

## ADR-014: Anti-Leakage Feature Engineering, Strategy Pattern Predictions & Rolling-Origin Backtesting

- **Status:** Accepted (Phase 11)
- **Problem:** Topic forecasting models easily overfit or leak future exam information if features span the target year or output uncalibrated heuristics presented as probabilities.
- **Chosen Approach:** Separate `engineerTopicFeatures` (enforcing `year <= cutoffYear`), `normalizeTopicFeatures` (min-max `[0, 1]` scaling), and interchangeable `PredictionStrategy` implementations (`baseline_frequency`, `recency_weighted_trend`, `calibrated_logistic_ensemble`). Validate every run with `runRollingOriginBacktest` (`trainYear < targetYear`) outputting Brier Score, Log Loss, MAE, and calibration curve bins stored alongside prediction evidence.
- **Alternatives Considered:** Uncalibrated heuristic scores; random k-fold cross-validation across years.
- **Rationale:** Time-ordered expanding-window validation reflects true prospective UTME forecasting performance and allows quantitative baseline comparisons.
- **Performance Implications:** Feature matrices per subject (10–30 topics x 10 years) execute in single-digit milliseconds.
- **Security Implications:** Access gated by both RBAC (`PREDICTION_READ`/`PREDICTION_RUN`) and server subscription entitlements.
- **Maintenance Implications:** Adding new forecasting algorithms only requires implementing the `PredictionStrategy` interface.

---

## ADR-015: Confidence-Weighted Mastery Tracking & Separated Recommendation Ranking

- **Status:** Accepted (Phase 12)
- **Problem:** Naive percentage mastery treats `1/1` (`100%`) identically to `22/25`, misleading students into skipping high-risk topics, while coupling mastery storage to CBT grading creates tight dependencies.
- **Chosen Approach:** Subscribe `MasteryService` to `cbt.exam_graded` on `EventBus` for incremental per-topic updates (`student_topic_mastery`), support interchangeable scoring strategies (`ConfidenceAdjustedWeightedStrategy` with Beta(2,2) shrinkage + 90% Wilson confidence intervals, and `BayesianKnowledgeTracingStrategy`), classify low-count attempts explicitly as `INSUFFICIENT_DATA` / `LOW`, and rank study plans (`rankTopicRecommendations`) from separated student features and historical exam features behind a namespace-versioned cache.
- **Alternatives Considered:** Recalculating mastery from full answer history on every page view; raw accuracy percentages without intervals.
- **Rationale:** Incremental updates scale O(questions per exam), and explicit uncertainty intervals prevent overconfident study plans.
- **Performance Implications:** Cached overview reads invalidate atomically via `cache.bumpNamespaceVersion('student_recommendations')`.
- **Security Implications:** Recommendations remain strictly scoped to the authenticated student (`actor.id`).
- **Maintenance Implications:** Mastery formulas evolve cleanly behind `MasteryScoringStrategy`.

---

## ADR-016: Webhook-First Subscriptions, HMAC Signature Verification & Append-Only Ledger

- **Status:** Accepted (Phase 13)
- **Problem:** Client redirect callbacks can be forged or dropped on mobile networks, and duplicate webhook retries risk double-activating or corrupting subscription periods.
- **Chosen Approach:** Abstract Paystack and Flutterwave behind `PaymentProviderAdapter` + `PaymentProviderFactory`, enforce `SubscriptionStatus` state transitions, capture raw HTTP request bodies (`req.rawBody`) to verify HMAC-SHA512 (`x-paystack-signature`) and `verif-hash` via `crypto.timingSafeEqual`, persist webhook events before processing (`payment_webhook_events` unique `(provider, external_event_id)`), activate subscriptions transactionally alongside append-only `payment_transactions`, and evaluate server-signed offline `EntitlementSnapshot` limits on every gated action.
- **Alternatives Considered:** Activating plans on browser callback query parameters; storing mutable balance fields instead of append-only transactions.
- **Rationale:** Cryptographic webhook verification + idempotency prevents revenue leakage and replay anomalies.
- **Performance Implications:** Indexed transaction reference and active subscription lookups execute in O(1).
- **Security Implications:** Webhook secrets remain server-only; client UI never decides entitlement permissions.
- **Maintenance Implications:** Adding regional payment gateways requires only one new `PaymentProviderAdapter`.

---

## ADR-017: Offline-First PWA Architecture with IndexedDB Outbox & Conflict Detection

- **Status:** Accepted (Phase 14)
- **Problem:** Candidates frequently practice in low-connectivity environments where offline edits must persist cleanly across reloads without silently overwriting newer server records on reconnect.
- **Chosen Approach:** Configure `vite-plugin-pwa` with standalone Web App Manifest, adaptive/maskable PNG icons, and `navigateFallbackDenylist: [/^\/api\//]`. Persist downloaded practice packs, entitlement snapshots, and outbox mutations in IndexedDB (`jamb_intel_offline_db`) with graceful quota error reporting. Flush bounded batches (`<= 50` operations) via `OutboxSyncEngine` + Background Sync, deduplicate via `operationId` (`offline_sync_receipts`), and evaluate `baseVersion < serverVersion` or immutable `GRADED` sessions via `evaluateVersionConflict` to return inspectable `CONFLICT` statuses instead of silent last-write-wins overwrites.
- **Alternatives Considered:** `localStorage` JSON blobs; blind last-write-wins sync.
- **Rationale:** Structured IndexedDB stores survive offline restarts with explicit storage quotas, while version-checked receipts guarantee data integrity on reconnect.
- **Performance Implications:** Bounded batch sizes prevent API payload spikes when many devices reconnect simultaneously.
- **Security Implications:** Bearer tokens stay excluded from IndexedDB and Service Worker caches; offline packs honor server-issued `entitlementExpiresAt` and `maxOfflinePacks` quotas.
- **Maintenance Implications:** Conflict resolution semantics stay isolated in `src/domain/sync/conflict.ts`.

---

## ADR-018: Event-Driven Notifications via Transactional Outbox & Bounded Telemetry

- **Status:** Accepted (Phase 15)
- **Problem:** Sending emails synchronously inside CBT grading or webhook activation transactions couples critical transactional latency and availability to third-party SMTP/HTTP providers, while unbounded telemetry arrays risk memory leaks over long server lifetimes.
- **Chosen Approach:** Persist outbox records (`domain_outbox_events` with unique `idempotencyKey`) triggered via `EventBus` listeners (`cbt.exam_graded`, `billing.subscription_activated`, `curriculum.syllabus_version_published`), materialize immediate `in_app` inbox notifications (`notifications`), and enqueue email deliveries onto the `'notifications-dispatch'` worker with 3-attempt exponential backoff, `Idempotency-Key` headers on `ResendEmailAdapter`, HTML-escaped templates (`escapeHtml`), dead-letter recovery (`retryDeadLetter`), and bounded O(1) ring-buffer metrics (`MetricsRegistry`) plus `/api/v1/health` and `/api/v1/ready`.
- **Alternatives Considered:** Inline `await sendEmail(...)` inside `finalizeSession` or webhook handlers; external Prometheus client SDK with unbounded route label cardinality.
- **Rationale:** Outbox + worker queues decouple user-facing latency from email delivery retries, and capped metric rings prevent heap growth under arbitrary URL scans.
- **Performance Implications:** CBT submission completes in local transaction time without waiting for external email providers.
- **Security Implications:** Template variables undergo strict HTML entity escaping; telemetry and dead-letter replay endpoints require `MONITORING_READ` / `MONITORING_ADMIN` permissions and append audit log records.
- **Maintenance Implications:** Swapping email providers requires implementing only `NotificationProviderPort`.

---

## ADR-019: Testing Pyramid with Statistical Reference, Seeded Property & Concurrency Suites

- **Status:** Accepted (Phase 16)
- **Problem:** Unit tests alone miss subtle floating-point drift in prediction/mastery equations, duplicate request race conditions on autosave/webhooks, or Express middleware security regressions.
- **Chosen Approach:** Layer automated tests across `src/**/__tests__/**/*.test.ts`: domain unit tests, independently hand-calculated statistical reference checks (OLS slope, Beta(2,2) shrinkage, 90% Wilson bounds, BKT sequence updates), seeded deterministic property-based tests (64 random parameterizations), `Promise.all` duplicate-request & optimistic-lock concurrency tests, Express ephemeral-port contract + RBAC/HMAC/Zod security boundary tests, and 200-operation throughput smoke benchmarks.
- **Alternatives Considered:** Relying exclusively on manual UI verification or mocking away Express HTTP routing.
- **Rationale:** Deterministic seeded property tests and real Express socket contract suites catch regressions immediately on CI before staging/production deploys.
- **Performance Implications:** Full Node/TSX pyramid runs locally in a few seconds with zero external network dependencies.
- **Security Implications:** Verifies `401`/`403` RBAC isolation, forged Paystack signature rejection, and HTML template XSS sanitization automatically.
- **Maintenance Implications:** Every bug fix is accompanied by a deterministic regression case in `npm test`.

---

## ADR-020: Reproducible Non-Root Containers, Network Isolation & Graceful Worker Shutdown

- **Status:** Accepted (Phase 17)
- **Problem:** Production containers running as `root`, exposing Postgres/Redis/analytics ports on host interfaces, or terminating mid-flight queue jobs risk privilege escalation, lateral exposure, and dropped background deliveries during rolling updates.
- **Chosen Approach:** Multi-stage `node:22-alpine` `Dockerfile` running as UID `10001` (`appuser`) with `/api/v1/health` Docker `HEALTHCHECK`; `docker-compose.yml` isolates `postgres`, `redis`, and `python_analytics` on `internal_net` (`internal: true`) with explicit CPU/memory limits and exposes only `web` port `3000`; `server.ts` drains HTTP connections, closes `JobQueuePort` workers, and closes the PostgreSQL connection pool on `SIGTERM`/`SIGINT` within a 10-second failsafe bound; CI/CD (`.github/workflows/ci-cd.yml`) gates staging/production Drizzle migrations and `scripts/backup-restore-check.sh` validates logical backup recoverability.
- **Alternatives Considered:** Single-stage root containers with host-bound database ports and abrupt `process.exit` on deploy signals.
- **Rationale:** Enforces least privilege, internal service segmentation, zero-downtime rolling replacement, and verifiable database disaster recovery.
- **Performance Implications:** Production builds serve static Vite assets directly from `dist/` without dev middleware overhead.
- **Security Implications:** Secrets are injected exclusively via runtime environment variables (`.env` excluded via `.dockerignore`); Postgres, Redis, and Python analytics ports remain unreachable from public interfaces.
- **Maintenance Implications:** Environment parity across development, staging, and production relies strictly on `.env.example` keys and automated Drizzle migrations (`0000`–`0003`).

---

## ADR-021: Frontend Clean Architecture Compliance & AST Architecture Boundary Checking

- **Status:** Accepted (Phase 1 Architecture Correction)
- **Problem:** Frontend code in `src/presentation/` previously imported direct database repositories, Express HTTP infrastructure clients (`apiClient`), and IndexedDB modules, violating Clean Architecture and coupling UI features directly to transport/storage concretions.
- **Chosen Approach:** Extract application-facing browser contracts (`BrowserWorkspaceGateway`, `BrowserAuthGateway`, `BrowserOfflineStorePort`, `BrowserOfflineSyncPort`, `BrowserAppDependencies`) under `src/application/ports/browser-workspace.port.ts`. Encapsulate token state and remote calls in `ApiClient` and `BrowserAuthFacade`. Implement browser composition root (`src/infrastructure/di/browser-container.ts`) injected via React Context (`BrowserServicesProvider`), eliminating all infrastructure/db/server imports from `src/App.tsx` and all `src/presentation/` views. Replace partial ESLint plugin globs with a robust TypeScript AST boundary checker (`scripts/check-architecture.ts`) enforced on every CI build.
- **Alternatives Considered:** Relying on informal code reviews; partial ESLint glob rules that failed to catch dynamic or re-exported violations.
- **Rationale:** Guarantees 100% strict adherence to Clean Architecture across both server and client, ensuring presentation components depend only on application port abstractions.
- **Performance Implications:** Zero runtime overhead; compile-time static AST checks run instantly.
- **Security Implications:** Token storage remains securely in browser JS module memory (never in `localStorage`/`sessionStorage`), preventing token theft via XSS.
- **Maintenance Implications:** Automated AST checker (`npm run arch:check`) fails fast on any future architectural boundary violations.

---

## ADR-022: URL-Driven Workspace Routing, Active-Session Guards & UI/Axe Test Suite

- **Status:** Accepted (Phase 4)
- **Problem:** Component-only React state for workspace navigation breaks browser Back/Forward history, deep links, and refresh persistence, while CBT exam sessions risk accidental mid-exam navigation loss and UI accessibility regressions lacked automated DOM/ARIA verification.
- **Chosen Approach:** Introduce a pure URL parser/serializer (`src/presentation/routing/workspace-routes.ts`) wired into `WorkspaceShell.tsx` using the browser History API (`pushState`, `replaceState`, `popstate`), query parameter context (`subjectId`, `versionId`), unknown-route 404 fallback, dynamic `document.title`, skip-to-content landmark links, permission-aware nav indicators with shared `AccessDeniedState`, and a unified active CBT session exit guard (`shouldGuardCbtExit`) covering both in-app navigation and browser Back/Forward `popstate` events (`ConfirmDialog` + URL restoration + `beforeunload`). Layer headless UI + accessibility integration tests under `src/presentation/__tests__/*.test.tsx` using `jsdom`, `@testing-library/react`, `@testing-library/user-event`, and `axe-core` executed directly inside `npm test` (`tsx --test`).
- **Alternatives Considered:** Adding `react-router-dom` + Vitest (unnecessary bundle/config complexity for 14 explicit routes and existing `node:test` infrastructure); leaving navigation in React state.
- **Rationale:** Zero runtime routing dependencies keeps the bundle minimal and enforces strict Clean Architecture (`BrowserAppDependencies` mocks cleanly in tests without touching server/DB code), while `axe-core` verifies structural ARIA/WCAG 2.2 AA compliance automatically on real rendered components.
- **Performance Implications:** Zero runtime router bundle overhead; `jsdom` UI tests execute in seconds alongside backend/domain suites.
- **Security Implications:** Frontend route guards only drive UX (`AccessDeniedState`); backend RBAC middleware remains the sole authorization authority.
- **Maintenance Implications:** Adding a new workspace view requires registering one strongly typed `WORKSPACE_ROUTES` entry and rendering via `WorkspaceShell`.

---

## ADR-023: Authoritative `npm` Lockfile Policy & Two-Tier Contrast / Real-Browser Verification

- **Status:** Accepted (Phase 4 Correction)
- **Problem:** CI/CD (`.github/workflows/ci-cd.yml`) and Docker (`Dockerfile`) rely on `npm ci`, which fails whenever `package-lock.json` is absent or out of sync with `package.json`. Additionally, `jsdom` does not resolve compiled Tailwind v4 CSS rules or compute visual styles, preventing accurate `color-contrast` evaluation inside unit-test DOM harnesses.
- **Chosen Approach:** Standardize on `npm` + `package-lock.json` as the authoritative dependency lockfile for CI and Docker (maintained via `npm install --package-lock-only` / `npm ci` without `--force` or `--legacy-peer-deps`; `bun.lock` remains excluded from `.dockerignore` and must not replace `package-lock.json`). Harden WCAG 2.2 AA + SC 1.4.11 tokens in `src/index.css` (`--color-state-published: #166534` for >= 6.4:1 contrast across neutral/tint surfaces, `--color-rule-strong: #858e9a` for 3.32:1 interactive control borders), keep `jsdom` `axe-core` structural checks in `npm test`, and execute `tests/browser/verify-browser.ts` (`npm run test:browser`) in headless Chromium with `axe-core` `color-contrast` enabled across desktop (`1280x800`) and mobile (`390x844`) rendered states.
- **Alternatives Considered:** Migrating CI and Docker from `npm ci` to Bun (`bun install --frozen-lockfile`); keeping contrast unverified in `jsdom` only.
- **Rationale:** Maintaining `npm ci` preserves deterministic Node 22 CI/Docker parity without retooling pipelines, while pairing `jsdom` component tests with real Chromium `axe-core` contrast + Back/Forward E2E verification eliminates blind spots in computed CSS, viewport overflow, focus trapping, and reduced-motion behavior.
- **Performance Implications:** Fast `npm test` runs stay under Node/JSDOM in CI while `npm run test:browser` targets production `dist/` bundles when Chromium is available.
- **Security Implications:** Strict `package-lock.json` integrity hashes enforce reproducible dependency resolution in `npm ci`.
- **Maintenance Implications:** Any `package.json` dependency or script update must regenerate `package-lock.json` cleanly and pass `npm ci` + `npm ls --depth=0` + `npm run check`.
