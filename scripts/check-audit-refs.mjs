#!/usr/bin/env node
/**
 * Mechanical citation checker for audit / inventory reports (read-only).
 *
 * Usage:
 *   node scripts/check-audit-refs.mjs <report.md> [more.md ...]
 *
 * Verifies, for every given Markdown file:
 *   - file:line refs (`path:12`, `path:12-30`, `path:12,34,50-60`, bare unique file names)
 *   - ADR-XX ids against the table rows in docs/DECISIONS.md
 *   - Guard N against the numbered design-system scans in docs/DESIGN_SYSTEM.md section 3
 *
 * Prints failures and statistics only. Exits 1 when any failure exists.
 * Ambiguous bare file names and unverifiable refs are reported but never fail the run.
 * Zero dependencies, standalone (not wired into verify-guards or npm run check).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage', '.agent', '.vite']);
const EXTENSIONS = 'tsx|ts|mjs|cjs|js|jsx|json|md|css|html|yml|yaml';
const FILE_REF_RE = new RegExp(
  `(?<![\\w./@-])@?([A-Za-z0-9_.@/\\\\*{}-]+\\.(?:${EXTENSIONS})):(\\d+(?:-\\d+)?(?:,\\s*\\d+(?:-\\d+)?)*)(?![\\w])`,
  'g',
);
const ADR_RE = /\bADR-(\d{1,3})\b/g;
const GUARD_RE = /\bGuard\s+(\d{1,3})\b/g;

/** @type {Map<string, string[]> | null} */
let nameIndex = null;
const lineCountCache = new Map();

function buildNameIndex() {
  const index = new Map();
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name));
      } else {
        const list = index.get(entry.name) ?? [];
        list.push(path.relative(ROOT_DIR, path.join(dir, entry.name)).replace(/\\/g, '/'));
        index.set(entry.name, list);
      }
    }
  };
  walk(ROOT_DIR);
  return index;
}

function countLines(relPath) {
  if (lineCountCache.has(relPath)) return lineCountCache.get(relPath);
  const text = fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
  if (text.length === 0) {
    lineCountCache.set(relPath, 0);
    return 0;
  }
  const lines = text.split(/\r?\n/);
  const count = text.endsWith('\n') ? lines.length - 1 : lines.length;
  lineCountCache.set(relPath, count);
  return count;
}

function loadAdrIds() {
  const text = fs.readFileSync(path.join(ROOT_DIR, 'docs', 'DECISIONS.md'), 'utf8');
  const ids = new Set();
  for (const m of text.matchAll(/\*\*ADR-(\d{1,3})\*\*/g)) ids.add(Number(m[1]));
  return ids;
}

function loadGuardCount() {
  const text = fs.readFileSync(path.join(ROOT_DIR, 'docs', 'DESIGN_SYSTEM.md'), 'utf8').replace(/\r\n/g, '\n');
  const start = text.indexOf('## 3.');
  const end = start === -1 ? -1 : text.indexOf('\n## 4.', start);
  const section = start === -1 ? '' : text.slice(start, end === -1 ? undefined : end);
  return (section.match(/^Select-String\b/gm) ?? []).length;
}

/** Parse "12", "12-30", "12,34,50-60" into [start, end] pairs. */
function parseRanges(spec) {
  return spec.split(',').map((part) => {
    const [a, b] = part.trim().split('-');
    const start = Number(a);
    return [start, b === undefined ? start : Number(b)];
  });
}

/** @returns {{ status: 'ok'|'fail'|'ambiguous'|'unverifiable', rel?: string, reason?: string }} */
function resolveFile(rawPath) {
  const normalized = rawPath.replace(/\\/g, '/');
  if (/[*{}]/.test(normalized)) return { status: 'unverifiable', reason: 'wildcard or placeholder path' };
  if (normalized.includes('/')) {
    const abs = path.resolve(ROOT_DIR, normalized);
    if (!abs.startsWith(ROOT_DIR + path.sep)) return { status: 'unverifiable', reason: 'path outside repository' };
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return { status: 'fail', reason: `file not found: ${normalized}` };
    return { status: 'ok', rel: path.relative(ROOT_DIR, abs).replace(/\\/g, '/') };
  }
  nameIndex ??= buildNameIndex();
  const hits = nameIndex.get(normalized) ?? [];
  if (hits.length === 0) return { status: 'fail', reason: `file not found: ${normalized}` };
  if (hits.length > 1) return { status: 'ambiguous', reason: `${normalized} matches ${hits.length} files: ${hits.slice(0, 3).join(', ')}${hits.length > 3 ? ', ...' : ''}` };
  return { status: 'ok', rel: hits[0] };
}

