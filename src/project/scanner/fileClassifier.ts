/**
 * Pure filename blacklisting, VASP role classification, KPOINTS header sniffing,
 * and calculation bundle assembly rules.
 *
 * Architecture invariant: zero React, Three.js, DOM, IndexedDB, Node.js, or WASM dependencies.
 */
import type {
  CalculationBundle,
  CalculationRoleFlags,
  ProjectFileCategory,
  ProjectFileEntry,
  TextPreviewMode,
  VaspFileRole,
} from '../types';

const IGNORED_DIR_SEGMENTS = new Set(['__macosx', '.git', 'node_modules']);

const IGNORED_NOISE_FILES = new Set(['.ds_store', 'thumbs.db']);

const IGNORED_LARGE_EXACT_FILES = new Set([
  'wavecar',
  'chg',
  'chgcar',
  'locpot',
  'elfcar',
  'proout',
  'tmpcar',
  'xdatcar',
  'report',
]);

const ELECTRONIC_EXACT_FILES = new Set(['doscar', 'eigenval', 'procar', 'vasprun.xml']);
const ENERGY_EXACT_FILES = new Set(['outcar', 'oszicar']);
const CONFIG_EXACT_FILES = new Set(['incar', 'kpoints', 'potcar']);

const SCRIPT_EXTENSIONS = new Set([
  '.slurm',
  '.pbs',
  '.sh',
  '.bash',
  '.zsh',
  '.py',
  '.sub',
  '.job',
  '.sbatch',
  '.lsf',
  '.awk',
  '.pl',
]);

const DOCUMENT_EXTENSIONS = new Set(['.txt', '.md', '.markdown', '.rst']);
const DOCUMENT_EXACT_NAMES = new Set(['readme', 'license', 'notes', 'changelog']);

const DATA_EXTENSIONS = new Set([
  '.json',
  '.yaml',
  '.yml',
  '.toml',
  '.ini',
  '.cfg',
  '.conf',
  '.csv',
  '.tsv',
  '.dat',
  '.xml',
]);

const LOG_EXTENSIONS = new Set(['.log', '.out', '.err']);
const LOG_EXACT_NAMES = new Set(['stdout', 'stderr', 'vasp.out']);

export interface ProjectFileMetadataClassification {
  readonly role: VaspFileRole;
  readonly fileCategory: ProjectFileCategory;
  readonly isTextViewable: boolean;
  readonly preferredPreviewMode?: TextPreviewMode;
}

export const NATURAL_COLLATOR = new Intl.Collator('en', {
  numeric: true,
  sensitivity: 'base',
});

/**
 * Returns `true` if a directory path segment is on the noise/VCS blacklist
 * (`__MACOSX`, `.git`, `node_modules`).
 */
export function isBlacklistedDirSegment(segment: string): boolean {
  return IGNORED_DIR_SEGMENTS.has(segment.trim().toLowerCase());
}

/**
 * Returns `true` if a filename matches the VASP large binary/trajectory blacklist
 * (`WAVECAR`, `CHG`, `CHGCAR`, `AECCAR*`, `LOCPOT`, `ELFCAR`, `PROOUT`, `TMPCAR`,
 * `PARCHG*`, `XDATCAR`, `REPORT`).
 */
export function isIgnoredLargeVaspFile(fileName: string): boolean {
  const lower = fileName.trim().toLowerCase();
  if (IGNORED_LARGE_EXACT_FILES.has(lower)) return true;
  if (lower.startsWith('aeccar')) return true;
  if (lower.startsWith('parchg')) return true;
  return false;
}

/**
 * Returns `true` ONLY when the normalized base filename is exactly `wavecar`
 * (case-insensitive). Kept independent of `IGNORED_LARGE_EXACT_FILES` so scanners
 * can isolate `WAVECAR` onto `CalculationBundle.wavecarFile` while keeping it out
 * of text-viewable file arrays and raw directory trees.
 */
export function isWavecarFile(fileName: string): boolean {
  return extractFileBaseName(fileName) === 'wavecar';
}

/**
 * Returns `true` if a filename is OS metadata noise (`.DS_Store`, `Thumbs.db`).
 */
export function isIgnoredNoiseFile(fileName: string): boolean {
  return IGNORED_NOISE_FILES.has(fileName.trim().toLowerCase());
}

function extractFileBaseName(fileName: string): string {
  const normalized = fileName.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return (idx >= 0 ? normalized.slice(idx + 1) : normalized).trim().toLowerCase();
}

function extractFileExtension(lowerBaseName: string): string {
  const dotIdx = lowerBaseName.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === lowerBaseName.length - 1) return '';
  return lowerBaseName.slice(dotIdx);
}

