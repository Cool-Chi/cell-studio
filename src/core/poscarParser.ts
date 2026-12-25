/**
 * VASP POSCAR / CONTCAR parser.
 *
 * Pure headless TypeScript (zero DOM/Node dependencies).
 * See docs/ARCHITECTURE.md and docs/DECISIONS.md for invariants and edge cases.
 */
import { normalizeElementSymbol } from './elements';
import { PoscarParseError } from './errors';
import { det3, inv3, norm3, vecMat3 } from './math';
import type {
  AtomSite,
  Mat3,
  ParseWarning,
  SelectiveDynamicsFlags,
  StructureState,
  Vec3,
} from './types';

const VASP_FLOAT_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eEdD][+-]?\d+)?$/;
const POS_INT_RE = /^\d+$/;
const CONTROL_CHARS_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;
const MAX_COMMENT_LENGTH = 256;

function tokenize(line: string): string[] {
  const trimmed = line.trim();
  return trimmed === '' ? [] : trimmed.split(/\s+/);
}

function tryParseVaspFloat(token: string): number | undefined {
  if (!VASP_FLOAT_RE.test(token)) return undefined;
  const val = Number(token.replace(/[dD]/, 'E'));
  return Number.isFinite(val) ? val : undefined;
}

function parseVaspFloat(token: string, lineNumber: number, label: string): number {
  const val = tryParseVaspFloat(token);
  if (val === undefined) {
    throw new PoscarParseError(`Invalid ${label} number: "${token}"`, lineNumber);
  }
  return val;
}

function parsePositiveInt(token: string, lineNumber: number, label: string): number {
  if (!POS_INT_RE.test(token)) {
    throw new PoscarParseError(`Invalid ${label} integer: "${token}"`, lineNumber);
  }
  const val = Number(token);
  if (!Number.isSafeInteger(val) || val <= 0) {
    throw new PoscarParseError(`${label} must be a positive integer, got "${token}"`, lineNumber);
  }
  return val;
}

function parseSdFlag(token: string, lineNumber: number): boolean {
  const ch = token.charAt(0).toUpperCase();
  if (ch === 'T') return true;
  if (ch === 'F') return false;
  throw new PoscarParseError(
    `Invalid Selective dynamics flag "${token}" (expected T or F)`,
    lineNumber,
  );
}

function isCommentToken(token: string): boolean {
  return token.startsWith('!') || token.startsWith('#');
}

