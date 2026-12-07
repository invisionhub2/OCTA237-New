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
