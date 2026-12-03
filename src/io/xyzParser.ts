/**
 * Pure TypeScript XYZ and Extended XYZ parser.
 *
 * Supports:
 * - Extended XYZ `Lattice="ax ay az bx by bz cx cy cz"` periodic row-vector cells.
 * - Non-periodic molecular XYZ with automatic centered bounding box + vacuum padding.
 * - Multi-frame XYZ trajectories (loads first frame and emits `XYZ_MULTIFRAME_FIRST_ONLY`).
 */
import {
  cartToFrac,
  det3,
  getElementByZ,
  normalizeElementSymbol,
} from '../core';
import type { AtomSite, Mat3, StructureState, Vec3 } from '../core';
import { IoParseError } from './errors';
import type { IoWarning, StructureImportResult, XyzParseOptions } from './types';

const LATTICE_ATTR_RE = /\bLattice\s*=\s*(?:"([^"]+)"|'([^']+)')/i;

function parseFloatStrict(raw: string, fieldName: string, lineNumber: number): number {
  const normalized = raw.trim().replace(/[dD]/g, 'e');
  const value = Number(normalized);
  if (!Number.isFinite(value)) {
    throw new IoParseError(
      'xyz',
      'INVALID_NUMBER',
      `Invalid numeric value for ${fieldName}: "${raw}"`,
      lineNumber,
    );
  }
  return value;
}

function parseXyzElement(rawToken: string): string {
  const trimmed = rawToken.trim();
  if (/^\d+$/.test(trimmed)) {
    const z = Number.parseInt(trimmed, 10);
    const byZ = getElementByZ(z);
    if (byZ) {
      return byZ.symbol;
    }
  }
  const normalized = normalizeElementSymbol(trimmed);
  return normalized.element;
}

function extractSpeciesBlocks(atoms: readonly AtomSite[]): string[] {
  const blocks: string[] = [];
  for (const atom of atoms) {
    if (blocks.length === 0 || blocks[blocks.length - 1] !== atom.rawLabel) {
      blocks.push(atom.rawLabel);
    }
  }
  return blocks;
}

function countXyzFrames(lines: readonly string[], firstFrameAtomCount: number): number {
  let frames = 1;
  let cursor = 2 + firstFrameAtomCount;
  while (cursor < lines.length) {
    while (cursor < lines.length && (lines[cursor] ?? '').trim().length === 0) {
      cursor += 1;
    }
    if (cursor >= lines.length) {
      break;
    }
    const header = (lines[cursor] ?? '').trim();
    if (!/^[1-9]\d*$/.test(header)) {
      // Trailing non-empty garbage or partial frame still counts as extra content
      return Math.max(2, frames + 1);
    }
    const count = Number.parseInt(header, 10);
    frames += 1;
    cursor += 2 + count;
  }
  return frames;
}

/**
 * Parse a standard or Extended XYZ document into an immutable `StructureImportResult`.
 */
