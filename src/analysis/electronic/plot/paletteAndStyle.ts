/**
 * Orbital line styles, theme palettes (including Publication Light),
 * minimum SVG typography floor (>= 13), RGB mixing/quantization, and
 * projection channel matching for electronic structure plots.
 *
 * Pure TypeScript: zero React, DOM, Three.js, Node, or WASM dependencies.
 */
import {
  getOrbitalIndicesForShell,
  getOrbitalShell,
  normalizeOrbitalLabel,
  type OrbitalShell,
} from '../types';
import type {
  PlotFontSizes,
  PlotLineStyle,
  PlotProjectionChannel,
  PlotThemeColors,
  PlotThemeMode,
  ResolvedChannelMatcher,
  RgbColor,
} from './types';

export const MIN_SVG_FONT_SIZE = 13;

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/**
 * Assign distinct default stroke line styles by angular momentum shell for PDOS curves:
 * - 'tot' / 's' -> 'solid'
 * - 'p' (and px, py, pz) -> 'dashed'
 * - 'd' (and dxy..dx2-y2) -> 'dotted'
 * - 'f' (and f-suborbitals) -> 'dash-dot'
 */
export function resolveOrbitalLineStyle(orbital: string): PlotLineStyle {
  const shell = getOrbitalShell(orbital);
  if (shell === 'p') return 'dashed';
  if (shell === 'd') return 'dotted';
  if (shell === 'f') return 'dash-dot';
  return 'solid';
}

export function getStrokeDasharrayForLineStyle(
  style: PlotLineStyle,
): string | undefined {
  if (style === 'dashed') return '6 3.5';
  if (style === 'dotted') return '2.2 2.8';
  if (style === 'dash-dot') return '6.5 2.6 1.8 2.6';
  return undefined;
}

/**
 * Compute SVG viewBox font sizes clamped strictly >= 13 (ADR-039).
 */
export function computePlotFontSizes(fontScale: number): PlotFontSizes {
  const safeScale = fontScale < 0.9 ? 0.9 : fontScale > 1.35 ? 1.35 : fontScale;
  return {
    tick: Math.max(MIN_SVG_FONT_SIZE, Math.round(14 * safeScale)),
    axisTitle: Math.max(MIN_SVG_FONT_SIZE, Math.round(16 * safeScale)),
    legend: Math.max(MIN_SVG_FONT_SIZE, Math.round(13.5 * safeScale)),
    annotation: Math.max(MIN_SVG_FONT_SIZE, Math.round(13 * safeScale)),
  };
}

export function getPlotThemeColors(theme: PlotThemeMode): PlotThemeColors {
  if (theme === 'dark') {
    return {
      background: '#0F131A',
      frameStroke: '#D1D5DB',
      tickStroke: '#D1D5DB',
      textPrimary: '#F3F4F6',
      textSecondary: '#9CA3AF',
      gridLine: '#374151',
      fermiLine: '#9CA3AF',
      bandUpStroke: '#60A5FA',
      bandDownStroke: '#F87171',
      bandNeutral: '#6B7280',
      totalDosStroke: '#E5E7EB',
      totalDosFill: '#9CA3AF',
      gapAccent: '#F59E0B',
      vbmFill: '#0F131A',
      cbmFill: '#F59E0B',
      legendBg: '#161B24',
      legendBorder: '#374151',
    };
  }

  if (theme === 'publication-light') {
    return {
      background: '#FFFFFF',
      frameStroke: '#111827',
      tickStroke: '#111827',
      textPrimary: '#111827',
      textSecondary: '#374151',
      gridLine: '#9CA3AF',
      fermiLine: '#4B5563',
      bandUpStroke: '#1D4ED8',
      bandDownStroke: '#DC2626',
      bandNeutral: '#6B7280',
      totalDosStroke: '#111827',
      totalDosFill: '#9CA3AF',
      gapAccent: '#B45309',
      vbmFill: '#FFFFFF',
      cbmFill: '#B45309',
      legendBg: '#FFFFFF',
      legendBorder: '#D1D5DB',
    };
  }

  if (theme === 'transparent') {
    return {
      background: null,
      frameStroke: '#111827',
      tickStroke: '#111827',
      textPrimary: '#111827',
      textSecondary: '#374151',
      gridLine: '#9CA3AF',
      fermiLine: '#4B5563',
      bandUpStroke: '#1D4ED8',
      bandDownStroke: '#DC2626',
      bandNeutral: '#6B7280',
      totalDosStroke: '#111827',
      totalDosFill: '#9CA3AF',
      gapAccent: '#B45309',
      vbmFill: '#FFFFFF',
      cbmFill: '#B45309',
      legendBg: 'rgba(255,255,255,0.88)',
      legendBorder: '#D1D5DB',
    };
  }

  // Default UI light theme
  return {
    background: '#FFFFFF',
    frameStroke: '#18181B',
    tickStroke: '#18181B',
    textPrimary: '#18181B',
    textSecondary: '#52525B',
    gridLine: '#CBD5E1',
    fermiLine: '#52525B',
    bandUpStroke: '#2563EB',
    bandDownStroke: '#DC2626',
    bandNeutral: '#71717A',
    totalDosStroke: '#18181B',
    totalDosFill: '#94A3B8',
    gapAccent: '#D97706',
    vbmFill: '#FFFFFF',
    cbmFill: '#D97706',
    legendBg: '#FFFFFF',
    legendBorder: '#E4E4E7',
  };
}

