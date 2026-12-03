/**
 * Pure TypeScript 3D atomic vector field engine (MAGMOM, vector tables, MIC relaxation diff).
 *
 * Architecture invariant: zero Three.js, React, DOM, Node.js, or WASM dependencies.
 */
import {
  micDistance,
  norm3,
  type AtomSite,
  type StructureState,
  type Vec3,
} from '../core';
import {
  DEFAULT_VECTOR_OVERLAY_SETTINGS,
  type RenderAtomInstance,
  type RenderVectorFieldData,
  type RenderVectorInstance,
  type VectorFieldData,
  type VectorOverlaySettings,
} from './types';

export interface ParseMagmomOptions {
  readonly nonCollinear?: boolean;
  readonly axis?: 'x' | 'y' | 'z';
}

export interface ParseVectorTableOptions {
  readonly label?: string;
  readonly unit?: string;
}

export interface RelaxationDiffResult {
  readonly field: VectorFieldData;
  readonly maxDisplacement: number;
  readonly rmsDisplacement: number;
  readonly latticeChanged: boolean;
}

const MAX_MAGMOM_REPEAT = 1_000_000;
const LATTICE_DIFF_THRESHOLD = 1e-3;

const noNegZero = (x: number): number => (x === 0 ? 0 : x);

function cleanVec3(v: Vec3): Vec3 {
  return [noNegZero(v[0]), noNegZero(v[1]), noNegZero(v[2])];
}

function parseFortranFloat(token: string): number {
  const normalized = token.trim().replace(/[dD]/g, 'e');
  if (normalized.length === 0) return Number.NaN;
  const value = Number(normalized);
  return Number.isFinite(value) ? noNegZero(value) : Number.NaN;
}

function stripLineComments(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const hashIdx = line.indexOf('#');
      const bangIdx = line.indexOf('!');
      let cut = line.length;
      if (hashIdx >= 0 && hashIdx < cut) cut = hashIdx;
      if (bangIdx >= 0 && bangIdx < cut) cut = bangIdx;
      return line.slice(0, cut);
    })
    .join('\n');
}

function formatCompactNumber(value: number): string {
  const cleaned = Math.abs(value) < 1e-12 ? 0 : value;
  const rounded = Number(cleaned.toFixed(6));
  return String(noNegZero(rounded));
}

