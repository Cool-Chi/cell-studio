/**
 * Pure filename blacklisting, VASP role classification, KPOINTS header sniffing,
 * and calculation bundle assembly rules.
 *
 * Architecture invariant: zero React, Three.js, DOM, IndexedDB, Node.js, or WASM dependencies.
 */
import type {
  CalculationBundle,
  CalculationRoleFlags,
  ProjectFileEntry,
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
  'tmpcar',
  'xdatcar',
  'report',
]);

const ELECTRONIC_EXACT_FILES = new Set(['doscar', 'eigenval', 'procar', 'vasprun.xml']);
const ENERGY_EXACT_FILES = new Set(['outcar', 'oszicar']);
const CONFIG_EXACT_FILES = new Set(['incar', 'kpoints', 'potcar']);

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
 * (`WAVECAR`, `CHG`, `CHGCAR`, `AECCAR*`, `LOCPOT`, `ELFCAR`, `TMPCAR`, `PARCHG*`,
 * `XDATCAR`, `REPORT`).
 */
export function isIgnoredLargeVaspFile(fileName: string): boolean {
  const lower = fileName.trim().toLowerCase();
  if (IGNORED_LARGE_EXACT_FILES.has(lower)) return true;
  if (lower.startsWith('aeccar')) return true;
  if (lower.startsWith('parchg')) return true;
  return false;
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
  const lower = fileName.toLowerCase();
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
  const lower = trimmed.toLowerCase();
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

export function buildCalculationBundle(files: readonly ProjectFileEntry[]): CalculationBundle {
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

  const lowerNames = new Set(sortedFiles.map((f) => f.name.toLowerCase()));
  const roleFlags: CalculationRoleFlags = {
    hasContcar: nonEmptyContcars.length > 0,
    hasPoscar: nonEmptyPoscars.length > 0,
    hasOtherStructure: nonEmptyOthers.length > 0,
    hasDos: lowerNames.has('doscar'),
    hasBand: lowerNames.has('eigenval') || lowerNames.has('procar'),
    hasEnergy: sortedFiles.some((f) => f.role === 'energy'),
    hasConfig: sortedFiles.some((f) => f.role === 'config'),
  };

  return {
    primaryStructurePath: primary ? primary.relativePath : null,
    structureFiles,
    emptyContcarFallback,
    roleFlags,
    files: sortedFiles,
  };
}
