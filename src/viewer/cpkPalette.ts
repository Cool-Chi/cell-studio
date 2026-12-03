/**
 * Standard Jmol/CPK color palette (Z = 1–118) and display radius helpers.
 *
 * Reuses covalent radii from `../core/elements` without duplicating periodic
 * table radius data.
 */
import { ELEMENTS, covalentRadius, normalizeElementSymbol } from '../core';
import type { ViewerSettings } from './types';

export const DEFAULT_UNKNOWN_COLOR = '#A855F7';
export const DEFAULT_UNKNOWN_COVALENT_RADIUS = 1.2;
export const SPACE_FILLING_RADIUS_FACTOR = 1.45;

/**
 * Standard CPK / Jmol hex colors ordered by atomic number Z = 1..118.
 */
const JMOL_HEX_BY_Z: readonly string[] = [
  // Period 1 (Z = 1–2): H, He
  '#FFFFFF', '#D9FFFF',
  // Period 2 (Z = 3–10): Li..Ne
  '#CC80FF', '#C2FF00', '#FFB5B5', '#909090', '#3050F8', '#FF0D0D', '#90E050', '#B3E3F5',
  // Period 3 (Z = 11–18): Na..Ar
  '#AB5CF2', '#8AFF00', '#BFA6A6', '#F0C8A0', '#FF8000', '#FFFF30', '#1FF01F', '#80D1E3',
  // Period 4 (Z = 19–36): K..Kr
  '#8F40D4', '#3DFF00', '#E6E6E6', '#BFC2C7', '#A6A6AB', '#8A99C7', '#9C7AC7', '#E06633',
  '#F090A0', '#50D050', '#C88033', '#7D80B0', '#C28F8F', '#668F8F', '#BD80E3', '#FFA100',
  '#A62929', '#5CB8D1',
  // Period 5 (Z = 37–54): Rb..Xe
  '#702EB0', '#00FF00', '#94FFFF', '#94E0E0', '#73C2C9', '#54B5B5', '#3B9E9E', '#248F8F',
  '#0A7D8C', '#006985', '#C0C0C0', '#FFD98F', '#A67573', '#668080', '#9E63B5', '#D47A00',
  '#940094', '#429EB0',
  // Period 6 (Z = 55–86): Cs..Rn
  '#57178F', '#00C900',
  // Lanthanides (Z = 57–71): La..Lu
  '#70D4FF', '#FFFFC7', '#D9FFC7', '#C7FFC7', '#A3FFC7', '#8FFFC7', '#61FFC7', '#45FFC7',
  '#30FFC7', '#1FFFC7', '#00FF9C', '#00E675', '#00D452', '#00BF38', '#00AB24',
  // Hf..Rn (Z = 72–86)
  '#4DC2FF', '#4DA6FF', '#2194D6', '#267DAB', '#266696', '#175487', '#D0D0E0', '#FFD123',
  '#B8B8D0', '#A6544D', '#575961', '#9E4FB5', '#AB5C00', '#754F45', '#428296',
  // Period 7 (Z = 87–118): Fr..Og
  '#420066', '#007D00',
  // Actinides (Z = 89–103): Ac..Lr
  '#70ABFA', '#00BAFF', '#00A1FF', '#008FFF', '#0080FF', '#006BFF', '#545CF2', '#785CE3',
  '#8A4FE3', '#A136D4', '#B31FD4', '#B31FBA', '#B30DA6', '#BD0D87', '#C70066',
  // Superheavy transactinides (Z = 104–118): Rf..Og
  '#CC0059', '#D1004F', '#D90045', '#E00038', '#E6002E', '#EB0026', '#EB0026', '#EB0026',
  '#EB0026', '#EB0026', '#EB0026', '#EB0026', '#EB0026', '#EB0026', '#EB0026',
];

const CPK_BY_SYMBOL: ReadonlyMap<string, string> = new Map(
  ELEMENTS.map((el, i) => [el.symbol, JMOL_HEX_BY_Z[i] ?? DEFAULT_UNKNOWN_COLOR]),
);

/** Exported immutable symbol-to-hex lookup table for Z = 1–118. */
export const CPK_PALETTE: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(CPK_BY_SYMBOL),
);

/**
 * Look up the standard CPK/Jmol hex color for an element symbol or VASP label.
 * Falls back to `#A855F7` for unknown labels.
 */
export function getElementColor(element: string): string {
  const direct = CPK_BY_SYMBOL.get(element);
  if (direct !== undefined) return direct;
  const normalized = normalizeElementSymbol(element);
  if (normalized.isKnown) {
    return CPK_BY_SYMBOL.get(normalized.element) ?? DEFAULT_UNKNOWN_COLOR;
  }
  return DEFAULT_UNKNOWN_COLOR;
}

/**
 * Resolve covalent radius (Å) for an element symbol or VASP label, falling
 * back to `1.2 Å` when unknown.
 */
export function getCovalentRadiusOrDefault(element: string): number {
  const direct = covalentRadius(element);
  if (direct !== undefined) return direct;
  const normalized = normalizeElementSymbol(element);
  if (normalized.isKnown) {
    return covalentRadius(normalized.element) ?? DEFAULT_UNKNOWN_COVALENT_RADIUS;
  }
  return DEFAULT_UNKNOWN_COVALENT_RADIUS;
}

/**
 * Compute rendered atom sphere radius (Å) according to display style:
 * - `ball-and-stick`: `rCov * settings.atomRadiusScale`
 * - `space-filling`: `rCov * 1.45`
 * - `stick`: `settings.bondRadius`
 */
export function getDisplayRadius(element: string, settings: ViewerSettings): number {
  if (settings.style === 'stick') {
    return settings.bondRadius;
  }
  const rCov = getCovalentRadiusOrDefault(element);
  if (settings.style === 'space-filling') {
    return rCov * SPACE_FILLING_RADIUS_FACTOR;
  }
  return rCov * settings.atomRadiusScale;
}
