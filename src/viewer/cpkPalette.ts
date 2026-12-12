/**
 * Element color palettes (CPK/Jmol, VESTA, Muted), 3-tier color resolution,
 * and display radius helpers.
 *
 * Reuses covalent radii from `../core/elements` without duplicating periodic
 * table radius data.
 */
import { ELEMENTS, covalentRadius, normalizeElementSymbol } from '../core';
import type { ColorPaletteId, ViewerSettings } from './types';

export const DEFAULT_UNKNOWN_COLOR = '#A855F7';
export const DEFAULT_UNKNOWN_COVALENT_RADIUS = 1.2;
export const SPACE_FILLING_RADIUS_FACTOR = 1.45;

export const COLOR_PALETTE_IDS: readonly ColorPaletteId[] = Object.freeze([
  'cpk',
  'vesta',
  'muted',
]);

export const VALID_COLOR_PALETTES: ReadonlySet<ColorPaletteId> = new Set<ColorPaletteId>(
  COLOR_PALETTE_IDS,
);

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Standard CPK / Jmol hex colors ordered by atomic number Z = 1..118.
 */
const JMOL_HEX_BY_Z: readonly string[] = [
  // Period 1 (Z = 1-2): H, He
  '#FFFFFF', '#D9FFFF',
  // Period 2 (Z = 3-10): Li..Ne
  '#CC80FF', '#C2FF00', '#FFB5B5', '#909090', '#3050F8', '#FF0D0D', '#90E050', '#B3E3F5',
  // Period 3 (Z = 11-18): Na..Ar
  '#AB5CF2', '#8AFF00', '#BFA6A6', '#F0C8A0', '#FF8000', '#FFFF30', '#1FF01F', '#80D1E3',
  // Period 4 (Z = 19-36): K..Kr
  '#8F40D4', '#3DFF00', '#E6E6E6', '#BFC2C7', '#A6A6AB', '#8A99C7', '#9C7AC7', '#E06633',
  '#F090A0', '#50D050', '#C88033', '#7D80B0', '#C28F8F', '#668F8F', '#BD80E3', '#FFA100',
  '#A62929', '#5CB8D1',
  // Period 5 (Z = 37-54): Rb..Xe
  '#702EB0', '#00FF00', '#94FFFF', '#94E0E0', '#73C2C9', '#54B5B5', '#3B9E9E', '#248F8F',
  '#0A7D8C', '#006985', '#C0C0C0', '#FFD98F', '#A67573', '#668080', '#9E63B5', '#D47A00',
  '#940094', '#429EB0',
  // Period 6 (Z = 55-86): Cs..Rn
  '#57178F', '#00C900',
  // Lanthanides (Z = 57-71): La..Lu
  '#70D4FF', '#FFFFC7', '#D9FFC7', '#C7FFC7', '#A3FFC7', '#8FFFC7', '#61FFC7', '#45FFC7',
  '#30FFC7', '#1FFFC7', '#00FF9C', '#00E675', '#00D452', '#00BF38', '#00AB24',
  // Hf..Rn (Z = 72-86)
  '#4DC2FF', '#4DA6FF', '#2194D6', '#267DAB', '#266696', '#175487', '#D0D0E0', '#FFD123',
  '#B8B8D0', '#A6544D', '#575961', '#9E4FB5', '#AB5C00', '#754F45', '#428296',
  // Period 7 (Z = 87-118): Fr..Og
  '#420066', '#007D00',
  // Actinides (Z = 89-103): Ac..Lr
  '#70ABFA', '#00BAFF', '#00A1FF', '#008FFF', '#0080FF', '#006BFF', '#545CF2', '#785CE3',
  '#8A4FE3', '#A136D4', '#B31FD4', '#B31FBA', '#B30DA6', '#BD0D87', '#C70066',
  // Superheavy transactinides (Z = 104-118): Rf..Og
  '#CC0059', '#D1004F', '#D90045', '#E00038', '#E6002E', '#EB0026', '#EB0026', '#EB0026',
  '#EB0026', '#EB0026', '#EB0026', '#EB0026', '#EB0026', '#EB0026', '#EB0026',
];

