import fs from 'node:fs';
import path from 'node:path';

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

  if (
    normalized.endsWith('server.ts') ||
    normalized.endsWith('src/main.tsx') ||
    normalized.includes('src/infrastructure/di/') ||
    normalized.includes('src/infrastructure/config/')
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
    return path.resolve(rootDir, specifier.slice(2));
  }
  if (specifier.startsWith('.')) {
    const importerDir = path.dirname(importerPath);
    let resolved = path.resolve(importerDir, specifier);
    for (const ext of ['', '.ts', '.tsx', '.js', '/index.ts', '/index.tsx']) {
      const candidate = resolved + ext;
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    }
    return resolved;
  }
  return null;
}

export function checkFileImports(
  filePath: string,
  rootDir: string,
): readonly ArchitectureViolation[] {
  // Test files are test harnesses and not production layers
  if (
    filePath.endsWith('.test.ts') ||
    filePath.endsWith('.test.tsx') ||
    filePath.includes('__tests__')
  ) {
    return [];
  }

  const violations: ArchitectureViolation[] = [];
  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split(/\r?\n/);

  const fileLayer = classifyFileLayer(filePath);

  const importRegex =
    /(?:import|export)\s+(?:(?:\*\s+as\s+\w+|[\w\s{},]+)\s+from\s+)?["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)/g;

  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i]!;
    const trimmed = lineText.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) {
      continue;
    }

    let match: RegExpExecArray | null;
    while ((match = importRegex.exec(lineText)) !== null) {
      const specifier = match[1] || match[2];
      if (!specifier) {
        continue;
      }

      const resolvedTarget = resolveImportPath(filePath, specifier, rootDir);
      const targetLayer = resolvedTarget ? classifyFileLayer(resolvedTarget) : 'external';
      const lineNum = i + 1;

      if (fileLayer === 'domain') {
        if (targetLayer !== 'domain' && targetLayer !== 'other') {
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
        if (forbiddenExternal.some((ext) => specifier === ext || specifier.startsWith(ext + '/'))) {
          violations.push({
            filePath,
            line: lineNum,
            importSpecifier: specifier,
            message: `Domain layer violation: Domain files cannot import external delivery/infrastructure package '${specifier}'.`,
          });
        }
      }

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
        if (forbiddenExternal.some((ext) => specifier === ext || specifier.startsWith(ext + '/'))) {
          violations.push({
            filePath,
            line: lineNum,
            importSpecifier: specifier,
            message: `Application layer violation: Application layer cannot import UI or DB package '${specifier}'.`,
          });
        }
      }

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
        if (forbiddenBackend.some((ext) => specifier === ext || specifier.startsWith(ext + '/'))) {
          violations.push({
            filePath,
            line: lineNum,
            importSpecifier: specifier,
            message: `Presentation layer violation: Presentation cannot import backend driver package '${specifier}'.`,
          });
        }
      }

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

      if (fileLayer === 'server') {
        if (targetLayer === 'presentation') {
          violations.push({
            filePath,
            line: lineNum,
            importSpecifier: specifier,
            message: `Server layer violation: Server modules must not import presentation components.`,
          });
        }
      }
    }
  }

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
  console.log('Running Clean Architecture boundary check...');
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
    console.log('✅ Clean Architecture boundary check passed successfully!');
    process.exit(0);
  }
}
