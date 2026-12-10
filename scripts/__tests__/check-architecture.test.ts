import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  classifyFileLayer,
  validateArchitecture,
  type ArchitectureViolation,
} from '../check-architecture.ts';

function withTempWorkspace(
  files: Record<string, string>,
  run: (tmpDir: string) => void,
  customTsConfig?: Record<string, unknown>,
): void {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'octa-arch-test-'));
  try {
    const defaultTsConfig = customTsConfig ?? {
      compilerOptions: {
        target: 'ES2022',
        module: 'ESNext',
        moduleResolution: 'bundler',
        allowImportingTsExtensions: true,
        noEmit: true,
        paths: {
          '@/*': ['./*'],
          '@domain/*': ['./src/domain/*'],
          '@infra/*': ['./src/infrastructure/*'],
        },
      },
    };
    fs.writeFileSync(path.join(tmpDir, 'tsconfig.json'), JSON.stringify(defaultTsConfig, null, 2));

    for (const [relPath, content] of Object.entries(files)) {
      const absPath = path.join(tmpDir, relPath);
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, content);
    }

    run(tmpDir);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function findViolationsFor(
  violations: readonly ArchitectureViolation[],
  tmpDir: string,
  relFile: string,
  specifier?: string,
): readonly ArchitectureViolation[] {
  const expectedPath = path.normalize(path.join(tmpDir, relFile));
  return violations.filter(
    (v) =>
      path.normalize(v.filePath) === expectedPath &&
      (specifier === undefined || v.importSpecifier === specifier),
  );
}

