/**
 * Pure headless chemical reference table for M9.9 hybrid bond detection.
 *
 * Architecture invariant: zero external dependencies (does not import React,
 * Three.js, DOM, Node.js, WASM, or even src/core/elements.ts).
 *
 * Data sources:
 * - Covalent radii: Cordero et al., Dalton Trans. 2008, 2832 (Z = 1-96);
 *   Pyykko & Atsumi, Chem. Eur. J. 2009, 15, 186 (Z = 97-118).
 * - Electronegativity: Pauling scale.
 * - Ionic guardrail radii: Shannon (1976) effective ionic radii (CN=6/12 cations, CN=6 anions).
 */

export type ElementChemicalCategory =
  | 'alkali'
  | 'heavy-alkaline-earth'
  | 'light-alkaline-earth'
  | 'framework-metal'
  | 'metalloid'
  | 'nonmetal-covalent'
  | 'anion-chalcogen-halogen'
  | 'noble-gas';

export const DEFAULT_UNKNOWN_CHEM_COVALENT_RADIUS = 1.2;
export const DEFAULT_UNKNOWN_ELECTRONEGATIVITY = 1.8;

/** Cordero et al. (2008) / Pyykko & Atsumi (2009) covalent radii in Angstroms (Z = 1-118). */
export const CORDERO_COVALENT_RADII: Readonly<Record<string, number>> = Object.freeze({
  H: 0.31,
  He: 0.28,
  Li: 1.28,
  Be: 0.96,
  B: 0.84,
  C: 0.76,
  N: 0.71,
  O: 0.66,
  F: 0.57,
  Ne: 0.58,
  Na: 1.66,
  Mg: 1.41,
  Al: 1.21,
  Si: 1.11,
  P: 1.07,
  S: 1.05,
  Cl: 1.02,
  Ar: 1.06,
  K: 2.03,
  Ca: 1.76,
  Sc: 1.70,
  Ti: 1.60,
  V: 1.53,
  Cr: 1.39,
  Mn: 1.39,
  Fe: 1.32,
  Co: 1.26,
  Ni: 1.24,
  Cu: 1.32,
  Zn: 1.22,
  Ga: 1.22,
  Ge: 1.20,
  As: 1.19,
  Se: 1.20,
  Br: 1.20,
  Kr: 1.16,
  Rb: 2.20,
  Sr: 1.95,
  Y: 1.90,
  Zr: 1.75,
  Nb: 1.64,
  Mo: 1.54,
  Tc: 1.47,
  Ru: 1.46,
  Rh: 1.42,
  Pd: 1.39,
  Ag: 1.45,
  Cd: 1.44,
  In: 1.42,
  Sn: 1.39,
  Sb: 1.39,
  Te: 1.38,
  I: 1.39,
  Xe: 1.40,
  Cs: 2.44,
  Ba: 2.15,
  La: 2.07,
  Ce: 2.04,
  Pr: 2.03,
  Nd: 2.01,
  Pm: 1.99,
  Sm: 1.98,
  Eu: 1.98,
  Gd: 1.96,
  Tb: 1.94,
  Dy: 1.92,
  Ho: 1.92,
  Er: 1.89,
  Tm: 1.90,
  Yb: 1.87,
  Lu: 1.87,
  Hf: 1.75,
  Ta: 1.70,
  W: 1.62,
  Re: 1.51,
  Os: 1.44,
  Ir: 1.41,
  Pt: 1.36,
  Au: 1.36,
  Hg: 1.32,
  Tl: 1.45,
  Pb: 1.46,
  Bi: 1.48,
  Po: 1.40,
  At: 1.50,
  Rn: 1.50,
  Fr: 2.60,
  Ra: 2.21,
  Ac: 2.15,
  Th: 2.06,
  Pa: 2.00,
  U: 1.96,
  Np: 1.90,
  Pu: 1.87,
  Am: 1.80,
  Cm: 1.69,
  Bk: 1.68,
  Cf: 1.68,
  Es: 1.65,
  Fm: 1.67,
  Md: 1.73,
  No: 1.76,
  Lr: 1.61,
  Rf: 1.57,
  Db: 1.49,
  Sg: 1.43,
  Bh: 1.41,
  Hs: 1.34,
  Mt: 1.29,
  Ds: 1.28,
  Rg: 1.21,
  Cn: 1.22,
  Nh: 1.36,
  Fl: 1.43,
  Mc: 1.62,
  Lv: 1.75,
  Ts: 1.65,
  Og: 1.57,
});