const CPK_BY_SYMBOL: ReadonlyMap<string, string> = new Map(
  ELEMENTS.map((el, i) => [el.symbol, JMOL_HEX_BY_Z[i] ?? DEFAULT_UNKNOWN_COLOR]),
);

/** Exported immutable symbol-to-hex lookup table for Z = 1..118. */
export const CPK_PALETTE: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(CPK_BY_SYMBOL),
);

/**
 * VESTA scientific crystallography palette overrides for common inorganic,
 * perovskite, oxide, and halide elements. Unlisted elements fall back to CPK.
 */
export const VESTA_PALETTE_OVERRIDES: Readonly<Record<string, string>> = Object.freeze({
  H: '#F5D5D5',
  Li: '#9C7AE6',
  B: '#E0A39A',
  C: '#804929',
  N: '#8FA8E8',
  O: '#E61414',
  F: '#8CE050',
  Na: '#F8D010',
  Mg: '#FA7814',
  Al: '#7FA8D9',
  Si: '#2E58C8',
  P: '#C080D8',
  S: '#F5D63D',
  Cl: '#1AD61A',
  K: '#9E44E6',
  Ca: '#5299E0',
  Ti: '#52B8F0',
  V: '#E02424',
  Cr: '#4D7AD1',
  Mn: '#963EB8',
  Fe: '#B87A3D',
  Co: '#3A66CC',
  Ni: '#8C99A6',
  Cu: '#3B78C4',
  Zn: '#7D80B8',
  Ga: '#5FA878',
  Ge: '#667D94',
  As: '#8A6EB8',
  Se: '#6BD94E',
  Br: '#9B4E1B',
  Rb: '#802CD4',
  Sr: '#18C22E',
  Zr: '#2CB88C',
  Nb: '#45B8A6',
  Ag: '#C8D0D8',
  In: '#C26E8C',
  Sn: '#755C8A',
  Sb: '#A65E99',
  Te: '#B8843B',
  I: '#731499',
  Cs: '#14E4B4',
  Ba: '#12A63C',
  La: '#5CC299',
  Pb: '#6A6E77',
  Bi: '#9E4FB5',
});

/**
 * Low-saturation publication-grade palette balanced for contrast on both
 * light porcelain and dark obsidian canvases. Unlisted elements fall back to CPK.
 */
export const MUTED_PALETTE_OVERRIDES: Readonly<Record<string, string>> = Object.freeze({
  H: '#D8DDE6',
  Li: '#B48EC7',
  Be: '#9FB870',
  B: '#D99B9B',
  C: '#666E78',
  N: '#5A7BB5',
  O: '#C85250',
  F: '#7DB38A',
  Na: '#C8A852',
  Mg: '#C98A55',
  Al: '#8DA3B8',
  Si: '#5E7BA6',
  P: '#C4895E',
  S: '#C7B55C',
  Cl: '#5FA36F',
  K: '#9372B8',
  Ca: '#6698BF',
  Ti: '#6B9EB8',
  V: '#B56E78',
  Cr: '#6E85B2',
  Mn: '#996699',
  Fe: '#B07B56',
  Co: '#5B76AD',
  Ni: '#7B968B',
  Cu: '#B5765C',
  Zn: '#7C82A6',
  Ga: '#729E8B',
  Ge: '#6E8791',
  As: '#8E75A8',
  Se: '#82A668',
  Br: '#9C5B4B',
  Rb: '#8B6BA8',
  Sr: '#5E9E75',
  Zr: '#5C9B94',
  Nb: '#649B9E',
  Mo: '#5C8A99',
  Ag: '#A6B0BA',
  Cd: '#C2A670',
  In: '#A87285',
  Sn: '#7E728F',
  Sb: '#946D8E',
  Te: '#A68356',
  I: '#7C548F',
  Cs: '#4F9A94',
  Ba: '#54946B',
  La: '#6CA394',
  Au: '#C4A654',
  Pb: '#5E6775',
  Bi: '#8C6499',
});

