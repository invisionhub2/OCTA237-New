import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export type ArchitectureLayer =
  | 'domain'
  | 'application'
  | 'infrastructure'
  | 'presentation'
  | 'server'
  | 'composition-root'
  | 'other';

export interface ArchitectureViolation {
  readonly filePath: string;
  readonly line: number;
  readonly importSpecifier: string;
  readonly message: string;
}

interface AliasMatcher {
  readonly prefix: string;
  readonly suffix: string;
  readonly hasWildcard: boolean;
  readonly targets: readonly string[];
}

export interface TsConfigContext {
  readonly rootDir: string;
  readonly compilerOptions: ts.CompilerOptions;
  readonly resolutionCache: ts.ModuleResolutionCache;
  readonly aliasMatchers: readonly AliasMatcher[];
}

export type ResolvedSpecifier =
  | {
      readonly kind: 'internal';
      readonly resolvedPath: string;
    }
  | {
      readonly kind: 'external';
      readonly packageName: string;
    }
  | {
      readonly kind: 'unresolved-internal';
      readonly attemptedPath: string;
    };

const STATIC_ASSET_EXTENSIONS = new Set([
  '.css',
  '.scss',
  '.sass',
  '.less',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.woff',
  '.woff2',
]);

// Explicit external library allowlists per architectural layer (default-deny for unknown packages)
const APPROVED_DOMAIN_EXTERNAL = new Set<string>([]);
const APPROVED_APPLICATION_EXTERNAL = new Set<string>([]);
const APPROVED_INFRASTRUCTURE_EXTERNAL = new Set<string>([
  '@google/genai',
  'bullmq',
  'dotenv',
  'drizzle-orm',
  'ioredis',
  'pg',
  'zod',
  'node:crypto',
  'node:util',
  'node:path',
  'node:fs',
  'node:url',
  'node:tls',
  'node:zlib',
]);
const APPROVED_CONFIG_EXTERNAL = new Set<string>(['dotenv', 'zod', 'node:url', 'node:path']);
const APPROVED_PRESENTATION_EXTERNAL = new Set<string>([
  'react',
  'react-dom',
  'lucide-react',
  'motion',
  'katex',
  'three',
  'virtual:pwa-register',
]);
const APPROVED_SERVER_EXTERNAL = new Set<string>([
  'express',
  'zod',
  'node:crypto',
  'node:http',
  'node:url',
  'node:path',
]);
const APPROVED_SERVER_COMPOSITION_EXTERNAL = new Set<string>([
  ...APPROVED_INFRASTRUCTURE_EXTERNAL,
  ...APPROVED_SERVER_EXTERNAL,
  'vite',
]);
const APPROVED_BROWSER_COMPOSITION_EXTERNAL = new Set<string>([...APPROVED_PRESENTATION_EXTERNAL]);

const APPROVED_SERVER_INFRASTRUCTURE_PREFIXES = [
  'src/infrastructure/config/server-env.ts',
  'src/infrastructure/logging/',
  'src/infrastructure/monitoring/',
  'src/infrastructure/security/',
];

const SERVER_COMPOSITION_FORBIDDEN_INFRA_PREFIXES = [
  'src/infrastructure/offline/',
  'src/infrastructure/http/',
  'src/infrastructure/config/env.ts',
];

const BROWSER_COMPOSITION_FORBIDDEN_INFRA_PREFIXES = [
  'src/db/',
  'src/infrastructure/persistence/',
  'src/infrastructure/adapters/',
  'src/infrastructure/queue/',
  'src/infrastructure/di/builders/',
  'src/infrastructure/config/server-env.ts',
];

