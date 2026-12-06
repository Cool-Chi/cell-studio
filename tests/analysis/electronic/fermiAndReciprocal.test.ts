import { describe, expect, it } from 'vitest';
import { dot3, latticeFromParameters } from '../../../src/core/math';
import type { Mat3 } from '../../../src/core/types';
import {
  buildKPathTicks,
  computeReciprocalKDistances,
  computeReciprocalLattice,
  extractFermiFromDoscarText,
  extractFermiFromOutcarText,
  normalizeKLabel,
  parseKpointsLineMode,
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
});