/**
 * Check whether an unknown value is a valid 6-digit `#RRGGBB` hex color string.
 */
export function isValidHexColor(hex: unknown): hex is string {
  return typeof hex === 'string' && HEX_COLOR_RE.test(hex.trim());
}

/**
 * Normalize a valid hex string into canonical uppercase `#RRGGBB`, or return `null`.
 */
export function normalizeHexColor(hex: unknown): string | null {
  if (!isValidHexColor(hex)) return null;
  return hex.trim().toUpperCase();
}

function canonicalElementKey(symbol: string): string {
  const trimmed = symbol.trim();
  if (trimmed.length === 0) return '';
  if (CPK_BY_SYMBOL.has(trimmed)) return trimmed;
  const normalized = normalizeElementSymbol(trimmed);
  return normalized.isKnown ? normalized.element : trimmed;
}

/**
 * Sanitize an arbitrary record of element color overrides, normalizing element
 * keys and uppercase `#RRGGBB` hex values while safely dropping corrupt entries.
 */
export function normalizeElementOverrides(raw: unknown): Record<string, string> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [rawKey, rawVal] of Object.entries(raw as Record<string, unknown>)) {
    const key = canonicalElementKey(rawKey);
    if (key.length === 0) continue;
    const validHex = normalizeHexColor(rawVal);
    if (validHex !== null) {
      out[key] = validHex;
    }
  }
  return out;
}

function lookupOverrideColor(
  overrides: Readonly<Record<string, string>> | undefined,
  canonicalKey: string,
  rawTrimmed: string,
): string | null {
  if (!overrides) return null;
  if (Object.prototype.hasOwnProperty.call(overrides, canonicalKey)) {
    const hex = normalizeHexColor(overrides[canonicalKey]);
    if (hex !== null) return hex;
  }
  if (rawTrimmed !== canonicalKey && Object.prototype.hasOwnProperty.call(overrides, rawTrimmed)) {
    const hex = normalizeHexColor(overrides[rawTrimmed]);
    if (hex !== null) return hex;
  }
  return null;
}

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
 * Look up the base palette color for an element symbol or VASP label under
 * `cpk`, `vesta`, or `muted` (unlisted elements fall back to CPK, then unknown color).
 */
export function getPaletteBaseColor(
  element: string,
  paletteId: ColorPaletteId = 'cpk',
): string {
  const key = canonicalElementKey(element);
  if (key.length === 0) return DEFAULT_UNKNOWN_COLOR;
  if (paletteId === 'vesta') {
    const vestaHex = VESTA_PALETTE_OVERRIDES[key];
    if (vestaHex !== undefined) return vestaHex;
  } else if (paletteId === 'muted') {
    const mutedHex = MUTED_PALETTE_OVERRIDES[key];
    if (mutedHex !== undefined) return mutedHex;
  }
  return CPK_BY_SYMBOL.get(key) ?? DEFAULT_UNKNOWN_COLOR;
}

/**
 * Resolve the effective `#RRGGBB` color for an element using 3-tier precedence:
 * `Palette < Global Overrides < Per-Tab Overrides`.
 * Invalid override values safely fall through to lower-priority tiers.
 */
export function resolveElementColor(
  symbol: string,
  paletteId: ColorPaletteId = 'cpk',
  globalOverrides?: Readonly<Record<string, string>>,
  tabOverrides?: Readonly<Record<string, string>>,
): string {
  const trimmed = symbol.trim();
  const key = canonicalElementKey(trimmed);
  if (key.length === 0) return DEFAULT_UNKNOWN_COLOR;

  const tabHex = lookupOverrideColor(tabOverrides, key, trimmed);
  if (tabHex !== null) return tabHex;

  const globalHex = lookupOverrideColor(globalOverrides, key, trimmed);
  if (globalHex !== null) return globalHex;

  return getPaletteBaseColor(key, paletteId);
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
 * - `ball-and-stick` / `polyhedral`: `rCov * settings.atomRadiusScale`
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