function toNormalizedRelativePath(filePath: string, rootDir?: string): string {
  const normalized = path.normalize(filePath).replace(/\\/g, '/');
  if (rootDir) {
    const normalizedRoot = path.normalize(rootDir).replace(/\\/g, '/');
    if (
      normalized === normalizedRoot ||
      normalized.startsWith(normalizedRoot.endsWith('/') ? normalizedRoot : `${normalizedRoot}/`)
    ) {
      return path.relative(rootDir, filePath).replace(/\\/g, '/');
    }
  }
  return normalized.replace(/^\.\//, '');
}

export function classifyFileLayer(filePath: string, rootDir?: string): ArchitectureLayer {
  const rel = toNormalizedRelativePath(filePath, rootDir);

  // Explicitly designated composition roots only (src/infrastructure/config/ is strictly infrastructure)
  if (
    rel === 'server.ts' ||
    (rel.endsWith('/server.ts') && !rel.includes('/src/')) ||
    rel === 'src/main.tsx' ||
    rel.endsWith('/src/main.tsx') ||
    rel === 'src/infrastructure/di/container.ts' ||
    rel.endsWith('/src/infrastructure/di/container.ts') ||
    rel === 'src/infrastructure/di/browser-container.ts' ||
    rel.endsWith('/src/infrastructure/di/browser-container.ts')
  ) {
    return 'composition-root';
  }

  if (rel.startsWith('src/domain/') || rel.includes('/src/domain/')) {
    return 'domain';
  }
  if (rel.startsWith('src/application/') || rel.includes('/src/application/')) {
    return 'application';
  }
  if (
    rel.startsWith('src/presentation/') ||
    rel.includes('/src/presentation/') ||
    rel === 'src/App.tsx' ||
    rel.endsWith('/src/App.tsx') ||
    rel === 'src/index.css' ||
    rel.endsWith('/src/index.css')
  ) {
    return 'presentation';
  }
  if (
    rel.startsWith('src/infrastructure/') ||
    rel.includes('/src/infrastructure/') ||
    rel.startsWith('src/db/') ||
    rel.includes('/src/db/')
  ) {
    return 'infrastructure';
  }
  if (rel.startsWith('src/server/') || rel.includes('/src/server/')) {
    return 'server';
  }

  return 'other';
}

function getRepoDefaultTsConfigPath(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(currentDir, '..', 'tsconfig.json');
}

function buildAliasMatchers(
  pathsConfig: ts.MapLike<string[]> | undefined,
): readonly AliasMatcher[] {
  if (!pathsConfig) {
    return [];
  }
  const matchers: AliasMatcher[] = [];
  for (const [pattern, targets] of Object.entries(pathsConfig)) {
    const starIndex = pattern.indexOf('*');
    if (starIndex >= 0) {
      matchers.push({
        prefix: pattern.slice(0, starIndex),
        suffix: pattern.slice(starIndex + 1),
        hasWildcard: true,
        targets,
      });
    } else {
      matchers.push({
        prefix: pattern,
        suffix: '',
        hasWildcard: false,
        targets,
      });
    }
  }
  return matchers;
}

export function loadTsConfigContext(rootDir: string): TsConfigContext {
  const localTsConfigPath = path.join(rootDir, 'tsconfig.json');
  const tsconfigPath = fs.existsSync(localTsConfigPath)
    ? localTsConfigPath
    : getRepoDefaultTsConfigPath();

  const readResult = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
  if (readResult.error) {
    const message = ts.flattenDiagnosticMessageText(readResult.error.messageText, '\n');
    throw new Error(`Failed to read tsconfig at ${tsconfigPath}: ${message}`);
  }

  const parsed = ts.parseJsonConfigFileContent(
    readResult.config,
    ts.sys,
    rootDir,
    undefined,
    tsconfigPath,
  );
  if (parsed.errors.length > 0) {
    const message = parsed.errors
      .map((err) => ts.flattenDiagnosticMessageText(err.messageText, '\n'))
      .join('; ');
    throw new Error(`Failed to parse tsconfig at ${tsconfigPath}: ${message}`);
  }

  const resolutionCache = ts.createModuleResolutionCache(
    rootDir,
    (fileName) => (ts.sys.useCaseSensitiveFileNames ? fileName : fileName.toLowerCase()),
    parsed.options,
  );

  return {
    rootDir,
    compilerOptions: parsed.options,
    resolutionCache,
    aliasMatchers: buildAliasMatchers(parsed.options.paths),
  };
}

function matchTsConfigAlias(
  specifier: string,
  aliasMatchers: readonly AliasMatcher[],
): { readonly matcher: AliasMatcher; readonly captured: string } | null {
  for (const matcher of aliasMatchers) {
    if (matcher.hasWildcard) {
      if (
        specifier.startsWith(matcher.prefix) &&
        specifier.endsWith(matcher.suffix) &&
        specifier.length >= matcher.prefix.length + matcher.suffix.length
      ) {
        const captured = specifier.slice(
          matcher.prefix.length,
          specifier.length - matcher.suffix.length,
        );
        return { matcher, captured };
      }
    } else if (specifier === matcher.prefix) {
      return { matcher, captured: '' };
    }
  }
  return null;
}

function isRelativeOrAbsoluteSpecifier(specifier: string): boolean {
  return (
    specifier === '.' ||
    specifier === '..' ||
    specifier.startsWith('./') ||
    specifier.startsWith('../') ||
    path.isAbsolute(specifier)
  );
}

function isInternalSpecifier(specifier: string, tsConfig: TsConfigContext): boolean {
  if (isRelativeOrAbsoluteSpecifier(specifier)) {
    return true;
  }
  return matchTsConfigAlias(specifier, tsConfig.aliasMatchers) !== null;
}

function isStaticAssetSpecifier(specifier: string): boolean {
  const ext = path.extname(specifier).toLowerCase();
  return STATIC_ASSET_EXTENSIONS.has(ext);
}

function resolveAttemptedInternalPaths(
  importerPath: string,
  specifier: string,
  tsConfig: TsConfigContext,
): readonly string[] {
  if (isRelativeOrAbsoluteSpecifier(specifier)) {
    return [path.resolve(path.dirname(importerPath), specifier)];
  }
  const aliasMatch = matchTsConfigAlias(specifier, tsConfig.aliasMatchers);
  if (aliasMatch) {
    const baseDir = tsConfig.compilerOptions.baseUrl
      ? path.resolve(tsConfig.rootDir, tsConfig.compilerOptions.baseUrl)
      : tsConfig.rootDir;
    return aliasMatch.matcher.targets.map((targetPattern) => {
      const substituted = targetPattern.replace('*', aliasMatch.captured);
      return path.resolve(baseDir, substituted);
    });
  }
  return [specifier];
}

export function extractExternalPackageName(specifier: string): string {
  if (specifier.startsWith('node:') || specifier.startsWith('virtual:')) {
    return specifier;
  }
  if (specifier.startsWith('@')) {
    const parts = specifier.split('/');
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : specifier;
  }
  const firstSlash = specifier.indexOf('/');
  return firstSlash === -1 ? specifier : specifier.slice(0, firstSlash);
}

function isNodeModulesPath(resolvedFileName: string): boolean {
  const normalized = resolvedFileName.replace(/\\/g, '/');
  return normalized.includes('/node_modules/');
}

export function resolveModuleSpecifier(
  importerPath: string,
  specifier: string,
  tsConfig: TsConfigContext,
): ResolvedSpecifier {
  const result = ts.resolveModuleName(
    specifier,
    importerPath,
    tsConfig.compilerOptions,
    ts.sys,
    tsConfig.resolutionCache,
  );

  if (result.resolvedModule) {
    const resolvedFile = path.normalize(result.resolvedModule.resolvedFileName);
    if (!result.resolvedModule.isExternalLibraryImport && !isNodeModulesPath(resolvedFile)) {
      return { kind: 'internal', resolvedPath: resolvedFile };
    }
    return {
      kind: 'external',
      packageName: extractExternalPackageName(specifier),
    };
  }

  if (isInternalSpecifier(specifier, tsConfig)) {
    const candidates = resolveAttemptedInternalPaths(importerPath, specifier, tsConfig);
    if (isStaticAssetSpecifier(specifier)) {
      for (const candidate of candidates) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return { kind: 'internal', resolvedPath: path.normalize(candidate) };
        }
      }
    }
    return {
      kind: 'unresolved-internal',
      attemptedPath: candidates[0] ?? specifier,
    };
  }

  return {
    kind: 'external',
    packageName: extractExternalPackageName(specifier),
  };
}

