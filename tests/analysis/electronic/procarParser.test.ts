import { describe, expect, it } from 'vitest';
import {
  ElectronicParseError,
  MAX_PROCAR_BAND_ENTRIES,
  MAX_PROCAR_IONS,
  MAX_PROCAR_WEIGHT_ELEMENTS,
  computeBandGap,
  getBandValueIndex,
  getProjectedWeightIndex,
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
    expect(MAX_PROCAR_BAND_ENTRIES).toBe(5_000_000);
    expect(MAX_PROCAR_WEIGHT_ELEMENTS).toBe(64_000_000);
    expect(MAX_PROCAR_IONS).toBe(1_000_000);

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
});