/** Parse a VASP POSCAR or CONTCAR text into an immutable `StructureState`. */
export function parsePoscar(text: string): StructureState {
  const clean = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const lines = clean.split(/\r\n|\r|\n/);
  if (lines.length < 7) {
    throw new PoscarParseError('POSCAR is too short (fewer than 7 lines)', lines.length || 1);
  }

  const warnings: ParseWarning[] = [];

  // Line 1: comment
  let comment = (lines[0] ?? '').replace(CONTROL_CHARS_RE, '');
  if (comment.length > MAX_COMMENT_LENGTH) {
    comment = comment.slice(0, MAX_COMMENT_LENGTH);
    warnings.push({
      code: 'COMMENT_TRUNCATED',
      message: `Comment exceeded ${MAX_COMMENT_LENGTH} characters and was truncated`,
    });
  }

  // Line 2: scaling factor (1 positive, 1 negative target volume, or 3 positive axis scales)
  const scaleTokens = tokenize(lines[1] ?? '');
  const scaleValues: number[] = [];
  for (const tok of scaleTokens) {
    const num = tryParseVaspFloat(tok);
    if (num !== undefined) {
      scaleValues.push(num);
    } else if (isCommentToken(tok)) {
      break;
    } else {
      throw new PoscarParseError(`Invalid scaling factor token: "${tok}"`, 2);
    }
  }
  if (scaleValues.length !== 1 && scaleValues.length !== 3) {
    throw new PoscarParseError(
      `Expected 1 or 3 scaling factors, got ${scaleValues.length}`,
      2,
    );
  }
  if (scaleValues.length === 1 && scaleValues[0] === 0) {
    throw new PoscarParseError('Scaling factor cannot be zero', 2);
  }
  if (scaleValues.length === 3 && scaleValues.some((v) => v <= 0)) {
    throw new PoscarParseError('All three independent scaling factors must be positive', 2);
  }

  // Lines 3–5: raw lattice vectors
  const rawRows: Vec3[] = [];
  for (let i = 0; i < 3; i++) {
    const lineNo = 3 + i;
    const toks = tokenize(lines[2 + i] ?? '');
    if (toks.length < 3) {
      throw new PoscarParseError(`Expected 3 lattice components, got ${toks.length}`, lineNo);
    }
    rawRows.push([
      parseVaspFloat(toks[0]!, lineNo, 'lattice'),
      parseVaspFloat(toks[1]!, lineNo, 'lattice'),
      parseVaspFloat(toks[2]!, lineNo, 'lattice'),
    ]);
  }
  const rawLattice: Mat3 = [rawRows[0]!, rawRows[1]!, rawRows[2]!];

  // Apply scaling to lattice and compute Cartesian scaling vector
  let lattice: Mat3;
  let cartScale: Vec3;
  if (scaleValues.length === 1) {
    const s = scaleValues[0]!;
    let sEff: number;
    if (s > 0) {
      sEff = s;
    } else {
      const v0 = Math.abs(det3(rawLattice));
      if (!Number.isFinite(v0) || v0 === 0) {
        throw new PoscarParseError('Cannot apply negative volume scaling to a singular lattice', 3);
      }
      sEff = Math.cbrt(Math.abs(s) / v0);
      warnings.push({
        code: 'NEGATIVE_VOLUME_SCALING',
        message: `Negative scaling factor ${s} interpreted as target volume ${Math.abs(s)} Å³`,
      });
    }
    cartScale = [sEff, sEff, sEff];
    lattice = [
      [rawLattice[0][0] * sEff, rawLattice[0][1] * sEff, rawLattice[0][2] * sEff],
      [rawLattice[1][0] * sEff, rawLattice[1][1] * sEff, rawLattice[1][2] * sEff],
      [rawLattice[2][0] * sEff, rawLattice[2][1] * sEff, rawLattice[2][2] * sEff],
    ];
  } else {
    const [sx, sy, sz] = scaleValues as [number, number, number];
    cartScale = [sx, sy, sz];
    lattice = [
      [rawLattice[0][0] * sx, rawLattice[0][1] * sy, rawLattice[0][2] * sz],
      [rawLattice[1][0] * sx, rawLattice[1][1] * sy, rawLattice[1][2] * sz],
      [rawLattice[2][0] * sx, rawLattice[2][1] * sy, rawLattice[2][2] * sz],
    ];
  }

  const detA = det3(lattice);
  const latticeScale = norm3(lattice[0]) * norm3(lattice[1]) * norm3(lattice[2]);
  if (!Number.isFinite(detA) || latticeScale === 0 || Math.abs(detA) <= 1e-12 * latticeScale) {
    throw new PoscarParseError('Lattice vectors are linearly dependent (zero volume)', 3);
  }
  if (detA < 0) {
    warnings.push({
      code: 'LEFT_HANDED_LATTICE',
      message: `Lattice has negative determinant (${detA.toFixed(6)} Å³); left-handed cell preserved`,
    });
  }

  // Line 6: VASP 4 (counts only) vs VASP 5+ (species names, then counts on line 7)
  const line6Tokens = tokenize(lines[5] ?? '');
  if (line6Tokens.length === 0) {
    throw new PoscarParseError('Expected species names or atom counts', 6);
  }

  const isVasp4 = line6Tokens.every((t) => POS_INT_RE.test(t) && Number(t) > 0);
  let rawLabels: string[];
  let counts: number[];
  let cursor: number;

  if (isVasp4) {
    counts = line6Tokens.map((t) => parsePositiveInt(t, 6, 'atom count'));
    rawLabels = counts.map((_, idx) => `X${idx + 1}`);
    warnings.push({
      code: 'VASP4_NO_SPECIES',
      message: 'VASP 4 format detected (no species line); assigned placeholder labels X1, X2, …',
    });
    cursor = 6;
  } else {
    rawLabels = line6Tokens;
    const countLineNo = 7;
    const rawCountTokens = tokenize(lines[6] ?? '');
    const countTokens: string[] = [];
    for (const tok of rawCountTokens) {
      if (isCommentToken(tok)) break;
      countTokens.push(tok);
    }
    if (countTokens.length !== rawLabels.length) {
      throw new PoscarParseError(
        `Species count mismatch: ${rawLabels.length} species labels but ${countTokens.length} counts`,
        countLineNo,
      );
    }
    counts = countTokens.map((t) => parsePositiveInt(t, countLineNo, 'atom count'));
    cursor = 7;
  }

  // Normalize elements & detect non-consecutive / duplicate species blocks
  const normalizedElements = rawLabels.map((lbl) => normalizeElementSymbol(lbl).element);
  const seenElements = new Set<string>();
  let hasNonConsecutive = false;
  for (const el of normalizedElements) {
    if (seenElements.has(el)) {
      hasNonConsecutive = true;
      break;
    }
    seenElements.add(el);
  }
  if (hasNonConsecutive) {
    warnings.push({
      code: 'NON_CONSECUTIVE_SPECIES',
      message: 'Duplicate or non-consecutive species detected; original ordering preserved',
    });
  }

  // Optional Selective dynamics line
  if (cursor >= lines.length) {
    throw new PoscarParseError('Missing coordinate mode line', cursor + 1);
  }
  let hasSelectiveDynamics = false;
  const maybeSdLine = (lines[cursor] ?? '').trim();
  if (maybeSdLine.length > 0 && (maybeSdLine[0] === 'S' || maybeSdLine[0] === 's')) {
    hasSelectiveDynamics = true;
    cursor += 1;
  }

  // Coordinate mode line
  if (cursor >= lines.length) {
    throw new PoscarParseError('Missing coordinate mode line', cursor + 1);
  }
  const modeLine = (lines[cursor] ?? '').trim();
  if (modeLine.length === 0) {
    throw new PoscarParseError('Empty coordinate mode line', cursor + 1);
  }
  const modeChar = modeLine[0]!.toUpperCase();
  const originalCoordMode: 'Direct' | 'Cartesian' =
    modeChar === 'C' || modeChar === 'K' ? 'Cartesian' : 'Direct';
  cursor += 1;

  const invLattice = originalCoordMode === 'Cartesian' ? inv3(lattice) : undefined;

  // Atom coordinates (strictly N = sum(counts) lines)
  const atoms: AtomSite[] = [];
  let atomIdx = 0;
  for (let sIdx = 0; sIdx < rawLabels.length; sIdx++) {
    const rawLabel = rawLabels[sIdx]!;
    const element = normalizedElements[sIdx]!;
    const count = counts[sIdx]!;
    for (let c = 0; c < count; c++) {
      const lineIdx = cursor + atomIdx;
      const lineNo = lineIdx + 1;
      if (lineIdx >= lines.length) {
        throw new PoscarParseError(
          `Unexpected end of file while reading atom ${atomIdx + 1}`,
          lineNo,
        );
      }
      const toks = tokenize(lines[lineIdx] ?? '');
      const needed = hasSelectiveDynamics ? 6 : 3;
      if (toks.length < needed) {
        throw new PoscarParseError(
          `Expected at least ${needed} tokens for atom ${atomIdx + 1}, got ${toks.length}`,
          lineNo,
        );
      }
      const c0 = parseVaspFloat(toks[0]!, lineNo, 'coordinate');
      const c1 = parseVaspFloat(toks[1]!, lineNo, 'coordinate');
      const c2 = parseVaspFloat(toks[2]!, lineNo, 'coordinate');

      let frac: Vec3;
      if (originalCoordMode === 'Cartesian') {
        const cart: Vec3 = [c0 * cartScale[0], c1 * cartScale[1], c2 * cartScale[2]];
        frac = vecMat3(cart, invLattice!);
      } else {
        frac = [c0, c1, c2];
      }

      let selectiveDynamics: SelectiveDynamicsFlags | undefined;
      if (hasSelectiveDynamics) {
        selectiveDynamics = {
          x: parseSdFlag(toks[3]!, lineNo),
          y: parseSdFlag(toks[4]!, lineNo),
          z: parseSdFlag(toks[5]!, lineNo),
        };
      }

      atoms.push({
        id: `a${atomIdx + 1}`,
        element,
        rawLabel,
        frac,
        ...(selectiveDynamics !== undefined ? { selectiveDynamics } : {}),
      });
      atomIdx += 1;
    }
  }

  // Tail truncation: ignore Lattice velocities / ion velocities / Predictor-Corrector blocks
  const tailStart = cursor + atomIdx;
  for (let i = tailStart; i < lines.length; i++) {
    if ((lines[i] ?? '').trim().length > 0) {
      warnings.push({
        code: 'VELOCITY_BLOCK_STRIPPED',
        message: `Trailing CONTCAR/velocity data starting at line ${i + 1} was stripped`,
      });
      break;
    }
  }

  return {
    comment,
    lattice,
    atoms,
    hasSelectiveDynamics,
    originalCoordMode,
    warnings,
    sourceSpeciesOrder: rawLabels,
  };
}