function isBrowserCompositionRoot(relPath: string): boolean {
  return relPath === 'src/main.tsx' || relPath === 'src/infrastructure/di/browser-container.ts';
}

function isServerCompositionRoot(relPath: string): boolean {
  return relPath === 'server.ts' || relPath === 'src/infrastructure/di/container.ts';
}

function isConfigModule(relPath: string): boolean {
  return relPath.startsWith('src/infrastructure/config/');
}

function getScriptKind(filePath: string): ts.ScriptKind {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.tsx':
      return ts.ScriptKind.TSX;
    case '.jsx':
      return ts.ScriptKind.JSX;
    case '.js':
    case '.mjs':
    case '.cjs':
      return ts.ScriptKind.JS;
    default:
      return ts.ScriptKind.TS;
  }
}

interface ExtractedModuleRef {
  readonly specifier: string;
  readonly line: number;
}

function getStringArgument(arg: ts.Expression | undefined): string | null {
  if (!arg) {
    return null;
  }
  if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) {
    return arg.text;
  }
  return null;
}

function extractModuleReferences(sourceFile: ts.SourceFile): readonly ExtractedModuleRef[] {
  const refs: ExtractedModuleRef[] = [];

  const record = (node: ts.Node, specifier: string) => {
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    refs.push({ specifier, line: line + 1 });
  };

  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        record(node, node.moduleSpecifier.text);
      }
    } else if (ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        record(node, node.moduleSpecifier.text);
      }
    } else if (ts.isImportEqualsDeclaration(node)) {
      if (
        ts.isExternalModuleReference(node.moduleReference) &&
        ts.isStringLiteral(node.moduleReference.expression)
      ) {
        record(node, node.moduleReference.expression.text);
      }
    } else if (ts.isCallExpression(node)) {
      const expr = node.expression;
      if (
        expr.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(expr) && expr.text === 'require')
      ) {
        const argText = getStringArgument(node.arguments[0]);
        if (argText !== null) {
          record(node, argText);
        }
      }
    } else if (ts.isImportTypeNode(node)) {
      if (ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
        record(node, node.argument.literal.text);
      }
    }

    ts.forEachChild(node, visit);
  };

  ts.forEachChild(sourceFile, visit);
  return refs;
}

