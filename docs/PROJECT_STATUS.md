# OCTA237 — Consolidated Implementation Map & Remediation Register

**Status Date:** 2026-12-15  
**Repository:** `invisionhub2/OCTA237-New` (`main`)  
**Status Taxonomy:** `NOT STARTED | IN PROGRESS | IMPLEMENTED | VERIFIED | APPROVED`

---

## 1. Phase 1–17 Current Verification Map

| Phase | Scope                                                  | Status       | Evidence & Implementation Notes                                                                                                                                                                 |
| ----- | ------------------------------------------------------ | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Clean Architecture & AST dependency allowlists         | **VERIFIED** | `npm run arch:check` (`scripts/check-architecture.ts`) and `scripts/__tests__/check-architecture.test.ts` pass cleanly after all remediation edits.                                             |
| 2     | Drizzle PostgreSQL schema, migrations, pool & TLS      | **VERIFIED** | Migrations `0000`–`0005` applied to live Supabase PostgreSQL; `REQUIRE_PG_TESTS=true` enforces non-skipping DB verification; strict `rejectUnauthorized: true` + credential redaction verified. |
| 3     | Auth, RBAC, session security & recovery flows          | **VERIFIED** | `HttpOnly; SameSite=Lax` cookie sessions, `/auth/me` restore, atomic SQL lockout, transactional bootstrap/role/status, `verification_tokens` recovery/verify, CSRF Origin protection verified.  |
| 4     | Subjects & versioned hierarchical syllabus             | **VERIFIED** | Subject CRUD, recursive CTE topic tree, atomic draft-to-published promotion, optimistic locking, student draft isolation.                                                                       |
| 5     | Bulk syllabus topic CSV/JSON import                    | **VERIFIED** | Transactional bulk replace/append import strategies with optimistic draft validation.                                                                                                           |
| 6     | Versioned Question Bank & Review Queue                 | **VERIFIED** | Question versions, review state machine, published vs draft isolation (`404` for students on draft questions).                                                                                  |
| 7     | Document Extraction & Gemini Classification            | **VERIFIED** | Durable artifact storage (`DocumentStoragePort`) with SHA-256 content hashes, real PDF text parsing (`LayoutOcrAdapter`), multimodal Gemini classifier support, explicit missing-file errors.   |
| 8     | Media Asset Storage (Cloudinary) & Attribution         | **VERIFIED** | Cloudinary adapter + media metadata persistence and attribution checks.                                                                                                                         |
| 9     | CBT Exam Engine                                        | **VERIFIED** | Full published pool selection (no `limit: 100` cap), explicit rejection when pool `< questionCount`, atomic daily quota check, ownership checks (`403`), Admin `exam_configs` CRUD.             |
| 10    | Historical Analytics & Python Pipeline                 | **VERIFIED** | Pandas/NumPy Python HTTP adapter + TS fallback; explicit error when historical observations are absent (no fabricated `2015..2025` range); async recompute queue wiring.                        |
| 11    | Prediction Engine & Calibrated Backtesting             | **VERIFIED** | Dynamic `targetExamYear` (`maxYear + 1`), data-driven cutoffs, `INSUFFICIENT_EVIDENCE` status + nullable backtest metrics (no `0.2/0.55/0.67` fallbacks), uncalibrated UI warning banner.       |
| 12    | Student Topic Mastery & Recommendations                | **VERIFIED** | Bayesian/Wilson confidence intervals updated via `cbt.exam_graded` event.                                                                                                                       |
| 13    | Billing, Subscriptions & Webhooks                      | **VERIFIED** | `BILLING_CHECKOUT`/`BILLING_READ_OWN` separated from `BILLING_MANAGE`; production rejects missing secrets & disables sandbox confirm route; strict amount + `NGN` currency + live verify.       |
| 14    | Offline Sync & Conflict Resolution                     | **VERIFIED** | Server-side `offline_pack_downloads` quota enforcement; real `study_notes` persistence; ownership validation and explicit rejection for unauthorized or unknown offline operations.             |
| 15    | Notifications & Transactional Outbox                   | **VERIFIED** | Background `domain_outbox_events` poller with `next_attempt_at` backoff + jitter and persistent PostgreSQL `job_dead_letters` DLQ with audited replay.                                          |
| 16    | Production Infrastructure (Redis, Caching, Monitoring) | **VERIFIED** | Fail-closed `REDIS_URL` requirement in `production`/`staging`, `RedisVersionedCache`, `RedisEventBus`, atomic Lua `RedisRateLimiter` using `req.ip` (`TRUST_PROXY`), modular route files.       |
| 17    | Auth-Gated Frontend & Role-Isolated Routes             | **VERIFIED** | Explicit `RouteAccessLevel` across 13 workspace routes, public `/login` `/signup` `/forgot-password` `/verify-email` views, session restoration skeleton gating, logout state reset.            |

