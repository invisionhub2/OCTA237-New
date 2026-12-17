# Production Deployment & Operations Runbook

This runbook documents the deployment topology, environment isolation, migration controls, observability probes, backup verification, and scaling boundaries for the **JAMB Examination Intelligence Platform**.

---

## 1. Environment Separation

Never share credentials, databases, or webhook signing secrets across environments:

| Environment     | `NODE_ENV`    | Database & Queue                                                                                                               | External Providers                                                                |
| :-------------- | :------------ | :----------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------- |
| **Development** | `development` | Optional local Supabase/Postgres (`DATABASE_URL` unset falls back to in-memory) & in-process queue                             | Sandbox payment signatures & sandbox logged email output                          |
| **Staging**     | `production`  | Dedicated staging Supabase/PostgreSQL (`DATABASE_SSL=true` + CA verification) + Redis (`REDIS_URL` required)                   | Live/Test Paystack & Flutterwave keys + webhook secrets (sandbox routes disabled) |
| **Production**  | `production`  | Managed Supabase PostgreSQL (`rejectUnauthorized: true` + `DATABASE_SSL_CA`/`DATABASE_SSL_CA_PATH`) + Redis + Python analytics | Live Paystack/Flutterwave webhook secrets, Resend API key, Sentry DSN             |

All infrastructure settings live strictly in environment variables (`.env.example`); server secrets are never prefixed with `VITE_`. PostgreSQL TLS (`DATABASE_SSL=true`) and `REDIS_URL` are fail-fast required in `NODE_ENV=production|staging`.

---

## 2. Container Topology & Network Isolation

Defined in `Dockerfile` and `docker-compose.yml`:

- **Non-Root Multi-Stage App Image (`Dockerfile`):**
  - `deps` installs pinned dependencies via `npm ci --ignore-scripts`.
  - `builder` executes `npm run build` to produce deterministic static assets in `dist/`.
  - `runner` runs as unprivileged user `appuser` (UID `10001`), exposes only port `3000`, and defines a Docker `HEALTHCHECK` against `GET /api/v1/health`.
- **Internal Network Segmentation (`docker-compose.yml`):**
  - Only `web` joins `public_edge` (`3000:3000`).
  - `postgres`, `redis`, and `python_analytics` bind exclusively to `internal_net` (`internal: true`) with zero host-exposed ports and explicit CPU/memory limits.
  - Security hardening: `no-new-privileges:true` on `web` and `python_analytics`.

---

## 3. Database Migration Controls & Seeding

Migrations are strictly versioned in `drizzle/` (`0000_initial.sql` through `0005_remediation_integrity.sql`):

1. **CI Gate (`.github/workflows/ci-cd.yml`):** Runs `npm run check`, `postgres_integration_tests` (`db:migrate` + `db:seed` + `REQUIRE_PG_TESTS=true npm run test`), `python_analytics_tests` (`pytest`), `browser_e2e_tests` (Playwright Chromium + `axe-core`), and TLS-enabled container smoke tests before any deployment step.
2. **Pre-Rollout Migration Step:** Execute `npm run db:migrate` against staging first, then against production prior to rotating app replicas.
3. **Bootstrap / Seed:** On a clean database, run `npm run db:seed` once (idempotent) to create baseline UTME subjects, syllabus versions, published questions, CBT configs, and subscription plans.

---

## 4. Rolling Deployment & Graceful Shutdown

`server.ts` implements bounded graceful shutdown for zero-downtime rolling updates:

1. Incoming `SIGTERM` or `SIGINT` stops accepting new HTTP connections via `server.close()`.
2. `container.jobQueue.close()` drains active asynchronous workers (`media-optimize`, `ai-question-extract`, `notifications-dispatch`).
3. `closeDatabasePool()` closes idle PostgreSQL connections cleanly before exiting `0` (with a 10-second failsafe timer).
4. Orchestrators (Cloud Run, ECS, Kubernetes) probe `GET /api/v1/health` for liveness and `GET /api/v1/ready` (verifies database `SELECT 1` connectivity + active queue workers) before shifting traffic.

---

## 5. Observability, Alerting & Error Recovery

- **Correlation IDs & Structured Logs:** Every HTTP response returns `X-Correlation-Id`, echoed throughout structured JSON logs and exception payloads.
- **Metrics & Prometheus:** Super Administrators and monitoring agents query `/api/v1/monitoring/metrics` (or `?format=prometheus`) for request volume, 4xx/5xx error counts, p50/p95 latencies, outbox backlog, and notification delivery outcomes.
- **Outbox & Dead-Letter Recovery:** Event-driven notifications persist to `domain_outbox_events` and retry asynchronously with exponential backoff (`3` attempts). Exhausted jobs enter the Dead-Letter Queue visible under **Governance -> Notifications & Health**, where administrators can trigger audited DLQ retries or flush pending outbox entries.

---

## 6. Backup & Restoration Drills

Run `scripts/backup-restore-check.sh` on a recurring schedule against staging/production snapshots:

```bash
DATABASE_URL="postgresql://..." \
VERIFY_RESTORE_URL="postgresql://.../restore_drill" \
bash scripts/backup-restore-check.sh
```

The script writes a consistent `pg_dump --format=custom` archive, emits a `.sha256` manifest, and verifies full restoration against an isolated scratch database before marking the drill successful.

---

## 7. Review Against Architectural Guardrails

- **Separation of Business Logic, Data Access & UI:** `domain/` remains framework-free; `application/` communicates through narrow repository and provider ports; `presentation/` relies solely on typed `/api/v1` clients and local IndexedDB outbox caching.
- **Authoritative Server State:** CBT exam timing/grading, payment webhook verification (HMAC timing-safe), subscription entitlements, and RBAC permission assertions remain strictly server-side.
- **Reproducible Analytics & ML:** Historical analytics persist dataset/calculation versions, source checksums, and explicit missing-year audits; predictions enforce strict `year <= cutoffYear` feature engineering and rolling-origin backtesting.
- **Resilience Under Failure:** Transactional outbox, exponential backoff retries, DLQ recovery, client IndexedDB conflict detection, and graceful shutdown keep critical academic workflows uninterrupted.