function interpolateHexColor(hexA: string, hexB: string, t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const parse = (hex: string): [number, number, number] => {
    const clean = hex.replace('#', '');
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  };
  const [r1, g1, b1] = parse(hexA);
  const [r2, g2, b2] = parse(hexB);
  const r = Math.round(r1 + (r2 - r1) * clamped);
  const g = Math.round(g1 + (g2 - g1) * clamped);
  const b = Math.round(b1 + (b2 - b1) * clamped);
  const toHex = (n: number) => n.toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Low blue (#3B82F6) -> mid green (#22C55E) -> high red (#EF4444) gradient.
 */
function magnitudeColorHex(ratio: number): string {
  const t = Math.max(0, Math.min(1, ratio));
  if (t <= 0.5) {
    return interpolateHexColor('#3B82F6', '#22C55E', t * 2);
  }
  return interpolateHexColor('#22C55E', '#EF4444', (t - 0.5) * 2);
}

/**
 * Parse a VASP `MAGMOM` string (supporting `N*val` repeat syntax, collinear N values,
 * or non-collinear 3N values) into a `VectorFieldData` bound to `atoms[i].id`.
 */
export function parseMagmomString(
  input: string,
  atoms: readonly AtomSite[],
  options: ParseMagmomOptions = {},
): VectorFieldData {
  const nonCollinear = options.nonCollinear ?? false;
  const axis = options.axis ?? 'z';

  const stripped = stripLineComments(input)
    .replace(/^\s*MAGMOM\s*=\s*/i, '')
    .replace(/,/g, ' ')
    .trim();

  const tokens = stripped.length > 0 ? stripped.split(/\s+/) : [];
  const values: number[] = [];

  for (const token of tokens) {
    const starIdx = token.indexOf('*');
    if (starIdx >= 0) {
      const countStr = token.slice(0, starIdx);
      const valStr = token.slice(starIdx + 1);
      if (!/^\d+$/.test(countStr)) {
        throw new Error(`Invalid MAGMOM repeat count in token "${token}".`);
      }
      const count = Number(countStr);
      if (count <= 0 || count > MAX_MAGMOM_REPEAT) {
        throw new Error(`MAGMOM repeat count out of bounds in token "${token}".`);
      }
      const val = parseFortranFloat(valStr);
      if (!Number.isFinite(val)) {
        throw new Error(`Invalid MAGMOM numeric value in token "${token}".`);
      }
      for (let i = 0; i < count; i++) {
        values.push(val);
      }
    } else {
      const val = parseFortranFloat(token);
      if (!Number.isFinite(val)) {
        throw new Error(`Invalid MAGMOM token "${token}".`);
      }
      values.push(val);
    }
  }

  const expected = nonCollinear ? atoms.length * 3 : atoms.length;
  if (values.length !== expected) {
    throw new Error(
      `MAGMOM value count mismatch: expected ${expected} (${nonCollinear ? `3 × ${atoms.length} non-collinear` : `${atoms.length} collinear`}), got ${values.length}.`,
    );
  }

  const vectorsByAtomId: Record<string, Vec3> = {};
  if (nonCollinear) {
    for (let i = 0; i < atoms.length; i++) {
      const base = i * 3;
      vectorsByAtomId[atoms[i]!.id] = cleanVec3([
        values[base]!,
        values[base + 1]!,
        values[base + 2]!,
      ]);
    }
  } else {
    for (let i = 0; i < atoms.length; i++) {
      const m = values[i]!;
      const vec: Vec3 =
        axis === 'x' ? [m, 0, 0] : axis === 'y' ? [0, m, 0] : [0, 0, m];
      vectorsByAtomId[atoms[i]!.id] = cleanVec3(vec);
    }
  }

  return {
    label: 'MAGMOM',
    unit: 'μB',
    vectorsByAtomId,
  };
}

/**
 * Format a `VectorFieldData` back into compressed VASP `MAGMOM = ...` syntax
 * (merging consecutive equal values into `N*val`) ready for `INCAR`.
 */
export function formatMagmomString(
  atoms: readonly AtomSite[],
  data: VectorFieldData,
  nonCollinear = false,
): string {
  const scalars: number[] = [];

  for (const atom of atoms) {
    const v = data.vectorsByAtomId[atom.id] ?? ([0, 0, 0] as Vec3);
    if (nonCollinear) {
      scalars.push(noNegZero(v[0]), noNegZero(v[1]), noNegZero(v[2]));
    } else {
      let scalar = v[2];
      if (Math.abs(scalar) <= 1e-12) {
        if (Math.abs(v[0]) > 1e-12 && Math.abs(v[1]) <= 1e-12) {
          scalar = v[0];
        } else if (Math.abs(v[1]) > 1e-12 && Math.abs(v[0]) <= 1e-12) {
          scalar = v[1];
        }
      }
      scalars.push(noNegZero(scalar));
    }
  }

  if (scalars.length === 0) {
    return 'MAGMOM =';
  }

  const runs: { value: number; count: number }[] = [];
  for (const val of scalars) {
    const prev = runs[runs.length - 1];
    if (prev && Math.abs(prev.value - val) <= 1e-9) {
      prev.count += 1;
    } else {
      runs.push({ value: val, count: 1 });
    }
  }

  const body = runs
    .map((run) => {
      const numStr = formatCompactNumber(run.value);
      return run.count > 1 ? `${run.count}*${numStr}` : numStr;
    })
    .join(' ');

  return `MAGMOM = ${body}`;
}

/**
 * Parse a 3-column Cartesian vector table (`vx vy vz` per line, ignoring blank lines
 * and `#`/`!` comments) into a `VectorFieldData` bound to `atoms[i].id`.
 */
export function parseVectorTable(
  input: string,
  atoms: readonly AtomSite[],
  options: ParseVectorTableOptions = {},
): VectorFieldData {
  const lines = stripLineComments(input)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length !== atoms.length) {
    throw new Error(
      `Vector table row count mismatch: expected ${atoms.length} rows, got ${lines.length}.`,
    );
  }

  const vectorsByAtomId: Record<string, Vec3> = {};
  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i]!.replace(/,/g, ' ').split(/\s+/);
    if (parts.length !== 3) {
      throw new Error(
        `Invalid vector table row ${i + 1}: expected 3 numeric columns (vx vy vz), got ${parts.length}.`,
      );
    }
    const vx = parseFortranFloat(parts[0]!);
    const vy = parseFortranFloat(parts[1]!);
    const vz = parseFortranFloat(parts[2]!);
    if (!Number.isFinite(vx) || !Number.isFinite(vy) || !Number.isFinite(vz)) {
      throw new Error(`Invalid numeric value in vector table row ${i + 1}: "${lines[i]}".`);
    }
    vectorsByAtomId[atoms[i]!.id] = cleanVec3([vx, vy, vz]);
  }

  return {
    label: options.label ?? 'Custom',
    unit: options.unit ?? 'a.u.',
    vectorsByAtomId,
  };
}

/**
 * Compute per-atom Cartesian relaxation displacements `final - initial` using exact
 * non-orthogonal Minimum Image Convention (MIC) so cross-boundary relaxation yields
 * the true physical shift rather than a full unit-cell jump.
 */
