/**
 * Single authority for version declarations and CHANGELOG heading rules.
 * Imported by scripts/verify-guards.mjs (and optional local release helpers).
 * Keep the regexes here only; do not duplicate them elsewhere.
 * (.github/workflows/deploy.yml carries its own CI-side copy of the heading rule.)
 */
import fs from 'node:fs';
import path from 'node:path';

export const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;
/** Strict release heading: `## [vX.Y.Z] - YYYY-MM-DD`. */
export const CHANGELOG_HEADING_RE = /^##[ \t]+\[v(\d+\.\d+\.\d+)\][ \t]+-[ \t]+\d{4}-\d{2}-\d{2}[ \t]*$/;
const CHANGELOG_ANY_RELEASE_HEADING_RE = /^##[ \t]+\[v/;
/** Unreleased section heading indicating adoption of the L04 CHANGELOG template. */
export const CHANGELOG_UNRELEASED_RE = /^##[ \t]+\[Unreleased\][ \t]*$/m;
/** Section boundary: next H2 heading or bottom Markdown link-reference definition line. */
export const CHANGELOG_SECTION_END_RE = /^(?:##[ \t]+|\[[^\]]+\]:\s+https?:\/\/)/;
/** Dual-format PROJECT_STATE.md version line (legacy bullet or header table, first 20 lines). */
export const PROJECT_STATE_VERSION_RE = /(?:\*\*目前版本\*\*[:\uFF1A]|\| \*\*目前版本\*\* \|)\s*`v(\d+\.\d+\.\d+)`/;
const PROJECT_STATE_LINE_HINT_RE = /\*\*目前版本\*\*[:\uFF1A]|\| \*\*目前版本\*\* \|/;
const PROJECT_STATE_MAX_LINES = 20;

/**
 * Declaration sites that must equal package.json "version".
 * `required` entries are checked by the daily guard; `releaseOnly` ones only at release time.
 */
export const VERSION_SITES = [
  { file: 'vite.config.ts', label: '__APP_VERSION__', re: /__APP_VERSION__:\s*JSON\.stringify\('([^']+)'\)/, releaseOnly: false },
  { file: 'src/hooks/appVersionController.ts', label: 'FALLBACK_APP_VERSION', re: /FALLBACK_APP_VERSION\s*=\s*'([^']+)'/, releaseOnly: false },
  { file: 'tests/hooks/appVersionController.test.ts', label: 'appVersionController test', re: /expect\(FALLBACK_APP_VERSION\)\.toBe\('([^']+)'\)/, releaseOnly: false },
  { file: 'CITATION.cff', label: 'CITATION.cff version', re: /^version:\s*["']?([^"'\r\n]+)["']?/m, releaseOnly: false },
  {
    file: 'PROJECT_STATE.md',
    label: 'PROJECT_STATE current version',
    re: PROJECT_STATE_VERSION_RE,
    releaseOnly: true,
    lineHint: PROJECT_STATE_LINE_HINT_RE,
    maxLines: PROJECT_STATE_MAX_LINES,
  },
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
    if (site.lineHint || site.maxLines) {
      const lines = text.split('\n');
      const scoped = site.maxLines ? lines.slice(0, site.maxLines) : lines;
      source = scoped.find((line) => (!site.lineHint || site.lineHint.test(line)) && site.re.test(line)) ?? '';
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

/** Returns true when CHANGELOG text contains a `## [Unreleased]` heading (L04 adopted). */
export function hasUnreleasedSection(changelogText) {
  return CHANGELOG_UNRELEASED_RE.test((changelogText ?? '').replace(/\r\n/g, '\n'));
}

/**
 * Extracts the trimmed body of `## [v<version>] - YYYY-MM-DD` from CHANGELOG text,
 * stopping at the next `^##[ \t]+` heading or bottom link-reference definition line
 * `^\[[^\]]+\]:\s+https?://`.
 * Returns `null` if the heading is not found, or the trimmed section body (which may be `""`).
 *
 * @param {string} changelogText
 * @param {string} version
 * @returns {string | null}
 */
export function extractChangelogSection(changelogText, version) {
  const lines = (changelogText ?? '').replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((line) => {
    const m = CHANGELOG_HEADING_RE.exec(line);
    return m !== null && m[1] === version;
  });
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => CHANGELOG_SECTION_END_RE.test(line));
  return (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
}

/**
 * Validates CHANGELOG release headings; checks only the target/current version section.
 * When `CHANGELOG.md` contains `## [Unreleased]` (L04 adopted), all `vX.Y.Z` versions
 * (including patch > 0, where single-line summaries are allowed) must have a non-empty section.
 * When `## [Unreleased]` is absent, preserves backward compatibility (checks only when
 * `requireSectionFor` is explicitly provided).
 * @returns {string[]} errors
 */
export function checkChangelog(root, requireSectionFor) {
  const errors = [];
  const text = readText(root, 'CHANGELOG.md');
  const lines = text.split('\n');
  lines.forEach((line, idx) => {
    if (CHANGELOG_ANY_RELEASE_HEADING_RE.test(line) && !CHANGELOG_HEADING_RE.test(line)) {
      errors.push(`CHANGELOG.md:${idx + 1}: heading must match "## [vX.Y.Z] - YYYY-MM-DD" (${line.trim()})`);
    }
  });
  let targetVersion = requireSectionFor;
  if (!targetVersion && hasUnreleasedSection(text)) {
    try {
      const pkgVersion = readPackageVersion(root);
      if (parseSemver(pkgVersion)) targetVersion = pkgVersion;
    } catch {
      // No package.json in root; skip implicit current-version check
    }
  }
  if (targetVersion) {
    const body = extractChangelogSection(text, targetVersion);
    if (body === null) {
      errors.push(`CHANGELOG.md: missing section "## [v${targetVersion}] - YYYY-MM-DD"`);
    } else if (body.length === 0) {
      errors.push(`CHANGELOG.md: section v${targetVersion} is empty`);
    }
  }
  return errors;
}

/**
 * Minor/Major releases (`vX.Y.0`) always require a CHANGELOG section.
 * When `CHANGELOG.md` contains `## [Unreleased]` (L04 adopted), all valid `vX.Y.Z`
 * versions (including patch > 0) require a section.
 *
 * @param {string} version
 * @param {string | { hasUnreleased?: boolean }} [changelogOrOptions]
 * @returns {boolean}
 */
export function requiresChangelogSection(version, changelogOrOptions) {
  const v = parseSemver(version);
  if (v === null) return false;
  if (v.patch === 0) return true;
  if (typeof changelogOrOptions === 'string') {
    return hasUnreleasedSection(changelogOrOptions);
  }
  if (changelogOrOptions && typeof changelogOrOptions === 'object') {
    return Boolean(changelogOrOptions.hasUnreleased);
  }
  return false;
}
