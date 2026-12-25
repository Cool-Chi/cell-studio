import { describe, expect, it } from 'vitest';
import {
  ELEMENTS,
  covalentRadius,
  getElement,
  getElementByZ,
  normalizeElementSymbol,
} from '../../src/core/elements';
import { CORDERO_COVALENT_RADII } from '../../src/viewer/bondChemistry';

describe('periodic table', () => {
  it('contains Z = 1–118 with unique symbols and positive radii', () => {
    expect(ELEMENTS).toHaveLength(118);
    ELEMENTS.forEach((e, i) => {
      expect(e.z).toBe(i + 1);
      expect(e.covalentRadius).toBeGreaterThan(0);
    });
    expect(new Set(ELEMENTS.map((e) => e.symbol)).size).toBe(118);
  });

  it('looks up elements by symbol and Z', () => {
    expect(getElement('Pb')?.z).toBe(82);
    expect(getElementByZ(55)?.symbol).toBe('Cs');
    expect(getElementByZ(118)?.symbol).toBe('Og');
    expect(getElementByZ(0)).toBeUndefined();
    expect(getElementByZ(119)).toBeUndefined();
    expect(covalentRadius('C')).toBeCloseTo(0.76, 10);
    expect(covalentRadius('Xx')).toBeUndefined();
  });

  it('keeps all 118 covalent radii identical to bondChemistry CORDERO_COVALENT_RADII', () => {
    expect(Object.keys(CORDERO_COVALENT_RADII)).toHaveLength(118);
    for (const el of ELEMENTS) {
      const bondChemRadius = CORDERO_COVALENT_RADII[el.symbol];
      expect(bondChemRadius, `missing radius for ${el.symbol}`).toBeDefined();
      expect(Math.abs(el.covalentRadius - bondChemRadius!)).toBeLessThan(1e-12);
    }
  });

  it('locks key Cordero (2008) covalent radii for core perovskite and semiconductor elements', () => {
    const expectedCordero: Readonly<Record<string, number>> = {
      H: 0.31,
      C: 0.76,
      N: 0.71,
      O: 0.66,
      Si: 1.11,
      S: 1.05,
      Cl: 1.02,
      Ti: 1.60,
      Mn: 1.39,
      Fe: 1.32,
      Ge: 1.20,
      Br: 1.20,
      Sr: 1.95,
      Sn: 1.39,
      I: 1.39,
      Cs: 2.44,
      Ba: 2.15,
      Pb: 1.46,
    };

    for (const [symbol, expectedRadius] of Object.entries(expectedCordero)) {
      expect(covalentRadius(symbol), `core radius for ${symbol}`).toBeCloseTo(expectedRadius, 12);
      expect(CORDERO_COVALENT_RADII[symbol], `bondChemistry radius for ${symbol}`).toBeCloseTo(
        expectedRadius,
        12,
      );
    }
  });
});

describe('normalizeElementSymbol', () => {
  it.each([
    ['Pb_d', 'Pb'],
    ['Cs_sv', 'Cs'],
    ['O_s', 'O'],
    ['Os', 'Os'],
    ['Fe1', 'Fe'],
    ['S1', 'S'],
    ['H2', 'H'],
    ['Fe.pv', 'Fe'],
    ['Ca:1', 'Ca'],
    ['Ga/d', 'Ga'],
    ['PB', 'Pb'],
    ['br', 'Br'],
    ['  Sn  ', 'Sn'],
    ['Ni', 'Ni'],
    ['Te', 'Te'],
  ])('normalizes %s → %s', (raw, expected) => {
    expect(normalizeElementSymbol(raw)).toEqual({ element: expected, isKnown: true });
  });

  it.each(['X1', 'X', 'Xx', 'Nitrogen', 'Test', 'Lead_d', '', '_d', '12', 'Fe1a'])(
    'marks %j as unknown and returns the raw label',
    (raw) => {
      expect(normalizeElementSymbol(raw)).toEqual({ element: raw, isKnown: false });
    },
  );
});
