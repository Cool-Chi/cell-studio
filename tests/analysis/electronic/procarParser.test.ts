import { describe, expect, it } from 'vitest';
import {
  ElectronicParseError,
  computeBandGap,
  getBandValueIndex,
  getProjectedWeightIndex,
  parseEigenval,
  parseProcarStream,
  parseProcarText,
} from '../../../src/analysis/electronic';

async function* chunkStringToStream(text: string, chunkSize: number): AsyncIterable<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
    yield bytes.subarray(offset, Math.min(offset + chunkSize, bytes.byteLength));
  }
}

describe('procarParser', () => {
  it('handles VASP glued negative coordinates and weights, streams across chunk boundaries, and rebuilds BandStructureData', async () => {
    // 2 k-points (second has glued negative coordinate), 2 bands, 3 ions (Pb, Br, Br), LORBIT=11
    const procarText = [
      'PROCAR lm decomposed',
      '# of k-points:    2         # of bands:   2         # of ions:   3',
      '',
      ' k-point    1 :    0.00000000 0.00000000 0.00000000     weight = 0.50000000',
      '',
      'band   1 # energy   -1.00000000 # occ.  2.00000000',
      '',
      'ion      s     py     pz     px    dxy    dyz    dz2    dxz  x2-y2    tot',
      '  1  0.200  0.010  0.020  0.030  0.000  0.000  0.000  0.000  0.000  0.260',
      '  2  0.000  0.150  0.100  0.050  0.000  0.000  0.000  0.000  0.000  0.300',
      '  3  0.000  0.200  0.100  0.050  0.000  0.000  0.000  0.000  0.000  0.350',
      'tot  0.200  0.360  0.220  0.130  0.000  0.000  0.000  0.000  0.000  0.910',
      '',
      'band   2 # energy    1.50000000 # occ.  0.00000000',
      '',
      'ion      s     py     pz     px    dxy    dyz    dz2    dxz  x2-y2    tot',
      '  1  0.050  0.250  0.200  0.150  0.000  0.000  0.000  0.000  0.050  0.700',
      '  2  0.000  0.050  0.050  0.000  0.000  0.000  0.000  0.000  0.000  0.100',
      '  3  0.000  0.050  0.050  0.000  0.000  0.000  0.000  0.000  0.000  0.100',
      'tot  0.050  0.350  0.300  0.150  0.000  0.000  0.000  0.000  0.050  0.900',
      '',
      ' k-point    2 :    0.50000000-0.50000000 0.50000000     weight = 0.50000000',
      '',
      'band   1 # energy   -0.20000000 # occ.  2.00000000',
      '',
      'ion      s     py     pz     px    dxy    dyz    dz2    dxz  x2-y2    tot',
      '  1  0.300  0.000  0.000  0.000  0.000  0.000  0.000  0.000  0.000  0.300',
      '  2  0.000  0.250  0.000  0.000  0.000  0.000  0.000  0.000  0.000  0.250',
      '  3  0.000  0.350  0.000  0.000  0.000  0.000  0.000  0.000  0.000  0.350',
      'tot  0.300  0.600  0.000  0.000  0.000  0.000  0.000  0.000  0.000  0.900',
      '',
      'band   2 # energy    1.20000000 # occ.  0.00000000',
      '',
      'ion      s     py     pz     px    dxy    dyz    dz2    dxz  x2-y2    tot',
      '  1  0.010  0.400  0.200  0.200  0.000  0.000  0.000  0.000  0.020  0.830',
      '  2  0.000  0.020  0.020  0.000  0.000  0.000  0.000  0.000  0.000  0.040',
      '  3  0.000  0.020  0.020  0.000  0.000  0.000  0.000  0.000  0.000  0.040',
      'tot  0.010  0.440  0.240  0.200  0.000  0.000  0.000  0.000  0.020  0.910',
    ].join('\n');

    const syncRes = parseProcarText(procarText, { speciesPerIon: ['Pb', 'Br', 'Br'] });

    // Stream in tiny 23-byte chunks to split mid-line and mid-glued-coordinate
    let progressCalls = 0;
    const totalBytes = new TextEncoder().encode(procarText).byteLength;
    const streamRes = await parseProcarStream(chunkStringToStream(procarText, 23), {
      speciesPerIon: ['Pb', 'Br', 'Br'],
      totalBytes,
      progressIntervalMs: 0,
      yieldOnProgress: false,
      onProgress: (read, total) => {
        progressCalls++;
        expect(read).toBeGreaterThan(0);
        expect(total).toBe(totalBytes);
      },
    });

    expect(progressCalls).toBeGreaterThan(5);
    expect(Array.from(streamRes.projected.weightsUp)).toEqual(
      Array.from(syncRes.projected.weightsUp),
    );
    expect(Array.from(streamRes.bandStructure.kPointsFrac)).toEqual(
      Array.from(syncRes.bandStructure.kPointsFrac),
    );

    // Verify glued negative coordinate parsed cleanly with no NaN
    expect(streamRes.bandStructure.kPointsFrac[3]).toBeCloseTo(0.5, 8);
    expect(streamRes.bandStructure.kPointsFrac[4]).toBeCloseTo(-0.5, 8);
    expect(streamRes.bandStructure.kPointsFrac[5]).toBeCloseTo(0.5, 8);

    // Verify canonical orbital label normalization (x2-y2 -> dx2-y2)
    expect(streamRes.projected.orbitalLabels[8]).toBe('dx2-y2');
    expect(streamRes.projected.speciesNames).toEqual(['Pb', 'Br']);

    // Br (species 1), py (orbital 1), k=1, band=0: 0.250 + 0.350 = 0.600
    const brPyK1B0 = getProjectedWeightIndex(1, 1, 1, 0, 9, 2, 2);
    expect(streamRes.projected.weightsUp[brPyK1B0]).toBeCloseTo(0.6, 5);

    // Verify standalone reconstructed BandStructureData feeds straight into computeBandGap
    const gap = computeBandGap(streamRes.bandStructure, 0.5);
    expect(gap.overall.isMetal).toBe(false);
    expect(gap.overall.isDirect).toBe(true);
    expect(gap.overall.gapEv).toBeCloseTo(1.4, 5); // 1.2 - (-0.2) at k=1
  });

  it('parses ISPIN=2 dual-block PROCAR and skips SOC magnetization sub-blocks', () => {
    const procarSpin2Soc = [
      'PROCAR lm decomposed',
      '# of k-points:    1         # of bands:   2         # of ions:   2',
      ' k-point    1 :    0.00000000 0.00000000 0.00000000     weight = 1.00000000',
      'band   1 # energy   -0.50000000 # occ.  1.00000000',
      'ion      s      p      d    tot',
      '  1  0.100  0.000  0.700  0.800',
      '  2  0.000  0.200  0.000  0.200',
      'tot  0.100  0.200  0.700  1.000',
      // Simulated SOC magnetization block (mx) after tot: must be skipped!
      '  1 -0.050  0.000-0.350 -0.400',
      '  2  0.000 -0.100  0.000 -0.100',
      'tot -0.050 -0.100 -0.350 -0.500',
      'band   2 # energy    1.10000000 # occ.  0.00000000',
      'ion      s      p      d    tot',
      '  1  0.000  0.600  0.100  0.700',
      '  2  0.000  0.100  0.000  0.100',
      'tot  0.000  0.700  0.100  0.800',
      '',
      '# of k-points:    1         # of bands:   2         # of ions:   2',
      ' k-point    1 :    0.00000000 0.00000000 0.00000000     weight = 1.00000000',
      'band   1 # energy   -0.80000000 # occ.  1.00000000',
      'ion      s      p      d    tot',
      '  1  0.050  0.000  0.150  0.200',
      '  2  0.000  0.750  0.000  0.750',
      'tot  0.050  0.750  0.150  0.950',
      'band   2 # energy    1.60000000 # occ.  0.00000000',
      'ion      s      p      d    tot',
      '  1  0.000  0.200  0.650  0.850',
      '  2  0.000  0.100  0.000  0.100',
      'tot  0.000  0.300  0.650  0.950',
    ].join('\n');

    const res = parseProcarText(procarSpin2Soc, { speciesPerIon: ['Mn', 'Br'] });
    expect(res.projected.spinMode).toBe(2);
    expect(res.projected.orbitalBasis.lorbit).toBe(10);
    expect(res.projected.weightsDown).not.toBeNull();

    // Spin-up Mn d band 0 must remain 0.700 (SOC -0.350 sub-block skipped)
    const mnDUp = getProjectedWeightIndex(0, 2, 0, 0, 3, 1, 2);
    expect(res.projected.weightsUp[mnDUp]).toBeCloseTo(0.7, 5);

    // Spin-down Mn d band 1 must be 0.650
    const mnDDown = getProjectedWeightIndex(0, 2, 0, 1, 3, 1, 2);
    expect(res.projected.weightsDown![mnDDown]).toBeCloseTo(0.65, 5);

    expect(res.bandStructure.energiesUp[getBandValueIndex(0, 0, 2)]).toBeCloseTo(-0.5, 6);
    expect(res.bandStructure.energiesDown![getBandValueIndex(0, 1, 2)]).toBeCloseTo(1.6, 6);
  });

  it('aborts streaming cleanly when AbortSignal is triggered', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      parseProcarStream(chunkStringToStream('# of k-points: 1 # of bands: 1 # of ions: 1\n', 16), {
        signal: controller.signal,
      }),
    ).rejects.toThrow(/aborted/i);
  });

  it('emits incremental monotonic progress, yields to the event loop, and preserves bit-exact output', async () => {
    const procarText = [
      'PROCAR lm decomposed',
      '# of k-points:    1         # of bands:   2         # of ions:   2',
      ' k-point    1 :    0.00000000 0.00000000 0.00000000     weight = 1.00000000',
      'band   1 # energy   -0.60000000 # occ.  2.00000000',
      'ion      s      p      d    tot',
      '  1  0.150  0.050  0.500  0.700',
      '  2  0.050  0.250  0.000  0.300',
      'tot  0.200  0.300  0.500  1.000',
      'band   2 # energy    1.40000000 # occ.  0.00000000',
      'ion      s      p      d    tot',
      '  1  0.020  0.580  0.100  0.700',
      '  2  0.010  0.290  0.000  0.300',
      'tot  0.030  0.870  0.100  1.000',
    ].join('\n');

    const syncRes = parseProcarText(procarText, { speciesPerIon: ['Pb', 'Br'] });
    const totalBytes = new TextEncoder().encode(procarText).byteLength;
    const progressLog: Array<{ read: number; total: number | null }> = [];
    let timerRanDuringStream = false;
    const timer = setTimeout(() => {
      timerRanDuringStream = true;
    }, 0);

    const streamRes = await parseProcarStream(chunkStringToStream(procarText, 64), {
      speciesPerIon: ['Pb', 'Br'],
      totalBytes,
      progressIntervalMs: 0,
      yieldOnProgress: true,
      onProgress: (read, total) => {
        progressLog.push({ read, total });
      },
    });
    clearTimeout(timer);

    expect(timerRanDuringStream).toBe(true);
    expect(progressLog.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < progressLog.length; i++) {
      expect(progressLog[i]!.read).toBeGreaterThanOrEqual(progressLog[i - 1]!.read);
      expect(progressLog[i]!.total).toBe(totalBytes);
    }
    expect(progressLog[progressLog.length - 1]!.read).toBe(totalBytes);
    expect(Array.from(streamRes.projected.weightsUp)).toEqual(
      Array.from(syncRes.projected.weightsUp),
    );
    expect(Array.from(streamRes.bandStructure.energiesUp)).toEqual(
      Array.from(syncRes.bandStructure.energiesUp),
    );
  });

  it('rejects oversized PROCAR header dimensions with ElectronicParseError instead of RangeError', () => {

    // 1. Extreme k-points * bands exceeds MAX_PROCAR_BAND_ENTRIES
    const hugeBandsHeader = [
      'PROCAR lm decomposed',
      '# of k-points: 1000000 # of bands: 1000000 # of ions: 2',
    ].join('\n');
    let caughtHugeBands: unknown = null;
    try {
      parseProcarText(hugeBandsHeader);
    } catch (err) {
      caughtHugeBands = err;
    }
    expect(caughtHugeBands).toBeInstanceOf(ElectronicParseError);
    expect(caughtHugeBands).not.toBeInstanceOf(RangeError);

    // 2. Huge ion count exceeds MAX_PROCAR_IONS
    const hugeIonsHeader = [
      'PROCAR lm decomposed',
      '# of k-points: 10 # of bands: 10 # of ions: 2000000',
    ].join('\n');
    expect(() => parseProcarText(hugeIonsHeader)).toThrow(ElectronicParseError);

    // 3. Band count within 5M cap, but species * orbitals * k * b exceeds 64M weight cap
    // 5 species * 16 orbitals * 1000 kpoints * 1000 bands = 80,000,000 > 64,000,000
    const hugeWeightProcar = [
      'PROCAR lm decomposed',
      '# of k-points: 1000 # of bands: 1000 # of ions: 5',
      ' k-point    1 :    0.00000000 0.00000000 0.00000000     weight = 1.00000000',
      'band   1 # energy   -1.00000000 # occ.  2.00000000',
      'ion s py pz px dxy dyz dz2 dxz x2-y2 f-3 f-2 f-1 f0 f1 f2 f3 tot',
    ].join('\n');
    let caughtHugeWeights: unknown = null;
    try {
      parseProcarText(hugeWeightProcar, {
        speciesPerIon: ['La', 'Ce', 'Pr', 'Nd', 'O'],
      });
    } catch (err) {
      caughtHugeWeights = err;
    }
    expect(caughtHugeWeights).toBeInstanceOf(ElectronicParseError);
    expect(caughtHugeWeights).not.toBeInstanceOf(RangeError);
  });

  it('throws structured ElectronicParseError on truncated PROCAR files instead of silently outputting 0.0 eV flat bands', async () => {
    // Case 1: Missing second k-point (declares 2 k-points, only 1 present)
    const missingKpoint = [
      'PROCAR lm decomposed',
      '# of k-points:    2         # of bands:   2         # of ions:   2',
      ' k-point    1 :    0.00000000 0.00000000 0.00000000     weight = 0.50000000',
      'band   1 # energy   -1.00000000 # occ.  2.00000000',
      'ion      s      p      d    tot',
      '  1  0.200  0.100  0.000  0.300',
      '  2  0.100  0.200  0.000  0.300',
      'tot  0.300  0.300  0.000  0.600',
      'band   2 # energy    1.20000000 # occ.  0.00000000',
      'ion      s      p      d    tot',
      '  1  0.050  0.250  0.000  0.300',
      '  2  0.050  0.150  0.000  0.200',
      'tot  0.100  0.400  0.000  0.500',
    ].join('\n');

    expect(() => parseProcarText(missingKpoint, { speciesPerIon: ['Pb', 'Br'] })).toThrow(
      ElectronicParseError,
    );
    await expect(
      parseProcarStream(chunkStringToStream(missingKpoint, 32), { speciesPerIon: ['Pb', 'Br'] }),
    ).rejects.toBeInstanceOf(ElectronicParseError);

    // Case 2: Missing second band in k-point 2
    const missingBand = [
      missingKpoint,
      ' k-point    2 :    0.50000000 0.00000000 0.00000000     weight = 0.50000000',
      'band   1 # energy   -0.50000000 # occ.  2.00000000',
      'ion      s      p      d    tot',
      '  1  0.200  0.100  0.000  0.300',
      '  2  0.100  0.200  0.000  0.300',
      'tot  0.300  0.300  0.000  0.600',
    ].join('\n');
    expect(() => parseProcarText(missingBand, { speciesPerIon: ['Pb', 'Br'] })).toThrow(
      ElectronicParseError,
    );

    // Case 3: Truncated mid-ion-block on the final band (declares 2 ions, stops after ion 1)
    const truncatedMidIon = [
      missingBand,
      'band   2 # energy    1.50000000 # occ.  0.00000000',
      'ion      s      p      d    tot',
      '  1  0.050  0.250  0.000  0.300',
    ].join('\n');
    expect(() => parseProcarText(truncatedMidIon, { speciesPerIon: ['Pb', 'Br'] })).toThrow(
      ElectronicParseError,
    );

    // Case 4: ISPIN=2 spin-down block truncated after 1 of 2 bands
    const truncatedSpinDown = [
      'PROCAR lm decomposed',
      '# of k-points:    1         # of bands:   2         # of ions:   1',
      ' k-point    1 :    0.00000000 0.00000000 0.00000000     weight = 1.00000000',
      'band   1 # energy   -0.50000000 # occ.  1.00000000',
      'ion      s      p      d    tot',
      '  1  0.100  0.200  0.300  0.600',
      'tot  0.100  0.200  0.300  0.600',
      'band   2 # energy    1.00000000 # occ.  0.00000000',
      'ion      s      p      d    tot',
      '  1  0.100  0.200  0.300  0.600',
      'tot  0.100  0.200  0.300  0.600',
      '',
      '# of k-points:    1         # of bands:   2         # of ions:   1',
      ' k-point    1 :    0.00000000 0.00000000 0.00000000     weight = 1.00000000',
      'band   1 # energy   -0.80000000 # occ.  1.00000000',
      'ion      s      p      d    tot',
      '  1  0.050  0.150  0.250  0.450',
      'tot  0.050  0.150  0.250  0.450',
    ].join('\n');
    expect(() => parseProcarText(truncatedSpinDown, { speciesPerIon: ['Mn'] })).toThrow(
      ElectronicParseError,
    );
  });

  it('parses Fortran omitted-E exponents, glued k-point/band/ion tokens, and avoids false filtering on sparse or unweighted PROCAR', () => {
    // 1. Omitted-E exponent in ion orbital weights (0.1234-105 -> 1.234e-106, NOT 0.1234)
    //    plus glued k-point1000:, band1000 #, and glued negative ion value 1-0.050
    const gluedAndOmittedE = [
      'PROCAR lm decomposed',
      '# of k-points:    1         # of bands:   1         # of ions:   2',
      'k-point1000:   0.00000000 0.00000000 0.00000000     weight = 0.50000000',
      'band1000 # energy   -0.40000000 # occ.  2.00000000',
      'ion      s      p      d    tot',
      '  1  0.1234-105  .500-100  0.350  0.350',
      '  2-0.050  0.250  0.000  0.200',
      'tot -0.050  0.250  0.350  0.550',
    ].join('\n');

    const res = parseProcarText(gluedAndOmittedE, { speciesPerIon: ['Pb', 'Br'] });
    expect(res.bandStructure.nKpoints).toBe(1);
    expect(res.bandStructure.filteredScfKpoints).toBeUndefined();
    expect(res.bandStructure.energiesUp[0]).toBeCloseTo(-0.4, 8);
    // Collinear ISPIN=1 occ 2.0 normalized to 1.0
    expect(res.bandStructure.occupationsUp![0]).toBeCloseTo(1.0, 6);

    // Pb s weight is Float32(1.234e-106) -> underflows to 0 in Float32, strictly NOT 0.1234
    const pbS = getProjectedWeightIndex(0, 0, 0, 0, 3, 1, 1);
    const pbP = getProjectedWeightIndex(0, 1, 0, 0, 3, 1, 1);
    const pbD = getProjectedWeightIndex(0, 2, 0, 0, 3, 1, 1);
    const brS = getProjectedWeightIndex(1, 0, 0, 0, 3, 1, 1);
    const brP = getProjectedWeightIndex(1, 1, 0, 0, 3, 1, 1);
    expect(res.projected.weightsUp[pbS]).toBeLessThan(1e-30);
    expect(res.projected.weightsUp[pbP]).toBeLessThan(1e-30);
    expect(res.projected.weightsUp[pbD]).toBeCloseTo(0.35, 5);
    expect(res.projected.weightsUp[brS]).toBeCloseTo(-0.05, 5);
    expect(res.projected.weightsUp[brP]).toBeCloseTo(0.25, 5);

    // 2. Partial weight metadata (k1 omits weight, k2 has weight=0) must NOT falsely filter k1
    const partialWeightProcar = [
      'PROCAR lm decomposed',
      '# of k-points:    2         # of bands:   1         # of ions:   1',
      ' k-point    1 :    0.00000000 0.00000000 0.00000000',
      'band   1 # energy   -0.50000000 # occ.  2.00000000',
      'ion      s      p      d    tot',
      '  1  0.400  0.100  0.000  0.500',
      ' k-point    2 :    0.50000000 0.00000000 0.00000000     weight = 0.00000000',
      'band   1 # energy   -0.30000000 # occ.  2.00000000',
      'ion      s      p      d    tot',
      '  1  0.200  0.300  0.000  0.500',
    ].join('\n');
    const partialRes = parseProcarText(partialWeightProcar, { speciesPerIon: ['Si'] });
    expect(partialRes.bandStructure.nKpoints).toBe(2);
    expect(partialRes.bandStructure.filteredScfKpoints).toBeUndefined();
  });

  it('handles single-ion SOC without tot lines and collinear LORBIT=12 phase blocks without misclassifying occupation scale', () => {
    // 1. Single-ion SOC (vasp_ncl): VASP omits 'tot' separator line and prints 4 consecutive ion-1 rows (tot, mx, my, mz)
    const singleIonSoc = [
      'PROCAR lm decomposed',
      '# of k-points:    1         # of bands:   2         # of ions:   1',
      ' k-point    1 :    0.00000000 0.00000000 0.00000000     weight = 1.00000000',
      'band   1 # energy   -0.40000000 # occ.  1.00000000',
      'ion      s      p      d    tot',
      '  1  0.150  0.250  0.400  0.800',
      '  1 -0.050  0.100 -0.200 -0.150',
      '  1  0.020 -0.080  0.110  0.050',
      '  1  0.010  0.030  0.300  0.340',
      'band   2 # energy    0.80000000 # occ.  0.70000000',
      'ion      s      p      d    tot',
      '  1  0.050  0.600  0.100  0.750',
      '  1  0.010 -0.300  0.020 -0.270',
      '  1  0.000  0.150 -0.010  0.140',
      '  1 -0.020  0.250  0.040  0.270',
    ].join('\n');

    const socRes = parseProcarText(singleIonSoc, { speciesPerIon: ['Bi'] });
    // Only the first total-intensity row must be accumulated (zero mx/my/mz pollution)
    expect(socRes.projected.weightsUp[getProjectedWeightIndex(0, 0, 0, 0, 3, 1, 2)]).toBeCloseTo(0.15, 5);
    expect(socRes.projected.weightsUp[getProjectedWeightIndex(0, 1, 0, 0, 3, 1, 2)]).toBeCloseTo(0.25, 5);
    expect(socRes.projected.weightsUp[getProjectedWeightIndex(0, 2, 0, 0, 3, 1, 2)]).toBeCloseTo(0.4, 5);
    expect(socRes.projected.weightsUp[getProjectedWeightIndex(0, 1, 0, 1, 3, 1, 2)]).toBeCloseTo(0.6, 5);
    // SOC spinor occupations are already [0, 1] and must NOT be halved
    expect(socRes.bandStructure.occupationsUp![0]).toBeCloseTo(1.0, 5);
    expect(socRes.bandStructure.occupationsUp![1]).toBeCloseTo(0.7, 5);

    // 2. Collinear ISPIN=1 LORBIT=12 with phase sub-block: skips phase rows AND normalizes [0, 2] -> [0, 1]
    const lorbit12 = [
      'PROCAR lm decomposed + phase',
      '# of k-points:    1         # of bands:   2         # of ions:   2',
      ' k-point    1 :    0.00000000 0.00000000 0.00000000     weight = 1.00000000',
      'band   1 # energy   -0.60000000 # occ.  2.00000000',
      'ion      s      p      d    tot',
      '  1  0.300  0.100  0.000  0.400',
      '  2  0.100  0.400  0.000  0.500',
      'tot  0.400  0.500  0.000  0.900',
      'ion      s      p      d',
      '  1  0.120 -0.050  0.000',
      '  1 -0.030  0.080  0.000',
      '  2 -0.040  0.220  0.000',
      '  2  0.090 -0.110  0.000',
      'band   2 # energy    1.10000000 # occ.  0.70000000',
      'ion      s      p      d    tot',
      '  1  0.050  0.550  0.000  0.600',
      '  2  0.050  0.200  0.000  0.250',
      'tot  0.100  0.750  0.000  0.850',
      'ion      s      p      d',
      '  1  0.010  0.330  0.000',
      '  1  0.020 -0.190  0.000',
      '  2 -0.010  0.120  0.000',
      '  2  0.030  0.070  0.000',
    ].join('\n');

    const lor12Res = parseProcarText(lorbit12, { speciesPerIon: ['Si', 'O'] });
    expect(lor12Res.projected.weightsUp[getProjectedWeightIndex(0, 0, 0, 0, 3, 1, 2)]).toBeCloseTo(0.3, 5);
    expect(lor12Res.projected.weightsUp[getProjectedWeightIndex(1, 1, 0, 0, 3, 1, 2)]).toBeCloseTo(0.4, 5);
    // Thermal occupation 0.7 on [0, 2] scale normalizes to 0.35 on [0, 1] scale
    expect(lor12Res.bandStructure.occupationsUp![0]).toBeCloseTo(1.0, 5);
    expect(lor12Res.bandStructure.occupationsUp![1]).toBeCloseTo(0.35, 5);
  });

  it('synchronizes HSE06 mixed-weight zero-weight k-point filtering between parseEigenval and parseProcarStream', async () => {
    const lattice = [
      [5.0, 0, 0],
      [0, 5.0, 0],
      [0, 0, 5.0],
    ] as const;
    const kpointsText = [
      'HSE06 path',
      '3',
      'Line-mode',
      'Reciprocal',
      '0.0 0.0 0.0 ! G',
      '0.5 0.0 0.0 ! X',
    ].join('\n');

    const eigenvalText = [
      '    2    2    1    1',
      '  0.1250000E+03  0.5000000E-09  0.5000000E-09  0.5000000E-09  0.5000000E-15',
      '  1.000000000000000E-004',
      '  CAR',
      'HSE06 Sync Test',
      '     4     5     2',
      '',
      '  0.1250000E+00  0.1250000E+00  0.1250000E+00  0.5000000E+00',
      '   1    -2.500000   1.000000',
      '   2     2.500000   0.000000',
      '',
      '  0.3750000E+00  0.1250000E+00  0.1250000E+00  0.5000000E+00',
      '   1    -2.200000   1.000000',
      '   2     2.300000   0.000000',
      '',
      '  0.0000000E+00  0.0000000E+00  0.0000000E+00  0.0000000E+00',
      '   1    -0.500000   1.000000',
      '   2     1.500000   0.000000',
      '',
      '  0.2500000E+00  0.0000000E+00  0.0000000E+00  0.0000000E+00',
      '   1    -0.800000   1.000000',
      '   2     1.200000   0.000000',
      '',
      '  0.5000000E+00  0.0000000E+00  0.0000000E+00  0.0000000E+00',
      '   1    -1.000000   1.000000',
      '   2     0.900000   0.000000',
    ].join('\n');

    const procarText = [
      'PROCAR lm decomposed',
      '# of k-points:    5         # of bands:   2         # of ions:   2',
      ' k-point    1 :    0.12500000 0.12500000 0.12500000     weight = 0.50000000',
      'band   1 # energy   -2.50000000 # occ.  2.00000000',
      'ion      s      p      d    tot',
      '  1  0.900  0.000  0.000  0.900',
      '  2  0.000  0.100  0.000  0.100',
      'tot  0.900  0.100  0.000  1.000',
      'band   2 # energy    2.50000000 # occ.  0.00000000',
      'ion      s      p      d    tot',
      '  1  0.800  0.000  0.000  0.800',
      '  2  0.000  0.200  0.000  0.200',
      'tot  0.800  0.200  0.000  1.000',
      ' k-point    2 :    0.37500000 0.12500000 0.12500000     weight = 0.50000000',
      'band   1 # energy   -2.20000000 # occ.  2.00000000',
      'ion      s      p      d    tot',
      '  1  0.700  0.000  0.000  0.700',
      '  2  0.000  0.300  0.000  0.300',
      'tot  0.700  0.300  0.000  1.000',
      'band   2 # energy    2.30000000 # occ.  0.00000000',
      'ion      s      p      d    tot',
      '  1  0.600  0.000  0.000  0.600',
      '  2  0.000  0.400  0.000  0.400',
      'tot  0.600  0.400  0.000  1.000',
      ' k-point    3 :    0.00000000 0.00000000 0.00000000     weight = 0.00000000',
      'band   1 # energy   -0.50000000 # occ.  2.00000000',
      'ion      s      p      d    tot',
      '  1  0.110  0.220  0.000  0.330',
      '  2  0.000  0.440  0.000  0.440',
      'tot  0.110  0.660  0.000  0.770',
      'band   2 # energy    1.50000000 # occ.  0.00000000',
      'ion      s      p      d    tot',
      '  1  0.150  0.250  0.000  0.400',
      '  2  0.050  0.350  0.000  0.400',
      'tot  0.200  0.600  0.000  0.800',
      ' k-point    4 :    0.25000000 0.00000000 0.00000000     weight = 0.00000000',
      'band   1 # energy   -0.80000000 # occ.  2.00000000',
      'ion      s      p      d    tot',
      '  1  0.210  0.120  0.000  0.330',
      '  2  0.000  0.510  0.000  0.510',
      'tot  0.210  0.630  0.000  0.840',
      'band   2 # energy    1.20000000 # occ.  0.00000000',
      'ion      s      p      d    tot',
      '  1  0.180  0.270  0.000  0.450',
      '  2  0.020  0.310  0.000  0.330',
      'tot  0.200  0.580  0.000  0.780',
      ' k-point    5 :    0.50000000 0.00000000 0.00000000     weight = 0.00000000',
      'band   1 # energy   -1.00000000 # occ.  2.00000000',
      'ion      s      p      d    tot',
      '  1  0.310  0.090  0.000  0.400',
      '  2  0.040  0.460  0.000  0.500',
      'tot  0.350  0.550  0.000  0.900',
      'band   2 # energy    0.90000000 # occ.  0.00000000',
      'ion      s      p      d    tot',
      '  1  0.240  0.360  0.000  0.600',
      '  2  0.080  0.190  0.000  0.270',
      'tot  0.320  0.550  0.000  0.870',
    ].join('\n');

    const eig = parseEigenval(eigenvalText, { lattice, kpointsText });
    const pro = await parseProcarStream(chunkStringToStream(procarText, 64), {
      lattice,
      kpointsText,
      speciesPerIon: ['Pb', 'Br'],
      yieldOnProgress: false,
    });

    expect(eig.nKpoints).toBe(3);
    expect(eig.filteredScfKpoints).toBe(2);
    expect(pro.bandStructure.nKpoints).toBe(3);
    expect(pro.bandStructure.filteredScfKpoints).toBe(2);
    expect(pro.projected.nKpoints).toBe(3);
    expect(pro.projected.filteredScfKpoints).toBe(2);

    // K-points, reciprocal path distances, ticks, energies, and normalized occupations align 100%
    expect(Array.from(pro.bandStructure.kPointsFrac)).toEqual(Array.from(eig.kPointsFrac));
    expect(Array.from(pro.bandStructure.kDistances)).toEqual(Array.from(eig.kDistances));
    expect(pro.bandStructure.ticks).toEqual(eig.ticks);
    expect(Array.from(pro.bandStructure.energiesUp)).toEqual(Array.from(eig.energiesUp));
    expect(Array.from(pro.bandStructure.occupationsUp!)).toEqual(Array.from(eig.occupationsUp!));

    // Verify exact compacted projected weights for the 3 zero-weight path points
    // Path k=0 (orig k=3), Pb s band 0 = 0.110; Br p band 0 = 0.440
    expect(pro.projected.weightsUp[getProjectedWeightIndex(0, 0, 0, 0, 3, 3, 2)]).toBeCloseTo(0.11, 5);
    expect(pro.projected.weightsUp[getProjectedWeightIndex(1, 1, 0, 0, 3, 3, 2)]).toBeCloseTo(0.44, 5);
    // Path k=2 (orig k=5), Pb p band 1 = 0.360; Br p band 1 = 0.190
    expect(pro.projected.weightsUp[getProjectedWeightIndex(0, 1, 2, 1, 3, 3, 2)]).toBeCloseTo(0.36, 5);
    expect(pro.projected.weightsUp[getProjectedWeightIndex(1, 1, 2, 1, 3, 3, 2)]).toBeCloseTo(0.19, 5);
  });

  it('preserves bit-exact parity across 7/13/23-byte chunk splits with BOM, CRLF, glued tokens, omitted-E, SOC fast-skip, and LORBIT=12 phase blocks', async () => {
    // 1. Glued k-point1000:, band1000 #, omitted-E 0.1234-105, glued ion 2-0.050, plus 4-component SOC mx/my/mz rows
    const complexSocProcar = [
      'PROCAR lm decomposed',
      '# of k-points:    1         # of bands:   2         # of ions:   2',
      'k-point1000:   0.50000000-0.25000000 0.12500000     weight = 1.00000000',
      'band1000 # energy   -0.45000000 # occ.  1.00000000',
      'ion      s      p      d    tot',
      '  1  0.1234-105  .500-100  0.350  0.350',
      '  2-0.050  0.250  0.000  0.200',
      'tot -0.050  0.250  0.350  0.550',
      // mx, my, mz blocks (band 1 triggers detectedNonCollinear; subsequent rows hit O(1) fast-skip)
      '  1 -0.100  0.200 -0.300 -0.200',
      '  2  0.050 -0.150  0.100  0.000',
      'tot -0.050  0.050 -0.200 -0.200',
      '  1  0.010 -0.020  0.030  0.020',
      '  2 -0.010  0.020 -0.030 -0.020',
      'tot  0.000  0.000  0.000  0.000',
      '  1  0.040  0.050  0.060  0.150',
      '  2 -0.040 -0.050 -0.060 -0.150',
      'tot  0.000  0.000  0.000  0.000',
      'band1001 # energy    1.25000000 # occ.  0.80000000',
      'ion      s      p      d    tot',
      '  1  0.400  0.100  0.200  0.700',
      '  2  0.050  0.150  0.100  0.300',
      'tot  0.450  0.250  0.300  1.000',
      // mx, my, mz blocks on band 2 (all skipped in O(1) with zero weight pollution)
      '  1 -0.900 -0.900 -0.900 -2.700',
      '  2 -0.900 -0.900 -0.900 -2.700',
      'tot -1.800 -1.800 -1.800 -5.400',
      '  1  0.800  0.800  0.800  2.400',
      '  2  0.800  0.800  0.800  2.400',
      'tot  1.600  1.600  1.600  4.800',
      '  1 -0.700  0.700 -0.700 -0.700',
      '  2  0.700 -0.700  0.700  0.700',
      'tot  0.000  0.000  0.000  0.000',
    ].join('\r\n');

    const withBom = `\uFEFF${complexSocProcar}`;
    const syncRes = parseProcarText(withBom, { speciesPerIon: ['Pb', 'Br'] });
    expect(syncRes.projected.isNonCollinear).toBe(true);
    // SOC occupations must stay [0, 1] without halving
    expect(syncRes.bandStructure.occupationsUp![0]).toBeCloseTo(1.0, 6);
    expect(syncRes.bandStructure.occupationsUp![1]).toBeCloseTo(0.8, 6);

    for (const chunkSize of [7, 13, 23]) {
      const streamRes = await parseProcarStream(chunkStringToStream(withBom, chunkSize), {
        speciesPerIon: ['Pb', 'Br'],
        yieldOnProgress: false,
      });
      expect(streamRes.projected.isNonCollinear).toBe(true);
      expect(Array.from(streamRes.projected.weightsUp)).toEqual(
        Array.from(syncRes.projected.weightsUp),
      );
      expect(Array.from(streamRes.bandStructure.kPointsFrac)).toEqual(
        Array.from(syncRes.bandStructure.kPointsFrac),
      );
      expect(Array.from(streamRes.bandStructure.energiesUp)).toEqual(
        Array.from(syncRes.bandStructure.energiesUp),
      );
      expect(Array.from(streamRes.bandStructure.occupationsUp!)).toEqual(
        Array.from(syncRes.bandStructure.occupationsUp!),
      );
    }

    // 2. LORBIT=12 phase block streamed across tiny 7-byte chunks with yieldOnProgress: false
    const lorbit12Text = [
      'PROCAR lm decomposed + phase',
      '# of k-points:    1         # of bands:   1         # of ions:   2',
      ' k-point    1 :    0.00000000 0.00000000 0.00000000     weight = 1.00000000',
      'band   1 # energy   -0.60000000 # occ.  2.00000000',
      'ion      s      p      d    tot',
      '  1  0.300  0.100  0.000  0.400',
      '  2  0.100  0.400  0.000  0.500',
      'tot  0.400  0.500  0.000  0.900',
      'ion      s      p      d',
      '  1  0.999 -0.999  0.999',
      '  2 -0.999  0.999 -0.999',
    ].join('\r\n');

    const syncLor12 = parseProcarText(lorbit12Text, { speciesPerIon: ['Si', 'O'] });
    let timerFiredDuringNoYield = false;
    const timer = setTimeout(() => {
      timerFiredDuringNoYield = true;
    }, 0);
    const streamLor12 = await parseProcarStream(chunkStringToStream(lorbit12Text, 7), {
      speciesPerIon: ['Si', 'O'],
      progressIntervalMs: 0,
      yieldOnProgress: false,
    });
    clearTimeout(timer);

    expect(timerFiredDuringNoYield).toBe(false);
    expect(streamLor12.projected.isNonCollinear).toBeUndefined();
    expect(streamLor12.bandStructure.occupationsUp![0]).toBeCloseTo(1.0, 6);
    expect(Array.from(streamLor12.projected.weightsUp)).toEqual(
      Array.from(syncLor12.projected.weightsUp),
    );
  });
});
