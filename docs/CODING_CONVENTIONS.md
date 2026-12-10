# Coding Conventions & Engineering Standards

These conventions enforce **consistency over individual developer preference** across the JAMB Examination Intelligence Platform.

## 1. Directory & Layer Structure

```text
src/
├── domain/          # Pure entities, value objects, business rules, errors, Result<T, E>
├── application/     # Use-case services, DTOs, and port interfaces (*.port.ts)
├── infrastructure/  # Config, logging, HTTP clients, persistence, external SDK adapters
└── presentation/    # React components, pages, hooks, and UI error boundaries
```

### Dependency Direction

- `domain` imports only `domain` modules and explicitly allowlisted pure external libraries (currently none).
- `application` imports only `domain` and `application` modules and explicitly allowlisted pure external libraries (currently none).
- `infrastructure` implements `application` ports and may use `application`, `domain`, and approved infrastructure libraries; `infrastructure/config/*` is restricted to config, `application/ports/`, and `domain/`.
- `presentation` imports `presentation`, application-facing port contracts (`src/application/ports/`), pure `domain` contracts, and approved UI libraries; never import `application/services/`, `infrastructure/`, `server/`, or `composition-root`.
- `server` imports `server`, `application`, `domain`, approved server infrastructure (`config/server-env.ts`, `logging/`, `monitoring/`, `security/`), and approved server libraries (`express`, `zod`, explicit `node:*`).
- Only designated composition roots (`server.ts`, `src/main.tsx`, `src/infrastructure/di/container.ts`, `src/infrastructure/di/browser-container.ts`) may wire concrete implementations and DI builders.
- Unclassified files under `src/` (`other`) are rejected and cannot bypass dependency rules.

## 2. Naming Standards

| Artifact                           | Convention                                                  | Example                                         |
| :--------------------------------- | :---------------------------------------------------------- | :---------------------------------------------- |
| Domain / application / infra files | `kebab-case.ts`                                             | `app-error.ts`, `console-logger.ts`             |
| Port interfaces                    | `kebab-case.port.ts`                                        | `logger.port.ts`, `exam-repository.port.ts`     |
| React components & pages           | `PascalCase.tsx`                                            | `ErrorBoundary.tsx`, `FoundationPage.tsx`       |
| React hooks                        | `useCamelCase.ts`                                           | `useExamTimer.ts`                               |
| Unit tests                         | Co-located `__tests__/*.test.ts`                            | `src/domain/errors/__tests__/app-error.test.ts` |
| Types, interfaces, classes, enums  | `PascalCase`                                                | `AppError`, `ErrorCode`, `ClientConfig`         |
| Enum members                       | `UPPER_SNAKE_CASE`                                          | `ErrorCode.VALIDATION_ERROR`                    |
| Constants (module-level)           | `UPPER_SNAKE_CASE`                                          | `DEFAULT_API_BASE_URL`                          |
| Functions & variables              | `camelCase`                                                 | `parseClientEnv`, `normalizeError`              |
| Environment variables              | `UPPER_SNAKE_CASE` (`VITE_` prefix for browser-safe values) | `VITE_API_BASE_URL`                             |

## 3. TypeScript & Linting Rules

- `strict: true` and `noUncheckedIndexedAccess: true` are mandatory (enforced by `tsc --noEmit`).
- Avoid `any`; use `unknown` at untrusted boundaries and narrow with explicit type guards.
- Use `import type` for type-only imports (`verbatimModuleSyntax`).
- Use standard TypeScript `enum` declarations (no `const enum`).
- Prefer `readonly` properties on domain types, payloads, and configuration objects.
- Never log raw secrets, tokens, passwords, or authorization headers; route logs through the `Logger` port.

## 4. Error Handling Strategy

- Use `Result<T, E>` (`ok` / `err`) for expected, recoverable domain failures (e.g., validation, rule violations).
- Use `AppError` subclasses for exceptional failures across boundaries.
- Always pass `isOperational: false` for programmer or configuration faults so `toPayload()` automatically masks internal details.
- Never serialize `error.stack` to clients.
- Wrap the React root in `ErrorBoundary` to catch unexpected render errors gracefully.

## 5. Git Branching & Commit Conventions

### Branches

- `main` — Production-ready trunk. Direct pushes restricted; merge via reviewed PRs after `npm run check` passes.
- `feat/<short-kebab-topic>` — New features or capabilities (e.g., `feat/syllabus-taxonomy`).
- `fix/<short-kebab-topic>` — Bug fixes (e.g., `fix/timer-drift`).
- `refactor/<short-kebab-topic>` — Structural improvements with no behavior change.
- `test/<short-kebab-topic>` — Test additions or harness improvements.
- `docs/<short-kebab-topic>` — Documentation and ADRs.
- `chore/<short-kebab-topic>` — Tooling, config, or dependency maintenance.

### Conventional Commits

Format: `<type>(<optional-scope>): <imperative lowercase summary>`

Allowed types: `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `style`, `chore`, `build`, `ci`.

Examples:

- `chore(foundation): configure strict typescript, eslint, and prettier`
- `feat(errors): add typed AppError hierarchy and Result utilities`
- `test(config): cover fail-fast client environment validation`

## 6. Package Management & Verification Commands

`npm` + `package-lock.json` is the authoritative package manager across CI (`.github/workflows/ci-cd.yml`) and Docker (`Dockerfile`). Never use `npm install --force` or `--legacy-peer-deps`, and always keep `package-lock.json` synchronized whenever `package.json` changes.

Run before opening any pull request:

```bash
npm ci                # Clean install from package-lock.json
npm ls --depth=0      # Verify resolved dependency tree without peer/missing errors
npm run typecheck     # TypeScript compiler validation (strict types + module resolution)
npm run arch:check    # AST architecture allowlist & tsconfig boundary validation
npm run lint          # ESLint (React Hooks, code hygiene, partial domain/app import globs)
npm run format:check  # Prettier formatting verification
npm run test          # Automated unit, AST regression, backend, and JSDOM UI/a11y tests
npm run build         # Production Vite + Node server bundle check
npm run check         # Full automated verification gate (runs typecheck..build)
npm run test:browser  # Real Chromium axe-core (color-contrast enabled) + Back/Forward E2E (requires built dist/, playwright-core, and Chromium)
```