function validateInternalDependency(
  importerRel: string,
  importerLayer: ArchitectureLayer,
  targetPath: string,
  rootDir: string,
  specifier: string,
  line: number,
): string | null {
  const targetRel = toNormalizedRelativePath(targetPath, rootDir);
  const targetLayer = classifyFileLayer(targetPath, rootDir);

  if (targetLayer === 'other') {
    return `Unclassified target dependency: '${importerLayer}' cannot depend on unclassified internal module '${targetRel}' ('other').`;
  }

  // Only explicitly designated composition roots may import composition roots or DI builders
  if (importerLayer !== 'composition-root') {
    if (targetLayer === 'composition-root') {
      return `Composition root boundary violation: '${importerLayer}' module cannot import designated composition root '${targetRel}'.`;
    }
    if (
      targetRel.startsWith('src/infrastructure/di/') &&
      !(
        importerRel.startsWith('src/infrastructure/di/builders/') &&
        targetRel.startsWith('src/infrastructure/di/builders/')
      )
    ) {
      return `Composition root privilege violation: '${importerLayer}' cannot import DI wiring module '${targetRel}'.`;
    }
  }

  switch (importerLayer) {
    case 'domain': {
      if (targetLayer !== 'domain') {
        return `Domain allowlist violation: Domain modules may only depend on domain modules (found '${targetLayer}' -> '${targetRel}').`;
      }
      return null;
    }

    case 'application': {
      if (targetLayer !== 'application' && targetLayer !== 'domain') {
        return `Application allowlist violation: Application modules may only depend on application or domain modules (found '${targetLayer}' -> '${targetRel}').`;
      }
      return null;
    }

    case 'infrastructure': {
      if (isConfigModule(importerRel)) {
        const allowedForConfig =
          targetRel.startsWith('src/infrastructure/config/') ||
          targetRel.startsWith('src/application/ports/') ||
          targetLayer === 'domain';
        if (!allowedForConfig) {
          return `Configuration boundary violation: Config module '${importerRel}' may only depend on config, application ports, or domain (found '${targetRel}').`;
        }
        return null;
      }

      if (
        targetLayer !== 'infrastructure' &&
        targetLayer !== 'application' &&
        targetLayer !== 'domain'
      ) {
        return `Infrastructure allowlist violation: Infrastructure may only depend on infrastructure, application, or domain (found '${targetLayer}' -> '${targetRel}').`;
      }
      return null;
    }

    case 'presentation': {
      if (targetLayer === 'presentation' || targetLayer === 'domain') {
        return null;
      }
      if (targetLayer === 'application' && targetRel.startsWith('src/application/ports/')) {
        return null;
      }
      return `Presentation allowlist violation: Presentation may only depend on presentation, application-facing port contracts, or domain contracts (found '${targetLayer}' -> '${targetRel}').`;
    }

    case 'server': {
      if (targetLayer === 'server' || targetLayer === 'application' || targetLayer === 'domain') {
        return null;
      }
      if (
        targetLayer === 'infrastructure' &&
        APPROVED_SERVER_INFRASTRUCTURE_PREFIXES.some((prefix) => targetRel.startsWith(prefix))
      ) {
        return null;
      }
      return `Server allowlist violation: Server modules may only depend on server, application, domain, or approved server infrastructure (found '${targetLayer}' -> '${targetRel}').`;
    }

    case 'composition-root': {
      if (isServerCompositionRoot(importerRel)) {
        if (targetLayer === 'presentation' || isBrowserCompositionRoot(targetRel)) {
          return `Server composition root boundary violation: '${importerRel}' cannot depend on browser/presentation module '${targetRel}'.`;
        }
        if (
          targetLayer === 'infrastructure' &&
          SERVER_COMPOSITION_FORBIDDEN_INFRA_PREFIXES.some((prefix) => targetRel.startsWith(prefix))
        ) {
          return `Server composition root boundary violation: '${importerRel}' cannot depend on browser infrastructure '${targetRel}'.`;
        }
        return null;
      }

      if (isBrowserCompositionRoot(importerRel)) {
        if (targetLayer === 'server' || isServerCompositionRoot(targetRel)) {
          return `Browser composition root boundary violation: '${importerRel}' cannot depend on server module '${targetRel}'.`;
        }
        if (
          targetLayer === 'infrastructure' &&
          BROWSER_COMPOSITION_FORBIDDEN_INFRA_PREFIXES.some((prefix) =>
            targetRel.startsWith(prefix),
          )
        ) {
          return `Browser composition root boundary violation: '${importerRel}' cannot depend on server-only infrastructure '${targetRel}'.`;
        }
        return null;
      }

      return `Composition root allowlist violation: Unrecognized composition root '${importerRel}' importing '${targetRel}' at line ${line} (${specifier}).`;
    }

    case 'other': {
      if (targetLayer !== 'domain') {
        return `Unclassified module violation: Module '${importerRel}' ('other') may not import '${targetLayer}' module '${targetRel}'.`;
      }
      return null;
    }
  }
}

