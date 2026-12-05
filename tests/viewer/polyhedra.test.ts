import { describe, expect, it } from 'vitest';
import { setAtomPosition, type Mat3 } from '../../src/core';
import {
  DEFAULT_VIEWER_SETTINGS,
  autoDetectPolyhedronRules,
  buildPolyhedra,
  buildRenderScene,
  loadSampleStructure,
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

  it('computes positive Baur distortion index Δd > 0 for distorted coordination polyhedra', () => {
    const cspbbr3 = loadSampleStructure('cspbbr3');
    // Displace the Pb atom (index 1) slightly along +a by +0.02 fractional (~0.1174 Å)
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

    const oct = polyData.polyhedra[0]!;
    expect(oct.metrics.coordinationNumber).toBe(6);
    expect(oct.metrics.distortionIndex).toBeGreaterThan(0);
    expect(oct.metrics.minBondLength).toBeLessThan(oct.metrics.avgBondLength);
    expect(oct.metrics.maxBondLength).toBeGreaterThan(oct.metrics.avgBondLength);
    expect(oct.metrics.volume).toBeGreaterThan(0);
  });
});