function isPrefixedVaspName(lowerBaseName: string, stem: string): boolean {
  return (
    lowerBaseName === stem ||
    lowerBaseName.startsWith(`${stem}_`) ||
    lowerBaseName.startsWith(`${stem}.`) ||
    lowerBaseName.startsWith(`${stem}-`)
  );
}

export function isContcarName(fileName: string): boolean {
  const lower = extractFileBaseName(fileName);
  return (
    lower === 'contcar' ||
    lower.startsWith('contcar_') ||
    lower.startsWith('contcar.') ||
    lower.startsWith('contcar-') ||
    lower.endsWith('_contcar') ||
    lower.endsWith('-contcar') ||
    lower.endsWith('.contcar')
  );
}

export function isPoscarName(fileName: string): boolean {
  const lower = extractFileBaseName(fileName);
  return (
    lower === 'poscar' ||
    lower.startsWith('poscar_') ||
    lower.startsWith('poscar.') ||
    lower.startsWith('poscar-') ||
    lower.endsWith('_poscar') ||
    lower.endsWith('-poscar') ||
    lower.endsWith('.poscar')
  );
}

function isOtherStructureName(fileName: string): boolean {
  const lower = extractFileBaseName(fileName);
  return (
    lower.endsWith('.vasp') ||
    lower.endsWith('.cif') ||
    lower.endsWith('.xyz') ||
    lower.endsWith('.extxyz')
  );
}

/**
 * Classify a non-blacklisted file into its VASP / crystal role.
 */
export function classifyVaspFileRole(fileName: string): VaspFileRole {
  const trimmed = fileName.trim();
  const lower = extractFileBaseName(trimmed);
  if (isContcarName(trimmed) || isPoscarName(trimmed) || isOtherStructureName(trimmed)) {
    return 'structure';
  }
  if (ELECTRONIC_EXACT_FILES.has(lower)) {
    return 'electronic';
  }
  if (ENERGY_EXACT_FILES.has(lower)) {
    return 'energy';
  }
  if (CONFIG_EXACT_FILES.has(lower)) {
    return 'config';
  }
  return 'other';
}

/**
 * Pure scientific/VASP file metadata classifier returning role, fine-grained category,
 * read-only text preview eligibility, and recommended preview mode (`'tail'` for
 * `OUTCAR` and `OSZICAR`).
 */
export function classifyProjectFileMetadata(
  fileName: string,
): ProjectFileMetadataClassification {
  const trimmed = fileName.trim();
  const lower = extractFileBaseName(trimmed);
  const role = classifyVaspFileRole(trimmed);

  if (role === 'structure') {
    return {
      role,
      fileCategory: 'structure',
      isTextViewable: true,
      preferredPreviewMode: 'full',
    };
  }

  if (role === 'electronic') {
    return {
      role,
      fileCategory: 'electronic',
      isTextViewable: true,
      preferredPreviewMode: 'full',
    };
  }

  if (
    role === 'energy' ||
    isPrefixedVaspName(lower, 'outcar') ||
    isPrefixedVaspName(lower, 'oszicar')
  ) {
    return {
      role,
      fileCategory: 'energy',
      isTextViewable: true,
      preferredPreviewMode: 'tail',
    };
  }

  if (
    role === 'config' ||
    isPrefixedVaspName(lower, 'incar') ||
    isPrefixedVaspName(lower, 'kpoints') ||
    isPrefixedVaspName(lower, 'potcar')
  ) {
    return {
      role,
      fileCategory: 'config',
      isTextViewable: true,
      preferredPreviewMode: 'full',
    };
  }

  const ext = extractFileExtension(lower);

  if (SCRIPT_EXTENSIONS.has(ext)) {
    return {
      role,
      fileCategory: 'script',
      isTextViewable: true,
      preferredPreviewMode: 'full',
    };
  }

  if (DOCUMENT_EXACT_NAMES.has(lower) || DOCUMENT_EXTENSIONS.has(ext)) {
    return {
      role,
      fileCategory: 'document',
      isTextViewable: true,
      preferredPreviewMode: 'full',
    };
  }

  if (DATA_EXTENSIONS.has(ext)) {
    return {
      role,
      fileCategory: 'data',
      isTextViewable: true,
      preferredPreviewMode: 'full',
    };
  }

  if (LOG_EXACT_NAMES.has(lower) || LOG_EXTENSIONS.has(ext)) {
    return {
      role,
      fileCategory: 'log',
      isTextViewable: true,
      preferredPreviewMode: 'full',
    };
  }

  return {
    role,
    fileCategory: 'other',
    isTextViewable: false,
  };
}

export function classifyProjectFileCategory(fileName: string): ProjectFileCategory {
  return classifyProjectFileMetadata(fileName).fileCategory;
}

export function isTextViewableFileName(fileName: string): boolean {
  return classifyProjectFileMetadata(fileName).isTextViewable;
}

