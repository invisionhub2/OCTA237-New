import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { validateArchitecture, classifyFileLayer } from '../check-architecture.ts';

describe('AST Architecture Boundary Checker & Test Suite', () => {
  it('correctly classifies file layers', () => {
    assert.equal(classifyFileLayer('src/domain/cbt/entities.ts'), 'domain');
    assert.equal(classifyFileLayer('src/application/services/cbt.service.ts'), 'application');
    assert.equal(
      classifyFileLayer('src/presentation/features/cbt/PracticeCbtView.tsx'),
      'presentation',
    );
    assert.equal(classifyFileLayer('src/App.tsx'), 'presentation');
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

  it('detects domain layer violations when importing presentation or external UI frameworks', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arch-test-'));
    try {
      const srcDomain = path.join(tmpDir, 'src', 'domain', 'test');
      fs.mkdirSync(srcDomain, { recursive: true });
      const badFile = path.join(srcDomain, 'bad.ts');
      fs.writeFileSync(badFile, "import React from 'react';\n");

      const violations = validateArchitecture(tmpDir);
      assert.ok(violations.length >= 1);
      assert.ok(violations.some((v) => v.message.includes('Domain')));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('detects presentation layer violations when importing infrastructure directly', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arch-test-pres-'));
    try {
      const srcPres = path.join(tmpDir, 'src', 'presentation', 'features');
      const srcInfra = path.join(tmpDir, 'src', 'infrastructure', 'http');
      fs.mkdirSync(srcPres, { recursive: true });
      fs.mkdirSync(srcInfra, { recursive: true });
      fs.writeFileSync(path.join(srcInfra, 'api-client.ts'), 'export const client = {};\n');

      const badFile = path.join(srcPres, 'View.tsx');
      fs.writeFileSync(
        badFile,
        "import { client } from '../../infrastructure/http/api-client.ts';\n",
      );

      const violations = validateArchitecture(tmpDir);
      assert.ok(violations.length >= 1);
      assert.ok(violations.some((v) => v.message.includes('Presentation layer violation')));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
