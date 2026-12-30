import { describe, expect, it } from 'vitest';
import {
  createOrbitalBasis,
  ORBITAL_LABELS_LORBIT10,
  ORBITAL_LABELS_LORBIT10_F,
  ORBITAL_LABELS_LORBIT11,
  type DosData,
  type ProjectedBandData,
} from '../../src/analysis/electronic';
import {
  applyElectronicChannelColorOverride,
  applyLockedColorOverrides,
  applyProjectionPresetToChannels,
  buildFullCandidateChannels,
  deriveProjectionPresetMode,
  EMPTY_ELECTRONIC_COLOR_OVERRIDES,
  extractAvailableOrbitals,
  extractSpeciesForChannels,
  resolveElectronicChannelColor,
  resolveElectronicChannelCustomOverride,
  snapshotEffectiveProjectionColors,
  syncProjectionChannelsList,
  UNIVERSAL_ELECTRONIC_PALETTE,
} from '../../src/hooks/useElectronicWorkspace';

const MOCK_M95_PALETTE: Readonly<Record<string, string>> = {
  Pb: '#575961',
  I: '#940094',
  Cs: '#57178F',
  Br: '#A62929',
  Si: '#F0C8A0',
};

const resolvePalette = (symbol: string): string => MOCK_M95_PALETTE[symbol] ?? '#2563EB';

/** Independent closed-form WCAG 2.1 relative luminance and contrast ratio calculation. */
function computeWcagRelativeLuminance(hex: string): number {
  const clean = hex.replace(/^#/, '');
  expect(clean).toMatch(/^[0-9a-fA-F]{6}$/);
  const rSrgb = parseInt(clean.slice(0, 2), 16) / 255;
  const gSrgb = parseInt(clean.slice(2, 4), 16) / 255;
  const bSrgb = parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c: number): number =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  return 0.2126 * toLinear(rSrgb) + 0.7152 * toLinear(gSrgb) + 0.0722 * toLinear(bSrgb);
}