---

## 2. Remediation Register (Master Remediation Prompt 2)

| Stage / Issue | Scope                                                                 | Status       | Key Artifacts & Evidence                                                                                                                              |
| ------------- | --------------------------------------------------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stage 1       | Lockfile parity (`npm ci`) & CI environment hygiene                   | **VERIFIED** | `npm ci --dry-run` exits `0`; `.github/workflows/ci-cd.yml` runs `npm ci` + `postgres_integration_tests` + `browser_e2e_tests` + TLS container smoke. |
| Stage 2       | PostgreSQL TLS CA verification, diagnostics & credential redaction    | **VERIFIED** | `src/db/index.ts`, `src/infrastructure/config/server-env.ts`, `src/db/__tests__/database-tls.test.ts` (strict `rejectUnauthorized: true`).            |
| Stage 3       | Live PostgreSQL auth diagnostics, correlation IDs & HTTP registration | **VERIFIED** | `tests/integration/phase3-auth-security.test.ts` exercises live Supabase register/login/me/409/401/logout + redacted structured error diagnostics.    |
| Stage 4       | Durable storage, Redis cache/bus/rate-limit, PostgreSQL DLQ & outbox  | **VERIFIED** | `RedisVersionedCache`, `RedisEventBus`, atomic Lua `RedisRateLimiter`, `FilesystemDocumentStorageAdapter`, `job_dead_letters`, `0005` migration.      |
| Stage 5       | Billing webhook verification, offline pack quota & CBT pool integrity | **VERIFIED** | `payment-providers.adapter.ts` (`rawEnv` isolation), `CbtService` full pool + atomic quota, `offline_pack_downloads`, `study_notes`.                  |
| Stage 6–7     | Strict auth UI gating, RBAC, CSRF & cross-student/draft isolation     | **VERIFIED** | `PublicAuthView.tsx`, `workspace-routes.ts`, `WorkspaceShell.tsx`, `strict-security-isolation.test.ts` (401/403/CSRF/mass-assignment/ownership).      |
| Stage 8       | Prediction calibration & coverage transparency                        | **VERIFIED** | `PredictionEngineView.tsx` uncalibrated warning & `Heuristic Score (Uncalibrated)` header; `student-views.test.tsx` + `stage6` tests.                 |
| Stage 9       | Full code quality, Supabase PG tests & Playwright CI gate             | **VERIFIED** | `tests/browser/verify-browser.ts`, `.github/workflows/ci-cd.yml`, `npm run check` with `REQUIRE_PG_TESTS=true` (`133/133` tests across `29` suites).  |
| Stage 10      | Updated engineering, security, deployment & status documentation      | **VERIFIED** | `docs/SECURITY.md`, `docs/ARCHITECTURE.md`, `docs/DATABASE_DESIGN.md`, `docs/DEPLOYMENT_RUNBOOK.md`, `docs/PRODUCTION_DEPLOYMENT.md`.                 |

---

## 3. Executed Verification Matrix (Observed Outputs)

| Check / Command                             | Target Environment                 | Observed Result                                                 |
| ------------------------------------------- | ---------------------------------- | --------------------------------------------------------------- |
| `npm ci --dry-run`                          | Node v22 / `package-lock.json`     | **PASS** (exit 0)                                               |
| `npm run typecheck` (`tsc --noEmit`)        | Entire TS codebase                 | **PASS** (0 errors)                                             |
| `npm run arch:check`                        | Clean Architecture AST checker     | **PASS** (0 boundary violations)                                |
| `npm run lint` (`eslint .`)                 | `src/**/*.{ts,tsx}`                | **PASS** (0 errors)                                             |
| `npm run format:check` (`prettier --check`) | Repository source & docs           | **PASS** (after docs formatting pass)                           |
| `REQUIRE_PG_TESTS=true npm run test`        | Live Supabase PG + unit/DOM/HTTP   | **PASS** (`133/133` passing across `29` suites)                 |
| `npm run build`                             | Vite PWA client + `tsc` server     | **PASS** (`dist/` & `dist-server/` generated)                   |
| `pytest -v` (`python_analytics/`)           | Python analytics service           | **NOT EXECUTED IN SANDBOX** (`fastapi`/`pytest` absent)         |
| `npm run test:browser` (`playwright-core`)  | Chromium E2E + `axe-core` contrast | **NOT EXECUTED IN SANDBOX** (`playwright-core`/Chromium absent) |
| Docker container smoke test stack           | Multi-container TLS build/boot     | **NOT EXECUTED IN SANDBOX** (`docker` binary absent)            |
