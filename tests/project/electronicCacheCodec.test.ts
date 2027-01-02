import { describe, expect, it } from 'vitest';
import type {
  BandStructureData,
  DosData,
  OrbitalBasis,
  ProjectedBandData,
  ResolvedFermiResult,
  UnfoldedBandData,
  UnfoldingDiagnostics,
  UnfoldingKpointsMetadata,
} from '../../src/analysis/electronic';
import {
  ELECTRONIC_CACHE_CODEC_VERSION,
  buildElectronicCacheKey,
  computeUnfoldedCacheKey,
  decodeElectronicCachePayload,
  encodeElectronicCachePayload,
  estimateElectronicCacheBytes,
} from '../../src/project';

function createSampleOrbitalBasis(): OrbitalBasis {
  return {
    lorbit: 10,
    hasFOrbitals: false,
    labels: ['s', 'p', 'd'],
    shellOf: { s: 's', p: 'p', d: 'd' },
  };
}

function createSampleBand(spinMode: 1 | 2): BandStructureData {
  const nKpoints = 4;
  const nBands = 3;
  const total = nKpoints * nBands;
  return {
    spinMode,
    nKpoints,
    nBands,
    nElectrons: 24,
    kPointsFrac: new Float64Array([
      0, 0, 0,
      0.25, 0, 0,
      0.5, 0, 0,
      0.5, 0.5, 0,
    ]),
    kDistances: new Float64Array([0, 0.3141592653589793, 0.6283185307179586, 1.072606824533854]),
    segmentBreaks: [2],
    ticks: [
      { kDist: 0, label: 'Γ', isDiscontinuity: false },
      { kDist: 0.6283185307179586, label: 'X|M', isDiscontinuity: true },
      { kDist: 1.072606824533854, label: 'R', isDiscontinuity: false },
    ],
    energiesUp: new Float64Array(
      Array.from({ length: total }, (_, idx) => -2.5 + idx * 0.43210987654321),
    ),
    energiesDown:
      spinMode === 2
        ? new Float64Array(
            Array.from({ length: total }, (_, idx) => -2.35 + idx * 0.43210987654321),
          )
        : null,
    occupationsUp: new Float32Array(Array.from({ length: total }, (_, idx) => (idx % 3 < 2 ? 1 : 0))),
    occupationsDown:
      spinMode === 2
        ? new Float32Array(Array.from({ length: total }, (_, idx) => (idx % 3 < 1 ? 1 : 0)))
        : null,
    reciprocalCorrected: true,
  };
}

function createSampleProjected(spinMode: 1 | 2): ProjectedBandData {
  const speciesNames = ['Pb', 'Br'];
  const orbitalLabels = ['s', 'p', 'd'];
  const nKpoints = 4;
  const nBands = 3;
  const len = speciesNames.length * orbitalLabels.length * nKpoints * nBands;
  return {
    spinMode,
    nKpoints,
    nBands,
    speciesNames,
    orbitalLabels,
    orbitalBasis: createSampleOrbitalBasis(),
    weightsUp: new Float32Array(Array.from({ length: len }, (_, i) => ((i * 17) % 100) / 100)),
    weightsDown:
      spinMode === 2
        ? new Float32Array(Array.from({ length: len }, (_, i) => ((i * 13) % 100) / 100))
        : null,
  };
}

function createSampleDos(spinMode: 1 | 2): DosData {
  const nGrid = 6;
  const speciesNames = ['Pb', 'Br'];
  const orbitalLabels = ['s', 'p', 'd'];
  const partialLen = speciesNames.length * orbitalLabels.length * nGrid;
  return {
    spinMode,
    nGrid,
    eFermi: 3.1415926535,
    energies: new Float64Array([-4, -2, 0, 2, 4, 6]),
    totalUp: new Float32Array([0.1, 1.25, 0.0, 0.0, 2.5, 4.1]),
    totalDown: spinMode === 2 ? new Float32Array([0.08, 1.1, 0.0, 0.0, 2.1, 3.8]) : null,
    hasPartial: true,
    speciesNames,
    orbitalLabels,
    orbitalBasis: createSampleOrbitalBasis(),
    partialUp: new Float32Array(Array.from({ length: partialLen }, (_, i) => i * 0.05)),
    partialDown:
      spinMode === 2
        ? new Float32Array(Array.from({ length: partialLen }, (_, i) => i * 0.04))
        : null,
  };
}