function validateExternalDependency(
  importerRel: string,
  importerLayer: ArchitectureLayer,
  packageName: string,
): string | null {
  switch (importerLayer) {
    case 'domain':
      if (!APPROVED_DOMAIN_EXTERNAL.has(packageName)) {
        return `Domain external dependency violation: Package '${packageName}' is not in the approved pure domain allowlist.`;
      }
      return null;

    case 'application':
      if (!APPROVED_APPLICATION_EXTERNAL.has(packageName)) {
        return `Application external dependency violation: Package '${packageName}' is not in the approved application allowlist.`;
      }
      return null;

    case 'infrastructure':
      if (isConfigModule(importerRel)) {
        if (!APPROVED_CONFIG_EXTERNAL.has(packageName)) {
          return `Configuration external dependency violation: Package '${packageName}' is not allowed in configuration modules.`;
        }
        return null;
      }
      if (!APPROVED_INFRASTRUCTURE_EXTERNAL.has(packageName)) {
        return `Infrastructure external dependency violation: Package '${packageName}' is not in the approved infrastructure allowlist.`;
      }
      return null;

    case 'presentation':
      if (!APPROVED_PRESENTATION_EXTERNAL.has(packageName)) {
        return `Presentation external dependency violation: Package '${packageName}' is not in the approved presentation allowlist.`;
      }
      return null;

    case 'server':
      if (!APPROVED_SERVER_EXTERNAL.has(packageName)) {
        return `Server external dependency violation: Package '${packageName}' is not in the approved server allowlist.`;
      }
      return null;

    case 'composition-root':
      if (isServerCompositionRoot(importerRel)) {
        if (!APPROVED_SERVER_COMPOSITION_EXTERNAL.has(packageName)) {
          return `Server composition root external dependency violation: Package '${packageName}' is not in the approved server composition allowlist.`;
        }
        return null;
      }
      if (isBrowserCompositionRoot(importerRel)) {
        if (!APPROVED_BROWSER_COMPOSITION_EXTERNAL.has(packageName)) {
          return `Browser composition root external dependency violation: Package '${packageName}' is not in the approved browser composition allowlist.`;
        }
        return null;
      }
      return `Composition root external dependency violation: Unrecognized composition root cannot import '${packageName}'.`;

    case 'other':
      return `Unclassified module external dependency violation: Unclassified module '${importerRel}' cannot import external package '${packageName}'.`;
  }
}