export function getPreferredTextPreviewMode(
  fileName: string,
): TextPreviewMode | undefined {
  return classifyProjectFileMetadata(fileName).preferredPreviewMode;
}

function getStructurePriority(fileName: string): number {
  const lower = fileName.toLowerCase();
  if (lower === 'contcar') return 0;
  if (isContcarName(fileName)) return 1;
  if (lower === 'poscar') return 2;
  if (isPoscarName(fileName)) return 3;
  if (lower.endsWith('.vasp')) return 4;
  if (lower.endsWith('.cif')) return 5;
  if (lower.endsWith('.xyz') || lower.endsWith('.extxyz')) return 6;
  return 7;
}

export function stripZipExtension(name: string): string {
  const cleaned = name.trim().replace(/\.zip$/i, '').trim();
  return cleaned || 'Project';
}

/**
 * Returns `true` ONLY when a file's byte size is known and equals 0.
 * Files from fast directory-handle scans (`sizeKnown === false`) are NOT treated as empty.
 */
export function isKnownEmptyFile(
  file: Pick<ProjectFileEntry, 'size' | 'sizeKnown'>,
): boolean {
  return file.sizeKnown !== false && file.size <= 0;
}

/**
 * Returns `true` when a file either has a positive known size or has not yet been
 * probed (`sizeKnown === false`).
 */
export function isPotentiallyNonEmptyFile(
  file: Pick<ProjectFileEntry, 'size' | 'sizeKnown'>,
): boolean {
  return file.sizeKnown === false || file.size > 0;
}

/**
 * Inspect the first 3 lines of a VASP `KPOINTS` file header to detect Line-mode syntax.
 */
export function detectKpointsLineModeHeader(text: string): boolean {
  const cleaned = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const lines = cleaned.split(/\r?\n/);
  if (lines.length < 3) return false;
  const modeLine = lines[2]!.trim();
  return modeLine.length > 0 && (modeLine[0] === 'l' || modeLine[0] === 'L');
}

export function isCalculationDir(files: readonly ProjectFileEntry[]): boolean {
  return files.some(
    (f) => f.role === 'structure' || f.role === 'electronic' || f.role === 'energy',
  );
}

export function buildCalculationBundle(
  files: readonly ProjectFileEntry[],
  wavecarFile?: ProjectFileEntry | null,
): CalculationBundle {
  const sortedFiles = [...files].sort((a, b) => NATURAL_COLLATOR.compare(a.name, b.name));

  const structureFiles = sortedFiles
    .filter((f) => f.role === 'structure')
    .sort((a, b) => {
      const rankDiff = getStructurePriority(a.name) - getStructurePriority(b.name);
      if (rankDiff !== 0) return rankDiff;
      return NATURAL_COLLATOR.compare(a.name, b.name);
    });

  const nonEmptyStructures = structureFiles.filter((f) => isPotentiallyNonEmptyFile(f));
  const contcarFiles = structureFiles.filter((f) => isContcarName(f.name));
  const nonEmptyContcars = contcarFiles.filter((f) => isPotentiallyNonEmptyFile(f));
  const nonEmptyPoscars = structureFiles.filter(
    (f) => isPoscarName(f.name) && isPotentiallyNonEmptyFile(f),
  );
  const nonEmptyOthers = structureFiles.filter(
    (f) =>
      !isContcarName(f.name) &&
      !isPoscarName(f.name) &&
      isPotentiallyNonEmptyFile(f),
  );

  const primary = nonEmptyStructures[0] ?? null;
  const emptyContcarFallback =
    contcarFiles.length > 0 &&
    nonEmptyContcars.length === 0 &&
    primary !== null;

  const normalizedWavecar = wavecarFile ?? null;
  const hasWavecar =
    normalizedWavecar !== null && isPotentiallyNonEmptyFile(normalizedWavecar);

  const lowerNames = new Set(sortedFiles.map((f) => f.name.toLowerCase()));
  const roleFlags: CalculationRoleFlags = {
    hasContcar: nonEmptyContcars.length > 0,
    hasPoscar: nonEmptyPoscars.length > 0,
    hasOtherStructure: nonEmptyOthers.length > 0,
    hasDos: lowerNames.has('doscar'),
    hasBand: lowerNames.has('eigenval') || lowerNames.has('procar'),
    hasEnergy: sortedFiles.some((f) => f.role === 'energy'),
    hasConfig: sortedFiles.some((f) => f.role === 'config'),
    hasWavecar,
  };

  return {
    primaryStructurePath: primary ? primary.relativePath : null,
    structureFiles,
    emptyContcarFallback,
    roleFlags,
    files: sortedFiles,
    wavecarFile: normalizedWavecar,
  };
}
