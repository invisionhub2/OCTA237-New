import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

export interface ArchitectureViolation {
  readonly filePath: string;
  readonly line: number;
  readonly importSpecifier: string;
  readonly message: string;
}

export function classifyFileLayer(
  filePath: string,
):
  | 'domain'
  | 'application'
  | 'presentation'
  | 'infrastructure'
  | 'server'
  | 'composition-root'
  | 'other' {
  const normalized = path.normalize(filePath).replace(/\\/g, '/');

  // Explicit composition roots (note: src/infrastructure/config/ is strictly infrastructure, NOT a composition root)
  if (
    normalized.endsWith('server.ts') ||
    normalized.endsWith('src/main.tsx') ||
    normalized.includes('src/infrastructure/di/container.ts') ||
    normalized.includes('src/infrastructure/di/browser-container.ts')
  ) {
    return 'composition-root';
  }

  if (normalized.includes('src/domain/')) {
    return 'domain';
  }
  if (normalized.includes('src/application/')) {
    return 'application';
  }
  if (normalized.includes('src/presentation/') || normalized.endsWith('src/App.tsx')) {
    return 'presentation';
  }
  if (normalized.includes('src/infrastructure/') || normalized.includes('src/db/')) {
    return 'infrastructure';
  }
  if (normalized.includes('src/server/')) {
    return 'server';
  }
  return 'other';
}

export function resolveImportPath(
  importerPath: string,
  specifier: string,
  rootDir: string,
): string | null {
  if (specifier.startsWith('@/')) {
    const candidateBase = path.resolve(rootDir, specifier.slice(2));
    for (const ext of ['', '.ts', '.tsx', '.js', '/index.ts', '/index.tsx']) {
      const candidate = candidateBase + ext;
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    }
    return candidateBase;
  }

  if (specifier.startsWith('.')) {
    const importerDir = path.dirname(importerPath);
    const resolved = path.resolve(importerDir, specifier);
    for (const ext of ['', '.ts', '.tsx', '.js', '/index.ts', '/index.tsx']) {
      const candidate = resolved + ext;
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    }
    return resolved;
  }

  return null; // External package
}

