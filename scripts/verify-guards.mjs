#!/usr/bin/env node
/**
 * Zero-dependency static architecture, design-system, and cycle guard for CellStudio.
 * Reuses `typescript` Compiler API from devDependencies.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { checkChangelog, checkVersionDeclarations } from './lib/versionRules.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT_DIR, 'src');

const START_MS = performance.now();

/** @typedef {{ rule: string; file: string; line: number; message: string }} Violation */
/** @type {Violation[]} */
const violations = [];

function toPosixRel(absPath) {
  return path.relative(ROOT_DIR, absPath).split(path.sep).join('/');
}

function addViolation(rule, absPath, line, message) {
  violations.push({
    rule,
    file: toPosixRel(absPath),
    line,
    message,
  });
}

function walkFiles(dir, exts) {
  /** @type {string[]} */
  const out = [];
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

function getLineNumber(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

function findPatternViolations(absPath, content, regex, rule, message) {
  const re = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`);
  let match;
  while ((match = re.exec(content)) !== null) {
    const line = getLineNumber(content, match.index);
    addViolation(rule, absPath, line, `${message} (${match[0].trim()})`);
  }
}

// ---------------------------------------------------------------------------
// 1. Design System Static Redlines (6 rules)
// ---------------------------------------------------------------------------
function checkDesignSystem(uiAndStyleFiles) {
  const indexHtml = path.join(ROOT_DIR, 'index.html');
  const targets = fs.existsSync(indexHtml) ? [indexHtml, ...uiAndStyleFiles] : uiAndStyleFiles;

  for (const absPath of targets) {
    const rel = toPosixRel(absPath);
    const content = fs.readFileSync(absPath, 'utf8');

    findPatternViolations(
      absPath,
      content,
      /transition-all|transition:\s*all\b/,
      'design/no-transition-all',
      'Forbidden transition-all / transition: all',
    );

    findPatternViolations(
      absPath,
      content,
      /\btext-xs\b|\btext-\[(?:[0-9]|1[0-2])(?:\.\d+)?px\]/,
      'design/min-font-size-13px',
      'Font size must be >= 13px (no text-xs or text-[<13px])',
    );

    if (rel.startsWith('src/analysis/electronic/') || rel.startsWith('src/components/electronic/')) {
      const svgFontRe = /(?:fontSize|font-size)\s*(?:=|:)\s*\{?\s*["']?(\d+(?:\.\d+)?)(?:px)?["']?\s*\}?/g;
      let match;
      while ((match = svgFontRe.exec(content)) !== null) {
        const size = Number(match[1]);
        if (Number.isFinite(size) && size < 13) {
          addViolation(
            'design/svg-min-font-size-13',
            absPath,
            getLineNumber(content, match.index),
            `Electronic SVG font size (${size}) must be >= 13`,
          );
        }
      }
    }

    findPatternViolations(
      absPath,
      content,
      /\b(?:slate|gray|zinc|neutral|stone|sky|emerald)-\d{2,3}\b/,
      'design/no-hardcoded-palette',
      'Forbidden hardcoded Tailwind neutral/brand palette class (use design system tokens)',
    );

    if (rel.endsWith('.html')) {
      const withoutHtmlComments = content.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
      findPatternViolations(
        absPath,
        withoutHtmlComments,
        /\u2014| \u2013 /,
        'design/no-em-or-spaced-en-dash',
        'Forbidden em-dash or spaced en-dash in visible HTML text',
      );
      findPatternViolations(
        absPath,
        withoutHtmlComments,
        /<input\b[^>]*\baccept\s*=/,
        'design/no-file-accept',
        'Forbidden accept= attribute on file input (ADR-002)',
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 2. AST Helpers for Imports, Host API Guards & Circular Dependencies
// ---------------------------------------------------------------------------
function resolveRelativeImport(fromAbsPath, specifier) {
  if (!specifier.startsWith('.')) return null;
  const base = path.resolve(path.dirname(fromAbsPath), specifier);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      const rel = toPosixRel(candidate);
      if (rel.startsWith('src/') && (rel.endsWith('.ts') || rel.endsWith('.tsx'))) {
        return rel;
      }
    }
  }
  return null;
}

function getLayer(relPath) {
  if (relPath.startsWith('src/core/')) return 'core';
  if (relPath.startsWith('src/editor/')) return 'editor';
  if (relPath.startsWith('src/io/')) return 'io';
  if (relPath.startsWith('src/viewer/')) return 'viewer';
  if (relPath.startsWith('src/analysis/')) return 'analysis';
  if (relPath.startsWith('src/platform/')) return 'platform';
  if (relPath.startsWith('src/project/')) return 'project';
  if (relPath.startsWith('src/symmetry/')) return 'symmetry';
  if (relPath.startsWith('src/renderer/')) return 'renderer';
  if (relPath.startsWith('src/hooks/')) return 'hooks';
  if (relPath.startsWith('src/motion/')) return 'motion';
  if (relPath.startsWith('src/components/')) return 'components';
  if (relPath.startsWith('src/i18n/')) return 'i18n';
  if (relPath.startsWith('src/workers/')) return 'workers';
  return 'root';
}

function isHeadlessZeroReactHookSubdir(relPath) {
  return (
    relPath.startsWith('src/hooks/project/') ||
    relPath.startsWith('src/hooks/electronic/') ||
    relPath.startsWith('src/hooks/viewport/') ||
    relPath.startsWith('src/hooks/analysis/')
  );
}

const HEADLESS_LAYERS = new Set(['core', 'editor', 'io', 'viewer', 'analysis', 'project']);
const FORBIDDEN_UI_DASH_RE = /\u2014| \u2013 /;

function isPackageMatch(specifier, pkg) {
  return specifier === pkg || specifier.startsWith(`${pkg}/`);
}

function isTypeContextNode(node) {
  let curr = node.parent;
  while (curr) {
    if (
      ts.isTypeNode(curr) ||
      ts.isInterfaceDeclaration(curr) ||
      ts.isTypeAliasDeclaration(curr) ||
      ts.isTypeParameterDeclaration(curr) ||
      ts.isImportTypeNode(curr)
    ) {
      return true;
    }
    if (ts.isImportClause(curr) && curr.isTypeOnly) return true;
    if (ts.isImportSpecifier(curr) && curr.isTypeOnly) return true;
    curr = curr.parent;
  }
  return false;
}

function checkImportBoundary(absPath, relPath, specifier, isTypeOnly, line) {
  const layer = getLayer(relPath);
  const resolvedRel = resolveRelativeImport(absPath, specifier);
  const targetLayer = resolvedRel ? getLayer(resolvedRel) : null;

  // Global exclusive package rules
  if (isPackageMatch(specifier, '@spglib/moyo-wasm') && layer !== 'symmetry') {
    addViolation('arch/moyo-wasm-boundary', absPath, line, `@spglib/moyo-wasm may only be imported in src/symmetry/ (found in ${relPath})`);
  }
  if (isPackageMatch(specifier, 'three') && layer !== 'renderer') {
    addViolation('arch/three-boundary', absPath, line, `three may only be imported in src/renderer/ (found in ${relPath})`);
  }

  // Headless core/editor/io/viewer/analysis/project rules
  if (HEADLESS_LAYERS.has(layer)) {
    if (
      isPackageMatch(specifier, 'react') ||
      isPackageMatch(specifier, 'react-dom') ||
      isPackageMatch(specifier, 'lucide-react') ||
      specifier.startsWith('node:')
    ) {
      addViolation('arch/headless-isolation', absPath, line, `Headless layer (${layer}) must not import "${specifier}"`);
    }
    if (targetLayer === 'components' || targetLayer === 'hooks' || targetLayer === 'renderer' || targetLayer === 'motion') {
      addViolation('arch/headless-isolation', absPath, line, `Headless layer (${layer}) must not import ${resolvedRel}`);
    }
  }

  // Hooks rules
  if (layer === 'hooks') {
    if (targetLayer === 'components') {
      addViolation('arch/hooks-no-components', absPath, line, `src/hooks/ must not import src/components/ (${resolvedRel})`);
    }
    if (isHeadlessZeroReactHookSubdir(relPath) && (isPackageMatch(specifier, 'react') || isPackageMatch(specifier, 'react-dom'))) {
      addViolation('arch/hooks-submodules-zero-react', absPath, line, `Hook controller submodule must not import "${specifier}"`);
    }
  }

  // Platform rules
  if (layer === 'platform') {
    if (
      isPackageMatch(specifier, 'react') ||
      isPackageMatch(specifier, 'react-dom') ||
      targetLayer === 'project' ||
      targetLayer === 'hooks' ||
      targetLayer === 'components'
    ) {
      addViolation('arch/platform-isolation', absPath, line, `src/platform/ must not import "${specifier}"`);
    }
  }

  // Renderer rules
  if (layer === 'renderer') {
    if (isPackageMatch(specifier, 'react') || isPackageMatch(specifier, 'react-dom')) {
      addViolation('arch/renderer-zero-react', absPath, line, `src/renderer/ must not import "${specifier}"`);
    }
  }

  // Workers rules
  if (layer === 'workers') {
    if (
      isPackageMatch(specifier, 'react') ||
      isPackageMatch(specifier, 'react-dom') ||
      isPackageMatch(specifier, 'three') ||
      isPackageMatch(specifier, 'lucide-react') ||
      specifier.startsWith('node:')
    ) {
      addViolation('arch/workers-isolation', absPath, line, `src/workers/ must not import "${specifier}"`);
    }
    if (targetLayer === 'components' || targetLayer === 'hooks' || targetLayer === 'renderer' || targetLayer === 'motion') {
      addViolation('arch/workers-isolation', absPath, line, `src/workers/ must not import ${resolvedRel}`);
    }
  }

  return { resolvedRel, isTypeOnly };
}

function checkAstGuards(tsFiles) {
  /** @type {Map<string, Set<string>>} */
  const runtimeGraph = new Map();
  /** @type {Map<string, Set<string>>} */
  const fullGraph = new Map();

  for (const absPath of tsFiles) {
    const relPath = toPosixRel(absPath);
    runtimeGraph.set(relPath, new Set());
    fullGraph.set(relPath, new Set());
  }

  for (const absPath of tsFiles) {
    const relPath = toPosixRel(absPath);
    const layer = getLayer(relPath);
    const content = fs.readFileSync(absPath, 'utf8');
    const scriptKind = relPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const sf = ts.createSourceFile(absPath, content, ts.ScriptTarget.Latest, true, scriptKind);

    const recordEdge = (specifier, isTypeOnly, node) => {
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      const { resolvedRel } = checkImportBoundary(absPath, relPath, specifier, isTypeOnly, line + 1);
      if (resolvedRel && fullGraph.has(resolvedRel)) {
        fullGraph.get(relPath).add(resolvedRel);
        if (!isTypeOnly) {
          runtimeGraph.get(relPath).add(resolvedRel);
        }
      }
    };

    const isUiCopyFile =
      relPath.startsWith('src/i18n/') ||
      relPath.endsWith('.tsx') ||
      relPath.startsWith('src/components/');

    const visit = (node) => {
      // AST-scoped <input accept=...> guard (ADR-002; ignores non-<input> components & comments)
      if (
        (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
        ts.isIdentifier(node.tagName) &&
        node.tagName.text === 'input'
      ) {
        for (const prop of node.attributes.properties) {
          if (ts.isJsxAttribute(prop) && ts.isIdentifier(prop.name) && prop.name.text === 'accept') {
            const { line } = sf.getLineAndCharacterOfPosition(prop.getStart(sf));
            addViolation(
              'design/no-file-accept',
              absPath,
              line + 1,
              'Forbidden accept= attribute on <input> element (ADR-002)',
            );
          }
        }
      }

      // User-visible text dash guard (src/i18n/, .tsx JSX text & component strings; allows code comments)
      if (isUiCopyFile) {
        if (ts.isJsxText(node) && FORBIDDEN_UI_DASH_RE.test(node.text)) {
          const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
          addViolation(
            'design/no-em-or-spaced-en-dash',
            absPath,
            line + 1,
            'Forbidden em-dash or spaced en-dash in JSX display text',
          );
        } else if (
          (ts.isStringLiteral(node) ||
            ts.isNoSubstitutionTemplateLiteral(node) ||
            ts.isTemplateHead(node) ||
            ts.isTemplateMiddle(node) ||
            ts.isTemplateTail(node)) &&
          !isTypeContextNode(node) &&
          !(
            (ts.isImportDeclaration(node.parent) || ts.isExportDeclaration(node.parent)) &&
            node.parent.moduleSpecifier === node
          ) &&
          FORBIDDEN_UI_DASH_RE.test(node.text)
        ) {
          const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
          addViolation(
            'design/no-em-or-spaced-en-dash',
            absPath,
            line + 1,
            'Forbidden em-dash or spaced en-dash in user-visible UI text',
          );
        }
      }

      // Static import
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const clause = node.importClause;
        const isTypeOnly = Boolean(
          clause?.isTypeOnly ||
          (clause &&
            !clause.name &&
            clause.namedBindings &&
            ts.isNamedImports(clause.namedBindings) &&
            clause.namedBindings.elements.length > 0 &&
            clause.namedBindings.elements.every((el) => el.isTypeOnly)),
        );
        recordEdge(node.moduleSpecifier.text, isTypeOnly, node);
      }

      // Re-export from
      if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        const isTypeOnly = Boolean(
          node.isTypeOnly ||
          (node.exportClause &&
            ts.isNamedExports(node.exportClause) &&
            node.exportClause.elements.length > 0 &&
            node.exportClause.elements.every((el) => el.isTypeOnly)),
        );
        recordEdge(node.moduleSpecifier.text, isTypeOnly, node);
      }

      // Dynamic import('...')
      if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments.length >= 1 &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        recordEdge(node.arguments[0].text, false, node);
      }

      // showOpenFilePicker({ types: ... }) guard (ADR-002)
      if (ts.isCallExpression(node)) {
        let isPickerCall = false;
        if (ts.isIdentifier(node.expression) && node.expression.text === 'showOpenFilePicker') {
          isPickerCall = true;
        } else if (
          ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === 'showOpenFilePicker'
        ) {
          isPickerCall = true;
        } else if (
          ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === 'call' &&
          ts.isIdentifier(node.expression.expression) &&
          node.expression.expression.text === 'showOpenFilePicker'
        ) {
          isPickerCall = true;
        }
        if (isPickerCall) {
          for (const arg of node.arguments) {
            if (ts.isObjectLiteralExpression(arg)) {
              for (const prop of arg.properties) {
                if (
                  ts.isPropertyAssignment(prop) &&
                  ((ts.isIdentifier(prop.name) && prop.name.text === 'types') ||
                    (ts.isStringLiteral(prop.name) && prop.name.text === 'types'))
                ) {
                  const { line } = sf.getLineAndCharacterOfPosition(prop.getStart(sf));
                  addViolation(
                    'design/no-picker-extension-filter',
                    absPath,
                    line + 1,
                    'showOpenFilePicker must not pass `types` extension filter (ADR-002)',
                  );
                }
              }
            }
          }
        }
      }

      // Host storage & native picker bypass guard outside src/platform/
      if (layer !== 'platform' && !isTypeContextNode(node)) {
        if (
          ts.isPropertyAccessExpression(node) &&
          ((node.name.text === 'localStorage' && ts.isIdentifier(node.expression) && (node.expression.text === 'window' || node.expression.text === 'globalThis')) ||
            (node.name.text === 'clipboard' && ts.isIdentifier(node.expression) && node.expression.text === 'navigator') ||
            ((node.name.text === 'showDirectoryPicker' || node.name.text === 'showOpenFilePicker') &&
              ts.isIdentifier(node.expression) &&
              (node.expression.text === 'window' || node.expression.text === 'globalThis')))
        ) {
          const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
          addViolation(
            'arch/platform-bypass',
            absPath,
            line + 1,
            `Direct host API access (${node.getText(sf)}) forbidden outside src/platform/`,
          );
        } else if (
          ts.isIdentifier(node) &&
          (node.text === 'localStorage' || node.text === 'showDirectoryPicker' || node.text === 'showOpenFilePicker') &&
          !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) &&
          !(ts.isPropertyAssignment(node.parent) && node.parent.name === node) &&
          !(ts.isPropertySignature(node.parent) && node.parent.name === node) &&
          !(ts.isParameter(node.parent) && node.parent.name === node) &&
          !(ts.isVariableDeclaration(node.parent) && node.parent.name === node)
        ) {
          const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
          addViolation(
            'arch/platform-bypass',
            absPath,
            line + 1,
            `Direct host API identifier (${node.text}) forbidden outside src/platform/`,
          );
        }
      }

      // Headless layers must not instantiate Web Workers directly
      if (
        HEADLESS_LAYERS.has(layer) &&
        ts.isNewExpression(node) &&
        ((ts.isIdentifier(node.expression) && node.expression.text === 'Worker') ||
          (ts.isPropertyAccessExpression(node.expression) &&
            node.expression.name.text === 'Worker' &&
            ts.isIdentifier(node.expression.expression) &&
            (node.expression.expression.text === 'window' ||
              node.expression.expression.text === 'globalThis' ||
              node.expression.expression.text === 'self')))
      ) {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        addViolation(
          'arch/headless-no-worker',
          absPath,
          line + 1,
          `Headless layer (${layer}) must not instantiate new Worker(...)`,
        );
      }

      // Headless layers must not access global DOM objects (document / window)
      if (HEADLESS_LAYERS.has(layer) && !isTypeContextNode(node)) {
        if (
          ts.isPropertyAccessExpression(node) &&
          (node.name.text === 'document' || node.name.text === 'window') &&
          ts.isIdentifier(node.expression) &&
          (node.expression.text === 'globalThis' || node.expression.text === 'self')
        ) {
          const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
          addViolation(
            'arch/headless-no-dom',
            absPath,
            line + 1,
            `Headless layer (${layer}) must not access ${node.getText(sf)}`,
          );
        } else if (
          ts.isIdentifier(node) &&
          (node.text === 'document' || node.text === 'window') &&
          !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) &&
          !(ts.isPropertyAssignment(node.parent) && node.parent.name === node) &&
          !(ts.isPropertySignature(node.parent) && node.parent.name === node) &&
          !(ts.isMethodDeclaration(node.parent) && node.parent.name === node) &&
          !(ts.isMethodSignature(node.parent) && node.parent.name === node) &&
          !(ts.isParameter(node.parent) && node.parent.name === node) &&
          !(ts.isVariableDeclaration(node.parent) && node.parent.name === node) &&
          !(ts.isBindingElement(node.parent) && node.parent.propertyName === node) &&
          !(ts.isImportSpecifier(node.parent) && node.parent.propertyName === node) &&
          !(ts.isExportSpecifier(node.parent) && node.parent.propertyName === node) &&
          !(ts.isLabeledStatement(node.parent) && node.parent.label === node)
        ) {
          const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
          addViolation(
            'arch/headless-no-dom',
            absPath,
            line + 1,
            `Headless layer (${layer}) must not access global ${node.text}`,
          );
        }
      }

      ts.forEachChild(node, visit);
    };

    visit(sf);
  }

  return { runtimeGraph, fullGraph };
}

// ---------------------------------------------------------------------------
// 3. Tarjan Strongly Connected Components (Zero Circular Dependencies)
// ---------------------------------------------------------------------------
function findCycles(graph) {
  let index = 0;
  /** @type {Map<string, number>} */
  const indices = new Map();
  /** @type {Map<string, number>} */
  const lowlink = new Map();
  /** @type {Set<string>} */
  const onStack = new Set();
  /** @type {string[]} */
  const stack = [];
  /** @type {string[][]} */
  const cycles = [];

  function strongConnect(v) {
    indices.set(v, index);
    lowlink.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);

    const neighbors = graph.get(v) ?? new Set();
    for (const w of neighbors) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      /** @type {string[]} */
      const scc = [];
      while (true) {
        const w = stack.pop();
        onStack.delete(w);
        scc.push(w);
        if (w === v) break;
      }
      if (scc.length > 1 || (scc.length === 1 && (graph.get(v)?.has(v) ?? false))) {
        cycles.push(scc.reverse());
      }
    }
  }

  for (const node of graph.keys()) {
    if (!indices.has(node)) {
      strongConnect(node);
    }
  }

  return cycles;
}

// ---------------------------------------------------------------------------
// Main Execution
// ---------------------------------------------------------------------------
const tsFiles = walkFiles(SRC_DIR, ['.ts', '.tsx']);
const styleFiles = walkFiles(SRC_DIR, ['.css']);

checkDesignSystem([...tsFiles, ...styleFiles]);
const { runtimeGraph, fullGraph } = checkAstGuards(tsFiles);

const runtimeCycles = findCycles(runtimeGraph);
for (const cycle of runtimeCycles) {
  addViolation(
    'cycle/runtime',
    path.join(ROOT_DIR, cycle[0]),
    1,
    `Runtime circular dependency (${cycle.length} modules): ${cycle.join(' -> ')}`,
  );
}

const fullCycles = findCycles(fullGraph);
for (const cycle of fullCycles) {
  addViolation(
    'cycle/type-or-value',
    path.join(ROOT_DIR, cycle[0]),
    1,
    `Circular dependency (${cycle.length} modules): ${cycle.join(' -> ')}`,
  );
}

// Version declarations and CHANGELOG heading format (single authority: scripts/lib/versionRules.mjs)
for (const message of checkVersionDeclarations(ROOT_DIR).errors) {
  addViolation('version/declaration', path.join(ROOT_DIR, 'package.json'), 1, message);
}
for (const message of checkChangelog(ROOT_DIR)) {
  addViolation('version/changelog', path.join(ROOT_DIR, 'CHANGELOG.md'), 1, message);
}

const elapsedMs = Math.round(performance.now() - START_MS);

if (violations.length > 0) {
  console.error(`\n[verify-guards] FAILED with ${violations.length} violation(s) in ${elapsedMs}ms:\n`);
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line} [${v.rule}] ${v.message}`);
  }
  console.error('');
  process.exit(1);
}

console.log(
  `[verify-guards] PASS (${tsFiles.length} TS/TSX + ${styleFiles.length} CSS files | ` +
  `design-system: 0 violations, layer-boundaries: 0 violations, ` +
  `cycles: 0 runtime / 0 type+value | ${elapsedMs}ms)`,
);