describe('electronicCacheCodec (structured binary TypedArray codec)', () => {
  it('round-trips ISPIN=2 band, projected, DOS, and scalar Fermi with 100% TypedArray bit-exact precision', () => {
    const key = buildElectronicCacheKey('Mn/ISPIN2', 'sig-abc123');
    expect(key).toBe('Mn/ISPIN2::sig-abc123');

    const band = createSampleBand(2);
    const projected = createSampleProjected(2);
    const dos = createSampleDos(2);
    const fermi: ResolvedFermiResult = {
      eFermi: 3.1415926535,
      source: 'sibling-doscar',
      sourceLabel: 'Mn/ISPIN2/dos/DOSCAR',
      nonScfWarning: false,
    };

    const encoded = encodeElectronicCachePayload({
      band,
      projected,
      dos,
      fermi,
      savedAt: 1710000000000,
    });

    expect(encoded.version).toBe(ELECTRONIC_CACHE_CODEC_VERSION);
    expect(encoded.band?.energiesUp).toBeInstanceOf(Float64Array);
    expect(encoded.projected?.weightsUp).toBeInstanceOf(Float32Array);
    expect(encoded.dos?.energies).toBeInstanceOf(Float64Array);
    expect(encoded.dos?.partialDown).toBeInstanceOf(Float32Array);

    // Mutate source arrays after encode to verify defensive copy isolation
    const origEnergy0 = band.energiesUp[0]!;
    band.energiesUp[0] = 9999;

    const decoded = decodeElectronicCachePayload(encoded);
    expect(decoded).not.toBeNull();
    expect(decoded!.savedAt).toBe(1710000000000);
    expect(decoded!.band!.energiesUp).toBeInstanceOf(Float64Array);
    expect(decoded!.band!.energiesUp[0]).toBe(origEnergy0);
    expect(Array.from(decoded!.band!.energiesDown!)).toEqual(Array.from(band.energiesDown!));
    expect(Array.from(decoded!.band!.kDistances)).toEqual(Array.from(band.kDistances));
    expect(Array.from(decoded!.band!.occupationsUp!)).toEqual(Array.from(band.occupationsUp!));
    expect(decoded!.band!.ticks).toEqual(band.ticks);

    expect(decoded!.projected!.weightsUp).toBeInstanceOf(Float32Array);
    expect(Array.from(decoded!.projected!.weightsUp)).toEqual(Array.from(projected.weightsUp));
    expect(Array.from(decoded!.projected!.weightsDown!)).toEqual(
      Array.from(projected.weightsDown!),
    );

    expect(decoded!.dos!.energies).toBeInstanceOf(Float64Array);
    expect(decoded!.dos!.totalUp).toBeInstanceOf(Float32Array);
    expect(Array.from(decoded!.dos!.energies)).toEqual(Array.from(dos.energies));
    expect(Array.from(decoded!.dos!.totalUp)).toEqual(Array.from(dos.totalUp));
    expect(Array.from(decoded!.dos!.partialUp!)).toEqual(Array.from(dos.partialUp!));
    expect(Array.from(decoded!.dos!.partialDown!)).toEqual(Array.from(dos.partialDown!));

    expect(decoded!.fermi).toEqual(fermi);
  });

  it('round-trips ISPIN=1 partial payloads (e.g. DOS-only + scalar Fermi) and estimates bytes accurately', () => {
    const projectedLarge: ProjectedBandData = {
      spinMode: 1,
      nKpoints: 64,
      nBands: 64,
      speciesNames: ['Cs', 'Pb', 'Br'],
      orbitalLabels: ['s', 'p', 'd'],
      orbitalBasis: createSampleOrbitalBasis(),
      weightsUp: new Float32Array(3 * 3 * 64 * 64),
      weightsDown: null,
    };

    const encoded = encodeElectronicCachePayload({
      band: null,
      projected: projectedLarge,
      dos: null,
      fermi: {
        eFermi: 2.45,
        source: 'sibling-outcar',
        sourceLabel: 'scf/OUTCAR',
        nonScfWarning: false,
      },
    });

    const bytes = estimateElectronicCacheBytes(encoded);
    const expectedTypedBytes = projectedLarge.weightsUp.byteLength; // 3 * 3 * 64 * 64 * 4 = 147,456
    expect(bytes).toBeGreaterThan(expectedTypedBytes);
    expect(bytes).toBeLessThan(expectedTypedBytes + 4096);

    const decoded = decodeElectronicCachePayload(encoded);
    expect(decoded).not.toBeNull();
    expect(decoded!.band).toBeNull();
    expect(decoded!.dos).toBeNull();
    expect(decoded!.projected?.weightsUp.byteLength).toBe(expectedTypedBytes);
    expect(decoded!.fermi?.eFermi).toBe(2.45);
  });

  it('returns null when decoding corrupted, mismatched-length, or unsupported-version payloads', () => {
    expect(decodeElectronicCachePayload(null)).toBeNull();
    expect(decodeElectronicCachePayload({ version: 999, savedAt: 1 })).toBeNull();

    const valid = encodeElectronicCachePayload({
      band: createSampleBand(1),
      projected: null,
      dos: null,
      fermi: null,
    });

    // Truncated TypedArray length must fail validation cleanly
    const corruptBand = {
      ...valid,
      band: {
        ...valid.band!,
        energiesUp: new Float64Array(2),
      },
    };
    expect(decodeElectronicCachePayload(corruptBand)).toBeNull();

    // Plain JS array instead of Float64Array must fail validation
    const nonTypedBand = {
      ...valid,
      band: {
        ...valid.band!,
        kDistances: [0, 1, 2, 3],
      },
    };
    expect(decodeElectronicCachePayload(nonTypedBand)).toBeNull();
  });

  it('round-trips optional structureFormula and decodes legacy payloads without structureFormula cleanly', () => {
    const withFormula = encodeElectronicCachePayload({
      band: createSampleBand(1),
      projected: null,
      dos: null,
      fermi: null,
      structureFormula: 'CsPbBr3',
      savedAt: 1710000123456,
    });
    expect(withFormula.structureFormula).toBe('CsPbBr3');
    const decodedWithFormula = decodeElectronicCachePayload(withFormula);
    expect(decodedWithFormula?.structureFormula).toBe('CsPbBr3');

    // Simulate legacy v1 record stored before structureFormula existed
    const legacyRecord: Record<string, unknown> = { ...withFormula };
    delete legacyRecord.structureFormula;
    const decodedLegacy = decodeElectronicCachePayload(legacyRecord);
    expect(decodedLegacy).not.toBeNull();
    expect(decodedLegacy?.structureFormula).toBeUndefined();
    expect(decodedLegacy?.unfolded).toBeNull();
  });

  it('round-trips ISPIN=1 and ISPIN=2 UnfoldedBandData with defensive isolation, strict validation, and byte accounting', () => {
    const createSampleUnfolded = (spinMode: 1 | 2): UnfoldedBandData => {
      const nPrimKpoints = 4;
      const nSuperBands = 3;
      const total = nPrimKpoints * nSuperBands;
      return {
        spinMode,
        isSpinorSoc: false,
        isGammaOnly: false,
        gammaHalfAxis: undefined,
        nPrimKpoints,
        nSuperBands,
        transformMatrix: [
          [2, 0, 0],
          [0, 2, 0],
          [0, 0, 2],
        ],
        kDistances: new Float64Array([0, 0.35, 0.7, 1.2]),
        kPointsPrimFrac: new Float64Array([
          0, 0, 0,
          0.25, 0, 0,
          0.5, 0, 0,
          0.5, 0.5, 0,
        ]),
        segmentBreaks: [2],
        ticks: [
          { kDist: 0, label: 'Γ', isDiscontinuity: false },
          { kDist: 0.7, label: 'X|M', isDiscontinuity: true },
          { kDist: 1.2, label: 'R', isDiscontinuity: false },
        ],
        primToSuperKIndex: new Int32Array([0, 1, 2, 1]),
        energiesUp: new Float64Array(Array.from({ length: total }, (_, i) => -3.2 + i * 0.55)),
        energiesDown:
          spinMode === 2
            ? new Float64Array(Array.from({ length: total }, (_, i) => -3.05 + i * 0.55))
            : null,
        weightsUp: new Float32Array(Array.from({ length: total }, (_, i) => ((i * 19) % 100) / 100)),
        weightsDown:
          spinMode === 2
            ? new Float32Array(Array.from({ length: total }, (_, i) => ((i * 23) % 100) / 100))
            : null,
        eFermiFromWavecar: 2.75,
        computedEnergyWindowRel: [-6, 6],
      };
    };

    const unfoldedSpin2 = createSampleUnfolded(2);
    const encoded = encodeElectronicCachePayload({
      band: null,
      projected: null,
      dos: null,
      fermi: null,
      unfolded: unfoldedSpin2,
      savedAt: 1710000999000,
    });

    expect(encoded.version).toBe(ELECTRONIC_CACHE_CODEC_VERSION);
    expect(encoded.unfolded?.primToSuperKIndex).toBeInstanceOf(Int32Array);
    expect(encoded.unfolded?.energiesUp).toBeInstanceOf(Float64Array);
    expect(encoded.unfolded?.weightsDown).toBeInstanceOf(Float32Array);

    // Mutate source arrays after encode to prove defensive copy isolation
    const origWeight0 = unfoldedSpin2.weightsUp[0]!;
    const origSuperIdx0 = unfoldedSpin2.primToSuperKIndex[0]!;
    unfoldedSpin2.weightsUp[0] = 0.999;
    unfoldedSpin2.primToSuperKIndex[0] = 99;

    const decoded = decodeElectronicCachePayload(encoded);
    expect(decoded).not.toBeNull();
    expect(decoded!.unfolded).not.toBeNull();
    expect(decoded!.unfolded!.spinMode).toBe(2);
    expect(decoded!.unfolded!.transformMatrix).toEqual([
      [2, 0, 0],
      [0, 2, 0],
      [0, 0, 2],
    ]);
    expect(decoded!.unfolded!.primToSuperKIndex).toBeInstanceOf(Int32Array);
    expect(decoded!.unfolded!.primToSuperKIndex[0]).toBe(origSuperIdx0);
    expect(decoded!.unfolded!.weightsUp[0]).toBeCloseTo(origWeight0, 6);
    expect(Array.from(decoded!.unfolded!.energiesDown!)).toEqual(
      Array.from(unfoldedSpin2.energiesDown!),
    );
    expect(Array.from(decoded!.unfolded!.weightsDown!)).toEqual(
      Array.from(unfoldedSpin2.weightsDown!),
    );
    expect(decoded!.unfolded!.ticks).toEqual(unfoldedSpin2.ticks);
    expect(decoded!.unfolded!.segmentBreaks).toEqual([2]);
    expect(decoded!.unfolded!.eFermiFromWavecar).toBeCloseTo(2.75, 6);
    expect(decoded!.unfolded!.computedEnergyWindowRel).toEqual([-6, 6]);

    // Byte estimation includes unfolded TypedArray buffers
    const bytesWithout = estimateElectronicCacheBytes(
      encodeElectronicCachePayload({ band: null, projected: null, dos: null, fermi: null }),
    );
    const bytesWith = estimateElectronicCacheBytes(encoded);
    expect(bytesWith).toBeGreaterThan(bytesWithout);

    // ISPIN=1 with gammaHalfAxis round-trips cleanly
    const unfoldedGamma = {
      ...createSampleUnfolded(1),
      isGammaOnly: true,
      gammaHalfAxis: 'x' as const,
      computedEnergyWindowRel: null,
    };
    const decodedGamma = decodeElectronicCachePayload(
      encodeElectronicCachePayload({
        band: null,
        projected: null,
        dos: null,
        fermi: null,
        unfolded: unfoldedGamma,
      }),
    );
    expect(decodedGamma?.unfolded?.isGammaOnly).toBe(true);
    expect(decodedGamma?.unfolded?.gammaHalfAxis).toBe('x');
    expect(decodedGamma?.unfolded?.energiesDown).toBeNull();
    expect(decodedGamma?.unfolded?.weightsDown).toBeNull();
    expect(decodedGamma?.unfolded?.computedEnergyWindowRel).toBeNull();

    // Corrupted unfolded payloads fail validation cleanly
    const badPrimIdx = {
      ...encoded,
      unfolded: {
        ...encoded.unfolded!,
        primToSuperKIndex: [0, 1, 2, 1],
      },
    };
    expect(decodeElectronicCachePayload(badPrimIdx)).toBeNull();

    const badWeightsLength = {
      ...encoded,
      unfolded: {
        ...encoded.unfolded!,
        weightsUp: new Float32Array(2),
      },
    };
    expect(decodeElectronicCachePayload(badWeightsLength)).toBeNull();

    const missingSpinDown = {
      ...encoded,
      unfolded: {
        ...encoded.unfolded!,
        energiesDown: null,
      },
    };
    expect(decodeElectronicCachePayload(missingSpinDown)).toBeNull();
  });

  it('computes deterministic unfolded cache keys sensitive to matrix, pathHash, wavecarPath, energyWindow, referenceEFermi, gammaHalfAxis, and scfKpointOffset', () => {
    const m222 = [
      [2, 0, 0],
      [0, 2, 0],
      [0, 0, 2],
    ] as const;
    const m333 = [
      [3, 0, 0],
      [0, 3, 0],
      [0, 0, 3],
    ] as const;

    const k1 = computeUnfoldedCacheKey('Sn/band::sig1', m222, 'path-gxmr', 'Sn/band/WAVECAR', '-6,6');
    const k1DefaultOpts = computeUnfoldedCacheKey(
      'Sn/band::sig1',
      m222,
      'path-gxmr',
      'Sn/band/WAVECAR',
      '-6,6',
      { referenceEFermi: null, gammaHalfAxis: 'auto', scfKpointOffset: 0 },
    );
    const kDiffMatrix = computeUnfoldedCacheKey('Sn/band::sig1', m333, 'path-gxmr', 'Sn/band/WAVECAR', '-6,6');
    const kDiffPath = computeUnfoldedCacheKey('Sn/band::sig1', m222, 'path-glkw', 'Sn/band/WAVECAR', '-6,6');
    const kDiffWavecar = computeUnfoldedCacheKey('Sn/band::sig1', m222, 'path-gxmr', 'Sn/band_soc/WAVECAR', '-6,6');
    const kDiffWindow = computeUnfoldedCacheKey('Sn/band::sig1', m222, 'path-gxmr', 'Sn/band/WAVECAR', 'full');

    const kEf1 = computeUnfoldedCacheKey('Sn/band::sig1', m222, 'path-gxmr', 'Sn/band/WAVECAR', '-6,6', {
      referenceEFermi: 2.12344,
    });
    const kEf1RoundedSame = computeUnfoldedCacheKey(
      'Sn/band::sig1',
      m222,
      'path-gxmr',
      'Sn/band/WAVECAR',
      '-6,6',
      { referenceEFermi: 2.12341 },
    );
    const kEf2 = computeUnfoldedCacheKey('Sn/band::sig1', m222, 'path-gxmr', 'Sn/band/WAVECAR', '-6,6', {
      referenceEFermi: 2.1235,
    });
    const kGammaX = computeUnfoldedCacheKey('Sn/band::sig1', m222, 'path-gxmr', 'Sn/band/WAVECAR', '-6,6', {
      gammaHalfAxis: 'x',
    });
    const kGammaZ = computeUnfoldedCacheKey('Sn/band::sig1', m222, 'path-gxmr', 'Sn/band/WAVECAR', '-6,6', {
      gammaHalfAxis: 'z',
    });
    const kScf2 = computeUnfoldedCacheKey('Sn/band::sig1', m222, 'path-gxmr', 'Sn/band/WAVECAR', '-6,6', {
      scfKpointOffset: 2,
    });

    expect(k1).toBe(k1DefaultOpts);
    expect(kEf1).toBe(kEf1RoundedSame);
    expect(
      new Set([
        k1,
        kDiffMatrix,
        kDiffPath,
        kDiffWavecar,
        kDiffWindow,
        kEf1,
        kEf2,
        kGammaX,
        kGammaZ,
        kScf2,
      ]).size,
    ).toBe(10);
  });

  it('round-trips structured unfoldingDiagnostics (UnfoldingWarning[]) and lightweight unfoldingKpointsMeta with legacy v1 compatibility', () => {
    const diagnostics: UnfoldingDiagnostics = {
      warnings: [
        {
          code: 'TIME_REVERSAL_KPOINT_MATCH',
          message: 'Matched 2 k-points via time-reversal -K0.',
          details: { count: 2 },
        },
        {
          code: 'FALLBACK_HSQDTM_USED',
          message: 'Fallback WaveTrans constant was used.',
        },
      ],
      matchedKpoints: 8,
      missingKpoints: 1,
      timeReversalKpoints: 2,
      wavecarMode: 'gamma',
      gammaHalfAxis: 'z',
    };

    const kpointsMeta: UnfoldingKpointsMetadata = {
      version: 1,
      transformMatrix: [
        [2, 1, 0],
        [0, 1, 0],
        [0, 0, 1],
      ],
      pointsPerSegment: 10,
      vertices: [
        { label: 'Γ', frac: [0, 0, 0] },
        { label: 'X', frac: [0.5, 0, 0] },
        { label: 'M', frac: [0.5, 0.5, 0], breakBefore: true },
        { label: 'Γ', frac: [0, 0, 0] },
      ],
      scfCount: 4,
    };

    const encoded = encodeElectronicCachePayload({
      band: createSampleBand(1),
      projected: null,
      dos: null,
      fermi: null,
      unfoldingDiagnostics: diagnostics,
      unfoldingKpointsMeta: kpointsMeta,
      savedAt: 1710001111000,
    });

    const decoded = decodeElectronicCachePayload(encoded);
    expect(decoded).not.toBeNull();
    expect(decoded!.unfoldingDiagnostics).toEqual(diagnostics);
    expect(decoded!.unfoldingKpointsMeta).toEqual(kpointsMeta);

    // Byte estimate increases when diagnostics/kpointsMeta are attached
    const baseBytes = estimateElectronicCacheBytes(
      encodeElectronicCachePayload({
        band: createSampleBand(1),
        projected: null,
        dos: null,
        fermi: null,
      }),
    );
    expect(estimateElectronicCacheBytes(encoded)).toBeGreaterThan(baseBytes);

    // Legacy v1 record without either optional field decodes cleanly
    const legacy = { ...encoded } as Record<string, unknown>;
    delete legacy.unfoldingDiagnostics;
    delete legacy.unfoldingKpointsMeta;
    const decodedLegacy = decodeElectronicCachePayload(legacy);
    expect(decodedLegacy).not.toBeNull();
    expect(decodedLegacy!.unfoldingDiagnostics).toBeUndefined();
    expect(decodedLegacy!.unfoldingKpointsMeta).toBeUndefined();

    // Corrupt warning code or corrupt kpointsMeta fails validation cleanly
    const badDiag = {
      ...encoded,
      unfoldingDiagnostics: {
        ...diagnostics,
        warnings: [{ code: 'UNKNOWN_CODE', message: 'bad' }],
      },
    };
    expect(decodeElectronicCachePayload(badDiag)).toBeNull();

    const badMeta = {
      ...encoded,
      unfoldingKpointsMeta: {
        ...kpointsMeta,
        version: 2,
      },
    };
    expect(decodeElectronicCachePayload(badMeta)).toBeNull();
  });
});
