# Deployment & Rollback Runbook — OCTA237

## 1. CI/CD Pipeline Stages

1. **`quality_and_tests`:** Runs `npm ci` and `npm run check` (`typecheck`, `arch:check`, `lint`, `format:check`, `test`, `build:client`, `build:server`).
2. **`postgres_integration_tests`:** Boots `postgres:16-alpine` and `redis:7-alpine` services, runs `npm run db:migrate` (`0000`–`0005`), `npm run db:seed`, and `REQUIRE_PG_TESTS=true npm run test`.
3. **`python_analytics_tests`:** Runs `pytest -v` in `python_analytics/`.
4. **`browser_e2e_tests`:** Builds the production client (`npm run build`), installs `playwright-core` + headless Chromium, and runs `npm run test:browser` (`axe-core` WCAG checks + auth/route gating + CBT guards).
5. **`container_build`:** Builds both `Dockerfile` (`node:22-bookworm-slim`) and `python_analytics/Dockerfile` (`python:3.11-slim`) with `load: true`, then boots a TLS-enabled `postgres:16-alpine` + `redis:7-alpine` + `web` (`NODE_ENV=production`, `DATABASE_SSL=true`, `DATABASE_SSL_CA`) + `python_analytics` smoke stack verifying live `/api/v1/health`, `/api/v1/ready`, `/` and Python `/health`.
6. **`publish_images`:** On pushes to `staging` or `main`, publishes immutable SHA-tagged images (`sha-<commit-sha>`) for both services to the configured registry (defaulting to `ghcr.io` via `GITHUB_TOKEN`, or custom registry credentials).
7. **`deploy_staging` / `deploy_production`:** Protected by GitHub Environments (`staging` and `production`), runs Drizzle SQL migrations before rolling out exact immutable `WEB_IMAGE` and `ANALYTICS_IMAGE` tags, validates post-deployment health/readiness endpoints, and triggers automatic rollback if post-deploy checks fail.

---

## 2. Required GitHub Configuration & Secrets

### Repository Variables / Registry Secrets (Optional for GHCR default)

- `vars.CONTAINER_REGISTRY` — Registry host (defaults to `ghcr.io`).
- `secrets.REGISTRY_USERNAME` / `secrets.REGISTRY_PASSWORD` — Required only when pushing to a non-GHCR registry (defaults to `github.actor` + `secrets.GITHUB_TOKEN`).

### GitHub Environment: `staging`

- `STAGING_DATABASE_URL` — PostgreSQL connection string for Drizzle migrations.
- `STAGING_DEPLOY_HOST` — Target host IP/hostname running Docker Compose.
- `STAGING_DEPLOY_USER` — SSH deployment user with Docker permissions.
- `STAGING_DEPLOY_SSH_KEY` — Private SSH key for deployment access.
- `STAGING_DEPLOY_DIR` — Path on target host containing `docker-compose.yml` and runtime `.env`.
- `STAGING_HEALTHCHECK_URL` — Base HTTPS/HTTP URL reachable from GitHub runner (e.g., `https://staging.example.com`).

### GitHub Environment: `production` (Enable Required Reviewers)

- `PROD_DATABASE_URL` — Production PostgreSQL connection string for Drizzle migrations.
- `PROD_DEPLOY_HOST` — Production host IP/hostname running Docker Compose.
- `PROD_DEPLOY_USER` — SSH deployment user with Docker permissions.
- `PROD_DEPLOY_SSH_KEY` — Private SSH key for deployment access.
- `PROD_DEPLOY_DIR` — Path on target host containing `docker-compose.yml` and runtime `.env`.
- `PROD_HEALTHCHECK_URL` — Public/VPN base URL for `/api/v1/health` and `/api/v1/ready` checks.

---

## 3. Target Host Prerequisites

On each target host (`DEPLOY_DIR`), place:

- `docker-compose.yml`
- `.env` containing runtime secrets (`DATABASE_URL`, `POSTGRES_PASSWORD`, `PAYSTACK_*`, `FLUTTERWAVE_*`, `RESEND_API_KEY`, etc. — never baked into container images).

---

## 4. Rollback Procedure

- **Automatic:** If `Post-Deployment Health Verification` fails after `Deploy Immutable Images`, the job automatically restores `.deploy-previous.env` and executes `docker compose --env-file .deploy-current.env up -d --no-build --remove-orphans python_analytics web`, while keeping the workflow marked failed.
- **Manual:** On the target host in `DEPLOY_DIR`, set `WEB_IMAGE` and `ANALYTICS_IMAGE` to the prior known-good `sha-<commit>` tag (or copy `.deploy-previous.env` to `.deploy-current.env`) and run:
  ```bash
  docker compose --env-file .deploy-current.env up -d --no-build --remove-orphans python_analytics web
  curl -fsS http://127.0.0.1:3000/api/v1/ready
  ```
  Note: Database migrations are forward-only; keep schema migrations backward-compatible across consecutive releases so application rollbacks operate safely against the migrated schema.
