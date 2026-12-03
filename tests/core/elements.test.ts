import { describe, expect, it } from 'vitest';
import {
  ELEMENTS,
  covalentRadius,
  getElement,
  getElementByZ,
  normalizeElementSymbol,
} from '../../src/core/elements';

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
