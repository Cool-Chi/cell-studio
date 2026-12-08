import { describe, expect, it } from 'vitest';
import type {
  BandStructureData,
  DosData,
  OrbitalBasis,
  ProjectedBandData,
  ResolvedFermiResult,
} from '../../src/analysis/electronic';
import {
  ELECTRONIC_CACHE_CODEC_VERSION,
  buildElectronicCacheKey,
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
  });
});
