# Security Architecture & Verification Controls — OCTA237

**Last Updated:** 2026-12-15  
**Scope:** Authentication, Session Lifecycle, RBAC, Ownership Isolation, Cryptography, Database TLS, Rate Limiting, CSRF, Billing Webhooks, and Secret Hygiene.

---

## 1. Authentication & Session Security

- **Password Hashing (`src/infrastructure/security/password.ts`):** Per-user cryptographic random salt with Node `crypto.scrypt` (`N=16384, r=8, p=1`) and constant-time `crypto.timingSafeEqual` verification.
- **Session Tokens & Cookies (`src/server/routes/auth-governance.routes.ts`, `src/server/middleware/request.middleware.ts`):**
  - Sign-in and registration issue cryptographically random bearer tokens whose SHA-256 digests (`token_hash`) are stored in `sessions`. Raw tokens are never persisted in the database or browser `localStorage`/`sessionStorage`.
  - HTTP responses set an `HttpOnly; SameSite=Lax; Path=/` cookie (`octa_session`), marked `Secure` in strict production (`NODE_ENV=production|staging`, overridable via `COOKIE_SECURE` only when explicitly configured for TLS-terminated testing).
  - `/api/v1/auth/me` restores authenticated state from the `HttpOnly` cookie on page reload while keeping tokens out of persistent browser storage.
  - `POST /api/v1/auth/logout` revokes the active session in PostgreSQL (`sessions.revoked_at`) and clears the cookie.
- **Atomic Brute-Force Lockout (`src/infrastructure/persistence/*/auth.repositories.ts`):**
  - Failed login counters increment atomically inside SQL (`UPDATE users SET failed_login_attempts = failed_login_attempts + 1, ...`) to prevent lost increments under concurrent password-guessing requests.
  - Five consecutive failures trigger a timed lockout (`locked_until`), logged to `audit_logs` as `auth.account_locked`.
- **Single-Use Recovery & Email Verification (`verification_tokens` table):**
  - Password reset and email verification tokens are stored hashed with strict expiration and `consumed_at` single-use enforcement.
  - Confirming a password reset atomically updates the password hash, unlocks any lockout counter, revokes all active user sessions, and writes an immutable `audit_logs` record inside a database transaction (`AuthUnitOfWork`).
  - Password reset request endpoints return identical generic responses regardless of whether the email exists (anti-enumeration).

---

## 2. Role-Based Access Control (RBAC) & Mass-Assignment Protection

- **Public Registration Hardcoding:** `POST /api/v1/auth/register` always assigns `Role.STUDENT` regardless of any client-supplied `role` field.
- **Initial Admin Bootstrap:** `POST /api/v1/auth/bootstrap-admin` acquires a transactional bootstrap lock so concurrent bootstrap races cannot create multiple initial `SUPER_ADMIN` accounts (`ConflictError` `409` once closed).
- **Least-Privilege Billing Split (`src/domain/auth/rbac.ts`):**
  - Students hold `Permission.BILLING_READ_OWN` and `Permission.BILLING_CHECKOUT`.
  - Administrative billing inspection, sandbox confirmation (non-production only), and ledger adjustments require `Permission.BILLING_MANAGE` / `Permission.BILLING_ADMIN`, denied (`403`) to students.
- **Route Isolation (`src/server/routes/*.ts` & `src/presentation/routing/workspace-routes.ts`):**
  - Every API endpoint (outside explicitly declared public auth, webhook signature-verified, and health endpoints) requires authentication (`requireAuth`) and explicit permission enforcement (`assertCan`).
  - Frontend routes assign explicit `accessLevel: 'public' | 'student' | 'admin'` metadata (`WORKSPACE_ROUTES`), gate protected workspaces behind session restoration checks without flashing unauthorized screens, and never treat client navigation controls as authorization boundaries.

---

## 3. Resource Ownership & State Isolation