function main() {
  const TIMEOUT_MS = 60_000;
  const timeoutTimer = setTimeout(() => {
    console.error(`[check-audit-refs] ERROR: timed out after ${TIMEOUT_MS / 1000}s`);
    process.exit(124);
  }, TIMEOUT_MS);
  timeoutTimer.unref();

  const targets = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (targets.length === 0) {
    console.error('Usage: node scripts/check-audit-refs.mjs <report.md> [more.md ...]');
    process.exit(2);
  }

  const adrIds = loadAdrIds();
  const guardCount = loadGuardCount();
  const stats = { total: 0, passed: 0, failed: 0, ambiguous: 0, unverifiable: 0 };
  const verifiedFiles = new Set();
  const failures = [];
  const notes = [];

  for (const target of targets) {
    const abs = path.resolve(process.cwd(), target);
    if (!fs.existsSync(abs)) {
      console.error(`[check-audit-refs] report not found: ${target}`);
      process.exit(2);
    }
    const label = path.relative(ROOT_DIR, abs).replace(/\\/g, '/');
    const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);

    lines.forEach((text, idx) => {
      const where = `${label}:${idx + 1}`;

      for (const m of text.matchAll(FILE_REF_RE)) {
        stats.total += 1;
        const resolved = resolveFile(m[1]);
        if (resolved.status === 'unverifiable') {
          stats.unverifiable += 1;
          notes.push(`${where} [unverifiable] ${m[0]} (${resolved.reason})`);
          continue;
        }
        if (resolved.status === 'ambiguous') {
          stats.ambiguous += 1;
          notes.push(`${where} [ambiguous] ${m[0]} (${resolved.reason})`);
          continue;
        }
        if (resolved.status === 'fail') {
          stats.failed += 1;
          failures.push(`${where} ${m[0]}: ${resolved.reason}`);
          continue;
        }
        const total = countLines(resolved.rel);
        const bad = parseRanges(m[2]).find(([s, e]) => s < 1 || e < s || e > total);
        if (bad) {
          stats.failed += 1;
          failures.push(`${where} ${m[0]}: line ${bad[0]}-${bad[1]} out of range (${resolved.rel} has ${total} lines)`);
        } else {
          stats.passed += 1;
          verifiedFiles.add(resolved.rel);
        }
      }

      for (const m of text.matchAll(ADR_RE)) {
        stats.total += 1;
        if (adrIds.has(Number(m[1]))) stats.passed += 1;
        else {
          stats.failed += 1;
          failures.push(`${where} ${m[0]}: not defined in docs/DECISIONS.md`);
        }
      }

      for (const m of text.matchAll(GUARD_RE)) {
        stats.total += 1;
        const n = Number(m[1]);
        if (guardCount === 0) {
          stats.unverifiable += 1;
          notes.push(`${where} [unverifiable] ${m[0]} (no numbered scans found in docs/DESIGN_SYSTEM.md section 3)`);
        } else if (n >= 1 && n <= guardCount) stats.passed += 1;
        else {
          stats.failed += 1;
          failures.push(`${where} ${m[0]}: out of range (design-system scans: 1-${guardCount})`);
        }
      }
    });
  }

  if (failures.length > 0) {
    console.error(`\n[check-audit-refs] FAILURES (${failures.length}):`);
    for (const f of failures) console.error(`  ${f}`);
  }
  if (notes.length > 0) {
    console.log(`\n[check-audit-refs] NOTES (${notes.length}):`);
    for (const n of notes) console.log(`  ${n}`);
  }
  console.log(
    `\n[check-audit-refs] ${stats.failed > 0 ? 'FAILED' : 'PASS'} | reports=${targets.length} total=${stats.total} ` +
      `passed=${stats.passed} failed=${stats.failed} ambiguous=${stats.ambiguous} ` +
      `unverifiable=${stats.unverifiable} unique-files=${verifiedFiles.size}`,
  );
  process.exit(stats.failed > 0 ? 1 : 0);
}

main();
