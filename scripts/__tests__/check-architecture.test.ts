import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { validateArchitecture, classifyFileLayer } from '../check-architecture.ts';

describe('Advanced TypeScript AST Architecture Boundary Checker & Test Suite', () => {
  it('correctly classifies file layers including infrastructure config', () => {
    assert.equal(classifyFileLayer('src/domain/cbt/entities.ts'), 'domain');
    assert.equal(classifyFileLayer('src/application/services/cbt.service.ts'), 'application');
    assert.equal(
      classifyFileLayer('src/presentation/features/cbt/PracticeCbtView.tsx'),
      'presentation',
    );
    assert.equal(classifyFileLayer('src/App.tsx'), 'presentation');
    assert.equal(classifyFileLayer('src/infrastructure/config/env.ts'), 'infrastructure');
    assert.equal(classifyFileLayer('src/infrastructure/di/container.ts'), 'composition-root');
    assert.equal(classifyFileLayer('server.ts'), 'composition-root');
    assert.equal(classifyFileLayer('src/server/routes/api.routes.ts'), 'server');
  });

  it('validates the actual project repository successfully with zero architectural violations', () => {
    const rootDir = process.cwd();
    const violations = validateArchitecture(rootDir);
    if (violations.length > 0) {
      console.error('Unexpected architecture violations in repo:', violations);
    }
    assert.equal(violations.length, 0);
  });

  it('detects 13 required regression violation cases', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arch-reg-test-'));
    try {
      // Setup mock files on disk
      const infraDir = path.join(tmpDir, 'src', 'infrastructure', 'adapters');
      const domainDir = path.join(tmpDir, 'src', 'domain', 'entities');
      const appDir = path.join(tmpDir, 'src', 'application', 'services');
      const presDir = path.join(tmpDir, 'src', 'presentation', 'views');
      const serverDir = path.join(tmpDir, 'src', 'server', 'routes');
      const configDir = path.join(tmpDir, 'src', 'infrastructure', 'config');

      fs.mkdirSync(infraDir, { recursive: true });
      fs.mkdirSync(domainDir, { recursive: true });
      fs.mkdirSync(appDir, { recursive: true });
      fs.mkdirSync(presDir, { recursive: true });
      fs.mkdirSync(serverDir, { recursive: true });
      fs.mkdirSync(configDir, { recursive: true });

      fs.writeFileSync(path.join(infraDir, 'adapter.ts'), 'export const a = 1;\n');

      // 1. Domain importing infrastructure
      const domainInfra = path.join(domainDir, 'bad-domain-infra.ts');
      fs.writeFileSync(
        domainInfra,
        "import { a } from '../../infrastructure/adapters/adapter.ts';\n",
      );

      // 2. Domain importing unapproved external dependency
      const domainExt = path.join(domainDir, 'bad-domain-ext.ts');
      fs.writeFileSync(domainExt, "import React from 'react';\n");

      // 3. Application importing database driver
      const appDb = path.join(appDir, 'bad-app-db.ts');
      fs.writeFileSync(appDb, "import pg from 'pg';\n");

      // 4. Application importing infrastructure
      const appInfra = path.join(appDir, 'bad-app-infra.ts');
      fs.writeFileSync(appInfra, "import { a } from '../../infrastructure/adapters/adapter.ts';\n");

      // 5. Presentation importing infrastructure adapter
      const presInfra = path.join(presDir, 'BadView.tsx');
      fs.writeFileSync(
        presInfra,
        "import { a } from '../../infrastructure/adapters/adapter.ts';\n",
      );

      // 6. Infrastructure importing presentation
      const infraPres = path.join(infraDir, 'bad-infra-pres.ts');
      fs.writeFileSync(infraPres, "import View from '../../presentation/views/BadView.tsx';\n");

      // 7. Server importing React presentation
      const serverPres = path.join(serverDir, 'bad-server-pres.ts');
      fs.writeFileSync(serverPres, "import React from 'react';\n");

      // 8. Multiline prohibited imports
      const multiLine = path.join(domainDir, 'bad-multiline.ts');
      fs.writeFileSync(
        multiLine,
        "import {\n  a\n} from '../../infrastructure/adapters/adapter.ts';\n",
      );

      // 9. Prohibited re-exports
      const reExport = path.join(domainDir, 'bad-reexport.ts');
      fs.writeFileSync(reExport, "export * from '../../infrastructure/adapters/adapter.ts';\n");

      // 10. Prohibited dynamic imports
      const dynImport = path.join(domainDir, 'bad-dynamic.ts');
      fs.writeFileSync(
        dynImport,
        "async function load() { await import('../../infrastructure/adapters/adapter.ts'); }\n",
      );

      // 11. Prohibited TypeScript alias imports from domain/application
      const aliasImport = path.join(domainDir, 'bad-alias.ts');
      fs.writeFileSync(
        aliasImport,
        "import { a } from '@/src/infrastructure/adapters/adapter.ts';\n",
      );

      // 12. Configuration files attempting forbidden imports (config is infrastructure, but let's test config importing server/presentation)
      const badConfig = path.join(configDir, 'bad-config.ts');
      fs.writeFileSync(badConfig, "import View from '../../presentation/views/BadView.tsx';\n");

      // 13. Unresolved internal imports
      const unresolved = path.join(appDir, 'bad-unresolved.ts');
      fs.writeFileSync(unresolved, "import { missing } from './non-existent-module-xyz.ts';\n");

      const violations = validateArchitecture(tmpDir);
      assert.ok(
        violations.length >= 13,
        `Expected at least 13 violations, got ${violations.length}: ${JSON.stringify(violations, null, 2)}`,
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
