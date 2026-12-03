/**
 * Periodic table constants (Z = 1–118) and element symbol normalization.
 *
 * Covalent radii (Å):
 * - Z ≤ 96: Cordero et al., Dalton Trans. 2008, 2832 (C: sp3; Mn/Fe/Co: low-spin).
 * - Z = 97–118: Pyykkö & Atsumi, Chem. Eur. J. 2009, 15, 186 (single-bond radii).
 */

export interface ElementInfo {
  readonly z: number;
  readonly symbol: string;
  readonly covalentRadius: number;
}

const SYMBOLS = [
  'H', 'He',
  'Li', 'Be', 'B', 'C', 'N', 'O', 'F', 'Ne',
  'Na', 'Mg', 'Al', 'Si', 'P', 'S', 'Cl', 'Ar',
  'K', 'Ca', 'Sc', 'Ti', 'V', 'Cr', 'Mn', 'Fe', 'Co', 'Ni', 'Cu', 'Zn', 'Ga', 'Ge', 'As', 'Se', 'Br', 'Kr',
  'Rb', 'Sr', 'Y', 'Zr', 'Nb', 'Mo', 'Tc', 'Ru', 'Rh', 'Pd', 'Ag', 'Cd', 'In', 'Sn', 'Sb', 'Te', 'I', 'Xe',
  'Cs', 'Ba',
  'La', 'Ce', 'Pr', 'Nd', 'Pm', 'Sm', 'Eu', 'Gd', 'Tb', 'Dy', 'Ho', 'Er', 'Tm', 'Yb', 'Lu',
  'Hf', 'Ta', 'W', 'Re', 'Os', 'Ir', 'Pt', 'Au', 'Hg', 'Tl', 'Pb', 'Bi', 'Po', 'At', 'Rn',
  'Fr', 'Ra',
  'Ac', 'Th', 'Pa', 'U', 'Np', 'Pu', 'Am', 'Cm', 'Bk', 'Cf', 'Es', 'Fm', 'Md', 'No', 'Lr',
  'Rf', 'Db', 'Sg', 'Bh', 'Hs', 'Mt', 'Ds', 'Rg', 'Cn', 'Nh', 'Fl', 'Mc', 'Lv', 'Ts', 'Og',
] as const;

const COVALENT_RADII = [
  0.31, 0.28,
  1.28, 0.96, 0.84, 0.76, 0.71, 0.66, 0.57, 0.58,
  1.66, 1.41, 1.21, 1.11, 1.07, 1.05, 1.02, 1.06,
  2.03, 1.76, 1.70, 1.60, 1.53, 1.39, 1.39, 1.32, 1.26, 1.24, 1.32, 1.22, 1.22, 1.20, 1.19, 1.20, 1.20, 1.16,
  2.20, 1.95, 1.90, 1.75, 1.64, 1.54, 1.47, 1.46, 1.42, 1.39, 1.45, 1.44, 1.42, 1.39, 1.39, 1.38, 1.39, 1.40,
  2.44, 2.15,
  2.07, 2.04, 2.03, 2.01, 1.99, 1.98, 1.98, 1.96, 1.94, 1.92, 1.92, 1.89, 1.90, 1.87, 1.87,
  1.75, 1.70, 1.62, 1.51, 1.44, 1.41, 1.36, 1.36, 1.32, 1.45, 1.46, 1.48, 1.40, 1.50, 1.50,
  2.60, 2.21,
  2.15, 2.06, 2.00, 1.96, 1.90, 1.87, 1.80, 1.69, 1.68, 1.68, 1.65, 1.67, 1.73, 1.76, 1.61,
  1.57, 1.49, 1.43, 1.41, 1.34, 1.29, 1.28, 1.21, 1.22, 1.36, 1.43, 1.62, 1.75, 1.65, 1.57,
] as const;

export const ELEMENTS: readonly ElementInfo[] = Object.freeze(
  SYMBOLS.map((symbol, i) =>
    Object.freeze({ z: i + 1, symbol, covalentRadius: COVALENT_RADII[i] as number }),
  ),
);

const BY_SYMBOL: ReadonlyMap<string, ElementInfo> = new Map(ELEMENTS.map((e) => [e.symbol, e]));

/** Look up an element by its exact standard symbol (case-sensitive, e.g. "Pb"). */
export function getElement(symbol: string): ElementInfo | undefined {
  return BY_SYMBOL.get(symbol);
}

/** Look up an element by atomic number (1–118). */
export function getElementByZ(z: number): ElementInfo | undefined {
  return Number.isInteger(z) && z >= 1 && z <= ELEMENTS.length ? ELEMENTS[z - 1] : undefined;
}

/** Covalent radius (Å) of a standard symbol, or undefined if unknown. */
export function covalentRadius(symbol: string): number | undefined {
  return BY_SYMBOL.get(symbol)?.covalentRadius;
}

/**
 * Extract the standard element symbol from a VASP/POTCAR label.
 *
 * Algorithm:
 * 1. Trim and cut at the first `_`, `.`, `/` or `:` (POTCAR suffixes: `Pb_d`, `O_s`, `Fe.pv`).
 * 2. Strip trailing digits (`Fe1`, `H2`).
 * 3. The remainder must be 1 or 2 letters; otherwise the label is unknown
 *    (prevents "Nitrogen" → Ni or "Test" → Te).
 * 4. Capitalize (first upper, rest lower) and look it up in the periodic table.
 */
export function normalizeElementSymbol(raw: string): { element: string; isKnown: boolean } {
  const head = raw.trim().split(/[_./:]/, 1)[0] ?? '';
  const letters = head.replace(/\d+$/, '');
  if (!/^[A-Za-z]{1,2}$/.test(letters)) {
    return { element: raw, isKnown: false };
  }
  const candidate = letters.charAt(0).toUpperCase() + letters.slice(1).toLowerCase();
  if (BY_SYMBOL.has(candidate)) {
    return { element: candidate, isKnown: true };
  }
  return { element: raw, isKnown: false };
}