export function checkFileImports(
  filePath: string,
  rootDir: string,
  providedTsConfig?: TsConfigContext,
): readonly ArchitectureViolation[] {
  if (
    filePath.endsWith('.test.ts') ||
    filePath.endsWith('.test.tsx') ||
    filePath.includes('__tests__')
  ) {
    return [];
  }

  const tsConfig = providedTsConfig ?? loadTsConfigContext(rootDir);
  const violations: ArchitectureViolation[] = [];
  const importerRel = toNormalizedRelativePath(filePath, rootDir);
  const importerLayer = classifyFileLayer(filePath, rootDir);

  if (importerLayer === 'other') {
    violations.push({
      filePath,
      line: 1,
      importSpecifier: importerRel,
      message: `Unclassified module layer violation: '${importerRel}' is classified as 'other' outside approved Clean Architecture layers and cannot bypass governance.`,
    });
  }

  const content = fs.readFileSync(filePath, 'utf8');
  const sourceFile = ts.createSourceFile(
    filePath,
    content,
    tsConfig.compilerOptions.target ?? ts.ScriptTarget.ES2022,
    true,
    getScriptKind(filePath),
  );

  const refs = extractModuleReferences(sourceFile);

  for (const ref of refs) {
    const resolved = resolveModuleSpecifier(filePath, ref.specifier, tsConfig);

    if (resolved.kind === 'unresolved-internal') {
      violations.push({
        filePath,
        line: ref.line,
        importSpecifier: ref.specifier,
        message: `Unresolved internal import: Path '${ref.specifier}' could not be resolved via tsconfig.json (${resolved.attemptedPath}).`,
      });
      continue;
    }

    if (resolved.kind === 'internal') {
      const errorMsg = validateInternalDependency(
        importerRel,
        importerLayer,
        resolved.resolvedPath,
        rootDir,
        ref.specifier,
        ref.line,
      );
      if (errorMsg) {
        violations.push({
          filePath,
          line: ref.line,
          importSpecifier: ref.specifier,
          message: errorMsg,
        });
      }
      continue;
    }

    const externalErr = validateExternalDependency(
      importerRel,
      importerLayer,
      resolved.packageName,
    );
    if (externalErr) {
      violations.push({
        filePath,
        line: ref.line,
        importSpecifier: ref.specifier,
        message: externalErr,
      });
    }
  }

  return violations;
}

export function validateArchitecture(rootDir: string): readonly ArchitectureViolation[] {
  const tsConfig = loadTsConfigContext(rootDir);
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
        allViolations.push(...checkFileImports(fullPath, rootDir, tsConfig));
      }
    }
  };

  walk(srcDir);

  const serverTs = path.join(rootDir, 'server.ts');
  if (fs.existsSync(serverTs)) {
    allViolations.push(...checkFileImports(serverTs, rootDir, tsConfig));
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