export function parseHexToRgb(hex: string): RgbColor {
  const cleaned = hex.trim().replace(/^#/, '');
  if (cleaned.length === 3) {
    const r = Number.parseInt(cleaned[0]! + cleaned[0]!, 16);
    const g = Number.parseInt(cleaned[1]! + cleaned[1]!, 16);
    const b = Number.parseInt(cleaned[2]! + cleaned[2]!, 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return { r, g, b };
    }
  } else if (cleaned.length >= 6) {
    const r = Number.parseInt(cleaned.slice(0, 2), 16);
    const g = Number.parseInt(cleaned.slice(2, 4), 16);
    const b = Number.parseInt(cleaned.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return { r, g, b };
    }
  }
  return { r: 107, g: 114, b: 128 };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const cr = clampByte(Math.round(r));
  const cg = clampByte(Math.round(g));
  const cb = clampByte(Math.round(b));
  return (
    '#' +
    cr.toString(16).padStart(2, '0') +
    cg.toString(16).padStart(2, '0') +
    cb.toString(16).padStart(2, '0')
  );
}

function quantizeByte(v: number, step = 4): number {
  return clampByte(Math.round(v / step) * step);
}

export function rgbToQuantizedHex(r: number, g: number, b: number, step = 4): string {
  return rgbToHex(
    quantizeByte(r, step),
    quantizeByte(g, step),
    quantizeByte(b, step),
  );
}

export function matchChannelsToDataset(
  channels: readonly PlotProjectionChannel[],
  speciesNames: readonly string[],
  orbitalLabels: readonly string[],
): ResolvedChannelMatcher[] {
  const out: ResolvedChannelMatcher[] = [];
  const lowerSpecies = speciesNames.map((s) => s.trim().toLowerCase());
  const normalizedOrbitals = orbitalLabels.map(normalizeOrbitalLabel);

  for (const ch of channels) {
    if (!ch.enabled) continue;
    const targetSp = ch.species.trim().toLowerCase();
    let speciesIndex = lowerSpecies.indexOf(targetSp);
    if (speciesIndex < 0 && lowerSpecies.length === 1 && lowerSpecies[0] === 'all') {
      speciesIndex = 0;
    }
    if (speciesIndex < 0) continue;

    const normOrb = normalizeOrbitalLabel(ch.orbital);
    let orbitalIndices: number[] = [];
    if (
      normOrb === 'tot' ||
      normOrb === 'total' ||
      normOrb === 's' ||
      normOrb === 'p' ||
      normOrb === 'd' ||
      normOrb === 'f'
    ) {
      orbitalIndices = getOrbitalIndicesForShell(
        normalizedOrbitals,
        (normOrb === 'total' ? 'tot' : normOrb) as OrbitalShell,
      );
    } else {
      const idx = normalizedOrbitals.indexOf(normOrb);
      if (idx >= 0) orbitalIndices = [idx];
    }

    if (orbitalIndices.length === 0) continue;
    out.push({
      channel: ch,
      rgb: parseHexToRgb(ch.color),
      speciesIndex,
      orbitalIndices,
    });
  }

  return out;
}