export function computeRelaxationDiff(
  initial: StructureState,
  final: StructureState,
): RelaxationDiffResult {
  if (initial.atoms.length !== final.atoms.length) {
    throw new Error(
      `Atom count mismatch for relaxation diff: initial has ${initial.atoms.length} atoms, comparison structure has ${final.atoms.length} atoms.`,
    );
  }

  let latticeChanged = false;
  for (let r = 0; r < 3 && !latticeChanged; r++) {
    for (let c = 0; c < 3; c++) {
      if (Math.abs(initial.lattice[r]![c]! - final.lattice[r]![c]!) > LATTICE_DIFF_THRESHOLD) {
        latticeChanged = true;
        break;
      }
    }
  }

  const vectorsByAtomId: Record<string, Vec3> = {};
  let maxDisplacement = 0;
  let sumSq = 0;

  for (let i = 0; i < initial.atoms.length; i++) {
    const aInit = initial.atoms[i]!;
    const aFinal = final.atoms[i]!;
    const mic = micDistance(aInit.frac, aFinal.frac, initial.lattice);
    const disp = cleanVec3(mic.deltaCart);
    vectorsByAtomId[aInit.id] = disp;

    if (mic.distance > maxDisplacement) {
      maxDisplacement = mic.distance;
    }
    sumSq += mic.distance * mic.distance;
  }

  const rmsDisplacement =
    initial.atoms.length > 0 ? Math.sqrt(sumSq / initial.atoms.length) : 0;

  return {
    field: {
      label: 'Relaxation Diff',
      unit: 'Å',
      vectorsByAtomId,
    },
    maxDisplacement,
    rmsDisplacement,
    latticeChanged,
  };
}

/**
 * Project per-atom vectors onto all visible `RenderAtomInstance` sites (including PBC boundary images).
 */
export function buildVectorField(
  atomInstances: readonly RenderAtomInstance[],
  fieldData: VectorFieldData | null | undefined,
  settings: VectorOverlaySettings | undefined,
): RenderVectorFieldData {
  const cfg = settings ?? DEFAULT_VECTOR_OVERLAY_SETTINGS;
  if (!cfg.enabled || !fieldData || atomInstances.length === 0) {
    return { vectors: [], maxMagnitude: 0 };
  }

  const scale = Number.isFinite(cfg.scale) && cfg.scale > 0 ? cfg.scale : 1.0;
  const minMagnitude =
    Number.isFinite(cfg.minMagnitude) && cfg.minMagnitude >= 0 ? cfg.minMagnitude : 1e-3;

  interface Candidate {
    readonly atom: RenderAtomInstance;
    readonly vec: Vec3;
    readonly rawMag: number;
  }

  const candidates: Candidate[] = [];
  let maxMagnitude = 0;

  for (const atom of atomInstances) {
    const vec = fieldData.vectorsByAtomId[atom.atomId];
    if (!vec) continue;
    const rawMag = norm3(vec);
    if (!Number.isFinite(rawMag) || rawMag < minMagnitude || rawMag <= 1e-12) {
      continue;
    }
    if (rawMag > maxMagnitude) {
      maxMagnitude = rawMag;
    }
    candidates.push({ atom, vec, rawMag });
  }

  if (candidates.length === 0) {
    return { vectors: [], maxMagnitude: 0 };
  }

  const vectors: RenderVectorInstance[] = [];
  for (const { atom, vec, rawMag } of candidates) {
    const dir: Vec3 = cleanVec3([vec[0] / rawMag, vec[1] / rawMag, vec[2] / rawMag]);
    const displayLength = rawMag * scale;

    let start: Vec3;
    let end: Vec3;
    if (cfg.originMode === 'centered') {
      const half = displayLength * 0.5;
      start = cleanVec3([
        atom.cart[0] - dir[0] * half,
        atom.cart[1] - dir[1] * half,
        atom.cart[2] - dir[2] * half,
      ]);
      end = cleanVec3([
        atom.cart[0] + dir[0] * half,
        atom.cart[1] + dir[1] * half,
        atom.cart[2] + dir[2] * half,
      ]);
    } else {
      start = atom.cart;
      end = cleanVec3([
        atom.cart[0] + dir[0] * displayLength,
        atom.cart[1] + dir[1] * displayLength,
        atom.cart[2] + dir[2] * displayLength,
      ]);
    }

    let colorHex: string;
    if (cfg.colorMode === 'uniform') {
      colorHex = cfg.uniformColorHex;
    } else if (cfg.colorMode === 'sign-z') {
      colorHex = vec[2] >= 0 ? cfg.positiveColorHex : cfg.negativeColorHex;
    } else {
      const ratio = maxMagnitude > 1e-12 ? rawMag / maxMagnitude : 0;
      colorHex = magnitudeColorHex(ratio);
    }

    vectors.push({
      atomId: atom.atomId,
      start,
      end,
      direction: dir,
      displayLength,
      rawMagnitude: rawMag,
      colorHex,
    });
  }

  return { vectors, maxMagnitude };
}
