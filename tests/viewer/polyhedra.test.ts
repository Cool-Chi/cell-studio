import { describe, expect, it } from 'vitest';
import { setAtomPosition, type Mat3 } from '../../src/core';
import { analyzeStructure } from '../../src/analysis/structure';
import {
  DEFAULT_VIEWER_SETTINGS,
  autoDetectPolyhedronRules,
  buildPolyhedra,
  buildRenderScene,
  detectBondSpecs,
  loadSampleStructure,
  type BondSpec,
  type ViewerSettings,
} from '../../src/viewer';
import { deepFreeze, expectClose, makeState } from '../core/helpers';

describe('autoDetectPolyhedronRules', () => {
  it('excludes Group 1/2 centers (Cs, Ca) and detects metal–nonmetal octahedra', () => {
    const cspbbr3 = loadSampleStructure('cspbbr3');
    const pbRules = autoDetectPolyhedronRules(cspbbr3, DEFAULT_VIEWER_SETTINGS);
    expect(pbRules).toHaveLength(1);
    expect(pbRules[0]!.centerElement).toBe('Pb');
    expect(pbRules[0]!.ligandElement).toBe('Br');
    expect(pbRules[0]!.enabled).toBe(true);
    expect(pbRules[0]!.minCoordination).toBe(4);
    expect(pbRules[0]!.colorHex).toBeUndefined();

    const catio3 = loadSampleStructure('catio3-triclinic');
    const tiRules = autoDetectPolyhedronRules(catio3, DEFAULT_VIEWER_SETTINGS);
    expect(tiRules).toHaveLength(1);
    expect(tiRules[0]!.centerElement).toBe('Ti');
    expect(tiRules[0]!.ligandElement).toBe('O');
  });

  it('excludes self-pairs and nonmetal–nonmetal pairs (e.g. S-S, P-S)', () => {
    const lattice: Mat3 = [
      [6, 0, 0],
      [0, 6, 0],
      [0, 0, 6],
    ];
    // Artificial P centered with 6 S neighbors at 2.0 Å + S-S pairs
    const nonMetalState = makeState(lattice, [
      ['P', [0.5, 0.5, 0.5]],
      ['S', [0.5 + 1 / 3, 0.5, 0.5]],
      ['S', [0.5 - 1 / 3, 0.5, 0.5]],
      ['S', [0.5, 0.5 + 1 / 3, 0.5]],
      ['S', [0.5, 0.5 - 1 / 3, 0.5]],
      ['S', [0.5, 0.5, 0.5 + 1 / 3]],
      ['S', [0.5, 0.5, 0.5 - 1 / 3]],
    ]);
    const rules = autoDetectPolyhedronRules(nonMetalState, DEFAULT_VIEWER_SETTINGS);
    expect(rules).toHaveLength(0);
  });

  it('prioritizes customCutoffs over bondTolerance fallback', () => {
    const cspbbr3 = loadSampleStructure('cspbbr3');

    // Explicit custom cutoff for Br-Pb propagates to maxDistance
    const customRules = autoDetectPolyhedronRules(cspbbr3, {
      bondTolerance: 1.15,
      customCutoffs: { 'Br-Pb': 3.25 },
    });
    expect(customRules).toHaveLength(1);
    expectClose(customRules[0]!.maxDistance, 3.25, 1e-12);

    // Explicit 0 cutoff suppresses the rule
    const suppressed = autoDetectPolyhedronRules(cspbbr3, {
      bondTolerance: 1.15,
      customCutoffs: { 'Br-Pb': 0 },
    });
    expect(suppressed).toHaveLength(0);
  });
});

