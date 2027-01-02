import { describe, expect, it } from 'vitest';
import { dot3, latticeFromParameters, norm3, vecMat3 } from '../../../src/core/math';
import type { Mat3 } from '../../../src/core/types';
import {
  buildKPathTicks,
  computeReciprocalKDistances,
  computeReciprocalLattice,
  extractFermiFromDoscarText,
  extractFermiFromOutcarText,
  extractFloats,
  extractNonCollinearFromOutcarText,
  findZeroWeightKpointIndices,
  normalizeKLabel,
  parseKpointsLineMode,
  parseVaspFloat,
  resolveReferenceFermi,
} from '../../../src/analysis/electronic';

describe('fermiAndReciprocal', () => {
  it('computes reciprocal lattice B = 2*pi*(A^-1)^T satisfying A * B^T = 2*pi*I for non-cubic cells', () => {
    const hexLattice = latticeFromParameters(4.0, 4.0, 10.0, 90, 90, 120);
    const B = computeReciprocalLattice(hexLattice);

    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const prod = dot3(hexLattice[i]!, B[j]!);
        const expected = i === j ? 2 * Math.PI : 0;
        expect(prod).toBeCloseTo(expected, 10);
      }
    }
  });

  it('corrects k-path distances using non-cubic reciprocal lattice and falls back without lattice', () => {
    // Tetragonal cell: a = b = 4 A, c = 8 A -> |b1| = pi/2, |b3| = pi/4
    const tetragonal: Mat3 = [
      [4, 0, 0],
      [0, 4, 0],
      [0, 0, 8],
    ];
    // Path: Gamma (0,0,0) -> X (0.5,0,0) -> R (0.5,0,0.5)
    const kPts = new Float64Array([
      0.0, 0.0, 0.0,
      0.5, 0.0, 0.0,
      0.5, 0.0, 0.5,
    ]);

    const corrected = computeReciprocalKDistances(kPts, tetragonal);
    expect(corrected.reciprocalCorrected).toBe(true);
    const expectedGX = 0.5 * ((2 * Math.PI) / 4); // pi/4
    const expectedXR = 0.5 * ((2 * Math.PI) / 8); // pi/8
    expect(corrected.kDistances[0]).toBeCloseTo(0, 10);
    expect(corrected.kDistances[1]).toBeCloseTo(expectedGX, 10);
    expect(corrected.kDistances[2]).toBeCloseTo(expectedGX + expectedXR, 10);
    // Non-cubic ratio |Gamma-X| / |X-R| must be 2.0, not 1.0
    const seg1 = corrected.kDistances[1]! - corrected.kDistances[0]!;
    const seg2 = corrected.kDistances[2]! - corrected.kDistances[1]!;
    expect(seg1 / seg2).toBeCloseTo(2.0, 10);

    // Without lattice, falls back to fractional Euclidean distances
    const fallback = computeReciprocalKDistances(kPts, null);
    expect(fallback.reciprocalCorrected).toBe(false);
    expect(fallback.kDistances[1]).toBeCloseTo(0.5, 10);
    expect(fallback.kDistances[2]).toBeCloseTo(1.0, 10);
  });

  it('parses Line-mode KPOINTS, normalizes Gamma variants, and detects X|K discontinuity breaks', () => {
    const kpointsText = [
      'High symmetry path with discontinuity',
      '4',
      'Line-mode',
      'Reciprocal',
      '0.000  0.000  0.000  ! GAMMA',
      '0.500  0.000  0.000  ! X',
      '',
      '0.375  0.375  0.750  # K',
      '0.000  0.000  0.000  \\Gamma',
      '',
      '0.000  0.000  0.000  G',
      '0.500  0.500  0.500  R',
    ].join('\n');

    const parsed = parseKpointsLineMode(kpointsText);
    expect(parsed).not.toBeNull();
    expect(parsed!.pointsPerSegment).toBe(4);
    expect(parsed!.coordMode).toBe('Reciprocal');
    expect(parsed!.segments).toHaveLength(3);
    expect(parsed!.segments[0]!.startLabel).toBe('Γ');
    expect(parsed!.segments[0]!.endLabel).toBe('X');
    expect(parsed!.segments[1]!.startLabel).toBe('K');
    expect(parsed!.segments[1]!.endLabel).toBe('Γ');
    expect(parsed!.segments[2]!.startLabel).toBe('Γ');
    expect(parsed!.segments[2]!.endLabel).toBe('R');

    // Break occurs at index 4 (between segment 0 end X and segment 1 start K), NOT at index 8 (Gamma -> Gamma)
    expect(parsed!.segmentBreaks).toEqual([4]);

    // Build synthetic 12-point path matching the 3 segments (4 points each)
    const cubic: Mat3 = [
      [5, 0, 0],
      [0, 5, 0],
      [0, 0, 5],
    ];
    const kFrac = new Float64Array(12 * 3);
    for (let s = 0; s < 3; s++) {
      const seg = parsed!.segments[s]!;
      for (let p = 0; p < 4; p++) {
        const t = p / 3;
        const idx = (s * 4 + p) * 3;
        kFrac[idx] = seg.startFrac[0] + t * (seg.endFrac[0] - seg.startFrac[0]);
        kFrac[idx + 1] = seg.startFrac[1] + t * (seg.endFrac[1] - seg.startFrac[1]);
        kFrac[idx + 2] = seg.startFrac[2] + t * (seg.endFrac[2] - seg.startFrac[2]);
      }
    }

    const { kDistances } = computeReciprocalKDistances(kFrac, cubic, parsed!.segmentBreaks);
    // Across discontinuity at index 4, distance must NOT increase
    expect(kDistances[4]).toBeCloseTo(kDistances[3]!, 10);
    // Across continuous junction at index 8, coordinates match so distance also stays equal
    expect(kDistances[8]).toBeCloseTo(kDistances[7]!, 10);

    const ticks = buildKPathTicks(kDistances, parsed, kFrac);
    expect(ticks.map((t) => t.label)).toEqual(['Γ', 'X|K', 'Γ', 'R']);
    expect(ticks[1]!.isDiscontinuity).toBe(true);
    expect(ticks[2]!.isDiscontinuity).toBe(false);
    expect(normalizeKLabel('! gamma')).toBe('Γ');
    expect(normalizeKLabel('G')).toBe('Γ');
  });

  it('returns null for non-Line-mode KPOINTS files', () => {
    const mpKpoints = ['Automatic mesh', '0', 'Monkhorst-Pack', '4 4 4', '0 0 0'].join('\n');
    expect(parseKpointsLineMode(mpKpoints)).toBeNull();
  });

  it('extracts the last E-fermi occurrence from an OUTCAR tail slice', () => {
    const outcarTail = [
      ' ... earlier tail fragment ...',
      ' E-fermi :   2.1450     XC(G=0):  -5.1234     alpha+bet : -4.2345',
      ' some other SCF step log',
      ' E-fermi :   3.4567D+00     XC(G=0):  -5.1000     alpha+bet : -4.2000',
      ' General timing and accounting informations for this job:',
    ].join('\n');

    expect(extractFermiFromOutcarText(outcarTail)).toBeCloseTo(3.4567, 6);
    expect(extractFermiFromOutcarText('no fermi line here')).toBeNull();

    const doscarSnippet = [
      ' 5 5 1 0',
      ' 0 0 0 0 0',
      ' 1.0e-04',
      ' CAR',
      ' CsPbBr3',
      '   10.0000  -10.0000   301    2.8123   1.0000',
    ].join('\n');
    expect(extractFermiFromDoscarText(doscarSnippet)).toBeCloseTo(2.8123, 6);
  });

  it('resolves reference Fermi energy with sibling priority and non-SCF warning', () => {
    // Sibling DOSCAR takes top priority with no non-SCF warning
    const res1 = resolveReferenceFermi({
      siblingDoscar: { eFermi: 2.5, label: 'dos/DOSCAR' },
      siblingOutcar: { eFermi: 2.6, label: 'scf/OUTCAR' },
      localDoscar: { eFermi: 2.9, label: 'band/DOSCAR' },
    });
    expect(res1).toEqual({
      eFermi: 2.5,
      source: 'sibling-doscar',
      sourceLabel: 'dos/DOSCAR',
      nonScfWarning: false,
    });

    // Sibling OUTCAR next
    const res2 = resolveReferenceFermi({
      siblingOutcar: 2.61,
      localDoscar: 2.9,
    });
    expect(res2.source).toBe('sibling-outcar');
    expect(res2.nonScfWarning).toBe(false);
    expect(res2.eFermi).toBeCloseTo(2.61, 8);

    // Local fallback triggers nonScfWarning = true
    const res3 = resolveReferenceFermi({
      localDoscar: 2.95,
      localOutcar: 2.96,
    });
    expect(res3.source).toBe('local-doscar');
    expect(res3.nonScfWarning).toBe(true);

    const res4 = resolveReferenceFermi({
      localOutcar: 2.96,
    });
    expect(res4.source).toBe('local-outcar');
    expect(res4.nonScfWarning).toBe(true);

    // Explicit VBM or manual mode overrides
    const resVbm = resolveReferenceFermi({
      localDoscar: 2.95,
      vbmEnergy: 2.1,
      preferredMode: 'vbm',
    });
    expect(resVbm.source).toBe('vbm');
    expect(resVbm.eFermi).toBeCloseTo(2.1, 8);
    expect(resVbm.nonScfWarning).toBe(false);

    const resManual = resolveReferenceFermi({
      siblingDoscar: 2.5,
      manualEFermi: 1.75,
      preferredMode: 'manual',
    });
    expect(resManual.source).toBe('manual');
    expect(resManual.eFermi).toBeCloseTo(1.75, 8);
    expect(resManual.nonScfWarning).toBe(false);
  });

  it('computes reciprocal lattice for asymmetric non-diagonal triclinic cell (A != A^T) with residual < 1e-12', () => {
    const triclinic: Mat3 = [
      [5.2, 0.7, -0.3],
      [-1.1, 6.4, 0.9],
      [0.4, -0.8, 7.5],
    ];
    // Explicitly verify non-symmetry (A != A^T) per AGENTS.md §4.3(1)
    expect(triclinic[0]![1]).not.toBe(triclinic[1]![0]);
    expect(triclinic[0]![2]).not.toBe(triclinic[2]![0]);
    expect(triclinic[1]![2]).not.toBe(triclinic[2]![1]);

    const B = computeReciprocalLattice(triclinic);
    let maxResidual = 0;
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const expected = i === j ? 2 * Math.PI : 0;
        const residual = Math.abs(dot3(triclinic[i]!, B[j]!) - expected);
        if (residual > maxResidual) maxResidual = residual;
      }
    }
    expect(maxResidual).toBeLessThan(1e-12);

    // Analytical non-orthogonal k-path step distance: |dk_frac * B|
    const dk: [number, number, number] = [0.5, 0.25, -0.5];
    const kPts = new Float64Array([0, 0, 0, dk[0], dk[1], dk[2]]);
    const { kDistances, reciprocalCorrected } = computeReciprocalKDistances(kPts, triclinic);
    expect(reciprocalCorrected).toBe(true);
    const expectedDist = norm3(vecMat3(dk, B));
    expect(Math.abs(kDistances[1]! - expectedDist)).toBeLessThan(1e-12);
  });

  it('parses Fortran omitted-E exponents without breaking glued signed numbers or glued DOSCAR line 6', () => {
    expect(parseVaspFloat('0.1234-105')).toBeCloseTo(1.234e-106, 112);
    expect(parseVaspFloat('-1.2345+102')).toBeCloseTo(-1.2345e102, -90);
    expect(parseVaspFloat('.500-100')).toBeCloseTo(5e-101, 108);
    expect(parseVaspFloat('1.2345D-04')).toBeCloseTo(1.2345e-4, 12);

    // Glued signed floats must stay split into two floats, not merged into an exponent
    expect(extractFloats('10.0000-10.0000  301  1.5000  1.0000')).toEqual([
      10,
      -10,
      301,
      1.5,
      1,
    ]);
    // Omitted-E float immediately followed by glued negative float
    const mixed = extractFloats('0.1234-105-0.2500  .500-100');
    expect(mixed).toHaveLength(3);
    expect(mixed[0]).toBeCloseTo(1.234e-106, 112);
    expect(mixed[1]).toBeCloseTo(-0.25, 12);
    expect(mixed[2]).toBeCloseTo(5e-101, 108);
    // Integer immediately followed by negative float
    expect(extractFloats('10000-10.5')).toEqual([10000, -10.5]);

    // Glued E_max and E_min on DOSCAR line 6
    const gluedDoscar = [
      ' 5 5 1 0',
      ' 0 0 0 0 0',
      ' 1.0e-04',
      ' CAR',
      ' Glued line 6',
      '  10.0000-10.0000  301  1.5000  1.0000',
    ].join('\n');
    expect(extractFermiFromDoscarText(gluedDoscar)).toBeCloseTo(1.5, 10);

    const gluedNegFermi = [
      ' 5 5 1 0',
      ' 0 0 0 0 0',
      ' 1.0e-04',
      ' CAR',
      ' Glued neg Fermi',
      '  10.0000-10.0000  301 -0.8750  1.0000',
    ].join('\n');
    expect(extractFermiFromDoscarText(gluedNegFermi)).toBeCloseTo(-0.875, 10);
  });

  it('detects mixed-weight HSE06 k-points only when all weights are finite and both positive and zero weights coexist', () => {
    expect(findZeroWeightKpointIndices(new Float64Array([0.5, 0.5, 0, 0, 0]))).toEqual([2, 3, 4]);
    expect(findZeroWeightKpointIndices(new Float64Array([0.25, 0.25, 0.5]))).toBeNull();
    expect(findZeroWeightKpointIndices(new Float64Array([0, 0, 0]))).toBeNull();

    // Uninitialized NaN weights or incomplete seenMask must never trigger filtering
    const sparse = new Float64Array([Number.NaN, 0.5, 0]);
    expect(findZeroWeightKpointIndices(sparse)).toBeNull();
    const partialMask = new Uint8Array([1, 0, 1]);
    expect(findZeroWeightKpointIndices(new Float64Array([0.5, 0, 0]), partialMask)).toBeNull();
  });

  it('extracts non-collinear SOC flags (LNONCOLLINEAR / LSORBIT) from OUTCAR text slices', () => {
    expect(extractNonCollinearFromOutcarText('  LNONCOLLINEAR =      T    non collinear calculations')).toBe(true);
    expect(extractNonCollinearFromOutcarText('  LSORBIT =      T    spin-orbit coupling')).toBe(true);
    expect(extractNonCollinearFromOutcarText('  LNONCOLLINEAR =      F    collinear calculations')).toBe(false);
    expect(extractNonCollinearFromOutcarText('  E-fermi :   3.4567     XC(G=0):  -5.1000')).toBeUndefined();
  });

  it('extracts E_fermi from DOSCAR line 6 via early-exit scan across BOM, CRLF, standalone CR, and large trailing data', () => {
    const header6 = [
      ' 4 4 1 0',
      ' 0 0 0 0 0',
      ' 1.0e-04',
      ' CAR',
      ' Early-exit DOSCAR',
      '  12.0000-12.0000  5000   3.2145D+00  1.0000',
    ];

    expect(extractFermiFromDoscarText(`\uFEFF${header6.join('\r\n')}\r\n-12.0 0.0 0.0\r\n`)).toBeCloseTo(3.2145, 10);
    expect(extractFermiFromDoscarText(`${header6.join('\r')}\r-12.0 0.0 0.0`)).toBeCloseTo(3.2145, 10);

    // Fewer than 6 lines or trailing newline after line 5 returns null
    expect(extractFermiFromDoscarText(header6.slice(0, 5).join('\n'))).toBeNull();
    expect(extractFermiFromDoscarText(`${header6.slice(0, 5).join('\n')}\n`)).toBeNull();

    // Large trailing body after line 6 does not break early-exit extraction
    const hugeTail = `${header6.join('\n')}\n${'-1.000 0.500 1.000\n'.repeat(20000)}`;
    expect(extractFermiFromDoscarText(hugeTail)).toBeCloseTo(3.2145, 10);
  });
});