- **CBT Sessions (`CbtService`):** Reading, autosaving, flagging, and submitting an exam session verify `session.studentId === actor.id`, returning `AuthorizationError` (`403`) on cross-student access attempts.
- **Offline Exam Packs & Sync (`CbtService`, `OfflineSyncService`):**
  - Server-side `offline_pack_downloads` records track active packs per `(user_id, subject_id)`. Client-supplied pack counts are ignored.
  - Offline sync batches validate operation ownership (`session.studentId === actor.id`) and reject unauthorized operations with explicit `REJECTED` receipts while persisting `STUDY_NOTE_UPSERT` mutations cleanly to `study_notes`.
- **Draft Curriculum & Questions (`CurriculumService`, `QuestionService`):** Unpublished draft syllabus versions (`DRAFT`) and unreviewed questions are blocked from students at both service and route layers.

---

## 4. CSRF, Rate Limiting & Network Boundaries

- **CSRF Origin Enforcement (`src/server/middleware/request.middleware.ts`):** Cookie-authenticated state-changing HTTP requests (`POST`, `PUT`, `PATCH`, `DELETE`) verify same-origin `Origin` / `Referer` against `APP_URL` and reject cross-origin browser requests (`403`).
- **Atomic Fail-Closed Rate Limiting (`src/infrastructure/security/redis-rate-limiter.ts`):**
  - Uses an atomic Redis Lua sliding-window ZSET script (`INCR` + `ZREMRANGEBYSCORE` + `PEXPIRE`) keyed off Express `req.ip` (respecting `TRUST_PROXY` rather than spoofable raw `X-Forwarded-For` splitting).
  - Under `NODE_ENV=production|staging`, Redis errors fail closed (`ServiceUnavailableError` / `RateLimitError`) rather than silently bypassing rate limits.
  - Tighter dedicated rate limiters protect `/auth/login`, `/auth/register`, `/auth/password-reset/request`, `/auth/password-reset/confirm`, and `/auth/bootstrap-admin`.

---

## 5. Payment Webhook Security & Environment Hardening

- **Signature Verification (`src/infrastructure/adapters/payment-providers.adapter.ts`):**
  - Paystack webhooks verify `x-paystack-signature` (HMAC-SHA512 over raw unparsed request bytes) via `crypto.timingSafeEqual`.
  - Flutterwave webhooks verify `verif-hash` via `crypto.timingSafeEqual`.
- **Live Re-Verification & Replay Integrity (`BillingService`):**
  - Webhook processing verifies expected amount (rejecting missing or mismatched amounts) and `NGN` currency, and calls provider verify APIs when live keys are configured.
  - Production/staging startup rejects missing webhook secrets/hashes and disables `/api/v1/billing/sandbox/confirm-webhook` completely.

---

## 6. Database TLS, Audit Immutability & Diagnostic Redaction

- **Strict PostgreSQL TLS (`src/infrastructure/config/server-env.ts`, `src/db/index.ts`):**
  - Production and staging require TLS (`rejectUnauthorized: true`) and reject insecure overrides (`DATABASE_SSL=false`, `sslmode=disable|allow|prefer|no-verify`, `uselibpqcompat=true`) with a fail-fast `ConfigurationError`.
  - Custom Certificate Authorities are supported via `DATABASE_SSL_CA` (inline PEM) or `DATABASE_SSL_CA_PATH` (filesystem PEM, verified present and valid at config build time).
- **Diagnostic Log Redaction (`redactDatabaseCredentials`, `extractPgErrorDiagnostics`):** Unwraps `.cause` chains across `pg` and `node:tls` errors while stripping credentials (`postgresql://***:***@`, `password=***`) from logs and error monitors. Never exposes SQL schema internals or stack traces in HTTP 500 JSON responses (`X-Correlation-Id` only).
- **Immutable Audit Logs:** `audit_logs` enforces a PostgreSQL `BEFORE UPDATE OR DELETE OR TRUNCATE` trigger (`ERRCODE = '42501'`) preventing tampering with historical security trails.