/** Pauling electronegativity scale (noble gases without Pauling values omitted). */
export const PAULING_ELECTRONEGATIVITY: Readonly<Record<string, number>> = Object.freeze({
  H: 2.20,
  Li: 0.98,
  Be: 1.57,
  B: 2.04,
  C: 2.55,
  N: 3.04,
  O: 3.44,
  F: 3.98,
  Na: 0.93,
  Mg: 1.31,
  Al: 1.61,
  Si: 1.90,
  P: 2.19,
  S: 2.58,
  Cl: 3.16,
  K: 0.82,
  Ca: 1.00,
  Sc: 1.36,
  Ti: 1.54,
  V: 1.63,
  Cr: 1.66,
  Mn: 1.55,
  Fe: 1.83,
  Co: 1.88,
  Ni: 1.91,
  Cu: 1.90,
  Zn: 1.65,
  Ga: 1.81,
  Ge: 2.01,
  As: 2.18,
  Se: 2.55,
  Br: 2.96,
  Kr: 3.00,
  Rb: 0.82,
  Sr: 0.95,
  Y: 1.22,
  Zr: 1.33,
  Nb: 1.60,
  Mo: 2.16,
  Tc: 1.90,
  Ru: 2.20,
  Rh: 2.28,
  Pd: 2.20,
  Ag: 1.93,
  Cd: 1.69,
  In: 1.78,
  Sn: 1.96,
  Sb: 2.05,
  Te: 2.10,
  I: 2.66,
  Xe: 2.60,
  Cs: 0.79,
  Ba: 0.89,
  La: 1.10,
  Ce: 1.12,
  Pr: 1.13,
  Nd: 1.14,
  Pm: 1.13,
  Sm: 1.17,
  Eu: 1.20,
  Gd: 1.20,
  Tb: 1.10,
  Dy: 1.22,
  Ho: 1.23,
  Er: 1.24,
  Tm: 1.25,
  Yb: 1.10,
  Lu: 1.27,
  Hf: 1.30,
  Ta: 1.50,
  W: 2.36,
  Re: 1.90,
  Os: 2.20,
  Ir: 2.20,
  Pt: 2.28,
  Au: 2.54,
  Hg: 2.00,
  Tl: 1.62,
  Pb: 2.33,
  Bi: 2.02,
  Po: 2.00,
  At: 2.20,
  Rn: 2.20,
  Fr: 0.70,
  Ra: 0.90,
  Ac: 1.10,
  Th: 1.30,
  Pa: 1.50,
  U: 1.38,
  Np: 1.36,
  Pu: 1.28,
  Am: 1.30,
  Cm: 1.30,
  Bk: 1.30,
  Cf: 1.30,
  Es: 1.30,
  Fm: 1.30,
  Md: 1.30,
  No: 1.30,
  Lr: 1.30,
});

const ALKALI_SET: ReadonlySet<string> = new Set(['Li', 'Na', 'K', 'Rb', 'Cs', 'Fr']);
const HEAVY_ALKALINE_EARTH_SET: ReadonlySet<string> = new Set(['Ca', 'Sr', 'Ba', 'Ra']);
const LIGHT_ALKALINE_EARTH_SET: ReadonlySet<string> = new Set(['Be', 'Mg']);
const METALLOID_SET: ReadonlySet<string> = new Set(['B', 'Si', 'Ge', 'As', 'Sb', 'Te']);
const NONMETAL_COVALENT_SET: ReadonlySet<string> = new Set(['H', 'C', 'N', 'P']);
const ANION_CHALCOGEN_HALOGEN_SET: ReadonlySet<string> = new Set([
  'O',
  'S',
  'Se',
  'F',
  'Cl',
  'Br',
  'I',
  'At',
]);
const NOBLE_GAS_SET: ReadonlySet<string> = new Set(['He', 'Ne', 'Ar', 'Kr', 'Xe', 'Rn', 'Og']);

/**
 * Pure molecular nonmetal elements eligible for bounded BFS molecule completion
 * in VESTA Boundary Mode 2. Strictly excludes metalloids (B, Si, Ge, As, Sb, Te)
 * and metals to avoid 3D framework crawling spikes.
 */
export const MOLECULAR_BFS_ELEMENTS: ReadonlySet<string> = new Set(['H', 'C', 'N', 'O', 'S', 'P']);

