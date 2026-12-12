import { describe, expect, it } from 'vitest';
import type { Mat3 } from '../../../src/core/types';
import {
  ElectronicParseError,
  MAX_EIGENVAL_ENTRIES,
  getBandValueIndex,
  parseEigenval,
} from '../../../src/analysis/electronic';

describe('eigenvalParser', () => {
  it('parses ISPIN=1 EIGENVAL with occupations, Fortran D exponents, KPOINTS breaks, and lattice', () => {
    const kpointsText = [
      'Test path',
      '2',
      'Line-mode',
      'Reciprocal',
      '0.0 0.0 0.0 ! GAMMA',
      '0.5 0.0 0.0 ! X',
      '0.5 0.5 0.0 ! M',
      '0.5 0.5 0.5 ! R',
    ].join('\n');

    const eigenvalText = [
      '    5    5    1    1',
      '  0.2000000E+02  0.5870000E-09  0.5870000E-09  0.5870000E-09  0.5000000E-15',
      '  1.0000000E-04',
      '  CAR',
      '  CsPbBr3',
      '   32    4    2',
      '',
      '  0.0000000D+00  0.0000000D+00  0.0000000D+00  0.2500000D+00',
      '    1       -1.200000D+00   1.000000',
      '    2        2.100000D+00   0.000000',
      '',
      '  0.5000000D+00  0.0000000D+00  0.0000000D+00  0.2500000D+00',
      '    1       -0.800000D+00   1.000000',
      '    2        1.800000D+00   0.000000',
      '',
      '  0.5000000D+00  0.5000000D+00  0.0000000D+00  0.2500000D+00',
      '    1       -0.500000D+00   1.000000',
      '    2        1.600000D+00   0.000000',
      '',
      '  0.5000000D+00  0.5000000D+00  0.5000000D+00  0.2500000D+00',
      '    1        0.000000D+00   1.000000',
      '    2        1.500000D+00   0.000000',
    ].join('\n');

    const cubicLattice: Mat3 = [
      [5.87, 0, 0],
      [0, 5.87, 0],
      [0, 0, 5.87],
    ];

    const data = parseEigenval(eigenvalText, { lattice: cubicLattice, kpointsText });
    expect(data.spinMode).toBe(1);
    expect(data.nElectrons).toBe(32);
    expect(data.nKpoints).toBe(4);
    expect(data.nBands).toBe(2);
    expect(data.reciprocalCorrected).toBe(true);
    expect(data.segmentBreaks).toEqual([2]);
    expect(data.ticks.map((t) => t.label)).toEqual(['Γ', 'X|M', 'R']);
    expect(data.kDistances[2]).toBeCloseTo(data.kDistances[1]!, 10);
    expect(data.energiesDown).toBeNull();
    expect(data.occupationsUp).not.toBeNull();
    expect(data.energiesUp[getBandValueIndex(3, 1, 2)]).toBeCloseTo(1.5, 6);
    expect(data.occupationsUp![getBandValueIndex(0, 0, 2)]).toBeCloseTo(1.0, 6);
  });

  it('parses ISPIN=1 2-column (no occ) and ISPIN=2 3-column and 5-column EIGENVAL formats', () => {
    const twoCol = [
      ' 2 2 1 1',
      ' 1 1 1 1 1',
      ' 1e-4',
      ' CAR',
      ' No occ ISPIN=1',
      ' 8 2 2',
      '',
      ' 0.0 0.0 0.0 0.5',
      ' 1 -1.0',
      ' 2  1.5',
      '',
      ' 0.5 0.0 0.0 0.5',
      ' 1 -0.5',
      ' 2  1.2',
    ].join('\n');

    const d2 = parseEigenval(twoCol);
    expect(d2.spinMode).toBe(1);
    expect(d2.occupationsUp).toBeNull();
    expect(d2.reciprocalCorrected).toBe(false);
    expect(d2.ticks.map((t) => t.label)).toEqual(['Γ', 'k1']);

    const fiveColSpin2 = [
      ' 2 2 1 2',
      ' 1 1 1 1 1',
      ' 1e-4',
      ' CAR',
      ' Spin polarized Mn',
      ' 10 2 2',
      '',
      ' 0.0 0.0 0.0 0.5',
      ' 1 -1.2 -0.9 1.0 1.0',
      ' 2  0.8  1.4 0.0 0.0',
      '',
      ' 0.5 0.5 0.5 0.5',
      ' 1 -0.6 -0.4 1.0 1.0',
      ' 2  0.5  1.1 0.0 0.0',
    ].join('\n');

    const d5 = parseEigenval(fiveColSpin2);
    expect(d5.spinMode).toBe(2);
    expect(d5.energiesUp[getBandValueIndex(1, 1, 2)]).toBeCloseTo(0.5, 6);
    expect(d5.energiesDown![getBandValueIndex(1, 1, 2)]).toBeCloseTo(1.1, 6);
    expect(d5.occupationsUp![getBandValueIndex(0, 0, 2)]).toBeCloseTo(1.0, 6);
    expect(d5.occupationsDown![getBandValueIndex(0, 1, 2)]).toBeCloseTo(0.0, 6);

    const threeColSpin2 = [
      ' 2 2 1 2',
      ' 1 1 1 1 1',
      ' 1e-4',
      ' CAR',
      ' Spin polarized no occ',
      ' 10 1 2',
      '',
      ' 0.0 0.0 0.0 1.0',
      ' 1 -1.0 -0.8',
      ' 2  0.7  1.3',
    ].join('\n');

    const d3 = parseEigenval(threeColSpin2);
    expect(d3.spinMode).toBe(2);
    expect(d3.occupationsUp).toBeNull();
    expect(d3.occupationsDown).toBeNull();
    expect(d3.energiesDown![1]).toBeCloseTo(1.3, 6);
  });

  it('rejects oversized EIGENVAL header dimensions and truncated line counts with ElectronicParseError instead of RangeError', () => {
    expect(MAX_EIGENVAL_ENTRIES).toBe(5_000_000);

    const makeHeader = (nKpoints: number, nBands: number, bodyLines: string[] = []): string =>
      [
        ' 2 2 1 1',
        ' 1 1 1 1 1',
        ' 1e-4',
        ' CAR',
        ' Oversized header',
        ` 16 ${nKpoints} ${nBands}`,
        ...bodyLines,
      ].join('\n');

    // Extreme multiplication overflow / huge array allocation must throw ElectronicParseError, never RangeError
    expect(() => parseEigenval(makeHeader(100_000_000, 100_000_000))).toThrow(ElectronicParseError);
    expect(() => parseEigenval(makeHeader(100_000, 100))).toThrow(ElectronicParseError);
    expect(() => parseEigenval(makeHeader(50_000, 200))).toThrow(ElectronicParseError);

    // Within MAX_EIGENVAL_ENTRIES but far exceeding actual file line count must also fail before allocation
    const truncated = makeHeader(500, 500, [' 0.0 0.0 0.0 1.0', ' 1 -1.0']);
    let caught: unknown = null;
    try {
      parseEigenval(truncated);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ElectronicParseError);
    expect(caught).not.toBeInstanceOf(RangeError);
  });
});
