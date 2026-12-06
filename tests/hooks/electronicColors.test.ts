import { describe, expect, it } from 'vitest';
import {
  applyElectronicChannelColorOverride,
  EMPTY_ELECTRONIC_COLOR_OVERRIDES,
  resolveElectronicChannelColor,
  resolveElectronicChannelCustomOverride,
} from '../../src/hooks/useElectronicWorkspace';

const MOCK_M95_PALETTE: Readonly<Record<string, string>> = {
  Pb: '#575961',
  I: '#940094',
  Cs: '#57178F',
};

const resolvePalette = (symbol: string): string => MOCK_M95_PALETTE[symbol] ?? '#2563EB';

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