/** Shannon (1976) effective ionic radii guardrail table for CN=6 cations (Angstroms). */
export const SHANNON_CATION_RADII_CN6: Readonly<Record<string, number>> = Object.freeze({
  Li: 0.76,
  Na: 1.02,
  K: 1.38,
  Rb: 1.52,
  Cs: 1.67,
  Be: 0.45,
  Mg: 0.72,
  Ca: 1.00,
  Sr: 1.18,
  Ba: 1.35,
  Al: 0.535,
  Sc: 0.745,
  Ti: 0.605,
  V: 0.54,
  Cr: 0.615,
  Mn: 0.83,
  Fe: 0.645,
  Co: 0.65,
  Ni: 0.69,
  Cu: 0.73,
  Zn: 0.74,
  Ga: 0.62,
  Ge: 0.73,
  Y: 0.90,
  Zr: 0.72,
  Nb: 0.64,
  Mo: 0.65,
  Ru: 0.62,
  Rh: 0.665,
  Pd: 0.86,
  Ag: 1.15,
  Cd: 0.95,
  In: 0.80,
  Sn: 1.10,
  Sb: 0.76,
  La: 1.032,
  Ce: 1.01,
  Pr: 0.99,
  Nd: 0.983,
  Sm: 0.958,
  Eu: 0.947,
  Gd: 0.938,
  Tb: 0.923,
  Dy: 0.912,
  Ho: 0.901,
  Er: 0.89,
  Tm: 0.88,
  Yb: 0.868,
  Lu: 0.861,
  Hf: 0.71,
  Ta: 0.64,
  W: 0.60,
  Re: 0.58,
  Os: 0.63,
  Ir: 0.625,
  Pt: 0.80,
  Au: 0.85,
  Hg: 1.02,
  Tl: 1.50,
  Pb: 1.19,
  Bi: 1.03,
  Th: 0.94,
  U: 0.89,
});

/** Shannon (1976) effective ionic radii guardrail table for CN=12 A-site cations (Angstroms). */
export const SHANNON_CATION_RADII_CN12: Readonly<Record<string, number>> = Object.freeze({
  Na: 1.39,
  K: 1.64,
  Rb: 1.72,
  Cs: 1.88,
  Ca: 1.34,
  Sr: 1.44,
  Ba: 1.61,
  La: 1.36,
  Ce: 1.34,
  Nd: 1.27,
  Sm: 1.24,
  Gd: 1.22,
  Ag: 1.48,
  Tl: 1.70,
  Pb: 1.49,
  Bi: 1.38,
});

/** Shannon (1976) effective ionic radii guardrail table for CN=6 anions (Angstroms). */
export const SHANNON_ANION_RADII_CN6: Readonly<Record<string, number>> = Object.freeze({
  F: 1.33,
  Cl: 1.81,
  Br: 1.96,
  I: 2.20,
  O: 1.40,
  S: 1.84,
  Se: 1.98,
  Te: 2.21,
  N: 1.46,
  P: 2.12,
  As: 2.22,
});

/** Maximum reasonable covalent coordination number for light covalent elements. */
export const MAX_COVALENT_COORDINATION: Readonly<Record<string, number>> = Object.freeze({
  H: 1,
  F: 1,
  Cl: 1,
  Br: 1,
  I: 1,
  O: 2,
  C: 4,
  N: 4,
  B: 4,
  Si: 4,
  P: 5,
  S: 6,
});

/**
 * Normalize an element label (e.g., "Pb_d", "Br1", "Fe.pv") into a standard symbol
 * for chemistry table lookups without depending on `src/core/elements.ts`.
 */
export function normalizeChemistrySymbol(raw: string): string {
  const head = raw.trim().split(/[_./:+-]/, 1)[0] ?? '';
  const letters = head.replace(/\d+$/, '');
  if (!/^[A-Za-z]{1,2}$/.test(letters)) {
    return raw.trim();
  }
  return letters.charAt(0).toUpperCase() + letters.slice(1).toLowerCase();
}

export function getCorderoCovalentRadius(element: string): number {
  const sym = normalizeChemistrySymbol(element);
  return CORDERO_COVALENT_RADII[sym] ?? DEFAULT_UNKNOWN_CHEM_COVALENT_RADIUS;
}

export function getPaulingElectronegativity(element: string): number {
  const sym = normalizeChemistrySymbol(element);
  return PAULING_ELECTRONEGATIVITY[sym] ?? DEFAULT_UNKNOWN_ELECTRONEGATIVITY;
}

export function getElectronegativityDifference(elementA: string, elementB: string): number {
  return Math.abs(
    getPaulingElectronegativity(elementA) - getPaulingElectronegativity(elementB),
  );
}

