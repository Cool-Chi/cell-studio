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

  it('does NOT emit truncation warnings for normal pure Total DOS files (LORBIT off, 0 partial blocks)', () => {
    const pureTotalDosLines = [
      '    3    3    0    0',
      '  0.2000000E+02  0.5870000E-09  0.5870000E-09  0.5870000E-09  0.5000000E-15',
      '  1.0000000E-04',
      '  CAR',
      '  CsPbBr3 Total DOS only',
      '   2.00000000  -2.00000000    3    0.50000000   1.00000000',
      '  -2.000   1.0000E+00   0.0000E+00',
      '   0.000   2.5000E+00   2.0000E+00',
      '   2.000   0.5000E+00   4.0000E+00',
    ].join('\n');

    const dos = parseDoscar(pureTotalDosLines, { speciesPerIon: ['Cs', 'Pb', 'Br'] });
    expect(dos.hasPartial).toBe(false);
    expect(dos.partialUp).toBeNull();
    expect(dos.partialDown).toBeNull();
    expect(dos.partialTruncation).toBeUndefined();
    expect(dos.warnings).toBeUndefined();
    expect(dos.nGrid).toBe(3);
    expect(dos.totalUp[1]).toBeCloseTo(2.5, 5);

    // Trailing blank lines after Total DOS must also remain warning-free
    const withBlankTail = `${pureTotalDosLines}\n\n   \n`;
    const dosWithBlankTail = parseDoscar(withBlankTail, { speciesPerIon: ['Cs', 'Pb', 'Br'] });
    expect(dosWithBlankTail.hasPartial).toBe(false);
    expect(dosWithBlankTail.partialTruncation).toBeUndefined();
    expect(dosWithBlankTail.warnings).toBeUndefined();
  });

  it('discards all PDOS (hasPartial=false) and emits truncation warning when partial DOS blocks are incomplete', () => {
    // Case 1: Header declares PDOS (col 3 = 1) for 3 ions, but file stops after only 1 complete ion block
    const truncatedAfterIon1 = [
      '    3    3    1    0',
      '  0.2000000E+02  0.5870000E-09  0.5870000E-09  0.5870000E-09  0.5000000E-15',
      '  1.0000000E-04',
      '  CAR',
      '  CsPbBr3 truncated PDOS',
      '   2.00000000  -2.00000000    3    0.50000000   1.00000000',
      '  -2.000   1.0000E+00   0.0000E+00',
      '   0.000   2.5000E+00   2.0000E+00',
      '   2.000   0.5000E+00   4.0000E+00',
      // Ion 1 complete
      '   2.00000000  -2.00000000    3    0.50000000   1.00000000',
      '  -2.000   0.200   0.100   0.000',
      '   0.000   0.500   0.300   0.100',
      '   2.000   0.100   0.400   0.000',
      // Ion 2 truncated mid-block
      '   2.00000000  -2.00000000    3    0.50000000   1.00000000',
      '  -2.000   0.100   0.300   0.000',
    ].join('\n');

    const dos1 = parseDoscar(truncatedAfterIon1, { speciesPerIon: ['Pb', 'Br', 'Br'] });
    expect(dos1.hasPartial).toBe(false);
    expect(dos1.partialUp).toBeNull();
    expect(dos1.partialDown).toBeNull();
    expect(dos1.speciesNames).toEqual([]);
    expect(dos1.orbitalLabels).toEqual([]);
    expect(dos1.orbitalBasis).toBeNull();
    expect(dos1.partialTruncation).toEqual({ parsedIonCount: 1, expectedIonCount: 3 });
    expect(dos1.warnings).toBeDefined();
    expect(dos1.warnings!.length).toBe(1);
    // Total DOS stays intact
    expect(dos1.nGrid).toBe(3);
    expect(dos1.eFermi).toBeCloseTo(0.5, 6);
    expect(dos1.totalUp[1]).toBeCloseTo(2.5, 5);

    // Case 2: Header declares PDOS (col 3 = 1) for 3 ions, but file ends right after Total DOS (0 ion blocks)
    const declaredButMissingPdos = [
      '    3    3    1    0',
      '  0.2000000E+02  0.5870000E-09  0.5870000E-09  0.5870000E-09  0.5000000E-15',
      '  1.0000000E-04',
      '  CAR',
      '  CsPbBr3 missing all PDOS',
      '   2.00000000  -2.00000000    3    0.50000000   1.00000000',
      '  -2.000   1.0000E+00   0.0000E+00',
      '   0.000   2.5000E+00   2.0000E+00',
      '   2.000   0.5000E+00   4.0000E+00',
    ].join('\n');

    const dos2 = parseDoscar(declaredButMissingPdos, { speciesPerIon: ['Pb', 'Br', 'Br'] });
    expect(dos2.hasPartial).toBe(false);
    expect(dos2.partialUp).toBeNull();
    expect(dos2.partialTruncation).toEqual({ parsedIonCount: 0, expectedIonCount: 3 });
    expect(dos2.warnings?.length).toBe(1);

    // Case 3: Header col 3 = 0, yet trailing partial content exists and is truncated before nIons
    const undeclaredTrailingTruncated = [
      '    3    3    0    0',
      '  0.2000000E+02  0.5870000E-09  0.5870000E-09  0.5870000E-09  0.5000000E-15',
      '  1.0000000E-04',
      '  CAR',
      '  CsPbBr3 undeclared trailing truncated PDOS',
      '   2.00000000  -2.00000000    3    0.50000000   1.00000000',
      '  -2.000   1.0000E+00   0.0000E+00',
      '   0.000   2.5000E+00   2.0000E+00',
      '   2.000   0.5000E+00   4.0000E+00',
      // Only 1 ion block present out of 3
      '   2.00000000  -2.00000000    3    0.50000000   1.00000000',
      '  -2.000   0.200   0.100   0.000',
      '   0.000   0.500   0.300   0.100',
      '   2.000   0.100   0.400   0.000',
    ].join('\n');

    const dos3 = parseDoscar(undeclaredTrailingTruncated, { speciesPerIon: ['Pb', 'Br', 'Br'] });
    expect(dos3.hasPartial).toBe(false);
    expect(dos3.partialUp).toBeNull();
    expect(dos3.partialTruncation).toEqual({ parsedIonCount: 1, expectedIonCount: 3 });
    expect(dos3.warnings?.length).toBe(1);
  });

  it('disambiguates 16-column non-magnetic SOC DOSCAR via isNonCollinear hint and scans full grid when unhinted', () => {
    // 16 partial data columns (17 total) with mx=my=mz=0 (non-magnetic SOC LORBIT=10+f: 4 orbitals * 4)
    const buildNonMagSoc16Row = (e: number, totals: readonly [number, number, number, number]): string =>
      [
        e.toFixed(3),
        totals[0].toFixed(4), '0.0000', '0.0000', '0.0000',
        totals[1].toFixed(4), '0.0000', '0.0000', '0.0000',
        totals[2].toFixed(4), '0.0000', '0.0000', '0.0000',
        totals[3].toFixed(4), '0.0000', '0.0000', '0.0000',
      ].join(' ');

    const nonMagSocText = [
      ' 1 1 1 0',
      ' 1 1 1 1 1',
      ' 1e-4',
      ' CAR',
      ' Non-magnetic SOC 16-col',
      ' 2.0000-2.0000   2   0.7500   1.0000',
      ' -2.000  1.5000  0.1234-105',
      '  2.000  2.5000  4.0000',
      ' 2.0000-2.0000   2   0.7500   1.0000',
      buildNonMagSoc16Row(-2.0, [0.11, 0.22, 0.33, 0.44]),
      buildNonMagSoc16Row(2.0, [0.55, 0.66, 0.77, 0.88]),
    ].join('\n');

    // Explicit options.isNonCollinear: true -> LORBIT=10+f (stride 4) even with mx=my=mz=0
    const socDos = parseDoscar(nonMagSocText, { speciesPerIon: ['Bi'] }, { isNonCollinear: true });
    expect(socDos.eFermi).toBeCloseTo(0.75, 6);
    expect(socDos.hasPartial).toBe(true);
    expect(socDos.orbitalLabels).toEqual(['s', 'p', 'd', 'f']);
    expect(socDos.orbitalBasis?.lorbit).toBe(10);
    expect(socDos.partialUp![getPartialDosIndex(0, 0, 0, 4, 2)]).toBeCloseTo(0.11, 5);
    expect(socDos.partialUp![getPartialDosIndex(0, 1, 0, 4, 2)]).toBeCloseTo(0.22, 5);
    expect(socDos.partialUp![getPartialDosIndex(0, 2, 1, 4, 2)]).toBeCloseTo(0.77, 5);
    expect(socDos.partialUp![getPartialDosIndex(0, 3, 1, 4, 2)]).toBeCloseTo(0.88, 5);

    // Context-level isNonCollinear: true yields identical result
    const socDosViaCtx = parseDoscar(nonMagSocText, {
      speciesPerIon: ['Bi'],
      isNonCollinear: true,
    });
    expect(socDosViaCtx.orbitalLabels).toEqual(['s', 'p', 'd', 'f']);

    // Without hint and all zeros: defaults to collinear LORBIT=11+f (16 orbitals)
    const collinearDos = parseDoscar(nonMagSocText, { speciesPerIon: ['Bi'] });
    expect(collinearDos.orbitalLabels).toHaveLength(16);
    expect(collinearDos.orbitalBasis?.lorbit).toBe(11);

    // Unhinted 90-grid file where negative mx only appears at grid index 80 (past old 64-row cap)
    const nGrid = 90;
    const totalRows: string[] = [];
    const ionRows: string[] = [];
    for (let g = 0; g < nGrid; g++) {
      const e = -4 + (g / (nGrid - 1)) * 8;
      totalRows.push(`${e.toFixed(4)} 1.0000 ${(g * 0.1).toFixed(4)}`);
      const mx = g === 80 ? '-0.0250' : '0.0000';
      ionRows.push(
        [
          e.toFixed(4),
          '0.1000', mx, '0.0000', '0.0000',
          '0.2000', '0.0000', '0.0000', '0.0000',
          '0.3000', '0.0000', '0.0000', '0.0000',
          '0.4000', '0.0000', '0.0000', '0.0000',
        ].join(' '),
      );
    }
    const deepNegText = [
      ' 1 1 1 0',
      ' 1 1 1 1 1',
      ' 1e-4',
      ' CAR',
      ' Deep negative spin at row 80',
      ` 4.0 -4.0 ${nGrid} 0.0 1.0`,
      ...totalRows,
      ` 4.0 -4.0 ${nGrid} 0.0 1.0`,
      ...ionRows,
    ].join('\n');

    const detectedSoc = parseDoscar(deepNegText, { speciesPerIon: ['Eu'] });
    expect(detectedSoc.orbitalLabels).toEqual(['s', 'p', 'd', 'f']);
    expect(detectedSoc.partialUp![getPartialDosIndex(0, 3, 80, 4, nGrid)]).toBeCloseTo(0.4, 5);
  });
});
