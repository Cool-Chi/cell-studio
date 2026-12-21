/**
 * Single authority for version declarations and CHANGELOG heading rules.
 * Imported by scripts/verify-guards.mjs and scripts/release.mjs.
 * Keep the regexes here only; do not duplicate them elsewhere.
 * (.github/workflows/deploy.yml carries its own CI-side copy of the heading rule.)
 */
import fs from 'node:fs';
import path from 'node:path';

export const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;
/** Strict release heading: `## [vX.Y.Z] - YYYY-MM-DD` (`vX.Y.0` is mandatory, patches optional). */
export const CHANGELOG_HEADING_RE = /^##[ \t]+\[v(\d+\.\d+\.\d+)\][ \t]+-[ \t]+\d{4}-\d{2}-\d{2}[ \t]*$/;
const CHANGELOG_ANY_RELEASE_HEADING_RE = /^##[ \t]+\[v/;

/**
 * Declaration sites that must equal package.json "version".
 * `required` entries are checked by the daily guard; `releaseOnly` ones only at release time.
 */
export const VERSION_SITES = [
  { file: 'vite.config.ts', label: '__APP_VERSION__', re: /__APP_VERSION__:\s*JSON\.stringify\('([^']+)'\)/, releaseOnly: false },
  { file: 'src/hooks/appVersionController.ts', label: 'FALLBACK_APP_VERSION', re: /FALLBACK_APP_VERSION\s*=\s*'([^']+)'/, releaseOnly: false },
  { file: 'tests/hooks/appVersionController.test.ts', label: 'appVersionController test', re: /expect\(FALLBACK_APP_VERSION\)\.toBe\('([^']+)'\)/, releaseOnly: false },
  { file: 'CITATION.cff', label: 'CITATION.cff version', re: /^version:\s*["']?([^"'\r\n]+)["']?/m, releaseOnly: false },
  { file: 'PROJECT_STATE.md', label: 'PROJECT_STATE current version', re: /\*\*[^*\n]*\*\*[:\uFF1A]\s*`v(\d+\.\d+\.\d+)`/, releaseOnly: true, lineHint: /\u76EE\u524D\u7248\u672C|Current/ },
];

export function parseSemver(version) {
  const m = SEMVER_RE.exec(version ?? '');
  return m ? { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) } : null;
}

export function readText(root, rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');
}

export function readPackageVersion(root) {
  return JSON.parse(readText(root, 'package.json')).version;
}

/**
 * @param {string} root
 * @param {{ releaseMode?: boolean }} [options]
 * @returns {{ version: string | null, errors: string[] }}
 */
export function checkVersionDeclarations(root, options = {}) {
  const errors = [];
  const version = readPackageVersion(root);
  if (!parseSemver(version)) {
    errors.push(`package.json: version "${version}" is not MAJOR.MINOR.PATCH`);
    return { version: null, errors };
  }
  for (const site of VERSION_SITES) {
    if (site.releaseOnly && !options.releaseMode) continue;
    let text;
    try {
      text = readText(root, site.file);
    } catch {
      errors.push(`${site.file}: file not found`);
      continue;
    }
    let source = text;
    if (site.lineHint) {
      source = text.split('\n').find((line) => site.lineHint.test(line) && site.re.test(line)) ?? '';
    }
    const m = site.re.exec(source);
    if (!m) {
      errors.push(`${site.file}: ${site.label} not found`);
    } else if (m[1] !== version) {
      errors.push(`${site.file}: ${site.label} is ${m[1]} but package.json is ${version}`);
    }
  }
  return { version, errors };
}

/**
 * Validates CHANGELOG release headings; for `vX.Y.0` (or when requireSectionFor is set)
 * the matching non-empty section must exist.
 * @returns {string[]} errors
 */
export function checkChangelog(root, requireSectionFor) {
  const errors = [];
  const lines = readText(root, 'CHANGELOG.md').split('\n');
  lines.forEach((line, idx) => {
    if (CHANGELOG_ANY_RELEASE_HEADING_RE.test(line) && !CHANGELOG_HEADING_RE.test(line)) {
      errors.push(`CHANGELOG.md:${idx + 1}: heading must match "## [vX.Y.Z] - YYYY-MM-DD" (${line.trim()})`);
    }
  });
  if (requireSectionFor) {
    const start = lines.findIndex((line) => {
      const m = CHANGELOG_HEADING_RE.exec(line);
      return m !== null && m[1] === requireSectionFor;
    });
    if (start === -1) {
      errors.push(`CHANGELOG.md: missing section "## [v${requireSectionFor}] - YYYY-MM-DD"`);
    } else {
      const rest = lines.slice(start + 1);
      const next = rest.findIndex((line) => /^##[ \t]+/.test(line));
      const body = (next === -1 ? rest : rest.slice(0, next)).join('\n').trim();
      if (body.length === 0) errors.push(`CHANGELOG.md: section v${requireSectionFor} is empty`);
    }
  }
  return errors;
}

/** Minor/Major releases (`vX.Y.0`) require a CHANGELOG section. */
export function requiresChangelogSection(version) {
  const v = parseSemver(version);
  return v !== null && v.patch === 0;
}
