# System Architecture & Technical Specification — OCTA237 JAMB Examination Intelligence Platform

## 1. System Overview

The **OCTA237 JAMB Examination Intelligence Platform** is a production-grade, enterprise-scale Modular Monolith designed for high-concurrency UTME mock examinations, curriculum governance, predictive syllabus analytics, confidence-weighted mastery tracking, web-verified payment processing, offline-first PWA sync, and asynchronous notification delivery.

### Core Objectives

- **Strict Clean Architecture:** Enforced unidirectional dependency flow from presentation to domain core via AST-validated port abstractions (`scripts/check-architecture.ts`) using the TypeScript Compiler API.
- **Server-Authoritative Timing & Scoring:** Elimination of client-side result manipulation through server-authoritative CBT session timers, mulberry32 seeded question selection, and atomic Drizzle transactions.
- **Resilient Offline Operations:** Bounded IndexedDB outbox synchronization with operation deduplication and base-version conflict resolution.
- **Comprehensive Observability:** Capped O(1) metrics rings, structured error monitoring, and dead-letter queue recovery.

---

## 2. Mermaid Architecture Diagrams

### A. System Context & Module Boundaries

```mermaid
graph TD
    Client[Browser PWA / React SPA] -->|HTTP /api/v1 + Bearer Token in JS Memory| Server[Express Server (server.ts)]
    Client -->|IndexedDB Offline Storage & Outbox| PWA[Service Worker & Offline Exam Packs]

    subgraph Modular Monolith (Node.js + TypeScript)
        Server --> API[Express Router & Middleware]
        API --> Container[Server Composition Root (container.ts)]
        Container --> AppServices[Application Use-Case Services]
        AppServices --> Domain[Domain Entities, Value Objects & State Machines]
        AppServices --> InfraAdapters[Infrastructure Adapters & Drizzle ORM]
    end

    InfraAdapters --> DB[(Supabase PostgreSQL)]
    InfraAdapters --> Redis[(Redis Cache / BullMQ Queue)]
    InfraAdapters --> Python[Python Analytics Service (Docker)]
    InfraAdapters --> Pay[Paystack & Flutterwave Gateways]
    InfraAdapters --> Email[Resend SMTP / Notification Providers]
```

### C. Request Lifecycle, Outbox & Worker Processing

```mermaid
sequenceDiagram
    participant Client as React Client
    participant API as Express API Router
    participant Svc as Application Service
    participant Bus as EventBus (In-Process)
    participant Outbox as Transactional Outbox
    participant Worker as Background Worker Queue
    participant DB as PostgreSQL Database

    Client->>API: POST /api/v1/cbt/sessions/{id}/submit
    API->>Svc: finalizeSession(actor, sessionId)
    Svc->>DB: Atomic Transaction (Grade session, update mastery, record audit log)
    DB-->>Svc: Transaction Committed
    Svc->>Bus: Emit cbt.exam_graded event
    Bus->>Outbox: Record domain_outbox_events (idempotencyKey)
    Svc-->>API: Return graded session detail
    API-->>Client: 200 OK (Score & analytics)

    Note over Outbox,Worker: Asynchronous Background Processing
    Worker->>Outbox: Poll pending outbox events
    Worker->>Worker: Enqueue notification dispatch job (3 retries + DLQ)
    Worker->>DB: Mark outbox event PROCESSED
```

---

## 3. Implemented vs. Planned Architectural Scope

