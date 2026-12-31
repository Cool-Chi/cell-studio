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

  it('round-trips M6 latticePlanes, vectorOverlay in viewerSettings, and top-level vectorField', () => {
    const baseArchive = makeSampleArchive();
    const archiveWithM6: ProjectArchiveV1 = {
      ...baseArchive,
      viewerSettings: {
        ...baseArchive.viewerSettings,
        latticePlanes: [
          {
            id: 'plane-110',
            h: 1,
            k: 1,
            l: 0,
            offset: 1.0,
            colorHex: '#38BDF8',
            opacity: 0.4,
            showBorder: true,
            enabled: true,
          },
        ],
        vectorOverlay: {
          enabled: true,
          scale: 1.8,
          minMagnitude: 0.05,
          shaftRadius: 0.09,
          headRadius: 0.2,
          headLengthRatio: 0.3,
          originMode: 'atom',
          colorMode: 'magnitude',
          uniformColorHex: '#F59E0B',
          positiveColorHex: '#EF4444',
          negativeColorHex: '#3B82F6',
        },
      },
      vectorField: {
        label: 'MAGMOM',
        unit: 'μB',
        vectorsByAtomId: {
          a2: [0, 0, 4.5],
        },
      },
    };

    const json = serializeProjectArchive(archiveWithM6);
    const { archive: restored, warnings } = deserializeProjectArchive(json);

    expect(warnings).toHaveLength(0);
    expect(restored.viewerSettings.latticePlanes).toHaveLength(1);
    expect(restored.viewerSettings.latticePlanes![0]).toEqual(
      archiveWithM6.viewerSettings.latticePlanes![0],
    );
    expect(restored.viewerSettings.vectorOverlay).toEqual(
      archiveWithM6.viewerSettings.vectorOverlay,
    );
    expect(restored.vectorField).toEqual(archiveWithM6.vectorField);
  });

  it('degrades legacy M5 archives (missing M6 fields) cleanly with zero warnings and sanitizes corrupt M6 entries', () => {
    // Strip M6 fields to simulate an M5 archive
    const legacyJson = serializeProjectArchive(makeSampleArchive());
    const parsedLegacy = JSON.parse(legacyJson) as Record<string, unknown>;
    const legacySettings = parsedLegacy.viewerSettings as Record<string, unknown>;
    delete legacySettings.latticePlanes;
    delete legacySettings.vectorOverlay;
    delete parsedLegacy.vectorField;

    const { archive: restoredLegacy, warnings: legacyWarnings } = deserializeProjectArchive(
      JSON.stringify(parsedLegacy),
    );
    expect(legacyWarnings).toHaveLength(0);
    expect(restoredLegacy.viewerSettings.latticePlanes).toEqual([]);
    expect(restoredLegacy.viewerSettings.vectorOverlay?.enabled).toBe(false);
    expect(restoredLegacy.vectorField).toBeNull();

    // Corrupt M6 entries should be sanitized/filtered without throwing
    const corrupt = {
      ...parsedLegacy,
      viewerSettings: {
        ...legacySettings,
        latticePlanes: [
          { id: 'bad-zero', h: 0, k: 0, l: 0, offset: 0, colorHex: '#38BDF8', opacity: 0.3, showBorder: true, enabled: true },
          { id: 'ok', h: 1, k: 0, l: 0, offset: 0.5, colorHex: 'not-hex', opacity: 99, showBorder: true, enabled: true },
        ],
        vectorOverlay: {
          enabled: true,
          scale: 500, // clamped to 20
          originMode: 'invalid',
        },
      },
      vectorField: {
        label: 'Test',
        unit: 'Å',
        vectorsByAtomId: {
          a1: [1, 2, 3],
          bad: ['x', 0, 0],
        },
      },
    };
    const { archive: sanitized } = deserializeProjectArchive(JSON.stringify(corrupt));
    expect(sanitized.viewerSettings.latticePlanes).toHaveLength(1);
    expect(sanitized.viewerSettings.latticePlanes![0]!.colorHex).toBe('#38BDF8');
    expect(sanitized.viewerSettings.latticePlanes![0]!.opacity).toBe(0.9);
    expect(sanitized.viewerSettings.vectorOverlay!.scale).toBe(20);
    expect(sanitized.viewerSettings.vectorOverlay!.originMode).toBe('centered');
    expect(sanitized.vectorField!.vectorsByAtomId).toEqual({ a1: [1, 2, 3] });
  });

  it('round-trips M9.5 polyhedral mode and 5 visual settings, and loads pre-M9.5 archives with defaults', () => {
    const baseArchive = makeSampleArchive();
    const archiveM95: ProjectArchiveV1 = {
      ...baseArchive,
      viewerSettings: {
        ...baseArchive.viewerSettings,
        style: 'polyhedral',
        colorPalette: 'vesta',
        elementColorOverrides: { Br: '#80331A', Pb: '#445566' },
        shadingStyle: 'toon',
        silhouetteOutline: true,
        depthCueing: true,
      },
    };

    const json = serializeProjectArchive(archiveM95);
    const { archive: restored, warnings } = deserializeProjectArchive(json);
    expect(warnings).toHaveLength(0);
    expect(restored.viewerSettings.style).toBe('polyhedral');
    expect(restored.viewerSettings.colorPalette).toBe('vesta');
    expect(restored.viewerSettings.elementColorOverrides).toEqual({
      Br: '#80331A',
      Pb: '#445566',
    });
    expect(restored.viewerSettings.shadingStyle).toBe('toon');
    expect(restored.viewerSettings.silhouetteOutline).toBe(true);
    expect(restored.viewerSettings.depthCueing).toBe(true);

    // Strip M9.5 fields to simulate a pre-M9.5 archive
    const parsedLegacy = JSON.parse(serializeProjectArchive(baseArchive)) as Record<
      string,
      unknown
    >;
    const legacySettings = parsedLegacy.viewerSettings as Record<string, unknown>;
    delete legacySettings.colorPalette;
    delete legacySettings.elementColorOverrides;
    delete legacySettings.shadingStyle;
    delete legacySettings.silhouetteOutline;
    delete legacySettings.depthCueing;

    const { archive: legacyRestored, warnings: legacyWarnings } = deserializeProjectArchive(
      JSON.stringify(parsedLegacy),
    );
    expect(legacyWarnings).toHaveLength(0);
    expect(legacyRestored.viewerSettings.colorPalette).toBe('cpk');
    expect(legacyRestored.viewerSettings.elementColorOverrides).toEqual({});
    expect(legacyRestored.viewerSettings.shadingStyle).toBe('standard');
    expect(legacyRestored.viewerSettings.silhouetteOutline).toBe(false);
    expect(legacyRestored.viewerSettings.depthCueing).toBe(false);

    // Sanitize invalid M9.5 values cleanly without throwing
    const corrupt = {
      ...parsedLegacy,
      viewerSettings: {
        ...legacySettings,
        colorPalette: 'unknown-palette',
        elementColorOverrides: { Pb_d: ' #0a1b2c ', Br: 'bad-hex', '': '#ffffff' },
        shadingStyle: 'raytraced',
        silhouetteOutline: 'yes',
        depthCueing: 1,
      },
    };
    const { archive: sanitized } = deserializeProjectArchive(JSON.stringify(corrupt));
    expect(sanitized.viewerSettings.colorPalette).toBe('cpk');
    expect(sanitized.viewerSettings.elementColorOverrides).toEqual({ Pb: '#0A1B2C' });
    expect(sanitized.viewerSettings.shadingStyle).toBe('standard');
    expect(sanitized.viewerSettings.silhouetteOutline).toBe(false);
    expect(sanitized.viewerSettings.depthCueing).toBe(false);
  });

  it('round-trips M9.9 bondSpecs, bondRulesMode, completeBoundaryLigands and migrates legacy archives (Refinement 6)', () => {
    const baseArchive = makeSampleArchive();
    const archiveM99: ProjectArchiveV1 = {
      ...baseArchive,
      viewerSettings: {
        ...baseArchive.viewerSettings,
        bondSpecs: [
          {
            id: 'Br-Pb',
            elementA: 'Pb',
            elementB: 'Br',
            minLength: 0.4,
            maxLength: 3.45,
            enabled: true,
            style: 'solid',
          },
          {
            id: 'Br-Cs',
            elementA: 'Cs',
            elementB: 'Br',
            minLength: 0.4,
            maxLength: 4.3,
            enabled: true,
            style: 'dashed',
          },
        ],
        bondRulesMode: 'custom',
        completeBoundaryLigands: false,
      },
    };

    const json = serializeProjectArchive(archiveM99);
    const { archive: restored, warnings } = deserializeProjectArchive(json);
    expect(warnings).toHaveLength(0);
    expect(restored.viewerSettings.bondRulesMode).toBe('custom');
    expect(restored.viewerSettings.completeBoundaryLigands).toBe(false);
    expect(restored.viewerSettings.bondSpecs).toEqual(archiveM99.viewerSettings.bondSpecs);

    // Pre-M9.9 archive without bondSpecs: ignores legacy bondTolerance (e.g. 2.2),
    // recomputes detectBondSpecs, and overlays only explicit customCutoffs.
    const parsedLegacy = JSON.parse(serializeProjectArchive(baseArchive)) as Record<
      string,
      unknown
    >;
    const legacySettings = parsedLegacy.viewerSettings as Record<string, unknown>;
    delete legacySettings.bondSpecs;
    delete legacySettings.bondRulesMode;
    delete legacySettings.completeBoundaryLigands;
    legacySettings.bondTolerance = 2.2;
    legacySettings.customCutoffs = {};

    const { archive: legacyAuto } = deserializeProjectArchive(JSON.stringify(parsedLegacy));
    expect(legacyAuto.viewerSettings.bondRulesMode).toBe('auto');
    expect(legacyAuto.viewerSettings.completeBoundaryLigands).toBe(true);
    const legacyPbBr = legacyAuto.viewerSettings.bondSpecs?.find((s) => s.id === 'Br-Pb');
    const legacyCsBr = legacyAuto.viewerSettings.bondSpecs?.find((s) => s.id === 'Br-Cs');
    expect(legacyPbBr?.enabled).toBe(true);
    expect(legacyCsBr?.enabled).toBe(false);

    // Legacy archive with explicit customCutoffs overlays them and marks mode as custom
    legacySettings.customCutoffs = { 'Br-Cs': 4.4 };
    const { archive: legacyCustom } = deserializeProjectArchive(JSON.stringify(parsedLegacy));
    expect(legacyCustom.viewerSettings.bondRulesMode).toBe('custom');
    const customCsBr = legacyCustom.viewerSettings.bondSpecs?.find((s) => s.id === 'Br-Cs');
    expect(customCsBr?.enabled).toBe(true);
    expect(customCsBr?.maxLength).toBe(4.4);
    expect(customCsBr?.elementA).toBe('Cs');
    expect(customCsBr?.elementB).toBe('Br');

    // Sanitizes corrupt bondSpecs entries, normalizes element order, and deduplicates by id
    const corruptM99 = {
      ...parsedLegacy,
      viewerSettings: {
        ...legacySettings,
        bondRulesMode: 'invalid-mode',
        completeBoundaryLigands: 'yes',
        bondSpecs: [
          { id: 'ignored', elementA: 'Br', elementB: 'Pb', minLength: 0.4, maxLength: 3.3, enabled: true, style: 'dashed' },
          { id: 'dup', elementA: 'Pb', elementB: 'Br', minLength: 0.4, maxLength: 3.8, enabled: false, style: 'solid' },
          { id: 'bad-range', elementA: 'Cs', elementB: 'Br', minLength: 4.0, maxLength: 3.0, enabled: true, style: 'solid' },
          { id: 'bad-style', elementA: 'Cs', elementB: 'Br', minLength: 0.4, maxLength: 4.2, enabled: false, style: 'dotted' },
        ],
      },
    };
    const { archive: sanitized } = deserializeProjectArchive(JSON.stringify(corruptM99));
    expect(sanitized.viewerSettings.bondRulesMode).toBe('custom');
    expect(sanitized.viewerSettings.completeBoundaryLigands).toBe(true);
    expect(sanitized.viewerSettings.bondSpecs).toEqual([
      {
        id: 'Br-Pb',
        elementA: 'Pb',
        elementB: 'Br',
        minLength: 0.4,
        maxLength: 3.3,
        enabled: true,
        style: 'dashed',
      },
      {
        id: 'Br-Cs',
        elementA: 'Cs',
        elementB: 'Br',
        minLength: 0.4,
        maxLength: 4.2,
        enabled: false,
        style: 'solid',
      },
    ]);
  });

  it('round-trips hiddenAtomIds, defaults legacy archives cleanly, and prunes stale or invalid IDs', () => {
    const baseArchive = makeSampleArchive();
    const validIds = baseArchive.structure.current.atoms.map((a) => a.id);
    const archiveWithHidden: ProjectArchiveV1 = {
      ...baseArchive,
      viewerSettings: {
        ...baseArchive.viewerSettings,
        hiddenAtomIds: [validIds[0]!, validIds[2]!],
      },
    };

    const json = serializeProjectArchive(archiveWithHidden);
    const { archive: restored, warnings } = deserializeProjectArchive(json);
    expect(warnings).toHaveLength(0);
    expect(restored.viewerSettings.hiddenAtomIds).toEqual([validIds[0]!, validIds[2]!]);

    // Legacy archive without hiddenAtomIds loads with zero warnings and defaults to []
    const parsedLegacy = JSON.parse(serializeProjectArchive(baseArchive)) as Record<
      string,
      unknown
    >;
    const legacySettings = parsedLegacy.viewerSettings as Record<string, unknown>;
    delete legacySettings.hiddenAtomIds;

    const { archive: legacyRestored, warnings: legacyWarnings } = deserializeProjectArchive(
      JSON.stringify(parsedLegacy),
    );
    expect(legacyWarnings).toHaveLength(0);
    expect(legacyRestored.viewerSettings.hiddenAtomIds).toEqual([]);

    // Corrupt / duplicate / stale IDs are deduplicated and pruned against current structure
    const corruptHidden = {
      ...parsedLegacy,
      viewerSettings: {
        ...legacySettings,
        hiddenAtomIds: [validIds[1], validIds[1], 'deleted-atom-id', 42, '', null, validIds[4]],
      },
    };
    const { archive: sanitized, warnings: sanitizedWarnings } = deserializeProjectArchive(
      JSON.stringify(corruptHidden),
    );
    expect(sanitizedWarnings).toHaveLength(0);
    expect(sanitized.viewerSettings.hiddenAtomIds).toEqual([validIds[1], validIds[4]]);

    // Non-array hiddenAtomIds degrades silently to []
    const nonArrayHidden = {
      ...parsedLegacy,
      viewerSettings: {
        ...legacySettings,
        hiddenAtomIds: 'not-an-array',
      },
    };
    const { archive: degraded } = deserializeProjectArchive(JSON.stringify(nonArrayHidden));
    expect(degraded.viewerSettings.hiddenAtomIds).toEqual([]);
  });

  it('round-trips highlightAnnotations, defaults legacy archives cleanly, and sanitizes corrupt entries (ADR-087)', () => {
    const baseArchive = makeSampleArchive();
    const validIds = baseArchive.structure.current.atoms.map((a) => a.id);
    const archiveWithHighlights: ProjectArchiveV1 = {
      ...baseArchive,
      viewerSettings: {
        ...baseArchive.viewerSettings,
        highlightAnnotations: {
          atoms: [{ id: `atom:${validIds[0]!}`, atomId: validIds[0]!, colorHex: '#E11D48' }],
          bonds: [
            {
              id: `bond:${[validIds[0]!, validIds[1]!].sort().join('|')}`,
              atomIdA: validIds[0]!,
              atomIdB: validIds[1]!,
              colorHex: '#2563EB',
              thicknessMultiplier: 2.5,
            },
          ],
          angles: [
            {
              id: `angle:${validIds[1]!}|${validIds[0]!}|${validIds[2]!}`,
              atomIdA: validIds[1]!,
              vertexAtomId: validIds[0]!,
              atomIdC: validIds[2]!,
              colorHex: '#059669',
              showSector: false,
            },
          ],
        },
      },
    };

    const json = serializeProjectArchive(archiveWithHighlights);
    const { archive: restored, warnings } = deserializeProjectArchive(json);
    expect(warnings).toHaveLength(0);
    expect(restored.viewerSettings.highlightAnnotations).toEqual(
      archiveWithHighlights.viewerSettings.highlightAnnotations,
    );

    // Legacy archive without highlightAnnotations loads with 0 warnings and empty collections
    const parsedLegacy = JSON.parse(serializeProjectArchive(baseArchive)) as Record<string, unknown>;
    const legacySettings = parsedLegacy.viewerSettings as Record<string, unknown>;
    delete legacySettings.highlightAnnotations;
    const { archive: legacyRestored, warnings: legacyWarnings } = deserializeProjectArchive(
      JSON.stringify(parsedLegacy),
    );
    expect(legacyWarnings).toHaveLength(0);
    expect(legacyRestored.viewerSettings.highlightAnnotations).toEqual({
      atoms: [],
      bonds: [],
      angles: [],
    });

    // Corrupt / stale / out-of-range highlight entries are sanitized cleanly
    const corrupt = {
      ...parsedLegacy,
      viewerSettings: {
        ...legacySettings,
        highlightAnnotations: {
          atoms: [
            { id: 'bad-hex', atomId: validIds[0], colorHex: 'not-a-color' },
            { id: 'stale', atomId: 'deleted-id', colorHex: '#e11d48' },
          ],
          bonds: [
            {
              id: 'self-bond',
              atomIdA: validIds[0],
              atomIdB: validIds[0],
              colorHex: '#2563eb',
              thicknessMultiplier: 2.0,
            },
            {
              id: 'clamped-bond',
              atomIdA: validIds[1],
              atomIdB: validIds[0],
              colorHex: '#2563EB',
              thicknessMultiplier: 99,
            },
          ],
          angles: [
            {
              id: 'dup-vertex',
              atomIdA: validIds[0],
              vertexAtomId: validIds[0],
              atomIdC: validIds[2],
              colorHex: '#059669',
            },
            {
              id: 'default-sector',
              atomIdA: validIds[1],
              vertexAtomId: validIds[0],
              atomIdC: validIds[2],
              colorHex: '#059669',
            },
          ],
        },
      },
    };
    const { archive: sanitized } = deserializeProjectArchive(JSON.stringify(corrupt));
    expect(sanitized.viewerSettings.highlightAnnotations?.atoms).toHaveLength(1);
    expect(sanitized.viewerSettings.highlightAnnotations?.atoms[0]?.colorHex).toBe('#E11D48');
    expect(sanitized.viewerSettings.highlightAnnotations?.bonds).toHaveLength(1);
    expect(sanitized.viewerSettings.highlightAnnotations?.bonds[0]?.thicknessMultiplier).toBe(4);
    expect(sanitized.viewerSettings.highlightAnnotations?.angles).toHaveLength(1);
    expect(sanitized.viewerSettings.highlightAnnotations?.angles[0]?.showSector).toBe(true);
  });
});
