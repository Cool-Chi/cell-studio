import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkChangelog,
  checkVersionDeclarations,
  extractChangelogSection,
  hasUnreleasedSection,
  requiresChangelogSection,
} from '../../scripts/lib/versionRules.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEPLOY_YML_PATH = path.join(REPO_ROOT, '.github', 'workflows', 'deploy.yml');

const tempDirs = [];

function createTempRepo(version, projectStateContent, changelogContent) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-version-rules-'));
  tempDirs.push(dir);
  const write = (rel, content) => {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  };
  write('package.json', JSON.stringify({ name: 'cell-studio', version }, null, 2));
  write('vite.config.ts', `export default { define: { __APP_VERSION__: JSON.stringify('${version}') } };\n`);
  write('src/hooks/appVersionController.ts', `export const FALLBACK_APP_VERSION = '${version}';\n`);
  write('CITATION.cff', `version: "${version}"\n`);
  if (projectStateContent !== undefined) {
    write('PROJECT_STATE.md', projectStateContent);
  }
  if (changelogContent !== undefined) {
    write('CHANGELOG.md', changelogContent);
  }
  return dir;
}

function extractDeployYmlChangelogScript() {
  const yml = fs.readFileSync(DEPLOY_YML_PATH, 'utf8').replace(/\r\n/g, '\n');
  const stepIdx = yml.indexOf('Extract release notes from CHANGELOG.md');
  expect(stepIdx).toBeGreaterThan(-1);
  const afterStep = yml.slice(stepIdx);
  const m = /node <<'EOF'\n([\s\S]*?)\n[ \t]*EOF/.exec(afterStep);
  expect(m).not.toBeNull();
  return m[1].replace(/^ {10}/gm, '');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('versionRules: PROJECT_STATE.md dual-format parsing', () => {
  it('accepts legacy bullet format with full-width or half-width colon', () => {
    const fwDir = createTempRepo(
      '1.3.0',
      '# PROJECT_STATE.md\n\n- **目前版本**\uFF1A`v1.3.0` (note)\n',
    );
    expect(checkVersionDeclarations(fwDir, { releaseMode: true }).errors).toEqual([]);

    const hwDir = createTempRepo(
      '1.3.0',
      '# PROJECT_STATE.md\n\n- **目前版本**: `v1.3.0`\n',
    );
    expect(checkVersionDeclarations(hwDir, { releaseMode: true }).errors).toEqual([]);
  });

  it('accepts new header table format with or without trailing note', () => {
    const tableDir = createTempRepo(
      '1.3.0',
      [
        '# PROJECT_STATE.md',
        '',
        '| 欄 | 值 |',
        '| :-- | :-- |',
        '| **專案名稱** | CellStudio |',
        '| **目前版本** | `v1.3.0` (pending) |',
      ].join('\n'),
    );
    expect(checkVersionDeclarations(tableDir, { releaseMode: true }).errors).toEqual([]);
  });

  it('scans only the first 20 lines and takes the first match', () => {
    const line20 = `${'\n'.repeat(19)}| **目前版本** | \`v1.3.0\` |\n`;
    const okDir = createTempRepo('1.3.0', line20);
    expect(checkVersionDeclarations(okDir, { releaseMode: true }).errors).toEqual([]);

    const line21 = `${'\n'.repeat(20)}| **目前版本** | \`v1.3.0\` |\n`;
    const failDir = createTempRepo('1.3.0', line21);
    expect(checkVersionDeclarations(failDir, { releaseMode: true }).errors).toEqual([
      'PROJECT_STATE.md: PROJECT_STATE current version not found',
    ]);

    const twoMatches = [
      '# PROJECT_STATE.md',
      '| **目前版本** | `v1.3.0` |',
      '| **目前版本** | `v9.9.9` |',
    ].join('\n');
    const firstMatchDir = createTempRepo('1.3.0', twoMatches);
    expect(checkVersionDeclarations(firstMatchDir, { releaseMode: true }).errors).toEqual([]);
  });

  it('rejects malformed version lines and version mismatches', () => {
    const missingBackticks = createTempRepo('1.3.0', '| **目前版本** | v1.3.0 |\n');
    expect(checkVersionDeclarations(missingBackticks, { releaseMode: true }).errors).toEqual([
      'PROJECT_STATE.md: PROJECT_STATE current version not found',
    ]);

    const missingVPrefix = createTempRepo('1.3.0', '- **目前版本**: `1.3.0`\n');
    expect(checkVersionDeclarations(missingVPrefix, { releaseMode: true }).errors).toEqual([
      'PROJECT_STATE.md: PROJECT_STATE current version not found',
    ]);

    const partialSemver = createTempRepo('1.3.0', '| **目前版本** | `v1.3` |\n');
    expect(checkVersionDeclarations(partialSemver, { releaseMode: true }).errors).toEqual([
      'PROJECT_STATE.md: PROJECT_STATE current version not found',
    ]);

    const mismatchDir = createTempRepo('1.3.0', '| **目前版本** | `v1.2.9` |\n');
    expect(checkVersionDeclarations(mismatchDir, { releaseMode: true }).errors).toEqual([
      'PROJECT_STATE.md: PROJECT_STATE current version is 1.2.9 but package.json is 1.3.0',
    ]);
  });

  it('skips PROJECT_STATE.md when releaseMode is false', () => {
    const dir = createTempRepo('1.3.0', '# empty\n');
    expect(checkVersionDeclarations(dir).errors).toEqual([]);
  });

  it('catches version mismatch in appVersionController.ts or vite.config.ts without requiring version literals in tests', () => {
    const dir = createTempRepo('1.3.0', '| **目前版本** | `v1.3.0` |\n');
    expect(checkVersionDeclarations(dir, { releaseMode: true }).errors).toEqual([]);

    fs.writeFileSync(
      path.join(dir, 'src/hooks/appVersionController.ts'),
      "export const FALLBACK_APP_VERSION = '1.2.9';\n",
      'utf8',
    );
    expect(checkVersionDeclarations(dir).errors).toEqual([
      'src/hooks/appVersionController.ts: FALLBACK_APP_VERSION is 1.2.9 but package.json is 1.3.0',
    ]);

    fs.writeFileSync(
      path.join(dir, 'src/hooks/appVersionController.ts'),
      "export const FALLBACK_APP_VERSION = '1.3.0';\n",
      'utf8',
    );
    fs.writeFileSync(
      path.join(dir, 'vite.config.ts'),
      "export default { define: { __APP_VERSION__: JSON.stringify('1.2.9') } };\n",
      'utf8',
    );
    expect(checkVersionDeclarations(dir).errors).toEqual([
      'vite.config.ts: __APP_VERSION__ is 1.2.9 but package.json is 1.3.0',
    ]);
  });
});

describe('versionRules: CHANGELOG Unreleased and L04 checks', () => {
  it('requires section for vX.Y.0 always, and for patch > 0 only when Unreleased is adopted', () => {
    expect(requiresChangelogSection('1.3.0')).toBe(true);
    expect(requiresChangelogSection('1.3.1')).toBe(false);
    expect(requiresChangelogSection('1.3.1', { hasUnreleased: false })).toBe(false);
    expect(requiresChangelogSection('1.3.1', { hasUnreleased: true })).toBe(true);
    expect(requiresChangelogSection('1.3.1', '# CHANGELOG\n\n## [Unreleased]\n')).toBe(true);
    expect(requiresChangelogSection('1.3.1', '# CHANGELOG\n\n## [v1.3.0] - 2026-12-17\n')).toBe(false);
    expect(requiresChangelogSection('invalid', { hasUnreleased: true })).toBe(false);
    expect(hasUnreleasedSection('## [Unreleased]\n')).toBe(true);
    expect(hasUnreleasedSection('## [v1.3.0] - 2026-12-17\n')).toBe(false);
  });

  it('enforces current patch version section (allowing single-line) when ## [Unreleased] exists', () => {
    const passDir = createTempRepo(
      '1.3.1',
      undefined,
      [
        '# CHANGELOG',
        '',
        '## [Unreleased]',
        '',
        '## [v1.3.1] - 2026-12-20',
        '- Fix edge case in parser.',
        '',
        '## [v1.3.0] - 2026-12-17',
        '- Minor release.',
      ].join('\n'),
    );
    expect(checkChangelog(passDir)).toEqual([]);
    expect(checkChangelog(passDir, '1.3.1')).toEqual([]);

    const missingDir = createTempRepo(
      '1.3.1',
      undefined,
      [
        '# CHANGELOG',
        '',
        '## [Unreleased]',
        '',
        '## [v1.3.0] - 2026-12-17',
        '- Minor release.',
      ].join('\n'),
    );
    expect(checkChangelog(missingDir)).toEqual([
      'CHANGELOG.md: missing section "## [v1.3.1] - YYYY-MM-DD"',
    ]);
  });

  it('preserves backward compatibility when ## [Unreleased] is absent', () => {
    const legacyPatchDir = createTempRepo(
      '1.3.1',
      undefined,
      [
        '# CHANGELOG',
        '',
        '## [v1.3.0] - 2026-12-17',
        '- Minor release.',
      ].join('\n'),
    );
    expect(checkChangelog(legacyPatchDir)).toEqual([]);

    const legacyMinorMissingDir = createTempRepo(
      '1.4.0',
      undefined,
      [
        '# CHANGELOG',
        '',
        '## [v1.3.0] - 2026-12-17',
        '- Minor release.',
      ].join('\n'),
    );
    expect(checkChangelog(legacyMinorMissingDir, '1.4.0')).toEqual([
      'CHANGELOG.md: missing section "## [v1.4.0] - YYYY-MM-DD"',
    ]);
  });

  it('rejects empty section when followed immediately by link-reference definitions', () => {
    const emptyBeforeLinkRef = createTempRepo(
      '1.3.1',
      undefined,
      [
        '# CHANGELOG',
        '',
        '## [Unreleased]',
        '',
        '## [v1.3.1] - 2026-12-20',
        '',
        '[Unreleased]: https://github.com/org/repo/compare/v1.3.1...HEAD',
        '[v1.3.1]: https://github.com/org/repo/releases/tag/v1.3.1',
      ].join('\n'),
    );
    expect(checkChangelog(emptyBeforeLinkRef)).toEqual([
      'CHANGELOG.md: section v1.3.1 is empty',
    ]);
  });
});

describe('versionRules: CHANGELOG section extraction and deploy.yml fixture', () => {
  it('truncates cleanly at next H2 heading and at bottom link-reference definitions', () => {
    const changelog = [
      '# CHANGELOG',
      '',
      '## [Unreleased]',
      '',
      '## [v1.3.0] - 2026-12-20',
      '',
      '- Added feature with [inline link](https://example.com/docs).',
      '- Bullet item.',
      '',
      '## [v1.2.0] - 2026-12-14',
      '',
      '- Previous release summary.',
      '',
      '[Unreleased]: https://github.com/org/repo/compare/v1.3.0...HEAD',
      '[v1.3.0]: https://github.com/org/repo/compare/v1.2.0...v1.3.0',
      '[v1.2.0]: https://github.com/org/repo/releases/tag/v1.2.0',
    ].join('\r\n');

    expect(extractChangelogSection(changelog, '1.3.0')).toBe(
      '- Added feature with [inline link](https://example.com/docs).\n- Bullet item.',
    );
    expect(extractChangelogSection(changelog, '1.2.0')).toBe('- Previous release summary.');
    expect(extractChangelogSection(changelog, '9.9.9')).toBeNull();
  });

  it('deploy.yml extraction script stops at next H2 and at bottom link-reference lines', () => {
    const script = extractDeployYmlChangelogScript();

    const runFixture = (tag, changelog) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-deploy-fixture-'));
      tempDirs.push(dir);
      fs.writeFileSync(path.join(dir, 'CHANGELOG.md'), changelog, 'utf8');
      const outputFile = path.join(dir, 'github-output.txt');
      fs.writeFileSync(outputFile, '', 'utf8');
      const res = spawnSync(process.execPath, ['-e', script], {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, TAG: tag, GITHUB_OUTPUT: outputFile },
      });
      const notesPath = path.join(dir, 'release-notes.md');
      return {
        status: res.status,
        stderr: res.stderr,
        output: fs.readFileSync(outputFile, 'utf8'),
        notes: fs.existsSync(notesPath) ? fs.readFileSync(notesPath, 'utf8') : null,
      };
    };

    const withNextH2 = runFixture(
      'v1.3.0',
      [
        '# CHANGELOG',
        '',
        '## [Unreleased]',
        '',
        '## [v1.3.0] - 2026-12-20',
        '',
        '- Feature A with [ref](https://example.com).',
        '',
        '## [v1.2.0] - 2026-12-14',
        '- Older release.',
      ].join('\n'),
    );
    expect(withNextH2.status).toBe(0);
    expect(withNextH2.output).toContain('should_release=true');
    expect(withNextH2.notes).toBe('- Feature A with [ref](https://example.com).\n');

    const withBottomLinks = runFixture(
      'v1.3.0',
      [
        '# CHANGELOG',
        '',
        '## [Unreleased]',
        '',
        '## [v1.3.0] - 2026-12-20',
        '',
        '- Final release notes.',
        '',
        '[Unreleased]: https://github.com/org/repo/compare/v1.3.0...HEAD',
        '[v1.3.0]: https://github.com/org/repo/releases/tag/v1.3.0',
      ].join('\n'),
    );
    expect(withBottomLinks.status).toBe(0);
    expect(withBottomLinks.output).toContain('should_release=true');
    expect(withBottomLinks.notes).toBe('- Final release notes.\n');

    const emptyBeforeLinks = runFixture(
      'v1.3.0',
      [
        '# CHANGELOG',
        '',
        '## [v1.3.0] - 2026-12-20',
        '',
        '[v1.3.0]: https://github.com/org/repo/releases/tag/v1.3.0',
      ].join('\n'),
    );
    expect(emptyBeforeLinks.status).toBe(1);
    expect(emptyBeforeLinks.notes).toBeNull();

    const patchWithNotes = runFixture(
      'v1.3.1',
      ['# CHANGELOG', '', '## [v1.3.1] - 2026-12-29', '', '- Patch release notes.'].join('\n'),
    );
    expect(patchWithNotes.status).toBe(0);
    expect(patchWithNotes.output).toContain('should_release=true');
    expect(patchWithNotes.notes).toBe('- Patch release notes.\n');

    const patchMissingSection = runFixture('v1.3.1', '# CHANGELOG\n');
    expect(patchMissingSection.status).toBe(1);
    expect(patchMissingSection.notes).toBeNull();

    const prereleaseTag = runFixture('v1.3.1-rc.1', '# CHANGELOG\n');
    expect(prereleaseTag.status).toBe(0);
    expect(prereleaseTag.output).toContain('should_release=false');
    expect(prereleaseTag.notes).toBeNull();
  });
});