describe('buildPolyhedra & buildRenderScene integration', () => {
  it('returns empty polyhedra when showPolyhedra is false or no enabled rules exist', () => {
    const cspbbr3 = loadSampleStructure('cspbbr3');
    const sceneOff = buildRenderScene(cspbbr3, DEFAULT_VIEWER_SETTINGS);
    expect(sceneOff.polyhedra.polyhedra).toHaveLength(0);

    const rules = autoDetectPolyhedronRules(cspbbr3, DEFAULT_VIEWER_SETTINGS);
    const sceneDisabled = buildRenderScene(cspbbr3, {
      ...DEFAULT_VIEWER_SETTINGS,
      showPolyhedra: true,
      polyhedronRules: rules.map((r) => ({ ...r, enabled: false })),
    });
    expect(sceneDisabled.polyhedra.polyhedra).toHaveLength(0);
  });

  it('builds an ideal cubic CsPbBr3 octahedron (CN = 6, distortionIndex < 1e-10, exact volume)', () => {
    const cspbbr3 = loadSampleStructure('cspbbr3');
    const rules = autoDetectPolyhedronRules(cspbbr3, DEFAULT_VIEWER_SETTINGS);
    const settings: ViewerSettings = {
      ...DEFAULT_VIEWER_SETTINGS,
      showPolyhedra: true,
      polyhedronRules: rules,
    };

    const scene = buildRenderScene(cspbbr3, settings);
    expect(scene.polyhedra.polyhedra).toHaveLength(1);

    const oct = scene.polyhedra.polyhedra[0]!;
    expect(oct.centerElement).toBe('Pb');
    expect(oct.ligandElement).toBe('Br');
    expect(oct.metrics.coordinationNumber).toBe(6);
    expect(oct.metrics.distortionIndex).toBeLessThan(1e-10);
    expectClose(oct.metrics.avgBondLength, 2.935, 1e-10);
    expectClose(oct.metrics.minBondLength, 2.935, 1e-10);
    expectClose(oct.metrics.maxBondLength, 2.935, 1e-10);
    expectClose(oct.metrics.volume, (4 / 3) * Math.pow(2.935, 3), 1e-6);
    expect(oct.triangleIndices).toHaveLength(8 * 3);
    expect(oct.edgeIndices).toHaveLength(12 * 2);
  });

  it('completes corner/boundary octahedra across PBC when completeBoundaryPolyhedra is true vs false', () => {
    // Place Pb at the unit-cell origin (0, 0, 0) with Br at face-edge midpoints (0.5,0,0), (0,0.5,0), (0,0,0.5)
    const lattice: Mat3 = [
      [5.87, 0, 0],
      [0, 5.87, 0],
      [0, 0, 5.87],
    ];
    const cornerPb = deepFreeze(
      makeState(lattice, [
        ['Pb', [0, 0, 0]],
        ['Br', [0.5, 0, 0]],
        ['Br', [0, 0.5, 0]],
        ['Br', [0, 0, 0.5]],
      ]),
    );
    const rules = autoDetectPolyhedronRules(cornerPb, DEFAULT_VIEWER_SETTINGS);
    expect(rules).toHaveLength(1);

    // Complete across PBC -> all 8 corner images of Pb get full CN=6 octahedra!
    const sceneComplete = buildRenderScene(cornerPb, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: true,
      showPolyhedra: true,
      completeBoundaryPolyhedra: true,
      polyhedronRules: rules,
    });
    expect(sceneComplete.polyhedra.polyhedra).toHaveLength(8);
    for (const poly of sceneComplete.polyhedra.polyhedra) {
      expect(poly.metrics.coordinationNumber).toBe(6);
      expect(poly.metrics.distortionIndex).toBeLessThan(1e-10);
      expectClose(poly.metrics.volume, (4 / 3) * Math.pow(2.935, 3), 1e-6);
    }

    // Without boundary completion, each corner Pb sees only 3 visible Br atoms (< 4) -> 0 polyhedra.
    const sceneClipped = buildRenderScene(cornerPb, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: true,
      showPolyhedra: true,
      completeBoundaryPolyhedra: false,
      polyhedronRules: rules,
    });
    expect(sceneClipped.polyhedra.polyhedra).toHaveLength(0);
  });

  it('computes exact Baur distortion index Δd for distorted coordination polyhedra and matches octahedralMetrics', () => {
    const cspbbr3 = loadSampleStructure('cspbbr3');
    // Displace the Pb atom (index 1) along +a by +0.02 fractional (delta = 0.02 * 5.87 = 0.1174 Å)
    const distorted = setAtomPosition(cspbbr3, 1, [0.52, 0.5, 0.5], 'Direct');
    const rules = autoDetectPolyhedronRules(distorted, {
      bondTolerance: 1.2,
      customCutoffs: {},
    });
    const settings: ViewerSettings = {
      ...DEFAULT_VIEWER_SETTINGS,
      bondTolerance: 1.2,
      showPolyhedra: true,
      polyhedronRules: rules,
    };

    const scene = buildRenderScene(distorted, settings);
    const polyData = buildPolyhedra(distorted, scene.atoms, settings);
    expect(polyData.polyhedra).toHaveLength(1);

    // Closed-form analytical Baur distortion index D = (1/6) * sum(|l_i - l_bar| / l_bar):
    // Ideal half-edge L0 = 5.87 / 2 = 2.935 Å; displacement delta = 0.02 * 5.87 = 0.1174 Å.
    // 1 shorter axial bond (L0 - delta), 1 longer axial bond (L0 + delta),
    // 4 equatorial bonds sqrt(L0^2 + delta^2).
    const l0 = 2.935;
    const delta = 0.02 * 5.87;
    const lShort = l0 - delta;
    const lLong = l0 + delta;
    const lEq = Math.hypot(l0, delta);
    const expectedMean = (lShort + lLong + 4 * lEq) / 6;
    const expectedD =
      (Math.abs(lShort - expectedMean) +
        Math.abs(lLong - expectedMean) +
        4 * Math.abs(lEq - expectedMean)) /
      (6 * expectedMean);

    const oct = polyData.polyhedra[0]!;
    expect(oct.metrics.coordinationNumber).toBe(6);
    expectClose(oct.metrics.minBondLength, lShort, 1e-10);
    expectClose(oct.metrics.maxBondLength, lLong, 1e-10);
    expectClose(oct.metrics.avgBondLength, expectedMean, 1e-10);
    expectClose(oct.metrics.distortionIndex, expectedD, 1e-10);
    expect(oct.metrics.volume).toBeGreaterThan(0);

    // Cross-check against src/analysis/structure/octahedralMetrics.ts on the exact same structure
    const analysis = analyzeStructure(distorted);
    expect(analysis.octahedral.octahedra).toHaveLength(1);
    const analysisOct = analysis.octahedral.octahedra[0]!;
    expect(analysisOct.valid).toBe(true);
    expect(analysisOct.distortionIndexD).not.toBeNull();
    expectClose(oct.metrics.distortionIndex, analysisOct.distortionIndexD!, 1e-12);
    expectClose(oct.metrics.avgBondLength, analysisOct.meanBondLength!, 1e-12);
  });

  it('synchronizes polyhedra cutoffs and Boundary Mode 2 external ligands with active bondSpecs', () => {
    // Stretched corner-Pb perovskite with Pb-Br = 3.20 A (above legacy 1.15x = 3.059 A, within M9.9 ECoN)
    const lattice: Mat3 = [
      [6.4, 0, 0],
      [0, 6.4, 0],
      [0, 0, 6.4],
    ];
    const stretchedCornerPb = deepFreeze(
      makeState(lattice, [
        ['Pb', [0, 0, 0]],
        ['Br', [0.5, 0, 0]],
        ['Br', [0, 0.5, 0]],
        ['Br', [0, 0, 0.5]],
      ]),
    );

    const bondSpecs = detectBondSpecs(stretchedCornerPb);
    const pbBrSpec = bondSpecs.find((s) => s.id === 'Br-Pb');
    expect(pbBrSpec).toBeDefined();
    expect(pbBrSpec!.enabled).toBe(true);
    expect(pbBrSpec!.maxLength).toBeGreaterThan(3.2);

    // autoDetectPolyhedronRules honors bondSpecs cutoff where legacy 1.15x would miss
    const legacyRules = autoDetectPolyhedronRules(stretchedCornerPb, {
      bondTolerance: 1.15,
      customCutoffs: {},
    });
    expect(legacyRules).toHaveLength(0);

    const syncedRules = autoDetectPolyhedronRules(stretchedCornerPb, {
      bondTolerance: 1.15,
      customCutoffs: {},
      bondSpecs,
    });
    expect(syncedRules).toHaveLength(1);
    expectClose(syncedRules[0]!.maxDistance, pbBrSpec!.maxLength, 1e-12);

    // Boundary Mode 2 (completeBoundaryLigands: true): all 8 corner octahedra align 1:1 with rendered ligands
    const sceneMode2 = buildRenderScene(stretchedCornerPb, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: true,
      bondSpecs,
      completeBoundaryLigands: true,
      showPolyhedra: true,
      polyhedronRules: syncedRules,
    });
    expect(sceneMode2.polyhedra.polyhedra).toHaveLength(8);
    expect(sceneMode2.atoms.some((a) => a.isBoundaryCompleted === true)).toBe(true);

    for (const poly of sceneMode2.polyhedra.polyhedra) {
      expect(poly.metrics.coordinationNumber).toBe(6);
      expectClose(poly.metrics.avgBondLength, 3.2, 1e-6);
      // Every polyhedron vertex must coincide with an actual rendered Br atom (primary or boundary-completed)
      for (const vertex of poly.vertices) {
        const matched = sceneMode2.atoms.some(
          (a) =>
            a.element === 'Br' &&
            Math.hypot(
              a.cart[0] - vertex[0],
              a.cart[1] - vertex[1],
              a.cart[2] - vertex[2],
            ) < 1e-6,
        );
        expect(matched).toBe(true);
      }
    }

    // Manually tightening rule.maxDistance takes effect immediately instead of being overridden by bondSpecs
    const tighterManualRule = [{ ...syncedRules[0]!, maxDistance: 3.0 }];
    const sceneTighter = buildRenderScene(stretchedCornerPb, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: true,
      bondSpecs,
      completeBoundaryLigands: true,
      showPolyhedra: true,
      polyhedronRules: tighterManualRule,
    });
    expect(sceneTighter.polyhedra.polyhedra).toHaveLength(0);

    // Even when a matching BondSpec is disabled, an explicit PolyhedronRule still builds using its own maxDistance
    const disabledBondSpecs: BondSpec[] = [{ ...bondSpecs[0]!, enabled: false }];
    const sceneDisabledBondSpec = buildRenderScene(stretchedCornerPb, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: true,
      bondSpecs: disabledBondSpecs,
      completeBoundaryLigands: true,
      showPolyhedra: true,
      polyhedronRules: syncedRules,
    });
    expect(sceneDisabledBondSpec.polyhedra.polyhedra).toHaveLength(8);

    // Boundary Mode 1 (completeBoundaryLigands: false): polyhedra clip with bonds (zero floating vertices)
    const sceneMode1 = buildRenderScene(stretchedCornerPb, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: true,
      bondSpecs,
      completeBoundaryLigands: false,
      showPolyhedra: true,
      polyhedronRules: syncedRules,
    });
    expect(sceneMode1.atoms.some((a) => a.isBoundaryCompleted === true)).toBe(false);
    expect(sceneMode1.polyhedra.polyhedra).toHaveLength(0);

    // Passing full scene.atoms (including external ligands) never spawns stray external polyhedra
    const directPoly = buildPolyhedra(stretchedCornerPb, sceneMode2.atoms, {
      ...DEFAULT_VIEWER_SETTINGS,
      bondSpecs,
      completeBoundaryLigands: true,
      showPolyhedra: true,
      polyhedronRules: syncedRules,
    });
    expect(directPoly.polyhedra).toHaveLength(8);
  });

  it('uses multi-shell periodic search in buildPolyhedra for oblique cells beyond 1-cell MIC', () => {
    // Heavily sheared oblique cell (a2 = 4*a1 + 4.5*y) where +-2.0 A along y requires |imageShift[0]| = 2
    const lattice: Mat3 = [
      [4.5, 0, 0],
      [18.0, 4.5, 0],
      [0, 0, 6.0],
    ];
    // Convert Cartesian offset (rx, ry, rz) relative to Ti at (0.5, 0.5, 0.5) into fractional coords:
    // r = f * A => f1 = ry / 4.5, f0 = (rx - 4 * ry) / 4.5, f2 = rz / 6.0
    const toFrac = (rx: number, ry: number, rz: number): [number, number, number] => {
      const f1 = ry / 4.5;
      const f0 = (rx - 4 * ry) / 4.5;
      const f2 = rz / 6.0;
      return [0.5 + f0, 0.5 + f1, 0.5 + f2];
    };
    // Offset (0, +-2.0, 0) yields f0 = -/+1.7778, requiring imageShift[0] = -/+2 after wrapping
    const obliqueState = deepFreeze(
      makeState(lattice, [
        ['Ti', [0.5, 0.5, 0.5]],
        ['O', toFrac(2.0, 0, 0)],
        ['O', toFrac(-2.0, 0, 0)],
        ['O', toFrac(0, 2.0, 0)],
        ['O', toFrac(0, -2.0, 0)],
        ['O', toFrac(0, 0, 2.0)],
        ['O', toFrac(0, 0, -2.0)],
      ]),
    );
    const customSpecs: BondSpec[] = [
      {
        id: 'O-Ti',
        elementA: 'Ti',
        elementB: 'O',
        minLength: 0.4,
        maxLength: 2.2,
        enabled: true,
        style: 'solid',
      },
    ];
    const rules = autoDetectPolyhedronRules(obliqueState, {
      bondTolerance: 1.15,
      customCutoffs: {},
      bondSpecs: customSpecs,
    });
    expect(rules).toHaveLength(1);

    const scene = buildRenderScene(obliqueState, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: false,
      bondSpecs: customSpecs,
      completeBoundaryLigands: true,
      showPolyhedra: true,
      polyhedronRules: rules,
    });
    expect(scene.polyhedra.polyhedra).toHaveLength(1);
    const oct = scene.polyhedra.polyhedra[0]!;
    expect(oct.metrics.coordinationNumber).toBe(6);
    expectClose(oct.metrics.avgBondLength, 2.0, 1e-6);
    expectClose(oct.metrics.volume, (4 / 3) * Math.pow(2.0, 3), 1e-5);
  });

  it('excludes hidden center and ligand atoms in both completeBoundary true and false paths without ghost polyhedra', () => {
    const cspbbr3 = loadSampleStructure('cspbbr3');
    const pbId = cspbbr3.atoms[1]!.id;
    const octRuleCn6 = [
      {
        id: 'Pb-Br',
        centerElement: 'Pb',
        ligandElement: 'Br',
        maxDistance: 3.2,
        minCoordination: 6,
        enabled: true,
      },
    ];
    const ruleCn5 = [{ ...octRuleCn6[0]!, minCoordination: 5 }];

    const fullScene = buildRenderScene(cspbbr3, {
      ...DEFAULT_VIEWER_SETTINGS,
      showPolyhedra: true,
      polyhedronRules: octRuleCn6,
    });

    // 1) Hidden center via explicit 4th parameter -> 0 polyhedra
    const hiddenCenterArg = buildPolyhedra(
      cspbbr3,
      fullScene.atoms,
      {
        ...DEFAULT_VIEWER_SETTINGS,
        showPolyhedra: true,
        polyhedronRules: octRuleCn6,
      },
      new Set([pbId]),
    );
    expect(hiddenCenterArg.polyhedra).toHaveLength(0);

    // 2) Hidden center via settings.hiddenAtomIds -> 0 polyhedra
    const hiddenCenterSettings = buildPolyhedra(cspbbr3, fullScene.atoms, {
      ...DEFAULT_VIEWER_SETTINGS,
      showPolyhedra: true,
      polyhedronRules: octRuleCn6,
      hiddenAtomIds: [pbId],
    });
    expect(hiddenCenterSettings.polyhedra).toHaveLength(0);

    // 3) Hidden ligand with completeBoundary = true on corner-Pb cell (8 corner Pb images):
    // 7 periodic Br ligands around (0,0,0): +-a (2), +-b (2), +-c (2), plus 1 off-plane apex at (0.3, 0.3, 0.3).
    // Hiding the +-a Br removes 2 axial images per corner Pb -> CN drops from 7 to 5 (non-coplanar!).
    const lattice: Mat3 = [
      [5.87, 0, 0],
      [0, 5.87, 0],
      [0, 0, 5.87],
    ];
    const cornerPb = deepFreeze(
      makeState(lattice, [
        ['Pb', [0, 0, 0]],
        ['Br', [0.5, 0, 0]],
        ['Br', [0, 0.5, 0]],
        ['Br', [0, 0, 0.5]],
        ['Br', [0.25, 0.25, 0.25]],
      ]),
    );
    const cornerBrXId = cornerPb.atoms[1]!.id;

    // With minCoordination = 6, hiding Br along +-a drops CN from 7 to 5 -> all 8 corner polyhedra retire
    const retiredBoundary = buildRenderScene(cornerPb, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: true,
      showPolyhedra: true,
      completeBoundaryPolyhedra: true,
      polyhedronRules: octRuleCn6,
      hiddenAtomIds: [cornerBrXId],
    });
    expect(retiredBoundary.polyhedra.polyhedra).toHaveLength(0);

    // With minCoordination = 5, all 8 corner polyhedra survive with CN = 5 and zero +-a Br vertices
    const reducedBoundary = buildRenderScene(cornerPb, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: true,
      showPolyhedra: true,
      completeBoundaryPolyhedra: true,
      polyhedronRules: ruleCn5,
      hiddenAtomIds: [cornerBrXId],
    });
    expect(reducedBoundary.polyhedra.polyhedra).toHaveLength(8);
    for (const poly of reducedBoundary.polyhedra.polyhedra) {
      expect(poly.metrics.coordinationNumber).toBe(5);
      const centerAtom = reducedBoundary.atoms.find(
        (a) => a.instanceKey === poly.centerInstanceKey,
      )!;
      expect(centerAtom).toBeDefined();
      // None of the remaining 5 vertices lie at (+-2.935, 0, 0) relative to center
      for (const vertex of poly.vertices) {
        const dx = Math.abs(vertex[0] - centerAtom.cart[0]);
        expect(dx).toBeLessThan(2.5);
      }
    }

    // 4) Hidden ligand with completeBoundary = false on an interior octahedron of 6 distinct Br atoms (L = 2.5 A):
    // Hiding 1 Br leaves an exact square pyramid (CN = 5, volume = (2/3) * L^3).
    const box10: Mat3 = [
      [10, 0, 0],
      [0, 10, 0],
      [0, 0, 10],
    ];
    const interiorOct = deepFreeze(
      makeState(box10, [
        ['Pb', [0.5, 0.5, 0.5]],
        ['Br', [0.75, 0.5, 0.5]],
        ['Br', [0.25, 0.5, 0.5]],
        ['Br', [0.5, 0.75, 0.5]],
        ['Br', [0.5, 0.25, 0.5]],
        ['Br', [0.5, 0.5, 0.75]],
        ['Br', [0.5, 0.5, 0.25]],
      ]),
    );
    const hiddenApexBrId = interiorOct.atoms[1]!.id;

    const retiredLocal = buildRenderScene(interiorOct, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: false,
      showPolyhedra: true,
      completeBoundaryPolyhedra: false,
      polyhedronRules: octRuleCn6,
      hiddenAtomIds: [hiddenApexBrId],
    });
    expect(retiredLocal.polyhedra.polyhedra).toHaveLength(0);

    const reducedLocal = buildRenderScene(interiorOct, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: false,
      showPolyhedra: true,
      completeBoundaryPolyhedra: false,
      polyhedronRules: ruleCn5,
      hiddenAtomIds: [hiddenApexBrId],
    });
    expect(reducedLocal.polyhedra.polyhedra).toHaveLength(1);
    const pyramid = reducedLocal.polyhedra.polyhedra[0]!;
    expect(pyramid.metrics.coordinationNumber).toBe(5);
    expectClose(pyramid.metrics.volume, (2 / 3) * Math.pow(2.5, 3), 1e-5);
  });
});