export function checkFileImports(
  filePath: string,
  rootDir: string,
): readonly ArchitectureViolation[] {
  // Skip test files from architectural layer enforcement
  if (
    filePath.endsWith('.test.ts') ||
    filePath.endsWith('.test.tsx') ||
    filePath.includes('__tests__')
  ) {
    return [];
  }

  const violations: ArchitectureViolation[] = [];
  const content = fs.readFileSync(filePath, 'utf8');
  const sourceFile = ts.createSourceFile(
    filePath,
    content,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.TSX,
  );

  const fileLayer = classifyFileLayer(filePath);

  const visit = (node: ts.Node) => {
    let specifier: string | null = null;
    let isTypeOnly = false;

    // 1. Import declarations (static, type-only)
    if (ts.isImportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        specifier = node.moduleSpecifier.text;
        isTypeOnly = Boolean(node.importClause?.isTypeOnly);
      }
    }
    // 2. Export declarations (export ... from '...' and export * from '...')
    else if (ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        specifier = node.moduleSpecifier.text;
        isTypeOnly = node.isTypeOnly;
      }
    }
    // 3. Dynamic import() calls or CommonJS require() calls
    else if (ts.isCallExpression(node)) {
      const expr = node.expression;
      if (
        expr.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(expr) && expr.text === 'require')
      ) {
        if (node.arguments.length >= 1 && ts.isStringLiteral(node.arguments[0]!)) {
          specifier = node.arguments[0].text;
        }
      }
    }
    // 4. Type-only import type expressions (import('...'))
    else if (ts.isImportTypeNode(node)) {
      if (ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
        specifier = node.argument.literal.text;
        isTypeOnly = true;
      }
    }

    if (specifier) {
      void isTypeOnly;
      const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
      const resolvedTarget = resolveImportPath(filePath, specifier, rootDir);
      const targetLayer = resolvedTarget ? classifyFileLayer(resolvedTarget) : 'external';
      const lineNum = line + 1;

      // Check unresolved internal imports (relative or @/ alias that does not exist on disk)
      if ((specifier.startsWith('.') || specifier.startsWith('@/')) && resolvedTarget) {
        const fileExists = fs.existsSync(resolvedTarget) && fs.statSync(resolvedTarget).isFile();
        if (!fileExists) {
          violations.push({
            filePath,
            line: lineNum,
            importSpecifier: specifier,
            message: `Unresolved internal import: Path '${specifier}' resolves to non-existent file '${resolvedTarget}'.`,
          });
        }
      }

      // Rule A: Domain Layer Rules
      if (fileLayer === 'domain') {
        if (targetLayer !== 'domain' && targetLayer !== 'other' && targetLayer !== 'external') {
          violations.push({
            filePath,
            line: lineNum,
            importSpecifier: specifier,
            message: `Domain layer violation: Domain files cannot import from outer layers (${targetLayer}).`,
          });
        }
        const forbiddenExternal = [
          'react',
          'react-dom',
          'express',
          'pg',
          'drizzle-orm',
          'vite',
          'lucide-react',
          'motion',
          '@google/genai',
        ];
        if (
          forbiddenExternal.some((ext) => specifier === ext || specifier?.startsWith(ext + '/'))
        ) {
          violations.push({
            filePath,
            line: lineNum,
            importSpecifier: specifier,
            message: `Domain layer violation: Domain files cannot import external framework/infrastructure package '${specifier}'.`,
          });
        }
      }

      // Rule B: Application Layer Rules
      if (fileLayer === 'application') {
        if (
          targetLayer === 'infrastructure' ||
          targetLayer === 'presentation' ||
          targetLayer === 'server' ||
          targetLayer === 'composition-root'
        ) {
          violations.push({
            filePath,
            line: lineNum,
            importSpecifier: specifier,
            message: `Application layer violation: Application layer cannot depend on ${targetLayer}.`,
          });
        }
        const forbiddenExternal = [
          'react',
          'react-dom',
          'express',
          'pg',
          'drizzle-orm',
          'lucide-react',
          'motion',
        ];
        if (
          forbiddenExternal.some((ext) => specifier === ext || specifier?.startsWith(ext + '/'))
        ) {
          violations.push({
            filePath,
            line: lineNum,
            importSpecifier: specifier,
            message: `Application layer violation: Application layer cannot import UI or DB package '${specifier}'.`,
          });
        }
      }

      // Rule C: Infrastructure Layer Rules
      if (fileLayer === 'infrastructure') {
        if (targetLayer === 'presentation' || targetLayer === 'server') {
          violations.push({
            filePath,
            line: lineNum,
            importSpecifier: specifier,
            message: `Infrastructure violation: Infrastructure modules cannot depend on presentation or server layers.`,
          });
        }
      }

      // Rule D: Presentation Layer Rules
      if (fileLayer === 'presentation') {
        if (targetLayer === 'infrastructure' || targetLayer === 'server') {
          violations.push({
            filePath,
            line: lineNum,
            importSpecifier: specifier,
            message: `Presentation layer violation: Presentation modules must not import infrastructure or server code directly (use injected ports / facade).`,
          });
        }
        const forbiddenBackend = ['express', 'pg', 'drizzle-orm'];
        if (forbiddenBackend.some((ext) => specifier === ext || specifier?.startsWith(ext + '/'))) {
          violations.push({
            filePath,
            line: lineNum,
            importSpecifier: specifier,
            message: `Presentation layer violation: Presentation cannot import backend driver package '${specifier}'.`,
          });
        }
      }

      // Rule E: Server Layer Rules
      if (fileLayer === 'server') {
        if (targetLayer === 'presentation') {
          violations.push({
            filePath,
            line: lineNum,
            importSpecifier: specifier,
            message: `Server layer violation: Server modules must not import presentation components.`,
          });
        }
        const forbiddenClient = ['react', 'react-dom', 'lucide-react', 'motion'];
        if (forbiddenClient.some((ext) => specifier === ext || specifier.startsWith(ext + '/'))) {
          violations.push({
            filePath,
            line: lineNum,
            importSpecifier: specifier,
            message: `Server layer violation: Server modules must not import client UI package '${specifier}'.`,
          });
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  ts.forEachChild(sourceFile, visit);
  return violations;
}

export function validateArchitecture(rootDir: string): readonly ArchitectureViolation[] {
  const allViolations: ArchitectureViolation[] = [];
  const srcDir = path.join(rootDir, 'src');

  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) {
      return;
    }
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules' && entry.name !== 'dist' && entry.name !== '.git') {
          walk(fullPath);
        }
      } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))) {
        const violations = checkFileImports(fullPath, rootDir);
        allViolations.push(...violations);
      }
    }
  };

  walk(srcDir);

  const serverTs = path.join(rootDir, 'server.ts');
  if (fs.existsSync(serverTs)) {
    allViolations.push(...checkFileImports(serverTs, rootDir));
  }

  return allViolations;
}

if (
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith('check-architecture.ts')
) {
  const rootDir = process.cwd();
  console.log('Running TypeScript AST Clean Architecture boundary check...');
  const violations = validateArchitecture(rootDir);
  if (violations.length > 0) {
    console.error(`\n❌ Architecture violations found (${violations.length}):`);
    for (const v of violations) {
      console.error(
        `  - ${path.relative(rootDir, v.filePath)}:${v.line} [${v.importSpecifier}] -> ${v.message}`,
      );
    }
    process.exit(1);
  } else {
    console.log('✅ Clean Architecture AST boundary check passed successfully!');
    process.exit(0);
  }
}