function computeWcagContrastRatio(hexA: string, hexB: string): number {
  const lumA = computeWcagRelativeLuminance(hexA);
  const lumB = computeWcagRelativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

function makeProjectedBandStub(
  speciesNames: readonly string[],
  orbitalLabels: readonly string[],
): ProjectedBandData {
  return {
    spinMode: 1,
    nKpoints: 1,
    nBands: 1,
    speciesNames,
    orbitalLabels,
    orbitalBasis: createOrbitalBasis(orbitalLabels),
    weightsUp: new Float32Array(Math.max(1, speciesNames.length * orbitalLabels.length)),
    weightsDown: null,
  };
}

function makeDosStub(
  hasPartial: boolean,
  speciesNames: readonly string[],
  orbitalLabels: readonly string[],
): DosData {
  return {
    spinMode: 1,
    nGrid: 2,
    eFermi: 0,
    energies: new Float64Array([-1, 1]),
    totalUp: new Float32Array([1, 1]),
    totalDown: null,
    hasPartial,
    speciesNames,
    orbitalLabels,
    orbitalBasis: hasPartial ? createOrbitalBasis(orbitalLabels) : null,
    partialUp: hasPartial
      ? new Float32Array(Math.max(1, speciesNames.length * orbitalLabels.length * 2))
      : null,
    partialDown: null,
  };
}

describe('Electronic projection channel two-tier custom color persistence', () => {
  it('inherits species-level custom color into untouched s/p/d shells when switching from By element to By shell', () => {
    // 1. User customizes Pb in "By element" mode (`Pb:tot`)
    const overrides = applyElectronicChannelColorOverride(
      EMPTY_ELECTRONIC_COLOR_OVERRIDES,
      'Pb:tot',
      '#FF2288',
    );

    // 2. Switching to "By s/p/d shell": all untouched Pb shells inherit #FF2288,
    //    while untouched I shells still inherit live M9.5 palette color (#940094)
    expect(resolveElectronicChannelColor('Pb', 's', overrides, resolvePalette)).toBe('#FF2288');
    expect(resolveElectronicChannelColor('Pb', 'p', overrides, resolvePalette)).toBe('#FF2288');
    expect(resolveElectronicChannelColor('Pb', 'd', overrides, resolvePalette)).toBe('#FF2288');
    expect(resolveElectronicChannelColor('I', 'p', overrides, resolvePalette)).toBe('#940094');
  });

  it('gives orbital-specific overrides precedence over species overrides and preserves both across preset round-trips', () => {
    // 1. User customizes Pb element color in "By element"
    let overrides = applyElectronicChannelColorOverride(
      EMPTY_ELECTRONIC_COLOR_OVERRIDES,
      'Pb:tot',
      '#FF2288',
    );
    // 2. User switches to "By s/p/d shell" and customizes Pb-p specifically
    overrides = applyElectronicChannelColorOverride(overrides, 'Pb:p', '#00AA77');

    // Pb-p uses orbital override; Pb-s and Pb-d continue inheriting Pb element override
    expect(resolveElectronicChannelColor('Pb', 'p', overrides, resolvePalette)).toBe('#00AA77');
    expect(resolveElectronicChannelColor('Pb', 's', overrides, resolvePalette)).toBe('#FF2288');
    expect(resolveElectronicChannelColor('Pb', 'd', overrides, resolvePalette)).toBe('#FF2288');

    // 3. Round-trip back to "By element": Pb:tot retains #FF2288
    expect(resolveElectronicChannelColor('Pb', 'tot', overrides, resolvePalette)).toBe('#FF2288');

    // 4. Round-trip back to "By s/p/d shell": Pb-p STILL retains #00AA77
    expect(resolveElectronicChannelColor('Pb', 'p', overrides, resolvePalette)).toBe('#00AA77');
    expect(resolveElectronicChannelCustomOverride('Pb', 'p', overrides)).toBe('#00AA77');
    expect(resolveElectronicChannelCustomOverride('I', 'tot', overrides)).toBeNull();
  });

  it('restores live M9.5 element palette when overrides are cleared (Reset to palette)', () => {
    let overrides = applyElectronicChannelColorOverride(
      EMPTY_ELECTRONIC_COLOR_OVERRIDES,
      'Pb:tot',
      '#FF2288',
    );
    overrides = applyElectronicChannelColorOverride(overrides, 'Pb:p', '#00AA77');

    // Clearing individual override or resetting to EMPTY_ELECTRONIC_COLOR_OVERRIDES
    const afterReset = EMPTY_ELECTRONIC_COLOR_OVERRIDES;
    expect(resolveElectronicChannelColor('Pb', 'tot', afterReset, resolvePalette)).toBe('#575961');
    expect(resolveElectronicChannelColor('Pb', 'p', afterReset, resolvePalette)).toBe('#575961');
    expect(resolveElectronicChannelCustomOverride('Pb', 'p', afterReset)).toBeNull();

    // Clearing only the orbital override falls back to the species override
    const afterOrbitalClear = applyElectronicChannelColorOverride(overrides, 'Pb:p', null);
    expect(resolveElectronicChannelColor('Pb', 'p', afterOrbitalClear, resolvePalette)).toBe(
      '#FF2288',
    );
  });
});

describe('Phase 1 Task 1: UNIVERSAL_ELECTRONIC_PALETTE WCAG contrast & PROCAR/DOSCAR union extraction', () => {
  it('exposes 12 unique mid-luminance colors achieving >= 3.0:1 WCAG contrast on both #FFFFFF and #0F131A', () => {
    expect(UNIVERSAL_ELECTRONIC_PALETTE).toHaveLength(12);
    expect(new Set(UNIVERSAL_ELECTRONIC_PALETTE).size).toBe(12);

    // Sanity-check independent closed-form contrast formula against black/white (21:1)
    expect(computeWcagContrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 5);

    for (const hex of UNIVERSAL_ELECTRONIC_PALETTE) {
      const vsWhite = computeWcagContrastRatio(hex, '#FFFFFF');
      const vsDarkCanvas = computeWcagContrastRatio(hex, '#0F131A');
      expect(vsWhite, `${hex} vs #FFFFFF contrast`).toBeGreaterThanOrEqual(3.0);
      expect(vsDarkCanvas, `${hex} vs #0F131A contrast`).toBeGreaterThanOrEqual(3.0);
    }
  });

  it('unions PROCAR (LORBIT=10) and partial DOSCAR (LORBIT=11) orbitals and species without duplicates', () => {
    const procar = makeProjectedBandStub(['Cs', 'Pb'], ORBITAL_LABELS_LORBIT10);
    const doscar = makeDosStub(true, ['Pb', 'Br'], ORBITAL_LABELS_LORBIT11);

    expect(extractSpeciesForChannels(procar, doscar)).toEqual(['Cs', 'Pb', 'Br']);
    expect(extractAvailableOrbitals(procar, doscar)).toEqual([
      's',
      'p',
      'd',
      'py',
      'pz',
      'px',
      'dxy',
      'dyz',
      'dz2',
      'dxz',
      'dx2-y2',
    ]);
  });

  it('filters fallback All when concrete species exist on either source and ignores DOSCAR when hasPartial is false (Q3)', () => {
    const procarAll = makeProjectedBandStub(['All'], ['s', 'p', 'd']);
    const dosConcrete = makeDosStub(true, ['Cs', 'Pb', 'I'], ['s', 'p', 'd']);
    const dosAll = makeDosStub(true, ['All'], ['s', 'p']);
    const dosNoPartial = makeDosStub(false, ['Ignored'], ['f']);

    expect(extractSpeciesForChannels(procarAll, dosConcrete)).toEqual(['Cs', 'Pb', 'I']);
    expect(extractSpeciesForChannels(makeProjectedBandStub(['Si'], ['s', 'p']), dosAll)).toEqual([
      'Si',
    ]);
    expect(extractSpeciesForChannels(procarAll, dosAll)).toEqual(['All']);
    expect(extractSpeciesForChannels(procarAll, null)).toEqual(['All']);
    expect(extractSpeciesForChannels(null, dosNoPartial)).toEqual([]);
    expect(extractAvailableOrbitals(procarAll, dosNoPartial)).toEqual(['s', 'p', 'd']);
  });
});

describe('Phase 1 Task 2: Full-toggle candidate channel catalog and preset mode derivation', () => {
  it('builds complete species x orbital candidate catalogs with only tot enabled by default', () => {
    const lorbit10 = buildFullCandidateChannels(['Cs', 'Pb'], ORBITAL_LABELS_LORBIT10);
    expect(lorbit10.map((c) => c.id)).toEqual([
      'Cs:tot',
      'Cs:s',
      'Cs:p',
      'Cs:d',
      'Pb:tot',
      'Pb:s',
      'Pb:p',
      'Pb:d',
    ]);
    expect(lorbit10.filter((c) => c.enabled).map((c) => c.id)).toEqual(['Cs:tot', 'Pb:tot']);

    // LORBIT=11 expands main shells (s, p, d) followed by lm sub-orbitals
    const lorbit11 = buildFullCandidateChannels(['Pb'], ORBITAL_LABELS_LORBIT11);
    expect(lorbit11.map((c) => c.orbital)).toEqual([
      'tot',
      's',
      'p',
      'd',
      'py',
      'pz',
      'px',
      'dxy',
      'dyz',
      'dz2',
      'dxz',
      'dx2-y2',
    ]);
    expect(lorbit11.filter((c) => c.enabled).map((c) => c.id)).toEqual(['Pb:tot']);

    // f-orbital datasets include f main shell
    const withF = buildFullCandidateChannels(['La'], ORBITAL_LABELS_LORBIT10_F);
    expect(withF.map((c) => c.orbital)).toEqual(['tot', 's', 'p', 'd', 'f']);
  });

  it('syncProjectionChannelsList retains disabled orbitals and preserves enabled & customColor across species updates', () => {
    const initial = buildFullCandidateChannels(['Cs', 'Pb'], ORBITAL_LABELS_LORBIT10).map((ch) =>
      ch.id === 'Pb:p'
        ? { ...ch, enabled: true, customColor: '#0D9488' }
        : ch.id === 'Cs:tot'
          ? { ...ch, customColor: '#7C3AED' }
          : ch,
    );

    // Syncing onto CsPbI3 (Cs, Pb, I) keeps Cs & Pb states and adds I with full catalog (only I:tot enabled)
    const synced = syncProjectionChannelsList(initial, ['Cs', 'Pb', 'I'], ORBITAL_LABELS_LORBIT10);
    expect(synced).toHaveLength(12);
    expect(synced.find((c) => c.id === 'Pb:p')).toMatchObject({
      enabled: true,
      customColor: '#0D9488',
    });
    expect(synced.find((c) => c.id === 'Pb:tot')).toMatchObject({ enabled: true });
    expect(synced.find((c) => c.id === 'Pb:d')).toMatchObject({ enabled: false });
    expect(synced.find((c) => c.id === 'Cs:tot')).toMatchObject({
      enabled: true,
      customColor: '#7C3AED',
    });
    expect(synced.find((c) => c.id === 'I:tot')).toMatchObject({ enabled: true });
    expect(synced.find((c) => c.id === 'I:p')).toMatchObject({ enabled: false });
  });

  it('derives by-element, by-shell, and custom preset modes and switches presets non-destructively', () => {
    const species = ['Pb', 'Br'];
    const orbitals = ORBITAL_LABELS_LORBIT11;
    const base = buildFullCandidateChannels(species, orbitals).map((ch) =>
      ch.id === 'Pb:p' ? { ...ch, customColor: '#EA580C' } : ch,
    );

    expect(deriveProjectionPresetMode(base, orbitals)).toBe('by-element');

    // Apply by-shell: keeps full catalog length (2 * 12 = 24) and customColor, enables only s/p/d
    const byShell = applyProjectionPresetToChannels(base, 'by-shell', species, orbitals);
    expect(byShell).toHaveLength(base.length);
    expect(byShell.filter((c) => c.enabled).map((c) => c.id)).toEqual([
      'Pb:s',
      'Pb:p',
      'Pb:d',
      'Br:s',
      'Br:p',
      'Br:d',
    ]);
    expect(byShell.find((c) => c.id === 'Pb:p')?.customColor).toBe('#EA580C');
    expect(deriveProjectionPresetMode(byShell, orbitals)).toBe('by-shell');

    // Coexisting tot + sub-orbital yields 'custom'
    const coexisting = byShell.map((c) => (c.id === 'Pb:tot' ? { ...c, enabled: true } : c));
    expect(deriveProjectionPresetMode(coexisting, orbitals)).toBe('custom');

    // Enabling an lm sub-orbital yields 'custom'
    const withLm = base.map((c) => (c.id === 'Pb:px' ? { ...c, enabled: true } : c));
    expect(deriveProjectionPresetMode(withLm, orbitals)).toBe('custom');

    // All disabled yields 'custom'
    const allOff = base.map((c) => ({ ...c, enabled: false }));
    expect(deriveProjectionPresetMode(allOff, orbitals)).toBe('custom');

    // Switching back to by-element restores only tot enabled while retaining full catalog and customColor
    const backToElement = applyProjectionPresetToChannels(withLm, 'by-element', species, orbitals);
    expect(backToElement).toHaveLength(base.length);
    expect(backToElement.filter((c) => c.enabled).map((c) => c.id)).toEqual(['Pb:tot', 'Br:tot']);
    expect(backToElement.find((c) => c.id === 'Pb:p')?.customColor).toBe('#EA580C');
    expect(deriveProjectionPresetMode(backToElement, orbitals)).toBe('by-element');
  });
});

describe('Phase 1 Task 3: Pure color-lock snapshot and non-destructive merge helpers', () => {
  it('snapshots effective colors of all active species and merges selectively across identical, partial, and disjoint targets', () => {
    const channelsA = buildFullCandidateChannels(['Cs', 'Pb', 'Br'], ORBITAL_LABELS_LORBIT10);
    const overridesA = applyElectronicChannelColorOverride(
      applyElectronicChannelColorOverride(EMPTY_ELECTRONIC_COLOR_OVERRIDES, 'Pb:tot', '#DC2626'),
      'Pb:p',
      '#059669',
    );

    const locked = snapshotEffectiveProjectionColors(channelsA, overridesA, resolvePalette);
    expect(locked).toEqual({
      species: { Cs: '#57178F', Pb: '#DC2626', Br: '#A62929' },
      channels: { 'Pb:p': '#059669' },
    });

    // Partial overlap CsPbBr3 -> CsPbI3: Cs & Pb locked, stale Pb:d cleared in overlay, I untouched, Br preserved in locked
    const channelsB = buildFullCandidateChannels(['Cs', 'Pb', 'I'], ORBITAL_LABELS_LORBIT10);
    const baseB = {
      species: { Pb: '#111111', I: '#7C3AED' },
      channels: { 'Pb:d': '#999999' },
    };
    const mergedB = applyLockedColorOverrides(baseB, locked, ['Cs', 'Pb', 'I'], channelsB);
    expect(mergedB).toEqual({
      species: { Cs: '#57178F', Pb: '#DC2626', I: '#7C3AED' },
      channels: { 'Pb:p': '#059669' },
    });
    // Original locked table retains Br untouched
    expect(locked.species.Br).toBe('#A62929');

    // Disjoint Si: locked table untouched and Si base overrides untouched
    const channelsSi = buildFullCandidateChannels(['Si'], ORBITAL_LABELS_LORBIT10);
    const mergedSi = applyLockedColorOverrides(
      EMPTY_ELECTRONIC_COLOR_OVERRIDES,
      locked,
      ['Si'],
      channelsSi,
    );
    expect(mergedSi).toEqual(EMPTY_ELECTRONIC_COLOR_OVERRIDES);
  });
});
