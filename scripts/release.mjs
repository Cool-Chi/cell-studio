#!/usr/bin/env node
/**
 * Local release helper (cross-platform, zero dependencies).
 *
 * Default is --dry-run: only read-only preflight checks and a plan preview run.
 * State changes (commit, merge, tag, push) require an explicit --execute, and the
 * final `git push` always stops for an interactive confirmation.
 *
 * Usage:
 *   node scripts/release.mjs [--execute] [--verify] [--no-push]
 *        [--commit-message "<english>"] [--tag-message "<english>"] [--base-path /repo/]
 *
 * Preconditions (done by hand beforehand): version declarations, PROJECT_STATE.md and
 * CHANGELOG.md are already updated for the target version (read from package.json).
 * Version and CHANGELOG rules are imported from scripts/lib/versionRules.mjs.
 * Only the `origin` remote is ever pushed; `aistudio` is never touched.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  checkChangelog,
  checkVersionDeclarations,
  parseSemver,
  requiresChangelogSection,
} from './lib/versionRules.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERIFY_TIMEOUT_MS = 300_000;
const SENSITIVE_SCAN_TIMEOUT_MS = 60_000;
const RELEASE_FILE_PREFIXES = [
  'package.json',
  'package-lock.json',
  'vite.config.ts',
  'src/hooks/appVersionController.ts',
  'tests/hooks/appVersionController.test.ts',
  'CITATION.cff',
  'PROJECT_STATE.md',
  'CHANGELOG.md',
  'README.md',
  'docs/',
];

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const option = (name) => {
  const i = argv.indexOf(name);
  return i !== -1 && i + 1 < argv.length ? argv[i + 1] : undefined;
};
const EXECUTE = flag('--execute');
const DRY = !EXECUTE;
const RUN_VERIFY = EXECUTE || flag('--verify');
const NO_PUSH = flag('--no-push');

const problems = [];
const fail = (message) => problems.push(message);
const log = (message) => console.log(message);

function git(args, { allowFail = false } = {}) {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0 && !allowFail) {
    throw new Error(`git ${args.join(' ')} failed: ${(r.stderr || r.stdout || '').trim()}`);
  }
  return { ok: r.status === 0, out: (r.stdout ?? '').trim() };
}

function mutate(description, args) {
  if (DRY) {
    log(`  [dry-run] git ${args.join(' ')}   # ${description}`);
    return;
  }
  log(`  git ${args.join(' ')}   # ${description}`);
  git(args);
}

function runNpmCheck(label, env) {
  if (!RUN_VERIFY) {
    log(`  [skipped] ${label}: npm run check (pass --verify or --execute to run)`);
    return true;
  }
  log(`  running ${label}: npm run check (timeout ${VERIFY_TIMEOUT_MS / 1000}s) ...`);
  const childEnv = { ...process.env, ...env };
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete childEnv[k];
  const r = spawnSync('npm run check', {
    cwd: ROOT,
    stdio: 'inherit',
    shell: true,
    env: childEnv,
    timeout: VERIFY_TIMEOUT_MS,
  });
  if (r.error && r.error.code === 'ETIMEDOUT') {
    log(`  [timeout] ${label}: npm run check exceeded ${VERIFY_TIMEOUT_MS / 1000}s`);
    return false;
  }
  return r.status === 0;
}

function ask(question) {
  if (!process.stdin.isTTY) return Promise.resolve('');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) =>
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    }),
  );
}

function dirtyPaths() {
  const r = spawnSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: ROOT, encoding: 'utf8' });
  const out = (r.stdout ?? '').replace(/\s+$/, '');
  if (!out) return [];
  return out.split('\n').map((line) => {
    const p = line.slice(3).trim();
    return (p.includes(' -> ') ? p.split(' -> ')[1] : p).replace(/^"|"$/g, '');
  });
}

const isReleaseFile = (p) => RELEASE_FILE_PREFIXES.some((prefix) => (prefix.endsWith('/') ? p.startsWith(prefix) : p === prefix));

async function main() {
  log(`[release] mode: ${EXECUTE ? 'EXECUTE' : 'DRY-RUN (no state changes)'}`);

  // 1. Preflight (read-only)
  const { version, errors: versionErrors } = checkVersionDeclarations(ROOT, { releaseMode: true });
  versionErrors.forEach(fail);
  if (!version) {
    finish();
    return;
  }
  const semver = parseSemver(version);
  const tag = `v${version}`;
  checkChangelog(ROOT, requiresChangelogSection(version) ? version : undefined).forEach(fail);
  if (git(['tag', '--list', tag]).out) fail(`tag ${tag} already exists`);

  const branch = git(['branch', '--show-current']).out;
  const dirty = dirtyPaths();
  const foreign = dirty.filter((p) => !isReleaseFile(p));
  if (foreign.length > 0) fail(`working tree has non-release changes: ${foreign.join(', ')}`);

  let mergeFrom = null;
  let deleteAfterMerge = false;
  const topic = /^(feat|fix|refactor)\/v(\d+)\.(\d+)-[\w.-]+$/.exec(branch);
  if (branch === 'main') {
    log(`  branch: main (linear release, no merge)`);
  } else if (topic) {
    if (Number(topic[2]) !== semver.major || Number(topic[3]) !== semver.minor) {
      fail(`branch ${branch} does not match version ${version} (expected v${semver.major}.${semver.minor})`);
    }
    if (semver.patch === 0 && topic[1] !== 'feat') fail(`${tag} (Minor/Major) must be released from a feat/ branch, not ${branch}`);
    mergeFrom = branch;
    deleteAfterMerge = topic[1] !== 'feat';
    log(`  branch: ${branch} -> merge --no-ff into main (${deleteAfterMerge ? 'delete local branch afterwards' : 'keep branch frozen'})`);
  } else {
    fail(`branch "${branch}" is not main or feat|fix|refactor/vX.Y-<topic>`);
  }

  if (semver.patch === 0) {
    const stale = fs.readdirSync(path.join(ROOT, 'docs')).filter((f) => /_SPEC\.md$/.test(f));
    if (stale.length > 0) log(`  note: un-archived spec(s) in docs/: ${stale.join(', ')} (move to docs/archive/ before release if finished)`);
  }

  // 2. Sensitive keyword scan (delegated to single-authority scripts/test-sensitive-words.ps1)
  const lastTag = git(['describe', '--tags', '--abbrev=0', '--match', 'v*'], { allowFail: true }).out;
  const scanScript = path.join(ROOT, 'scripts', 'test-sensitive-words.ps1');
  const psArgs = [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    scanScript,
  ];
  if (lastTag) psArgs.push('-SinceRef', lastTag);
  const scanRes = spawnSync('powershell', psArgs, {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: SENSITIVE_SCAN_TIMEOUT_MS,
  });
  const scanOut = (scanRes.stdout || scanRes.stderr || '').trim();
  if (scanRes.error && scanRes.error.code === 'ETIMEDOUT') {
    fail(`sensitive scan timed out after ${SENSITIVE_SCAN_TIMEOUT_MS / 1000}s`);
  } else if (scanRes.status !== 0) {
    log(`  sensitive scan vs ${lastTag || 'working tree'}: FAIL`);
    if (scanOut) scanOut.split('\n').forEach((line) => log(`    ${line.trimEnd()}`));
    fail('sensitive-word scan reported unwhitelisted hits (update code or scripts/sensitive-scan-whitelist.txt)');
  } else {
    log(`  sensitive scan vs ${lastTag || 'working tree'}: ${scanOut || 'PASS'}`);
  }

  log(`  version ${version} | tag ${tag} | dirty release files: ${dirty.length}`);
  if (problems.length > 0) {
    finish();
    return;
  }

  // 3. Verification matrix
  const basePath = option('--base-path') ?? `/${JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).name}/`;
  log('\n[release] verification matrix');
  const subOk = runNpmCheck(`subpath VITE_BASE_PATH=${basePath}`, { VITE_BASE_PATH: basePath });
  const rootOk = subOk && runNpmCheck('default "/" (final, restores workspace build state)', { VITE_BASE_PATH: undefined });
  if (!subOk || !rootOk) {
    fail('npm run check failed in the verification matrix');
    finish();
    return;
  }

  // 4. Atomic commit, tiered merge, annotated tag
  log('\n[release] state changes');
  if (dirty.length > 0) {
    const message = option('--commit-message') ?? `chore(release): v${version}`;
    mutate('stage release files (explicit paths)', ['add', '--', ...dirty]);
    mutate('atomic release commit (pathspec-limited)', ['commit', '-m', message, '--', ...dirty]);
  } else {
    log('  no uncommitted release files; reusing existing commits');
  }
  if (mergeFrom) {
    mutate('switch to main', ['checkout', 'main']);
    mutate('merge with --no-ff', ['merge', '--no-ff', mergeFrom, '-m', `Merge branch '${mergeFrom}' (${tag})`]);
    if (deleteAfterMerge) mutate('delete merged local topic branch', ['branch', '-d', mergeFrom]);
  }
  mutate('annotated tag', ['tag', '-a', tag, '-m', option('--tag-message') ?? `Release ${tag}`]);

  // 5. Push (always stops for confirmation)
  log('\n[release] push (origin only)');
  if (DRY) {
    log(`  [dry-run] would ask for confirmation, then: git push origin main ; git push origin ${tag}`);
  } else if (NO_PUSH) {
    log('  --no-push: stopping before push. Push manually: git push origin main, then git push origin ' + tag);
  } else {
    const answer = await ask(`Type "${tag}" to push main and ${tag} to origin (anything else aborts): `);
    if (answer !== tag) {
      log('  push aborted by user; local commits and tag are kept.');
    } else {
      git(['push', 'origin', 'main']);
      git(['push', 'origin', tag]);
      log(`  pushed main and ${tag}. Remaining manual steps: watch deploy.yml, verify the live PWA (see docs/PLAYBOOKS.md SOP 6).`);
    }
  }
  finish();
}

function finish() {
  if (problems.length > 0) {
    console.error('\n[release] BLOCKED:');
    problems.forEach((p) => console.error(`  - ${p}`));
    process.exit(1);
  }
  log(`\n[release] ${DRY ? 'dry-run complete (nothing was changed).' : 'done.'}`);
}

main().catch((err) => {
  console.error(`[release] ERROR: ${err.message}`);
  process.exit(1);
});