export function getElementChemicalCategory(element: string): ElementChemicalCategory {
  const sym = normalizeChemistrySymbol(element);
  if (ALKALI_SET.has(sym)) return 'alkali';
  if (HEAVY_ALKALINE_EARTH_SET.has(sym)) return 'heavy-alkaline-earth';
  if (LIGHT_ALKALINE_EARTH_SET.has(sym)) return 'light-alkaline-earth';
  if (METALLOID_SET.has(sym)) return 'metalloid';
  if (NONMETAL_COVALENT_SET.has(sym)) return 'nonmetal-covalent';
  if (ANION_CHALCOGEN_HALOGEN_SET.has(sym)) return 'anion-chalcogen-halogen';
  if (NOBLE_GAS_SET.has(sym)) return 'noble-gas';
  return 'framework-metal';
}

export function isMetallicCategory(cat: ElementChemicalCategory): boolean {
  return (
    cat === 'alkali' ||
    cat === 'heavy-alkaline-earth' ||
    cat === 'light-alkaline-earth' ||
    cat === 'framework-metal'
  );
}

export function isASiteCategory(cat: ElementChemicalCategory): boolean {
  return cat === 'alkali' || cat === 'heavy-alkaline-earth';
}

export function isFrameworkCenterCategory(cat: ElementChemicalCategory): boolean {
  return (
    cat === 'framework-metal' ||
    cat === 'light-alkaline-earth' ||
    cat === 'metalloid'
  );
}

export function isAnionLikeElement(element: string): boolean {
  const sym = normalizeChemistrySymbol(element);
  const cat = getElementChemicalCategory(sym);
  return cat === 'anion-chalcogen-halogen' || sym === 'N' || sym === 'P' || sym === 'As' || sym === 'Te';
}

export function isPureMolecularBfsElement(element: string): boolean {
  return MOLECULAR_BFS_ELEMENTS.has(normalizeChemistrySymbol(element));
}

export function isPureMolecularBfsPair(elementA: string, elementB: string): boolean {
  return isPureMolecularBfsElement(elementA) && isPureMolecularBfsElement(elementB);
}

export function getMaxCovalentCoordination(element: string): number | undefined {
  const sym = normalizeChemistrySymbol(element);
  return MAX_COVALENT_COORDINATION[sym];
}

/**
 * Order a heteronuclear element pair directionally:
 * - For metal + anion-like pairs (including Te in PbTe/AuTe2/PtTe2), places the metal as
 *   `elementA` (center/cation) and the anion-like element as `elementB` (ligand/anion).
 * - Otherwise uses Pauling electronegativity (`elementA` lower, `elementB` higher).
 * - Ties break alphabetically.
 */
export function orderBondPairElements(
  el1: string,
  el2: string,
): readonly [string, string] {
  if (el1 === el2) {
    return [el1, el2];
  }
  const isMetal1 = isMetallicCategory(getElementChemicalCategory(el1));
  const isMetal2 = isMetallicCategory(getElementChemicalCategory(el2));
  const isAnion1 = isAnionLikeElement(el1);
  const isAnion2 = isAnionLikeElement(el2);
  if (isMetal1 && !isMetal2 && isAnion2) {
    return [el1, el2];
  }
  if (isMetal2 && !isMetal1 && isAnion1) {
    return [el2, el1];
  }
  const chi1 = getPaulingElectronegativity(el1);
  const chi2 = getPaulingElectronegativity(el2);
  if (Math.abs(chi1 - chi2) > 1e-9) {
    return chi1 < chi2 ? [el1, el2] : [el2, el1];
  }
  return el1 <= el2 ? [el1, el2] : [el2, el1];
}

/**
 * Look up the Shannon ionic radius sum (r_cation + r_anion) in Angstroms for a
 * cation-anion pair if both entries exist in the guardrail table.
 */
export function getShannonIonicSum(
  elementA: string,
  elementB: string,
  preferCn12 = false,
): number | undefined {
  const [center, ligand] = orderBondPairElements(elementA, elementB);
  const symCenter = normalizeChemistrySymbol(center);
  const symLigand = normalizeChemistrySymbol(ligand);
  const rAnion = SHANNON_ANION_RADII_CN6[symLigand];
  if (rAnion === undefined) {
    return undefined;
  }
  const rCation = preferCn12
    ? (SHANNON_CATION_RADII_CN12[symCenter] ?? SHANNON_CATION_RADII_CN6[symCenter])
    : (SHANNON_CATION_RADII_CN6[symCenter] ?? SHANNON_CATION_RADII_CN12[symCenter]);
  if (rCation === undefined) {
    return undefined;
  }
  return rCation + rAnion;
}
