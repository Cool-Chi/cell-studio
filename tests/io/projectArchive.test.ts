import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_VIEWER_SETTINGS } from '../../src/viewer';
import {
  IoParseError,
  deserializeProjectArchive,
  parseCif,
  serializeProjectArchive,
} from '../../src/io';
import type { ProjectArchiveV1 } from '../../src/io';

const loadCifStructure = () =>
  parseCif(readFileSync(new URL('./fixtures/cspbbr3_pm3m.cif', import.meta.url), 'utf-8'))
    .structure;

function makeSampleArchive(): ProjectArchiveV1 {
  const base = loadCifStructure();
  return {
    schemaVersion: 1,
    appName: 'CellStudio',
    savedAt: '2026-12-03T12:00:00.000Z',
    sourceLabel: 'CsPbBr3_Pm3m.cif',
    structure: {
      base,
      current: base,
    },
    viewerSettings: {
      ...DEFAULT_VIEWER_SETTINGS,
      style: 'ball-and-stick',
      showPolyhedra: true,
      polyhedronOpacity: 0.55,
      customCutoffs: { 'Br-Pb': 3.2 },
      polyhedronRules: [
        {
          id: 'Pb-Br',
          centerElement: 'Pb',
          ligandElement: 'Br',
          maxDistance: 3.2,
          minCoordination: 6,
          colorHex: '#575961',
          enabled: true,
        },
      ],
    },
    cameraState: {
      position: [12.5, 10.0, 15.2],
      target: [2.935, 2.935, 2.935],
      up: [0, 1, 0],
      projection: 'orthographic',
      orthoHalfHeight: 8.5,
      fov: 45,
    },
    symmetry: {
      symprec: 1e-2,
    },
  };
}

describe('ProjectArchiveV1 (.cellstudio.json)', () => {
  it('round-trips a full project archive without loss', () => {
    const archive = makeSampleArchive();
    const json = serializeProjectArchive(archive);
    expect(json).not.toContain('\r');

    const { archive: restored, warnings } = deserializeProjectArchive(json);
    expect(warnings).toHaveLength(0);
    expect(restored.schemaVersion).toBe(1);
    expect(restored.appName).toBe('CellStudio');
    expect(restored.sourceLabel).toBe('CsPbBr3_Pm3m.cif');
    expect(restored.structure.current.atoms).toHaveLength(5);
    expect(restored.viewerSettings.bondTolerance).toBe(1.15);
    expect(restored.viewerSettings.showPolyhedra).toBe(true);
    expect(restored.viewerSettings.polyhedronOpacity).toBeCloseTo(0.55, 8);
    expect(restored.viewerSettings.customCutoffs).toEqual({ 'Br-Pb': 3.2 });
    expect(restored.viewerSettings.polyhedronRules).toHaveLength(1);
    expect(restored.cameraState).toEqual(archive.cameraState);
    expect(restored.symmetry.symprec).toBe(1e-2);
  });

  it('throws IoParseError on malformed JSON, wrong schemaVersion, wrong appName, or invalid current structure', () => {
    expect(() => deserializeProjectArchive('{ not valid json')).toThrow(IoParseError);

    const badVersion = { ...makeSampleArchive(), schemaVersion: 2 };
    expect(() => deserializeProjectArchive(JSON.stringify(badVersion))).toThrow(IoParseError);

    const badApp = { ...makeSampleArchive(), appName: 'OtherApp' };
    expect(() => deserializeProjectArchive(JSON.stringify(badApp))).toThrow(IoParseError);

    const badStructure = {
      ...makeSampleArchive(),
      structure: {
        base: makeSampleArchive().structure.base,
        current: { ...makeSampleArchive().structure.current, atoms: [] },
      },
    };
    expect(() => deserializeProjectArchive(JSON.stringify(badStructure))).toThrow(IoParseError);
  });

  it('degrades corrupt cameraState to null, falls back invalid base & symprec, and warns on unknown top-level fields', () => {
    const raw = {
      ...makeSampleArchive(),
      structure: {
        base: null,
        current: makeSampleArchive().structure.current,
      },
      viewerSettings: {
        polyhedronOpacity: 99, // out of range -> clamped to 0.9
      },
      cameraState: {
        position: [1, 2, 'bad'],
        target: [0, 0, 0],
        up: [0, 0, 0],
        projection: 'orthographic',
        orthoHalfHeight: -5,
        fov: 45,
      },
      symmetry: {
        symprec: -1,
      },
      futurePluginField: { enabled: true },
    };

    const { archive, warnings } = deserializeProjectArchive(JSON.stringify(raw));

    expect(archive.cameraState).toBeNull();
    expect(archive.symmetry.symprec).toBe(1e-3);
    expect(archive.structure.base.atoms).toHaveLength(archive.structure.current.atoms.length);
    expect(archive.viewerSettings.bondTolerance).toBe(1.15);
    expect(archive.viewerSettings.polyhedronOpacity).toBe(0.9);
    expect(warnings.some((w) => w.code === 'ARCHIVE_UNKNOWN_FIELDS_IGNORED')).toBe(true);
  });
});
