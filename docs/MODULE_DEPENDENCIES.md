# Module Dependency Map & External Service Boundaries

The JAMB Examination Intelligence Platform is structured as a **Modular Monolith** with enforced unidirectional Clean Architecture dependencies. Microservices are deliberately deferred until scaling boundaries require them, except for the **Python Analytics Service**, which remains independently deployable because of its distinct statistical and ML computational profile.

## 1. Internal Module Dependency Graph

```text
  presentation/ (React UI, design tokens, lazy feature views, PWA controls)
        │
        ▼ (HTTP /api/v1 via typed api-client + IndexedDB offline outbox)
  server/ (Express v1 routes, raw-body webhook verification, Zod validation, RBAC & rate limits)
        │
        ▼
  application/ (Auth, Curriculum, Question, Extraction, Media, CBT, Analytics,
                Prediction, Mastery, Billing, OfflineSync, Notification services & port interfaces)
        │
        ▼
  domain/ (RBAC, Curriculum, Questions, Extraction, Media, CBT state machine,
           Analytics entities, Prediction strategies, Mastery BKT/Wilson scoring,
           Billing state machine & entitlements, Sync conflict rules,
           Notification templates & entities, AppError, Result)
        ▲
        │ (implements ports via DI container)
  infrastructure/ (Drizzle Postgres repos, In-Memory repos, EventBus, VersionedCache,
                   JobQueue, Payment adapters, Python analytics adapter,
                   Email provider adapter, MetricsRegistry, StructuredErrorMonitor, IndexedDB/Sync)
```

### Enforced Rules (verified by `eslint .`)

- `src/domain/` has **zero** imports from `application/`, `infrastructure/`, `presentation/`, React, Express, or external SDKs.
- `src/application/` depends **only** on `src/domain/` and its own `ports/` interfaces.
- `src/infrastructure/di/container.ts` is the sole composition root selecting `Drizzle*Repository` (when `DATABASE_URL` is configured) or `InMemory*Repository` (for zero-config local preview), and `BullMqJobQueueAdapter` (when `REDIS_URL` is configured) or `InProcessJobQueueAdapter`.
- Cross-module notifications (`curriculum.syllabus_version_published`, `cbt.exam_graded`, `billing.subscription_activated`, `analytics.dataset_computed`, `mastery.student_updated`, `sync.batch_applied`) flow decoupled through `EventBus` and `NotificationService`'s transactional outbox (`domain_outbox_events` + `'notifications-dispatch'` worker).

## 2. Supabase PostgreSQL + Drizzle ORM Setup

1. Configure `DATABASE_URL` in your server environment (Secrets panel or local `.env`):
   ```env
   DATABASE_URL="postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:6543/postgres"
   DATABASE_SSL="true"
   ```
2. Apply schema migrations (`drizzle/0000_initial.sql`, `0001_phase6_8_questions_extraction_media.sql`, `0002_cbt_analytics_predictions_billing.sql`, `0003_notifications_outbox.sql`) or push via Drizzle Kit:
   ```bash
   npm run db:push
   # or apply migration files:
   npm run db:migrate
   ```
3. Seed baseline UTME subjects, 2026.1 published syllabus trees, 18 published UTME questions, `exam_configs`, and `subscription_plans` idempotently:
   ```bash
   npm run db:seed
   ```

## 3. Independently Deployable Python Analytics Service Boundary

The transactional Modular Monolith communicates with `python_analytics/` strictly through `AnalyticsPipelinePort` (`src/application/ports/analytics.port.ts`) and decoupled snapshot persistence (`analytics_datasets`, `historical_topic_metrics` in `src/db/schema.ts`):

- **Why separate?** Vectorized Pandas/NumPy historical aggregations, missing-year gap audits, and future time-series pipelines run in a dedicated Python container (`python_analytics/Dockerfile`) without blocking low-latency Node.js exam/syllabus API threads.
- **Local fallback:** When `ANALYTICS_SERVICE_URL` is not configured, `PythonAnalyticsHttpAdapter` computes identical group-by shares, OLS slopes, and `MISSING_EXPLICIT` year records in-process so all environments stay functional.
- **Traceability:** Every analytical dataset persists `datasetVersion`, `calculationVersion`, `sourceChecksum`, and explicit `missingYears` JSON metadata.

## 4. Payment Webhooks, Offline PWA & Observability Boundaries

- **Webhooks:** `server.ts` retains raw request bytes (`req.rawBody`) on `/api/v1/billing/webhooks/*` so `PaystackAdapter` (`x-paystack-signature` HMAC-SHA512) and `FlutterwaveAdapter` (`verif-hash`) validate payloads via `crypto.timingSafeEqual` before `BillingService` persists and processes events idempotently.
- **Offline PWA (`vite-plugin-pwa` + IndexedDB):** `OfflineCenterView` and `PracticeCbtView` store downloaded question packs, signed entitlement snapshots, and bounded-batch outbox mutations (`<= 50` operations) in IndexedDB (`jamb_intel_offline_db`). Server-side `OfflineSyncService` evaluates `operationId` deduplication and `baseVersion` conflict detection without ever storing bearer auth tokens in browser storage.
- **Notifications & Observability:** `NotificationService` never sends external emails inside synchronous CBT/billing transactions; deliveries dispatch asynchronously via `notifications-dispatch` with retries and dead-letter recovery. HTTP latency percentiles (`p50`/`p95`), exception captures (`StructuredErrorMonitor`), `/api/v1/health`, and `/api/v1/ready` provide production readiness and Prometheus scraping (`/api/v1/monitoring/metrics?format=prometheus`).