export function parseXyz(content: string, options?: XyzParseOptions): StructureImportResult {
  const clean = (content.charCodeAt(0) === 0xfeff ? content.slice(1) : content).replace(
    /\r\n?/g,
    '\n',
  );
  const lines = clean.split('\n');

  if (lines.length < 3) {
    throw new IoParseError(
      'xyz',
      'TOO_SHORT',
      'XYZ file must contain an atom count line, a comment line, and at least one atom line',
      1,
    );
  }

  const countRaw = (lines[0] ?? '').trim();
  if (!/^[1-9]\d*$/.test(countRaw)) {
    throw new IoParseError(
      'xyz',
      'INVALID_ATOM_COUNT',
      `First line of XYZ must be a positive integer atom count (got "${countRaw}")`,
      1,
    );
  }
  const atomCount = Number.parseInt(countRaw, 10);
  const commentLine = lines[1] ?? '';

  const parsedAtoms: { readonly element: string; readonly cart: Vec3 }[] = [];
  for (let i = 0; i < atomCount; i++) {
    const lineIdx = 2 + i;
    const lineNumber = lineIdx + 1;
    if (lineIdx >= lines.length) {
      throw new IoParseError(
        'xyz',
        'INSUFFICIENT_ATOM_LINES',
        `Expected ${atomCount} atom lines, but file ended at atom ${i + 1}`,
        lineNumber,
      );
    }
    const trimmed = (lines[lineIdx] ?? '').trim();
    if (trimmed.length === 0) {
      throw new IoParseError(
        'xyz',
        'EMPTY_ATOM_LINE',
        `Unexpected blank line at atom ${i + 1}`,
        lineNumber,
      );
    }
    const tokens = trimmed.split(/\s+/);
    if (tokens.length < 4) {
      throw new IoParseError(
        'xyz',
        'MALFORMED_ATOM_LINE',
        `Atom line must contain at least element and x y z coordinates (got "${trimmed}")`,
        lineNumber,
      );
    }

    const element = parseXyzElement(tokens[0]!);
    const x = parseFloatStrict(tokens[1]!, 'x', lineNumber);
    const y = parseFloatStrict(tokens[2]!, 'y', lineNumber);
    const z = parseFloatStrict(tokens[3]!, 'z', lineNumber);
    parsedAtoms.push({ element, cart: [x, y, z] });
  }

  const warnings: IoWarning[] = [];

  // Check for trailing multi-frame data.
  let hasTrailingData = false;
  for (let i = 2 + atomCount; i < lines.length; i++) {
    if ((lines[i] ?? '').trim().length > 0) {
      hasTrailingData = true;
      break;
    }
  }
  const totalFrames = hasTrailingData ? countXyzFrames(lines, atomCount) : 1;
  if (hasTrailingData) {
    warnings.push({
      code: 'XYZ_MULTIFRAME_FIRST_ONLY',
      message: `Multi-frame XYZ detected (${totalFrames} frames); loaded the first frame (${atomCount} atoms) only.`,
    });
  }

  // Determine lattice: Extended XYZ Lattice="..." vs non-periodic automatic bounding box.
  const latticeMatch = LATTICE_ATTR_RE.exec(commentLine);
  let lattice: Mat3;
  let shiftedCarts: Vec3[];

  if (latticeMatch) {
    const latticePayload = (latticeMatch[1] ?? latticeMatch[2] ?? '').trim();
    const nums = latticePayload.length > 0 ? latticePayload.split(/\s+/) : [];
    if (nums.length !== 9) {
      throw new IoParseError(
        'xyz',
        'INVALID_LATTICE',
        `Extended XYZ Lattice attribute must contain exactly 9 numbers (got ${nums.length})`,
        2,
      );
    }
    const vals = nums.map((tok, idx) => parseFloatStrict(tok, `Lattice[${idx}]`, 2));
    lattice = [
      [vals[0]!, vals[1]!, vals[2]!],
      [vals[3]!, vals[4]!, vals[5]!],
      [vals[6]!, vals[7]!, vals[8]!],
    ];
    const det = det3(lattice);
    if (!Number.isFinite(det) || Math.abs(det) <= 1e-8) {
      throw new IoParseError(
        'xyz',
        'SINGULAR_LATTICE',
        'Extended XYZ Lattice matrix is singular (|det| <= 1e-8)',
        2,
      );
    }
    if (det < 0) {
      warnings.push({
        code: 'XYZ_LEFT_HANDED_LATTICE',
        message: 'Extended XYZ lattice is left-handed (det < 0).',
      });
    }
    shiftedCarts = parsedAtoms.map((a) => a.cart);
  } else {
    const vacuumPadding = options?.vacuumPadding ?? 5.0;
    const minBoxEdge = options?.minBoxEdge ?? 10.0;
    if (!Number.isFinite(vacuumPadding) || vacuumPadding < 0) {
      throw new IoParseError(
        'xyz',
        'INVALID_OPTIONS',
        `vacuumPadding must be a non-negative finite number (got ${vacuumPadding})`,
      );
    }
    if (!Number.isFinite(minBoxEdge) || minBoxEdge <= 0) {
      throw new IoParseError(
        'xyz',
        'INVALID_OPTIONS',
        `minBoxEdge must be a positive finite number (got ${minBoxEdge})`,
      );
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (const atom of parsedAtoms) {
      const [x, y, z] = atom.cart;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }

    const lx = Math.max(maxX - minX + 2 * vacuumPadding, minBoxEdge);
    const ly = Math.max(maxY - minY + 2 * vacuumPadding, minBoxEdge);
    const lz = Math.max(maxZ - minZ + 2 * vacuumPadding, minBoxEdge);

    lattice = [
      [lx, 0, 0],
      [0, ly, 0],
      [0, 0, lz],
    ];

    const centerX = 0.5 * (minX + maxX);
    const centerY = 0.5 * (minY + maxY);
    const centerZ = 0.5 * (minZ + maxZ);
    const shiftX = 0.5 * lx - centerX;
    const shiftY = 0.5 * ly - centerY;
    const shiftZ = 0.5 * lz - centerZ;

    shiftedCarts = parsedAtoms.map((a) => [
      a.cart[0] + shiftX,
      a.cart[1] + shiftY,
      a.cart[2] + shiftZ,
    ]);

    warnings.push({
      code: 'XYZ_GENERATED_BBOX',
      message: `Non-periodic XYZ centered in an automatic ${lx.toFixed(2)} × ${ly.toFixed(2)} × ${lz.toFixed(2)} Å orthorhombic box (${vacuumPadding.toFixed(1)} Å vacuum padding per side).`,
    });
  }

  const atoms: AtomSite[] = parsedAtoms.map((a, idx) => ({
    id: `a${idx + 1}`,
    element: a.element,
    rawLabel: a.element,
    frac: cartToFrac(shiftedCarts[idx]!, lattice),
  }));

  const structure: StructureState = {
    comment: commentLine.trim() || 'XYZ structure',
    lattice,
    atoms,
    hasSelectiveDynamics: false,
    originalCoordMode: 'Cartesian',
    warnings: [],
    sourceSpeciesOrder: extractSpeciesBlocks(atoms),
  };

  return {
    format: 'xyz',
    structure,
    warnings,
    metadata: {
      totalFrames,
    },
  };
}
