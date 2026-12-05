import { describe, expect, it } from 'vitest';
import { ELEMENTS } from '../../src/core';
import {
  COLOR_PALETTE_IDS,
  CPK_PALETTE,
  DEFAULT_UNKNOWN_COLOR,
  DEFAULT_VIEWER_SETTINGS,
  MUTED_PALETTE_OVERRIDES,
  VESTA_PALETTE_OVERRIDES,
  getDisplayRadius,
  getElementColor,
  getPaletteBaseColor,
  isValidHexColor,
  normalizeElementOverrides,
  normalizeHexColor,
  resolveElementColor,
} from '../../src/viewer';

describe('M9.5 element palettes and 3-tier resolution', () => {
  it('exposes valid #RRGGBB hex colors across all 3 palettes and falls back to CPK for unlisted elements', () => {
    expect(COLOR_PALETTE_IDS).toEqual(['cpk', 'vesta', 'muted']);

    for (const [el, hex] of Object.entries(VESTA_PALETTE_OVERRIDES)) {
      expect(isValidHexColor(hex), `VESTA ${el}`).toBe(true);
    }
    for (const [el, hex] of Object.entries(MUTED_PALETTE_OVERRIDES)) {
      expect(isValidHexColor(hex), `MUTED ${el}`).toBe(true);
    }

    // All 118 elements resolve cleanly under every palette
    for (const paletteId of COLOR_PALETTE_IDS) {
      for (const el of ELEMENTS) {
        expect(getPaletteBaseColor(el.symbol, paletteId)).toMatch(/^#[0-9A-F]{6}$/);
      }
    }

    // CPK matches original getElementColor 100%
    expect(getPaletteBaseColor('Cs', 'cpk')).toBe(CPK_PALETTE.Cs);
    expect(getPaletteBaseColor('Br', 'cpk')).toBe(getElementColor('Br'));

    // VESTA and Muted supply distinct custom tones for key perovskite elements
    expect(getPaletteBaseColor('Cs', 'vesta')).toBe(VESTA_PALETTE_OVERRIDES.Cs);
    expect(getPaletteBaseColor('Br', 'vesta')).toBe(VESTA_PALETTE_OVERRIDES.Br);
    expect(getPaletteBaseColor('Pb', 'muted')).toBe(MUTED_PALETTE_OVERRIDES.Pb);
    expect(getPaletteBaseColor('Cs', 'vesta')).not.toBe(CPK_PALETTE.Cs);
    expect(getPaletteBaseColor('O', 'muted')).not.toBe(CPK_PALETTE.O);

    // Unlisted rare elements gracefully fall back to CPK
    expect(VESTA_PALETTE_OVERRIDES.Eu).toBeUndefined();
    expect(MUTED_PALETTE_OVERRIDES.Eu).toBeUndefined();
    expect(getPaletteBaseColor('Eu', 'vesta')).toBe(CPK_PALETTE.Eu);
    expect(getPaletteBaseColor('Eu', 'muted')).toBe(CPK_PALETTE.Eu);

    // Unknown element falls back to DEFAULT_UNKNOWN_COLOR
    expect(getPaletteBaseColor('UnknownSite', 'vesta')).toBe(DEFAULT_UNKNOWN_COLOR);
  });

  it('enforces strict 3-tier precedence: Palette < Global < Per-Tab', () => {
    const vestaBr = getPaletteBaseColor('Br', 'vesta');

    // Tier 1: Base palette
    expect(resolveElementColor('Br', 'vesta')).toBe(vestaBr);

    // Tier 2: Global overrides palette
    expect(resolveElementColor('Br', 'vesta', { Br: '#112233' })).toBe('#112233');

    // Tier 3: Per-tab overrides global and palette
    expect(
      resolveElementColor('Br', 'vesta', { Br: '#112233' }, { Br: '#445566' }),
    ).toBe('#445566');

    // Lowercase and padded hex strings normalize to uppercase #RRGGBB
    expect(resolveElementColor('Pb_d', 'cpk', { Pb: ' #aa55ff ' })).toBe('#AA55FF');
    expect(resolveElementColor('Pb_d', 'cpk', { Pb: '#aa55ff' }, { Pb: ' #00ffaa ' })).toBe(
      '#00FFAA',
    );
  });

  it('validates hex colors and falls through safely on corrupt override values', () => {
    expect(isValidHexColor('#abcdef')).toBe(true);
    expect(isValidHexColor(' #123456 ')).toBe(true);
    expect(isValidHexColor('#123')).toBe(false);
    expect(isValidHexColor('123456')).toBe(false);
    expect(isValidHexColor('#GGGGGG')).toBe(false);
    expect(isValidHexColor(null)).toBe(false);
    expect(normalizeHexColor(' #0f9a2b ')).toBe('#0F9A2B');
    expect(normalizeHexColor('bad')).toBeNull();

    // Corrupt per-tab override falls back to valid global override
    expect(
      resolveElementColor('Pb', 'vesta', { Pb: '#224466' }, { Pb: 'not-a-hex' }),
    ).toBe('#224466');

    // Corrupt global and per-tab overrides fall back to palette color
    expect(
      resolveElementColor('Pb', 'vesta', { Pb: '#123' }, { Pb: '' }),
    ).toBe(VESTA_PALETTE_OVERRIDES.Pb);

    // normalizeElementOverrides drops corrupt entries and normalizes keys & hex
    expect(
      normalizeElementOverrides({
        ' Pb_d ': ' #1a2b3c ',
        Br: '#ff00aa',
        Cs: 'invalid',
        '': '#ffffff',
        O: 12345,
      }),
    ).toEqual({
      Pb: '#1A2B3C',
      Br: '#FF00AA',
    });
    expect(normalizeElementOverrides(null)).toEqual({});
    expect(normalizeElementOverrides(['#ffffff'])).toEqual({});
  });

  it('uses ball-and-stick radius scaling for polyhedral display style', () => {
    const ballRadius = getDisplayRadius('Cs', {
      ...DEFAULT_VIEWER_SETTINGS,
      style: 'ball-and-stick',
      atomRadiusScale: 0.45,
    });
    const polyRadius = getDisplayRadius('Cs', {
      ...DEFAULT_VIEWER_SETTINGS,
      style: 'polyhedral',
      atomRadiusScale: 0.45,
    });
    expect(polyRadius).toBe(ballRadius);
  });

  it('calibrates VESTA Cs, Br, Pb tones and slender default ball-and-stick bond ratio', () => {
    expect(getPaletteBaseColor('Cs', 'vesta')).toBe('#14E4B4');
    expect(getPaletteBaseColor('Br', 'vesta')).toBe('#9B4E1B');
    expect(getPaletteBaseColor('Pb', 'vesta')).toBe('#6A6E77');
    expect(DEFAULT_VIEWER_SETTINGS.bondRadius).toBe(0.09);
    expect(DEFAULT_VIEWER_SETTINGS.atomRadiusScale).toBe(0.45);
  });
});