| Architectural Module                              | Status      | Implementation Details                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| :------------------------------------------------ | :---------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Domain Core & RBAC**                            | Implemented | 5 roles, least-privilege permission matrix (`BILLING_CHECKOUT` / `BILLING_READ_OWN` separated from `BILLING_MANAGE`), `AppError` typed hierarchy, `Result<T,E>` type, Zod validations.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Auth, Sessions & Recovery**                     | Implemented | `HttpOnly; SameSite=Lax` cookie sessions + SHA-256 `sessions`, `/auth/me` reload restoration, atomic SQL failed-login lockout, single-use `verification_tokens` for email verification & password recovery, transactional role/status/bootstrap mutations, CSRF Origin verification.                                                                                                                                                                                                                                                                                                                                                                          |
| **Syllabus Governance & Immutability**            | Implemented | Adjacency list, recursive CTEs, FNV-1a checksums, Strategy pattern JSON/CSV import, version cache rotation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Extraction & Durable Document Storage**         | Implemented | Persistent source file/in-memory artifact storage (`DocumentStoragePort`) with SHA-256 content hashes, real PDF text parsing (`LayoutOcrAdapter`), and multimodal Gemini classifier support (`GeminiClassifierAdapter`).                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Server-Authoritative CBT Engine**               | Implemented | Session state machine (`CREATED`->`IN_PROGRESS`->`GRADED`), full-pool mulberry32 seeded question selection (no `limit: 100` truncation; rejects insufficient pools), atomic daily quota enforcement, idempotency keys, autosave, Admin `exam_configs` CRUD.                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Historical & Python Analytics**                 | Implemented | Pandas/NumPy Python HTTP adapter with local TypeScript group-by fallback, explicit missing-year traceability (`2020`), explicit error when subject lacks historical observations (no fabricated `2015..2025` defaults), async analytics recomputation queue integration.                                                                                                                                                                                                                                                                                                                                                                                      |
| **Calibrated Predictions & Honest Backtesting**   | Implemented | Feature engineering, min-max scaling, ensemble/trend strategies, dynamic `targetExamYear` derivation (`maxYear + 1`), rolling-origin expanding backtest, Brier score, calibration curves, and explicit `INSUFFICIENT_EVIDENCE` (nullable metrics, uncalibrated UI banner) when holdout evidence is insufficient.                                                                                                                                                                                                                                                                                                                                              |
| **Mastery & Adaptive Study Plans**                | Implemented | Event-driven incremental updates (`cbt.exam_graded`), Beta(2,2) shrinkage, 90% Wilson intervals, BKT strategy, priority ranking.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **Webhook-First Billing & Ledger**                | Implemented | Paystack & Flutterwave adapters, raw-body HMAC-SHA512 / verif-hash timing-safe verification, live transaction verify, strict amount & `NGN` currency check, fail-closed production secret enforcement, append-only ledger, signed entitlements.                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Offline-First PWA Sync & Pack Quota**           | Implemented | IndexedDB structured storage (`jamb_intel_offline_db`), bounded batch outbox (`<=50`), server-tracked `offline_pack_downloads` quotas, persisted `study_notes` optimistic-version conflict resolution, ownership-validated sync receipts.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **Modular API Routes & Notifications/Monitoring** | Implemented | Split route modules (`src/server/routes/*.ts`), Redis versioned cache (`RedisVersionedCache`), Redis pub/sub event bus (`RedisEventBus`), atomic Lua Redis rate limiter (`RedisRateLimiter`), BullMQ worker queue + persistent PostgreSQL `job_dead_letters` DLQ, durable `domain_outbox_events` poller with backoff + jitter, HTTP latency percentiles, Prometheus metrics.                                                                                                                                                                                                                                                                                  |
| **Browser Dependency Inversion**                  | Implemented | Granular segregated browser gateway ports (`BrowserAuthGateway`, `BrowserCurriculumGateway`, etc.), browser composition root, zero infrastructure imports in React views.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **TypeScript AST Architecture Boundary Checker**  | Implemented | TypeScript Compiler API parser + real `tsconfig.json` module resolver (`scripts/check-architecture.ts`) enforcing explicit internal/external allowlists across `domain`, `application`, `infrastructure`, `presentation`, `server`, `composition-root`, config boundaries, and `other` layer protection, verified by per-case regression tests (`scripts/__tests__/check-architecture.test.ts`).                                                                                                                                                                                                                                                              |
| **Server DI Container Factoring**                 | Implemented | Decomposed into focused builder factories (`repository.builder.ts`, `provider.builder.ts`, `service.builder.ts`, `worker.builder.ts`) orchestrated by a single authoritative composition root (`container.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **URL-Driven Frontend & WCAG 2.2 AA UI Layer**    | Implemented | History-API workspace routing (`src/presentation/routing/workspace-routes.ts`) with explicit `accessLevel` (`public`/`student`/`admin`), standalone public auth pages (`/login`, `/signup`, `/forgot-password`, `/verify-email`), session-restoration gating, unified CBT exit confirmation across links & `popstate`, skip link + `#main-content`, focus-trapping `Modal`/`Drawer`, `ConfirmDialog`, `AccessDeniedState`, WCAG 2.2 AA tokens (`src/index.css`), `jsdom` + `@testing-library/react` + `axe-core` suites (`src/presentation/__tests__/*.test.tsx`), and Playwright Chromium + `axe-core` E2E verification (`tests/browser/verify-browser.ts`). |

---

## 4. Verification & Enforcement Boundaries

Each verification tool in `npm run check` and `npm run test:browser` enforces a distinct scope (no single tool is claimed to cover everything):

- **Dependency & Lockfile Parity (`npm ci` + `npm ls --depth=0`):** CI (`.github/workflows/ci-cd.yml`) and Docker (`Dockerfile`) treat `npm` + `package-lock.json` as authoritative (`bun.lock` is excluded in `.dockerignore`).
- **TypeScript Compiler Validation (`npm run typecheck`):** Runs `tsc --noEmit` (TypeScript 5.7.3) with `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `noImplicitReturns`, and `bundler` module resolution across `src`, `scripts`, `tests`, and root entry files.
- **AST Architecture Validation (`npm run arch:check`):** Runs `scripts/check-architecture.ts` using TypeScript's AST parser and `ts.resolveModuleName` driven by `tsconfig.json`. Enforces explicit allowlists per layer (default-deny for unknown external packages), designated composition-root privilege (`server.ts`, `src/main.tsx`, `src/infrastructure/di/container.ts`, `src/infrastructure/di/browser-container.ts`), `src/infrastructure/config/*` isolation, unclassified `other` module rejection, and unresolved internal import detection across static, multiline, type-only, re-export, dynamic `import()`, and CommonJS `require()` syntax. Test files (`__tests__/`, `*.test.ts`) are excluded from layer rules so integration fixtures can wire layers directly.
- **ESLint Enforcement (`npm run lint`):** Runs `eslint.config.js` (`@babel/eslint-parser`) over `src/**/*.{ts,tsx}` to enforce React Hooks rules, code hygiene (`eqeqeq`, `curly`, `no-var`, `prefer-const`, `no-console`), and pattern-based `no-restricted-imports` checks inside `src/domain` and `src/application`. ESLint disables `no-undef`/`no-unused-vars`/`no-redeclare` (delegated to `tsc`) and does not resolve `tsconfig` aliases, dynamic imports, or `presentation`/`server`/`infrastructure`/`other` allowlists (enforced instead by `npm run arch:check`).
- **Unit, Integration & Structural Accessibility Tests (`npm run test`):** Executes Node's built-in test runner via `tsx --test` across domain unit tests, property-based statistical suites, AST checker regression suites, config/error-mapper unit tests, Express API contract/concurrency integration tests, and `jsdom` + `@testing-library/react` + `axe-core` UI/accessibility component suites (`src/presentation/__tests__/*.test.tsx`). Because `jsdom` does not compute CSS stylesheets, `color-contrast` is verified in real Chromium rather than mocked in `jsdom`.
- **Real-Browser Accessibility, Contrast & Navigation E2E (`npm run test:browser`):** Launches headless Chromium via `playwright-core` against the built `dist/` SPA and seeded in-memory Express `/api/v1` router (`tests/browser/verify-browser.ts`), running `axe-core` with `color-contrast` enabled across 23 desktop (`1280x800`) and mobile (`390x844`) views/states, real browser `goBack()`/`goForward()` CBT session guards, focus trapping, scroll lock, `prefers-reduced-motion`, and horizontal overflow checks. Requires `npm run build`, `playwright-core`, and a local Chromium binary (`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` or Playwright headless shell).

---

## 5. Security & Compliance Standards

- **Secret Isolation:** API keys, database URLs, and payment webhook secrets reside strictly in server-side `process.env`. Browser bundles receive only `VITE_` public variables.
- **Session Storage Security:** Authentication uses `HttpOnly; SameSite=Lax` cookies (`octa_session`) backed by SHA-256 token hashes in PostgreSQL plus memory-bound client fallback (never `localStorage` or `sessionStorage`).
- **Timing-Safe Cryptography:** HMAC signatures (`x-paystack-signature`, `verif-hash`) and password hashes (`scrypt`) are validated using `crypto.timingSafeEqual`.
- **Fail-Fast Production Startup:** Missing or misconfigured PostgreSQL `DATABASE_URL` (or insecure TLS flags), missing `REDIS_URL`, or missing production payment secrets under `NODE_ENV=production|staging` throw a fatal `ConfigurationError` instantly.
- **Security Reference:** See [`docs/SECURITY.md`](./SECURITY.md) for the full RBAC, ownership, CSRF, and TLS control matrix.
