import { describe, expect, it } from 'vitest';
import {
  applyGaussianSmearing,
  getPartialDosIndex,
  parseDoscar,
} from '../../../src/analysis/electronic';

function trapezoidalIntegral(
  values: Float32Array | readonly number[],
  energies: Float64Array | readonly number[],
): number {
  let area = 0;
  for (let i = 0; i < values.length - 1; i++) {
    const de = (energies[i + 1] ?? 0) - (energies[i] ?? 0);
    area += 0.5 * ((values[i] ?? 0) + (values[i + 1] ?? 0)) * de;
  }
  return area;
}

describe('doscarParser', () => {
  it('parses ISPIN=1 LORBIT=10 DOSCAR and sums partial DOS by species order', () => {
    // 3 ions: Cs, Pb, Br (simplified) over 3 energy grid points
    const lines = [
      '    3    3    1    0',
      '  0.2000000E+02  0.5870000E-09  0.5870000E-09  0.5870000E-09  0.5000000E-15',
      '  1.0000000E-04',
      '  CAR',
      '  CsPbBr3',
      '   2.00000000  -2.00000000    3    0.50000000   1.00000000',
      // Total DOS (3 cols: E, dos, intDos)
      '  -2.000   1.0000E+00   0.0000E+00',
      '   0.000   2.5000E+00   2.0000E+00',
      '   2.000   0.5000E+00   4.0000E+00',
      // Ion 1 (Pb): s, p, d
      '   2.00000000  -2.00000000    3    0.50000000   1.00000000',
      '  -2.000   0.200   0.100   0.000',
      '   0.000   0.500   0.300   0.100',
      '   2.000   0.100   0.400   0.000',
      // Ion 2 (Br)
      '   2.00000000  -2.00000000    3    0.50000000   1.00000000',
      '  -2.000   0.100   0.300   0.000',
      '   0.000   0.050   0.700   0.000',
      '   2.000   0.000   0.100   0.000',
      // Ion 3 (Br)
      '   2.00000000  -2.00000000    3    0.50000000   1.00000000',
      '  -2.000   0.100   0.400   0.000',
      '   0.000   0.050   0.800   0.000',
      '   2.000   0.000   0.200   0.000',
    ].join('\n');

    const dos = parseDoscar(lines, { speciesPerIon: ['Pb', 'Br', 'Br'] });
    expect(dos.spinMode).toBe(1);
    expect(dos.nGrid).toBe(3);
    expect(dos.eFermi).toBeCloseTo(0.5, 6);
    expect(dos.totalUp[1]).toBeCloseTo(2.5, 5);
    expect(dos.totalDown).toBeNull();
    expect(dos.hasPartial).toBe(true);
    expect(dos.speciesNames).toEqual(['Pb', 'Br']);
    expect(dos.orbitalLabels).toEqual(['s', 'p', 'd']);
    expect(dos.orbitalBasis?.lorbit).toBe(10);

    // Br (species 1), p (orbital 1), grid 1: 0.700 + 0.800 = 1.500
    const brPIdx = getPartialDosIndex(1, 1, 1, 3, 3);
    expect(dos.partialUp![brPIdx]).toBeCloseTo(1.5, 5);

    // Without speciesPerIon, all ions merge into ['All']
    const fallbackDos = parseDoscar(lines);
    expect(fallbackDos.speciesNames).toEqual(['All']);
    const allPIdx = getPartialDosIndex(0, 1, 1, 3, 3);
    expect(fallbackDos.partialUp![allPIdx]).toBeCloseTo(0.3 + 0.7 + 0.8, 5);
  });

  it('parses ISPIN=2 LORBIT=11 DOSCAR with spin-up and spin-down channels', () => {
    // 1 ion (Mn), 2 grid points, 9 orbitals * 2 spins = 18 partial data cols (19 total)
    const row0 = [-1.0, 0.1, 0.05, 0.2, 0.1, 0.3, 0.15, 0.4, 0.2, 0.5, 0.01, 0.6, 0.02, 0.7, 0.03, 0.8, 0.04, 0.9, 0.05].join(' ');
    const row1 = [1.0, 0.02, 0.1, 0.03, 0.2, 0.04, 0.3, 0.05, 0.4, 0.06, 0.5, 0.07, 0.6, 0.08, 0.7, 0.09, 0.8, 0.1, 0.9].join(' ');
    const text = [
      ' 1 1 1 0',
      ' 1.0 1.0 1.0 1.0 1.0',
      ' 1.0E-4',
      ' CAR',
      ' Mn-doped',
      ' 1.0 -1.0 2 0.1234 1.0',
      // Total DOS: 5 cols (E, up, dn, intUp, intDn)
      ' -1.0  4.50  0.65  0.0  0.0',
      '  1.0  0.54  4.50  5.0  5.0',
      // Ion 1 partial DOS
      ' 1.0 -1.0 2 0.1234 1.0',
      row0,
      row1,
    ].join('\n');

    const dos = parseDoscar(text, { speciesPerIon: ['Mn'] });
    expect(dos.spinMode).toBe(2);
    expect(dos.totalUp[0]).toBeCloseTo(4.5, 5);
    expect(dos.totalDown![0]).toBeCloseTo(0.65, 5);
    expect(dos.orbitalBasis?.lorbit).toBe(11);
    expect(dos.orbitalLabels).toEqual([
      's',
      'py',
      'pz',
      'px',
      'dxy',
      'dyz',
      'dz2',
      'dxz',
      'dx2-y2',
    ]);

    // Check dx2-y2 (orbital 8) at grid 0: up=0.9, down=0.05
    const idx0 = getPartialDosIndex(0, 8, 0, 9, 2);
    expect(dos.partialUp![idx0]).toBeCloseTo(0.9, 5);
    expect(dos.partialDown![idx0]).toBeCloseTo(0.05, 5);
  });

  it('safely extracts total orbital intensity from non-collinear SOC 37-column DOSCAR', () => {
    // 1 ion, 2 grid points, 9 orbitals * 4 (tot, mx, my, mz) = 36 data cols -> 37 cols total
    const buildSocRow = (e: number, totals: number[]): string => {
      const cols = [e.toFixed(3)];
      for (const tot of totals) {
        cols.push(tot.toFixed(4), '-0.0100', '0.0200', '-0.0300');
      }
      return cols.join(' ');
    };
    const totalsG0 = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
    const totalsG1 = [0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 0.95];

    const text = [
      ' 1 1 1 0',
      ' 1 1 1 1 1',
      ' 1e-4',
      ' CAR',
      ' SOC CsPbBr3',
      ' 1.0 -1.0 2 0.25 1.0',
      ' -1.0 4.5 0.0',
      '  1.0 4.95 4.5',
      ' 1.0 -1.0 2 0.25 1.0',
      buildSocRow(-1.0, totalsG0),
      buildSocRow(1.0, totalsG1),
    ].join('\n');

    const dos = parseDoscar(text, { speciesPerIon: ['Pb'] });
    expect(dos.spinMode).toBe(1);
    expect(dos.hasPartial).toBe(true);
    expect(dos.orbitalLabels).toHaveLength(9);
    for (let o = 0; o < 9; o++) {
      expect(dos.partialUp![getPartialDosIndex(0, o, 0, 9, 2)]).toBeCloseTo(totalsG0[o]!, 5);
      expect(dos.partialUp![getPartialDosIndex(0, o, 1, 9, 2)]).toBeCloseTo(totalsG1[o]!, 5);
    }
  });

  it('conserves integrated DOS area under Gaussian smearing and preserves identity for sigma=0', () => {
    const n = 201;
    const energies = new Float64Array(n);
    const raw = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      energies[i] = -5 + i * 0.05; // [-5, +5] step 0.05 eV
    }
    // Two sharp peaks in the interior
    raw[60] = 12.0; // E = -2.0 eV
    raw[140] = 8.5; // E = +2.0 eV

    const rawCopy = applyGaussianSmearing(raw, energies, 0);
    expect(rawCopy).not.toBe(raw);
    expect(Array.from(rawCopy)).toEqual(Array.from(raw));

    const smeared = applyGaussianSmearing(raw, energies, 0.2);
    // Original raw buffer must remain untouched
    expect(raw[60]).toBe(12.0);
    // Smearing reduces sharp peak maximum and spreads weight to neighbors
    expect(smeared[60]!).toBeLessThan(raw[60]!);
    expect(smeared[62]!).toBeGreaterThan(0);

    const rawArea = trapezoidalIntegral(raw, energies);
    const smearedArea = trapezoidalIntegral(smeared, energies);
    expect(smearedArea).toBeCloseTo(rawArea, 4);
  });
});
