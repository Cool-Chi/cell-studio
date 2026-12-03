/**
 * Automatic format detector for POSCAR/CONTCAR, CIF, XYZ/Extended XYZ, and CellStudio project archives.
 */
import type { ImportFormat } from './types';

const FLOAT_RE = '[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eEdD][+-]?\\d+)?';
const XYZ_ATOM_LINE_RE = new RegExp(
  `^(?:[A-Za-z]{1,2}(?:\\d{0,2}[+-]?)?|\\d{1,3})\\s+${FLOAT_RE}\\s+${FLOAT_RE}\\s+${FLOAT_RE}(?:\\s|$)`,
);

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function isLikelyProjectJson(trimmed: string): boolean {
  return trimmed.startsWith('{') && trimmed.includes('"schemaVersion"');
}

function isLikelyCifContent(normalized: string): boolean {
  const lines = normalized.split('\n');
  let hasCellLengthA = false;
  let hasAtomSite = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      continue;
    }
    if (/^data_\S*/i.test(trimmed)) {
      return true;
    }
    const lower = trimmed.toLowerCase();
    if (lower.includes('_cell_length_a')) {
      hasCellLengthA = true;
    }
    if (lower.includes('_atom_site_')) {
      hasAtomSite = true;
    }
    if (hasCellLengthA && hasAtomSite) {
      return true;
    }
  }
  return false;
}

function isLikelyXyzContent(normalized: string): boolean {
  const lines = normalized.split('\n');
  if (lines.length < 3) {
    return false;
  }
  const firstLine = (lines[0] ?? '').trim();
  if (!/^[1-9]\d*$/.test(firstLine)) {
    return false;
  }
  const thirdLine = (lines[2] ?? '').trim();
  if (thirdLine.length === 0) {
    return false;
  }
  // Distinguish from a POSCAR whose comment line happens to be an integer:
  // POSCAR line 3 is always a 3-component numeric lattice vector, whereas XYZ line 3
  // begins with a 1-2 letter element symbol (not a floating-point number).
  const firstToken = thirdLine.split(/\s+/, 1)[0] ?? '';
  if (!/^[A-Za-z]{1,2}(?:\d{0,2}[+-]?)?$/.test(firstToken)) {
    return false;
  }
  return XYZ_ATOM_LINE_RE.test(thirdLine);
}

/**
 * Detect the format of an imported file or pasted text using filename hints
 * cross-checked with content sniffing. Falls back to `'poscar'`.
 */
export function detectImportFormat(content: string, filename?: string): ImportFormat {
  const withoutBom = stripBom(content);
  const normalized = withoutBom.replace(/\r\n?/g, '\n');
  const trimmed = normalized.trimStart();

  if (filename) {
    const lowerName = filename.trim().toLowerCase();
    if (lowerName.endsWith('.cellstudio.json') || lowerName.endsWith('.json')) {
      if (isLikelyProjectJson(trimmed)) {
        return 'project';
      }
    }
    if (lowerName.endsWith('.cif')) {
      return 'cif';
    }
    if (lowerName.endsWith('.xyz') || lowerName.endsWith('.extxyz')) {
      return 'xyz';
    }
  }

  if (isLikelyProjectJson(trimmed) && trimmed.includes('"CellStudio"')) {
    return 'project';
  }

  if (isLikelyCifContent(normalized)) {
    return 'cif';
  }

  if (isLikelyXyzContent(normalized)) {
    return 'xyz';
  }

  return 'poscar';
}