describe('TypeScript AST Architecture Boundary Checker (Explicit Allowlist + tsconfig Resolver)', () => {
  it('classifies all architectural layers and restricts composition-root privilege accurately', () => {
    assert.equal(classifyFileLayer('src/domain/cbt/entities.ts'), 'domain');
    assert.equal(classifyFileLayer('src/application/services/cbt.service.ts'), 'application');
    assert.equal(
      classifyFileLayer('src/presentation/features/cbt/PracticeCbtView.tsx'),
      'presentation',
    );
    assert.equal(classifyFileLayer('src/App.tsx'), 'presentation');
    assert.equal(classifyFileLayer('src/index.css'), 'presentation');
    assert.equal(classifyFileLayer('src/infrastructure/config/env.ts'), 'infrastructure');
    assert.equal(classifyFileLayer('src/db/schema.ts'), 'infrastructure');
    assert.equal(classifyFileLayer('src/infrastructure/di/container.ts'), 'composition-root');
    assert.equal(
      classifyFileLayer('src/infrastructure/di/browser-container.ts'),
      'composition-root',
    );
    assert.equal(classifyFileLayer('server.ts'), 'composition-root');
    assert.equal(classifyFileLayer('src/main.tsx'), 'composition-root');
    assert.equal(classifyFileLayer('src/server/routes/api.routes.ts'), 'server');
    assert.equal(classifyFileLayer('src/misc/random-helper.ts'), 'other');
  });

  it('validates the actual project repository with zero architectural violations', () => {
    const violations = validateArchitecture(process.cwd());
    assert.deepEqual(
      violations,
      [],
      `Expected zero violations in repository, found: ${JSON.stringify(violations, null, 2)}`,
    );
  });

  it('rejects Domain importing Infrastructure', () => {
    withTempWorkspace(
      {
        'src/infrastructure/adapters/repo.ts': 'export const repo = {};\n',
        'src/domain/entities/bad.ts':
          "import { repo } from '../../infrastructure/adapters/repo.ts';\nexport const x = repo;\n",
      },
      (tmpDir) => {
        const violations = validateArchitecture(tmpDir);
        const matches = findViolationsFor(
          violations,
          tmpDir,
          'src/domain/entities/bad.ts',
          '../../infrastructure/adapters/repo.ts',
        );
        assert.equal(matches.length, 1);
        assert.match(matches[0]!.message, /Domain allowlist violation/i);
      },
    );
  });

  it('rejects Domain importing an unapproved external package not on any legacy blacklist', () => {
    withTempWorkspace(
      {
        'src/domain/entities/bad-lodash.ts':
          "import cloneDeep from 'lodash';\nexport const fn = cloneDeep;\n",
      },
      (tmpDir) => {
        const violations = validateArchitecture(tmpDir);
        const matches = findViolationsFor(
          violations,
          tmpDir,
          'src/domain/entities/bad-lodash.ts',
          'lodash',
        );
        assert.equal(matches.length, 1);
        assert.match(matches[0]!.message, /Domain external dependency violation/i);
      },
    );
  });

  it('rejects Application importing Infrastructure', () => {
    withTempWorkspace(
      {
        'src/infrastructure/adapters/mail.ts': 'export const send = () => {};\n',
        'src/application/services/bad-app.ts':
          "import { send } from '../../infrastructure/adapters/mail.ts';\nexport const run = send;\n",
      },
      (tmpDir) => {
        const violations = validateArchitecture(tmpDir);
        const matches = findViolationsFor(
          violations,
          tmpDir,
          'src/application/services/bad-app.ts',
          '../../infrastructure/adapters/mail.ts',
        );
        assert.equal(matches.length, 1);
        assert.match(matches[0]!.message, /Application allowlist violation/i);
      },
    );
  });

  it('rejects Application importing a database driver or unknown external package', () => {
    withTempWorkspace(
      {
        'src/application/services/bad-db.ts': "import pg from 'pg';\nexport const p = pg;\n",
        'src/application/services/bad-unknown.ts':
          "import chalk from 'chalk';\nexport const c = chalk;\n",
      },
      (tmpDir) => {
        const violations = validateArchitecture(tmpDir);
        const pgMatches = findViolationsFor(
          violations,
          tmpDir,
          'src/application/services/bad-db.ts',
          'pg',
        );
        const chalkMatches = findViolationsFor(
          violations,
          tmpDir,
          'src/application/services/bad-unknown.ts',
          'chalk',
        );
        assert.equal(pgMatches.length, 1);
        assert.match(pgMatches[0]!.message, /Application external dependency violation/i);
        assert.equal(chalkMatches.length, 1);
        assert.match(chalkMatches[0]!.message, /Application external dependency violation/i);
      },
    );
  });

  it('rejects Presentation importing Infrastructure or Application services directly', () => {
    withTempWorkspace(
      {
        'src/infrastructure/http/client.ts': 'export const client = {};\n',
        'src/application/services/auth.service.ts': 'export class AuthService {}\n',
        'src/presentation/views/BadInfraView.tsx':
          "import { client } from '../../infrastructure/http/client.ts';\nexport const Bad = () => client;\n",
        'src/presentation/views/BadServiceView.tsx':
          "import { AuthService } from '../../application/services/auth.service.ts';\nexport const Bad = AuthService;\n",
      },
      (tmpDir) => {
        const violations = validateArchitecture(tmpDir);
        const infraMatches = findViolationsFor(
          violations,
          tmpDir,
          'src/presentation/views/BadInfraView.tsx',
          '../../infrastructure/http/client.ts',
        );
        const svcMatches = findViolationsFor(
          violations,
          tmpDir,
          'src/presentation/views/BadServiceView.tsx',
          '../../application/services/auth.service.ts',
        );
        assert.equal(infraMatches.length, 1);
        assert.match(infraMatches[0]!.message, /Presentation allowlist violation/i);
        assert.equal(svcMatches.length, 1);
        assert.match(svcMatches[0]!.message, /Presentation allowlist violation/i);
      },
    );
  });

  it('rejects Infrastructure importing Presentation', () => {
    withTempWorkspace(
      {
        'src/presentation/views/Widget.tsx': 'export const Widget = () => null;\n',
        'src/infrastructure/adapters/bad-ui.ts':
          "import { Widget } from '../../presentation/views/Widget.tsx';\nexport const w = Widget;\n",
      },
      (tmpDir) => {
        const violations = validateArchitecture(tmpDir);
        const matches = findViolationsFor(
          violations,
          tmpDir,
          'src/infrastructure/adapters/bad-ui.ts',
          '../../presentation/views/Widget.tsx',
        );
        assert.equal(matches.length, 1);
        assert.match(matches[0]!.message, /Infrastructure allowlist violation/i);
      },
    );
  });

  it('rejects Server importing React or unapproved Infrastructure DB modules', () => {
    withTempWorkspace(
      {
        'src/db/index.ts': 'export const db = {};\n',
        'src/server/routes/bad-react.ts': "import React from 'react';\nexport const r = React;\n",
        'src/server/routes/bad-db.ts':
          "import { db } from '../../db/index.ts';\nexport const d = db;\n",
      },
      (tmpDir) => {
        const violations = validateArchitecture(tmpDir);
        const reactMatches = findViolationsFor(
          violations,
          tmpDir,
          'src/server/routes/bad-react.ts',
          'react',
        );
        const dbMatches = findViolationsFor(
          violations,
          tmpDir,
          'src/server/routes/bad-db.ts',
          '../../db/index.ts',
        );
        assert.equal(reactMatches.length, 1);
        assert.match(reactMatches[0]!.message, /Server external dependency violation/i);
        assert.equal(dbMatches.length, 1);
        assert.match(dbMatches[0]!.message, /Server allowlist violation/i);
      },
    );
  });

  it('detects multiline imports, re-exports, dynamic imports, CommonJS requires, and type-only imports', () => {
    withTempWorkspace(
      {
        'src/infrastructure/adapters/target.ts':
          'export const a = 1;\nexport interface TargetType { id: string }\n',
        'src/domain/cases/multiline.ts':
          "import {\n  a,\n} from '../../infrastructure/adapters/target.ts';\nexport const x = a;\n",
        'src/domain/cases/reexport.ts':
          "export * from '../../infrastructure/adapters/target.ts';\n",
        'src/domain/cases/dynamic.ts':
          "export async function load() { return import('../../infrastructure/adapters/target.ts'); }\n",
        'src/domain/cases/cjs-require.ts':
          "const mod = require('../../infrastructure/adapters/target.ts');\nexport { mod };\n",
        'src/domain/cases/type-only.ts':
          "import type { TargetType } from '../../infrastructure/adapters/target.ts';\nexport type Alias = import('../../infrastructure/adapters/target.ts').TargetType;\nexport type Local = TargetType;\n",
      },
      (tmpDir) => {
        const violations = validateArchitecture(tmpDir);
        const spec = '../../infrastructure/adapters/target.ts';

        assert.equal(
          findViolationsFor(violations, tmpDir, 'src/domain/cases/multiline.ts', spec).length,
          1,
        );
        assert.equal(
          findViolationsFor(violations, tmpDir, 'src/domain/cases/reexport.ts', spec).length,
          1,
        );
        assert.equal(
          findViolationsFor(violations, tmpDir, 'src/domain/cases/dynamic.ts', spec).length,
          1,
        );
        assert.equal(
          findViolationsFor(violations, tmpDir, 'src/domain/cases/cjs-require.ts', spec).length,
          1,
        );
        // Both `import type` and `import('...').TargetType` must be detected
        assert.equal(
          findViolationsFor(violations, tmpDir, 'src/domain/cases/type-only.ts', spec).length,
          2,
        );
      },
    );
  });

  it('resolves tsconfig.json path aliases, index files, and extensionless imports accurately', () => {
    withTempWorkspace(
      {
        'src/infrastructure/adapters/index.ts': 'export const adapter = 1;\n',
        'src/domain/cases/alias-root.ts':
          "import { adapter } from '@/src/infrastructure/adapters';\nexport { adapter };\n",
        'src/domain/cases/alias-custom.ts':
          "import { adapter } from '@infra/adapters';\nexport { adapter };\n",
      },
      (tmpDir) => {
        const violations = validateArchitecture(tmpDir);
        const rootAliasMatches = findViolationsFor(
          violations,
          tmpDir,
          'src/domain/cases/alias-root.ts',
          '@/src/infrastructure/adapters',
        );
        const customAliasMatches = findViolationsFor(
          violations,
          tmpDir,
          'src/domain/cases/alias-custom.ts',
          '@infra/adapters',
        );

        assert.equal(rootAliasMatches.length, 1);
        assert.match(rootAliasMatches[0]!.message, /Domain allowlist violation/i);
        assert.equal(customAliasMatches.length, 1);
        assert.match(customAliasMatches[0]!.message, /Domain allowlist violation/i);
      },
    );
  });

  it('detects unresolved internal imports (both relative and tsconfig alias paths)', () => {
    withTempWorkspace(
      {
        'src/application/services/missing-rel.ts':
          "import { x } from './does-not-exist-xyz.ts';\nexport { x };\n",
        'src/application/services/missing-alias.ts':
          "import { y } from '@domain/non-existent-folder/file';\nexport { y };\n",
      },
      (tmpDir) => {
        const violations = validateArchitecture(tmpDir);
        const relMatches = findViolationsFor(
          violations,
          tmpDir,
          'src/application/services/missing-rel.ts',
          './does-not-exist-xyz.ts',
        );
        const aliasMatches = findViolationsFor(
          violations,
          tmpDir,
          'src/application/services/missing-alias.ts',
          '@domain/non-existent-folder/file',
        );

        assert.equal(relMatches.length, 1);
        assert.match(relMatches[0]!.message, /Unresolved internal import/i);
        assert.equal(aliasMatches.length, 1);
        assert.match(aliasMatches[0]!.message, /Unresolved internal import/i);
      },
    );
  });

  it('enforces configuration boundaries and composition-root privileges strictly', () => {
    withTempWorkspace(
      {
        'src/db/index.ts': 'export const db = {};\n',
        'src/infrastructure/di/container.ts': 'export const createAppContainer = () => ({});\n',
        'src/infrastructure/config/bad-config-db.ts':
          "import { db } from '../../db/index.ts';\nexport { db };\n",
        'src/server/routes/bad-container-import.ts':
          "import { createAppContainer } from '../../infrastructure/di/container.ts';\nexport { createAppContainer };\n",
        'src/infrastructure/adapters/bad-di-import.ts':
          "import { createAppContainer } from '../di/container.ts';\nexport { createAppContainer };\n",
      },
      (tmpDir) => {
        const violations = validateArchitecture(tmpDir);

        const cfgMatches = findViolationsFor(
          violations,
          tmpDir,
          'src/infrastructure/config/bad-config-db.ts',
          '../../db/index.ts',
        );
        assert.equal(cfgMatches.length, 1);
        assert.match(cfgMatches[0]!.message, /Configuration boundary violation/i);

        const serverDiMatches = findViolationsFor(
          violations,
          tmpDir,
          'src/server/routes/bad-container-import.ts',
          '../../infrastructure/di/container.ts',
        );
        assert.equal(serverDiMatches.length, 1);
        assert.match(serverDiMatches[0]!.message, /Composition root boundary violation/i);

        const infraDiMatches = findViolationsFor(
          violations,
          tmpDir,
          'src/infrastructure/adapters/bad-di-import.ts',
          '../di/container.ts',
        );
        assert.equal(infraDiMatches.length, 1);
        assert.match(infraDiMatches[0]!.message, /Composition root boundary violation/i);
      },
    );
  });

  it('prevents unclassified internal files ("other") from silently bypassing dependency rules', () => {
    withTempWorkspace(
      {
        'src/infrastructure/adapters/secret.ts': 'export const secret = 1;\n',
        'src/misc/bypass.ts':
          "import { secret } from '../infrastructure/adapters/secret.ts';\nimport pg from 'pg';\nexport const leak = { secret, pg };\n",
        'src/domain/entities/use-other.ts':
          "import { leak } from '../../misc/bypass.ts';\nexport { leak };\n",
      },
      (tmpDir) => {
        const violations = validateArchitecture(tmpDir);

        // 1. Unclassified file itself is flagged
        const otherLayerViolation = findViolationsFor(
          violations,
          tmpDir,
          'src/misc/bypass.ts',
          'src/misc/bypass.ts',
        );
        assert.equal(otherLayerViolation.length, 1);
        assert.match(otherLayerViolation[0]!.message, /Unclassified module layer violation/i);

        // 2. Unclassified file's forbidden imports are also flagged
        assert.equal(
          findViolationsFor(
            violations,
            tmpDir,
            'src/misc/bypass.ts',
            '../infrastructure/adapters/secret.ts',
          ).length,
          1,
        );
        assert.equal(findViolationsFor(violations, tmpDir, 'src/misc/bypass.ts', 'pg').length, 1);

        // 3. Domain importing the 'other' file is flagged
        const domainOtherViolation = findViolationsFor(
          violations,
          tmpDir,
          'src/domain/entities/use-other.ts',
          '../../misc/bypass.ts',
        );
        assert.equal(domainOtherViolation.length, 1);
        assert.match(domainOtherViolation[0]!.message, /Unclassified target dependency/i);
      },
    );
  });

  it('accepts valid permitted dependencies across all layers without false positives', () => {
    withTempWorkspace(
      {
        'src/index.css': 'body { margin: 0; }\n',
        'src/domain/errors/index.ts': 'export class DomainError extends Error {}\n',
        'src/domain/cbt/entities.ts':
          "import type { DomainError } from '@domain/errors';\nexport type ErrAlias = DomainError;\n",
        'src/application/ports/exam.port.ts':
          "import type { ErrAlias } from '../../domain/cbt/entities.ts';\nexport interface ExamPort { check(): ErrAlias | null; }\n",
        'src/application/services/exam.service.ts':
          "import type { ExamPort } from '../ports/exam.port.ts';\nimport { DomainError } from '../../domain/errors/index.ts';\nexport class ExamService { constructor(public readonly port: ExamPort) {} fail() { return new DomainError('ok'); } }\n",
        'src/infrastructure/config/server-env.ts':
          "import { DomainError } from '../../domain/errors';\nexport const getEnv = () => new DomainError('ok');\n",
        'src/infrastructure/logging/logger.ts':
          "import { createHash } from 'node:crypto';\nexport const hash = createHash;\n",
        'src/infrastructure/persistence/pg-exam.repo.ts':
          "import type { ExamPort } from '../../application/ports/exam.port.ts';\nimport { drizzle } from 'drizzle-orm/node-postgres';\nexport class PgExamRepo implements ExamPort { check() { return null; } static d = drizzle; }\n",
        'src/presentation/views/ExamView.tsx':
          "import React from 'react';\nimport type { ExamPort } from '../../application/ports/exam.port.ts';\nimport type { ErrAlias } from '@domain/cbt/entities';\nexport const ExamView = (_p: { port: ExamPort; e?: ErrAlias }) => React.createElement('div');\n",
        'src/App.tsx':
          "import { ExamView } from './presentation/views/ExamView.tsx';\nexport default ExamView;\n",
        'src/server/routes/exam.routes.ts':
          "import express from 'express';\nimport { ExamService } from '../../application/services/exam.service.ts';\nimport { getEnv } from '../../infrastructure/config/server-env.ts';\nimport { hash } from '../../infrastructure/logging/logger.ts';\nexport const router = { express, ExamService, getEnv, hash };\n",
        'src/infrastructure/di/container.ts':
          "import { PgExamRepo } from '../persistence/pg-exam.repo.ts';\nimport { ExamService } from '../../application/services/exam.service.ts';\nexport const createContainer = () => new ExamService(new PgExamRepo());\n",
        'server.ts':
          "import express from 'express';\nimport { createContainer } from './src/infrastructure/di/container.ts';\nimport { router } from './src/server/routes/exam.routes.ts';\nexport const boot = () => ({ express, container: createContainer(), router });\n",
        'src/infrastructure/di/browser-container.ts':
          "import type { ExamPort } from '../../application/ports/exam.port.ts';\nexport const createBrowserContainer = (): ExamPort => ({ check: () => null });\n",
        'src/main.tsx':
          "import React from 'react';\nimport './index.css';\nimport App from './App.tsx';\nimport { createBrowserContainer } from './infrastructure/di/browser-container.ts';\nexport const root = { React, App, c: createBrowserContainer() };\n",
      },
      (tmpDir) => {
        const violations = validateArchitecture(tmpDir);
        assert.deepEqual(
          violations,
          [],
          `Expected zero violations for valid dependency graph, got: ${JSON.stringify(violations, null, 2)}`,
        );
      },
    );
  });
});
