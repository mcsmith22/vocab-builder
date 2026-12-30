// @vitest-environment node
/// <reference types="node" />
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC_ROOT = join(process.cwd(), 'src');
const DOMAIN_ROOT = join(SRC_ROOT, 'domain');

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const stats = statSync(fullPath);
    if (stats.isDirectory()) {
      results.push(...walkFiles(fullPath));
    } else if (/\.(ts|tsx)$/.test(entry)) {
      results.push(fullPath);
    }
  }
  return results;
}

function parseSource(source: string, fileName: string): ts.SourceFile {
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(fileName, source, ts.ScriptTarget.ES2022, true, kind);
}

function extractImportSpecifiers(sourceFile: ts.SourceFile): string[] {
  const specifiers: string[] = [];

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteral(node.moduleReference.expression)
    ) {
      specifiers.push(node.moduleReference.expression.text);
    } else if (ts.isCallExpression(node) && node.arguments.length >= 1) {
      const firstArg = node.arguments[0];
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequireCall =
        ts.isIdentifier(node.expression) && node.expression.text === 'require';
      if (
        (isDynamicImport || isRequireCall) &&
        firstArg !== undefined &&
        ts.isStringLiteralLike(firstArg)
      ) {
        specifiers.push(firstArg.text);
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return specifiers;
}

function extractReferencedIdentifiers(sourceFile: ts.SourceFile): string[] {
  const names: string[] = [];

  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) {
      const parent = node.parent;
      const isPropertyName =
        (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
        (ts.isPropertyAssignment(parent) && parent.name === node) ||
        (ts.isPropertySignature(parent) && parent.name === node) ||
        (ts.isMethodDeclaration(parent) && parent.name === node) ||
        (ts.isMethodSignature(parent) && parent.name === node);

      // Always keep member accesses like `window.localStorage` / `globalThis.localStorage`
      if (
        node.text === 'localStorage' ||
        !isPropertyName
      ) {
        names.push(node.text);
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return names;
}

function extractExportedInterfaceNames(sourceFile: ts.SourceFile): string[] {
  const names: string[] = [];
  for (const statement of sourceFile.statements) {
    if (
      ts.isInterfaceDeclaration(statement) &&
      statement.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      names.push(statement.name.text);
    }
  }
  return names;
}

function isTestFile(relPath: string): boolean {
  const posix = relPath.split(sep).join('/');
  return /\.test\.(ts|tsx)$/.test(posix) || posix.startsWith('test/');
}

function escapesDirectory(fromFile: string, specifier: string, rootDir: string): boolean {
  if (!specifier.startsWith('.')) return false;
  const target = resolve(dirname(fromFile), specifier);
  const rel = relative(rootDir, target);
  return rel.startsWith('..') || rel.startsWith(sep);
}

describe('architecture module boundaries (AD-2, E01-REQ-10, E01-REQ-14)', () => {
  const allSrcFiles = walkFiles(SRC_ROOT);

  it('catches side-effect imports, post-URL references, and escaping relative imports in the AST scanner', () => {
    const sideEffectAst = parseSource(
      `import 'dexie';\nimport { x } from './x';\nexport const y = x;\n`,
      'sample.ts',
    );
    expect(extractImportSpecifiers(sideEffectAst)).toEqual(['dexie', './x']);

    const urlAst = parseSource(
      `const url = 'https://example.com'; localStorage.getItem('k'); export { url };`,
      'sample-url.ts',
    );
    expect(extractReferencedIdentifiers(urlAst)).toContain('localStorage');

    expect(
      escapesDirectory(join(DOMAIN_ROOT, 'leak.ts'), '../storage/dexie-adapter', DOMAIN_ROOT),
    ).toBe(true);
    expect(escapesDirectory(join(DOMAIN_ROOT, 'date.ts'), './types', DOMAIN_ROOT)).toBe(false);
  });

  it('keeps src/domain/types.ts pure with all nine canonical noun declarations', () => {
    const typesPath = join(DOMAIN_ROOT, 'types.ts');
    const ast = parseSource(readFileSync(typesPath, 'utf8'), typesPath);

    expect(extractImportSpecifiers(ast)).toEqual([]);

    const exportedInterfaces = extractExportedInterfaceNames(ast);
    for (const noun of [
      'Lexeme',
      'Tier',
      'LexiconManifest',
      'PlacementRun',
      'WordProgress',
      'StudySession',
      'ReviewEvent',
      'ProfileSnapshot',
      'BackupBundle',
    ]) {
      expect(exportedInterfaces).toContain(noun);
    }
  });

  it('forbids react, dexie, DOM globals, and escaping relative imports inside src/domain/', () => {
    const domainFiles = allSrcFiles.filter((file) => {
      const rel = relative(SRC_ROOT, file).split(sep).join('/');
      return rel.startsWith('domain/') && !isTestFile(rel);
    });

    expect(domainFiles.length).toBeGreaterThan(0);

    for (const file of domainFiles) {
      const rel = relative(SRC_ROOT, file).split(sep).join('/');
      const ast = parseSource(readFileSync(file, 'utf8'), file);
      const imports = extractImportSpecifiers(ast);

      for (const spec of imports) {
        expect(spec, `${rel} must not import ${spec}`).not.toMatch(
          /^(?:react|react-dom|dexie|dexie-react-hooks)(?:\/|$)/,
        );
        expect(
          escapesDirectory(file, spec, DOMAIN_ROOT),
          `${rel} must not import outside src/domain/: ${spec}`,
        ).toBe(false);
      }

      const identifiers = new Set(extractReferencedIdentifiers(ast));
      for (const forbiddenGlobal of ['window', 'document', 'localStorage', 'sessionStorage', 'indexedDB']) {
        expect(identifiers.has(forbiddenGlobal), `${rel} must not reference ${forbiddenGlobal}`).toBe(
          false,
        );
      }
    }
  });

  it('forbids dexie imports outside src/storage/', () => {
    const nonStorageFiles = allSrcFiles.filter((file) => {
      const rel = relative(SRC_ROOT, file).split(sep).join('/');
      return !rel.startsWith('storage/');
    });

    for (const file of nonStorageFiles) {
      const rel = relative(SRC_ROOT, file).split(sep).join('/');
      const ast = parseSource(readFileSync(file, 'utf8'), file);
      const imports = extractImportSpecifiers(ast);

      for (const spec of imports) {
        expect(spec, `${rel} must not import ${spec} outside src/storage/`).not.toMatch(
          /^(?:dexie|dexie-react-hooks)(?:\/|$)/,
        );
      }
    }
  });

  it('forbids localStorage references in non-test src/ files', () => {
    const runtimeFiles = allSrcFiles.filter((file) => {
      const rel = relative(SRC_ROOT, file).split(sep).join('/');
      return !isTestFile(rel);
    });

    expect(runtimeFiles.length).toBeGreaterThan(0);

    for (const file of runtimeFiles) {
      const rel = relative(SRC_ROOT, file).split(sep).join('/');
      const ast = parseSource(readFileSync(file, 'utf8'), file);
      const identifiers = new Set(extractReferencedIdentifiers(ast));
      expect(identifiers.has('localStorage'), `${rel} must not reference localStorage (INV-1)`).toBe(
        false,
      );
    }
  });
});
