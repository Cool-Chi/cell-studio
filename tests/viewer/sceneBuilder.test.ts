import { describe, expect, it } from 'vitest';
import {
  ELEMENTS,
  covalentRadius,
  latticeFromParameters,
  norm3,
  parsePoscar,
  setSelectiveDynamics,
  sub3,
  makeSupercell,
  type Mat3,
  type Vec3,
} from '../../src/core';
import {
  CPK_PALETTE,
  DEFAULT_SAMPLE_ID,
  DEFAULT_UNKNOWN_COLOR,
  DEFAULT_UNKNOWN_COVALENT_RADIUS,
  DEFAULT_VIEWER_SETTINGS,
  SAMPLE_STRUCTURES,
  SPACE_FILLING_RADIUS_FACTOR,
  buildRenderScene,
  detectBondSpecs,
  getDisplayRadius,
  getElementColor,
  listElementPairs,
  loadSampleStructure,
  makePairKey,
  type BondSpec,
  type RenderAtomInstance,
  type ViewerSettings,
} from '../../src/viewer';
import { deepFreeze, expectClose, expectVecClose, loadFixture, makeState } from '../core/helpers';

const CUBIC_5: Mat3 = [
  [5, 0, 0],
  [0, 5, 0],
  [0, 0, 5],
];

/** Brute-force O(N^2) undirected bond count reference over visible instances. */
function bruteForceBondPairs(
  atoms: readonly RenderAtomInstance[],
  settings: ViewerSettings,
): Set<string> {
  const out = new Set<string>();
  if (settings.style === 'space-filling') return out;
  for (let i = 0; i < atoms.length; i++) {
    for (let j = i + 1; j < atoms.length; j++) {
      const a = atoms[i]!;
      const b = atoms[j]!;
      const key = makePairKey(a.element, b.element);
      const cutoff = Object.prototype.hasOwnProperty.call(settings.customCutoffs, key)
        ? settings.customCutoffs[key]!
        : ((covalentRadius(a.element) ?? DEFAULT_UNKNOWN_COVALENT_RADIUS) +
            (covalentRadius(b.element) ?? DEFAULT_UNKNOWN_COVALENT_RADIUS)) *
          settings.bondTolerance;
      const d = norm3(sub3(b.cart, a.cart));
      if (d > 0.1 && d <= cutoff) {
        const pairId =
          a.instanceKey < b.instanceKey
            ? `${a.instanceKey}|${b.instanceKey}`
            : `${b.instanceKey}|${a.instanceKey}`;
        out.add(pairId);
      }
    }
  }
  return out;
}

describe('cpkPalette', () => {
  it('provides valid #RRGGBB colors for all 118 elements and fallback for unknown labels', () => {
    expect(Object.keys(CPK_PALETTE)).toHaveLength(118);
    for (const el of ELEMENTS) {
      const hex = getElementColor(el.symbol);
      expect(hex).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
    expect(getElementColor('O')).toBe('#FF0D0D');
    expect(getElementColor('Pb_d')).toBe(getElementColor('Pb'));
    expect(getElementColor('X1')).toBe(DEFAULT_UNKNOWN_COLOR);
    expect(getElementColor('UnknownAtom')).toBe('#A855F7');
  });

  it('computes display radii for ball-and-stick, space-filling, stick, and unknown elements', () => {
    const rPb = covalentRadius('Pb')!;
    expectClose(
      getDisplayRadius('Pb', { ...DEFAULT_VIEWER_SETTINGS, style: 'ball-and-stick', atomRadiusScale: 0.5 }),
      rPb * 0.5,
      1e-12,
    );
    expectClose(
      getDisplayRadius('Pb', { ...DEFAULT_VIEWER_SETTINGS, style: 'space-filling' }),
      rPb * SPACE_FILLING_RADIUS_FACTOR,
      1e-12,
    );
    expectClose(
      getDisplayRadius('Pb', { ...DEFAULT_VIEWER_SETTINGS, style: 'stick', bondRadius: 0.18 }),
      0.18,
      1e-12,
    );
    // Unknown element falls back to 1.2 Å covalent radius
    expectClose(
      getDisplayRadius('X1', { ...DEFAULT_VIEWER_SETTINGS, style: 'ball-and-stick', atomRadiusScale: 0.5 }),
      1.2 * 0.5,
      1e-12,
    );
    expectClose(
      getDisplayRadius('X1', { ...DEFAULT_VIEWER_SETTINGS, style: 'space-filling' }),
      1.2 * 1.45,
      1e-12,
    );
  });
});

describe('makePairKey and listElementPairs', () => {
  it('canonicalizes element pair keys alphabetically', () => {
    expect(makePairKey('Pb', 'Br')).toBe('Br-Pb');
    expect(makePairKey('Br', 'Pb')).toBe('Br-Pb');
    expect(makePairKey('Mg', 'Mg')).toBe('Mg-Mg');
  });

  it('lists unique sorted element pairs including self-pairs', () => {
    const state = loadSampleStructure('cspbbr3');
    expect(listElementPairs(state)).toEqual([
      'Br-Br',
      'Br-Cs',
      'Br-Pb',
      'Cs-Cs',
      'Cs-Pb',
      'Pb-Pb',
    ]);
  });
});

describe('buildRenderScene — PBC boundary expansion', () => {
  it('expands corner atom (0,0,0) to exact 8 instances when enabled and 1 when disabled', () => {
    const state = makeState(CUBIC_5, [['Cs', [0, 0, 0]]]);

    const expanded = buildRenderScene(state, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: true,
      boundaryTolerance: 0.05,
    });
    expect(expanded.atoms).toHaveLength(8);
    const keys = new Set(expanded.atoms.map((a) => a.instanceKey));
    expect(keys.size).toBe(8);
    expect(expanded.atoms.filter((a) => !a.isBoundaryImage)).toHaveLength(1);
    expect(expanded.atoms.filter((a) => a.isBoundaryImage)).toHaveLength(7);

    // Every corner of {0,1}^3 is present
    const expectedCorners = new Set([
      '0:0,0,0',
      '0:1,0,0',
      '0:0,1,0',
      '0:0,0,1',
      '0:1,1,0',
      '0:1,0,1',
      '0:0,1,1',
      '0:1,1,1',
    ]);
    expect(keys).toEqual(expectedCorners);

    const collapsed = buildRenderScene(state, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: false,
    });
    expect(collapsed.atoms).toHaveLength(1);
    expect(collapsed.atoms[0]!.instanceKey).toBe('0:0,0,0');
    expect(collapsed.atoms[0]!.isBoundaryImage).toBe(false);
  });

  it('expands face, edge, upper-boundary, and out-of-unit-cell atoms without duplicate keys', () => {
    const state = makeState(CUBIC_5, [
      ['Br', [0.5, 0.5, 0]], // face -> 2
      ['O', [0, 0, 0.5]], // edge -> 4
      ['Pb', [0.5, 0.5, 0.5]], // interior -> 1
      ['Cs', [0.98, 0.5, 0.5]], // near upper boundary -> 2 (0.98 and -0.02)
      ['Na', [2.0, -1.0, 3.0]], // outside [0,1), wraps to (0,0,0) -> 8
    ]);

    const scene = buildRenderScene(state, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: true,
      boundaryTolerance: 0.05,
    });

    const byAtomIndex = (idx: number) => scene.atoms.filter((a) => a.atomIndex === idx);
    expect(byAtomIndex(0)).toHaveLength(2);
    expect(byAtomIndex(1)).toHaveLength(4);
    expect(byAtomIndex(2)).toHaveLength(1);
    expect(byAtomIndex(3)).toHaveLength(2);
    expect(byAtomIndex(4)).toHaveLength(8);

    // Zero duplicate instanceKeys
    const allKeys = new Set(scene.atoms.map((a) => a.instanceKey));
    expect(allKeys.size).toBe(scene.atoms.length);

    // Every instance satisfies frac = atom.frac + imageShift
    for (const inst of scene.atoms) {
      const rawFrac = state.atoms[inst.atomIndex]!.frac;
      expectVecClose(
        inst.frac,
        [
          rawFrac[0] + inst.imageShift[0],
          rawFrac[1] + inst.imageShift[1],
          rawFrac[2] + inst.imageShift[2],
        ],
        1e-12,
      );
    }

    // Upper-boundary atom produces both 0.98 and -0.02 along x
    const upperXs = byAtomIndex(3)
      .map((a) => a.frac[0])
      .sort((a, b) => a - b);
    expectClose(upperXs[0]!, -0.02, 1e-12);
    expectClose(upperXs[1]!, 0.98, 1e-12);
  });
});

describe('buildRenderScene — two-color half-bonds & 3D cell list', () => {
  it('generates exact deduplicated two-color half-bonds matching brute force on CsPbBr3', () => {
    const state = loadSampleStructure(DEFAULT_SAMPLE_ID);
    const settings: ViewerSettings = { ...DEFAULT_VIEWER_SETTINGS, bondTolerance: 1.12 };
    const scene = buildRenderScene(state, settings);

    // Cubic CsPbBr3: 1 Pb surrounded by 6 Br (3 base + 3 boundary images) -> 6 Pb-Br bonds -> 12 halves
    expect(scene.atoms).toHaveLength(8 + 1 + 6);
    expect(scene.bondHalves).toHaveLength(12);

    const expectedPairs = bruteForceBondPairs(scene.atoms, settings);
    expect(expectedPairs.size).toBe(6);

    // Verify each undirected bond has exactly 2 halves with opposite endpoints, shared midpoint, and owning atom color
    const atomByKey = new Map(scene.atoms.map((a) => [a.instanceKey, a]));
    const halvesByUndirectedPair = new Map<string, typeof scene.bondHalves[number][]>();

    for (const half of scene.bondHalves) {
      const pairId =
        half.fromInstanceKey < half.toInstanceKey
          ? `${half.fromInstanceKey}|${half.toInstanceKey}`
          : `${half.toInstanceKey}|${half.fromInstanceKey}`;
      const list = halvesByUndirectedPair.get(pairId) ?? [];
      list.push(half);
      halvesByUndirectedPair.set(pairId, list);
    }

    expect(new Set(halvesByUndirectedPair.keys())).toEqual(expectedPairs);

    for (const halves of halvesByUndirectedPair.values()) {
      expect(halves).toHaveLength(2);
      const [h1, h2] = halves as [typeof halves[number], typeof halves[number]];
      const atom1 = atomByKey.get(h1.fromInstanceKey)!;
      const atom2 = atomByKey.get(h2.fromInstanceKey)!;

      expect(h1.toInstanceKey).toBe(atom2.instanceKey);
      expect(h2.toInstanceKey).toBe(atom1.instanceKey);
      expect(h1.colorHex).toBe(atom1.colorHex);
      expect(h2.colorHex).toBe(atom2.colorHex);
      expectVecClose(h1.from, atom1.cart, 1e-12);
      expectVecClose(h2.from, atom2.cart, 1e-12);

      const mid: Vec3 = [
        (atom1.cart[0] + atom2.cart[0]) * 0.5,
        (atom1.cart[1] + atom2.cart[1]) * 0.5,
        (atom1.cart[2] + atom2.cart[2]) * 0.5,
      ];
      expectVecClose(h1.to, mid, 1e-12);
      expectVecClose(h2.to, mid, 1e-12);
      expectClose(h1.bondLength, 2.935, 1e-10);
      expectClose(h2.bondLength, 2.935, 1e-10);
    }
  });

  it('respects customCutoffs overrides (0 breaks bonds, larger value creates bonds)', () => {
    const state = loadSampleStructure('cspbbr3');

    // Setting Br-Pb cutoff to 0 breaks all Pb-Br bonds
    const broken = buildRenderScene(state, {
      ...DEFAULT_VIEWER_SETTINGS,
      bondTolerance: 1.12,
      customCutoffs: { 'Br-Pb': 0 },
    });
    expect(broken.bondHalves).toHaveLength(0);

    // Setting Br-Cs cutoff to 4.5 forms Cs-Br bonds (~4.15 Å) in addition to Pb-Br
    const extendedSettings: ViewerSettings = {
      ...DEFAULT_VIEWER_SETTINGS,
      bondTolerance: 1.12,
      customCutoffs: { 'Br-Cs': 4.5 },
    };
    const extended = buildRenderScene(state, extendedSettings);
    const refPairs = bruteForceBondPairs(extended.atoms, extendedSettings);
    expect(extended.bondHalves).toHaveLength(refPairs.size * 2);
    expect(refPairs.size).toBeGreaterThan(6);
  });

  it('ignores overlapping atoms with distance <= 0.1 Å and emits zero bonds in space-filling mode', () => {
    const overlapState = makeState(CUBIC_5, [
      ['Pb', [0.5, 0.5, 0.5]],
      ['Br', [0.51, 0.5, 0.5]], // distance = 0.05 Å <= 0.1
    ]);
    const scene = buildRenderScene(overlapState, DEFAULT_VIEWER_SETTINGS);
    expect(scene.bondHalves).toHaveLength(0);

    const cpState = loadSampleStructure('cspbbr3');
    const spaceFilling = buildRenderScene(cpState, {
      ...DEFAULT_VIEWER_SETTINGS,
      style: 'space-filling',
    });
    expect(spaceFilling.bondHalves).toHaveLength(0);
  });

  it('matches brute-force O(N^2) bonding on a larger non-orthogonal supercell', () => {
    const triclinic = loadSampleStructure('catio3-triclinic');
    const expandedSupercell = makeSupercell(triclinic, [
      [2, 0, 0],
      [0, 2, 0],
      [0, 0, 2],
    ]);
    const scene = buildRenderScene(expandedSupercell, DEFAULT_VIEWER_SETTINGS);
    const refPairs = bruteForceBondPairs(scene.atoms, DEFAULT_VIEWER_SETTINGS);
    expect(scene.bondHalves).toHaveLength(refPairs.size * 2);
    expect(refPairs.size).toBeGreaterThan(0);
  });
});

describe('buildRenderScene — unit cell, lattice summary, bounding sphere, samples & immutability', () => {
  it('outputs 12 unit cell edges, 3 RGB axes, positive lattice volume, and enclosing bounding sphere', () => {
    const leftHanded = parsePoscar(loadFixture('left_handed.vasp'));
    const scene = buildRenderScene(leftHanded, DEFAULT_VIEWER_SETTINGS);

    expect(scene.unitCellEdges).toHaveLength(12);
    expect(scene.unitCellAxes).toHaveLength(3);
    expect(scene.unitCellAxes.map((ax) => [ax.axis, ax.colorHex])).toEqual([
      ['a', '#ef4444'],
      ['b', '#22c55e'],
      ['c', '#3b82f6'],
    ]);
    expect(scene.latticeParams.volume).toBeGreaterThan(0);

    // Bounding sphere encloses every visible atom
    for (const atom of scene.atoms) {
      expect(norm3(sub3(atom.cart, scene.center))).toBeLessThanOrEqual(
        scene.boundingRadius + 1e-12,
      );
    }
  });

  it('loads all 3 built-in sample structures cleanly and builds valid scenes', () => {
    expect(SAMPLE_STRUCTURES).toHaveLength(3);
    for (const sample of SAMPLE_STRUCTURES) {
      const state = loadSampleStructure(sample.id);
      const scene = buildRenderScene(state, DEFAULT_VIEWER_SETTINGS);
      expect(scene.atoms.length).toBeGreaterThan(0);
      expect(scene.bondHalves.length).toBeGreaterThan(0);
      expect(scene.latticeParams.volume).toBeGreaterThan(0);
      expect(scene.boundingRadius).toBeGreaterThan(0);
    }
  });

  it('does not mutate frozen StructureState or ViewerSettings', () => {
    const lattice = latticeFromParameters(4, 4, 5, 85, 92, 115);
    const state = deepFreeze(
      makeState(lattice, [
        ['Ti', [0.5, 0.5, 0.5]],
        ['O', [0.5, 0.5, 0.0]],
      ]),
    );
    const settings = deepFreeze({
      ...DEFAULT_VIEWER_SETTINGS,
      customCutoffs: { 'O-Ti': 2.8 },
    });

    const scene = buildRenderScene(state, settings);
    expect(scene.atoms.length).toBeGreaterThanOrEqual(2);
    expect(scene.bondHalves.length).toBeGreaterThan(0);
  });
});

describe('buildRenderScene — M3 editor projection flags (showBonds, isSelected, isFixed)', () => {
  it('emits zero bond halves when showBonds is false across ball-and-stick and stick styles', () => {
    const state = loadSampleStructure('cspbbr3');

    const ballNoBonds = buildRenderScene(state, {
      ...DEFAULT_VIEWER_SETTINGS,
      style: 'ball-and-stick',
      showBonds: false,
    });
    expect(ballNoBonds.bondHalves).toHaveLength(0);

    const stickNoBonds = buildRenderScene(state, {
      ...DEFAULT_VIEWER_SETTINGS,
      style: 'stick',
      showBonds: false,
    });
    expect(stickNoBonds.bondHalves).toHaveLength(0);
  });

  it('propagates selectedAtomIds to isSelected across all periodic boundary images', () => {
    const state = loadSampleStructure('cspbbr3');
    const csId = state.atoms[0]!.id; // Cs at (0,0,0) -> 8 boundary instances

    const unselectedScene = buildRenderScene(state, DEFAULT_VIEWER_SETTINGS);
    expect(unselectedScene.atoms.every((a) => a.isSelected === false)).toBe(true);

    const selectedScene = buildRenderScene(state, DEFAULT_VIEWER_SETTINGS, new Set([csId]));
    const csInstances = selectedScene.atoms.filter((a) => a.atomId === csId);
    const otherInstances = selectedScene.atoms.filter((a) => a.atomId !== csId);

    expect(csInstances).toHaveLength(8);
    expect(csInstances.every((a) => a.isSelected === true)).toBe(true);
    expect(otherInstances.length).toBeGreaterThan(0);
    expect(otherInstances.every((a) => a.isSelected === false)).toBe(true);
  });

  it('sets isFixed based on whether any Selective dynamics axis is false', () => {
    let state = makeState(CUBIC_5, [
      ['Cs', [0.0, 0.0, 0.0]], // index 0: no SD -> isFixed = false
      ['Pb', [0.5, 0.5, 0.5]], // index 1: T T T -> isFixed = false
      ['Br', [0.5, 0.5, 0.0]], // index 2: T T F -> isFixed = true
      ['Br', [0.5, 0.0, 0.5]], // index 3: F F F -> isFixed = true
    ]);
    state = setSelectiveDynamics(state, [1], { x: true, y: true, z: true });
    state = setSelectiveDynamics(state, [2], { x: true, y: true, z: false });
    state = setSelectiveDynamics(state, [3], { x: false, y: false, z: false });

    const scene = buildRenderScene(state, DEFAULT_VIEWER_SETTINGS);

    const byIndex = (idx: number) => scene.atoms.filter((a) => a.atomIndex === idx);
    expect(byIndex(0).every((a) => a.isFixed === false)).toBe(true);
    expect(byIndex(1).every((a) => a.isFixed === false)).toBe(true);
    expect(byIndex(2).length).toBeGreaterThanOrEqual(2); // face atom + PBC image
    expect(byIndex(2).every((a) => a.isFixed === true)).toBe(true);
    expect(byIndex(3).every((a) => a.isFixed === true)).toBe(true);
  });
});

describe('buildRenderScene M9.5 color inheritance and polyhedral display mode', () => {
  it('propagates palette, global, and per-tab colors to atoms, half-bonds, and auto-detected polyhedra', () => {
    const state = loadSampleStructure('cspbbr3');
    const rules = [
      {
        id: 'Pb-Br',
        centerElement: 'Pb',
        ligandElement: 'Br',
        maxDistance: 3.2,
        minCoordination: 6,
        enabled: true,
      },
    ];

    const scene = buildRenderScene(
      state,
      {
        ...DEFAULT_VIEWER_SETTINGS,
        colorPalette: 'vesta',
        elementColorOverrides: { Br: '#123456' },
        showPolyhedra: true,
        polyhedronRules: rules,
      },
      undefined,
      undefined,
      { Pb: '#654321', Br: '#999999' },
    );

    const pbAtom = scene.atoms.find((a) => a.element === 'Pb')!;
    const brAtom = scene.atoms.find((a) => a.element === 'Br')!;
    const csAtom = scene.atoms.find((a) => a.element === 'Cs')!;

    // Per-tab beats global (Br); global beats palette (Pb); palette applies to Cs
    expect(brAtom.colorHex).toBe('#123456');
    expect(pbAtom.colorHex).toBe('#654321');
    expect(csAtom.colorHex).toBe('#14E4B4');

    // Half-bonds automatically inherit owning atom colors
    const pbHalves = scene.bondHalves.filter((h) => h.fromInstanceKey === pbAtom.instanceKey);
    const brHalves = scene.bondHalves.filter((h) => h.toInstanceKey === pbAtom.instanceKey);
    expect(pbHalves).toHaveLength(6);
    expect(brHalves).toHaveLength(6);
    expect(pbHalves.every((h) => h.colorHex === '#654321')).toBe(true);
    expect(brHalves.every((h) => h.colorHex === '#123456')).toBe(true);

    // Polyhedron without manual rule.colorHex inherits resolved center element color
    expect(scene.polyhedra.polyhedra).toHaveLength(1);
    expect(scene.polyhedra.polyhedra[0]!.colorHex).toBe('#654321');
  });

  it('hides encapsulated center atoms and internal bonds in polyhedral mode while keeping ligands, A-sites, and bounding sphere', () => {
    const state = loadSampleStructure('cspbbr3');
    const rules = [
      {
        id: 'Pb-Br',
        centerElement: 'Pb',
        ligandElement: 'Br',
        maxDistance: 3.2,
        minCoordination: 6,
        enabled: true,
      },
    ];

    const baseline = buildRenderScene(state, {
      ...DEFAULT_VIEWER_SETTINGS,
      style: 'ball-and-stick',
      showPolyhedra: true,
      polyhedronRules: rules,
    });
    const polyScene = buildRenderScene(state, {
      ...DEFAULT_VIEWER_SETTINGS,
      style: 'polyhedral',
      showPolyhedra: true,
      polyhedronRules: rules,
    });

    const pbInstanceKey = baseline.atoms.find((a) => a.element === 'Pb')!.instanceKey;
    const internalPbHalves = baseline.bondHalves.filter(
      (h) => h.fromInstanceKey === pbInstanceKey || h.toInstanceKey === pbInstanceKey,
    );
    expect(baseline.atoms).toHaveLength(15);
    expect(internalPbHalves).toHaveLength(12);
    expect(baseline.bondHalves.length).toBeGreaterThanOrEqual(12);

    // Polyhedral mode hides the encapsulated Pb center and its 12 Pb-Br half-bonds,
    // while keeping 8 Cs A-site atoms, 6 Br ligand spheres, external bonds, and the octahedron.
    expect(polyScene.polyhedra.polyhedra).toHaveLength(1);
    expect(polyScene.atoms.filter((a) => a.element === 'Pb')).toHaveLength(0);
    expect(polyScene.atoms.filter((a) => a.element === 'Cs')).toHaveLength(8);
    expect(polyScene.atoms.filter((a) => a.element === 'Br')).toHaveLength(6);
    expect(polyScene.atoms).toHaveLength(14);
    expect(polyScene.bondHalves).toHaveLength(baseline.bondHalves.length - 12);
    expect(
      polyScene.bondHalves.some(
        (h) => h.fromInstanceKey === pbInstanceKey || h.toInstanceKey === pbInstanceKey,
      ),
    ).toBe(false);

    // When only Pb-Br bonds exist (bondTolerance 1.12), all 12 internal half-bonds are hidden
    const polyOnlyPbBr = buildRenderScene(state, {
      ...DEFAULT_VIEWER_SETTINGS,
      bondTolerance: 1.12,
      style: 'polyhedral',
      showPolyhedra: true,
      polyhedronRules: rules,
    });
    expect(polyOnlyPbBr.bondHalves).toHaveLength(0);

    // Bounding sphere remains identical so camera framing does not jump
    expectVecClose(polyScene.center, baseline.center, 1e-12);
    expectClose(polyScene.boundingRadius, baseline.boundingRadius, 1e-12);
  });

  it('falls back to full atoms and bonds in polyhedral mode when 0 polyhedra are produced', () => {
    const state = loadSampleStructure('cspbbr3');
    const baseline = buildRenderScene(state, DEFAULT_VIEWER_SETTINGS);

    // Case 1: showPolyhedra is false
    const noPolyOff = buildRenderScene(state, {
      ...DEFAULT_VIEWER_SETTINGS,
      style: 'polyhedral',
      showPolyhedra: false,
      polyhedronRules: [],
    });
    expect(noPolyOff.polyhedra.polyhedra).toHaveLength(0);
    expect(noPolyOff.atoms).toHaveLength(baseline.atoms.length);
    expect(noPolyOff.bondHalves).toHaveLength(baseline.bondHalves.length);

    // Case 2: showPolyhedra is true but no rules match
    const noPolyEmpty = buildRenderScene(state, {
      ...DEFAULT_VIEWER_SETTINGS,
      style: 'polyhedral',
      showPolyhedra: true,
      polyhedronRules: [
        {
          id: 'Ti-O',
          centerElement: 'Ti',
          ligandElement: 'O',
          maxDistance: 2.5,
          minCoordination: 6,
          enabled: true,
        },
      ],
    });
    expect(noPolyEmpty.polyhedra.polyhedra).toHaveLength(0);
    expect(noPolyEmpty.atoms).toHaveLength(baseline.atoms.length);
    expect(noPolyEmpty.bondHalves).toHaveLength(baseline.bondHalves.length);
  });
});

describe('buildRenderScene M9.9 bondSpecs and VESTA Boundary Mode 2', () => {
  it('propagates bond style and specId, respects enabled toggle, and completes external inorganic ligands in Mode 2 vs Mode 1', () => {
    // Place Pb at corner (0,0,0) with Br at (0.5,0,0), (0,0.5,0), (0,0,0.5) so boundary Pb atoms need external Br ligands
    const cornerPerovskite = makeState(
      [
        [5.87, 0, 0],
        [0, 5.87, 0],
        [0, 0, 5.87],
      ],
      [
        ['Pb', [0, 0, 0]],
        ['Cs', [0.5, 0.5, 0.5]],
        ['Br', [0.5, 0, 0]],
        ['Br', [0, 0.5, 0]],
        ['Br', [0, 0, 0.5]],
      ],
    );
    const detected = detectBondSpecs(cornerPerovskite);
    const pbBrSpec: BondSpec = {
      ...detected.find((s) => s.id === 'Br-Pb')!,
      style: 'dashed',
    };

    const mode2 = buildRenderScene(cornerPerovskite, {
      ...DEFAULT_VIEWER_SETTINGS,
      bondSpecs: [pbBrSpec],
      completeBoundaryLigands: true,
    });
    const mode1 = buildRenderScene(cornerPerovskite, {
      ...DEFAULT_VIEWER_SETTINGS,
      bondSpecs: [pbBrSpec],
      completeBoundaryLigands: false,
    });

    // Mode 2 completes all 8 corner Pb atoms to full 6-coordinate octahedra by adding external Br ligands
    const externalBrs = mode2.atoms.filter((a) => a.isBoundaryCompleted);
    expect(externalBrs.length).toBeGreaterThan(0);
    expect(externalBrs.every((a) => a.element === 'Br')).toBe(true);
    expect(mode1.atoms.filter((a) => a.isBoundaryCompleted)).toHaveLength(0);

    const pbInstances = mode2.atoms.filter((a) => a.element === 'Pb');
    expect(pbInstances).toHaveLength(8);
    for (const pb of pbInstances) {
      const halves = mode2.bondHalves.filter((h) => h.fromInstanceKey === pb.instanceKey);
      expect(halves).toHaveLength(6);
    }

    // Style and specId propagate to all emitted bond halves
    expect(mode2.bondHalves.length).toBeGreaterThan(mode1.bondHalves.length);
    expect(mode2.bondHalves.every((h) => h.style === 'dashed' && h.specId === 'Br-Pb')).toBe(true);

    // Disabling the spec removes bonds and external completed atoms
    const disabled = buildRenderScene(cornerPerovskite, {
      ...DEFAULT_VIEWER_SETTINGS,
      bondSpecs: [{ ...pbBrSpec, enabled: false }],
      completeBoundaryLigands: true,
    });
    expect(disabled.bondHalves).toHaveLength(0);
    expect(disabled.atoms.filter((a) => a.isBoundaryCompleted)).toHaveLength(0);
  });

  it('completes boundary-crossing H2O molecules via bounded molecular BFS in Mode 2', () => {
    const waterCell = makeState(
      [
        [8, 0, 0],
        [0, 8, 0],
        [0, 0, 8],
      ],
      [
        // O sits near x = 0.02, while one H wraps to x = 0.92 (outside [0,1) across -a boundary)
        ['O', [0.02, 0.5, 0.5]],
        ['H', [0.92, 0.5, 0.5]],
        ['H', [0.06, 0.61, 0.5]],
      ],
    );
    const specs = detectBondSpecs(waterCell);
    const mode2 = buildRenderScene(waterCell, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: false,
      bondSpecs: specs,
      completeBoundaryLigands: true,
    });
    const mode1 = buildRenderScene(waterCell, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: false,
      bondSpecs: specs,
      completeBoundaryLigands: false,
    });

    // Mode 1 misses the periodic-boundary O-H bond; Mode 2 completes both molecules cleanly
    expect(mode2.bondHalves.length).toBeGreaterThan(mode1.bondHalves.length);
    expect(mode2.atoms.some((a) => a.isBoundaryCompleted)).toBe(true);
  });

  it('prunes disconnected external fragments after Step D hydrogen CN=1 pruning', () => {
    // 10 A cubic box:
    // primary O at x = 0.60 A, primary N at x = 8.50 A, primary H at x = 9.45 A (d(H,N)=0.95 A).
    // Across -a boundary: ext H at x = -0.55 A (d(O,ext H)=1.15 A) and ext N at x = -1.50 A (d(ext H,ext N)=0.95 A).
    // Step C BFS from primary O visits ext H -> ext N, then Step D prunes the longer O-ext H bond (1.15 > 0.95).
    // Reachability cleanup must remove the detached external H-N fragment and its bond completely.
    const cell = makeState(
      [
        [10, 0, 0],
        [0, 10, 0],
        [0, 0, 10],
      ],
      [
        ['O', [0.06, 0.5, 0.5]],
        ['H', [0.945, 0.5, 0.5]],
        ['N', [0.85, 0.5, 0.5]],
      ],
    );
    const specs: BondSpec[] = [
      {
        id: 'H-O',
        elementA: 'H',
        elementB: 'O',
        minLength: 0.4,
        maxLength: 1.3,
        enabled: true,
        style: 'solid',
      },
      {
        id: 'H-N',
        elementA: 'H',
        elementB: 'N',
        minLength: 0.4,
        maxLength: 1.2,
        enabled: true,
        style: 'solid',
      },
    ];

    const scene = buildRenderScene(cell, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: false,
      bondSpecs: specs,
      completeBoundaryLigands: true,
    });

    // No external boundary-completed atoms should remain floating disconnected from primary atoms
    expect(scene.atoms.filter((a) => a.isBoundaryCompleted)).toHaveLength(0);
    // Only the primary H-N bond inside the cell remains (2 bond halves)
    expect(scene.bondHalves).toHaveLength(2);
    const atomKeys = new Set(scene.atoms.map((a) => a.instanceKey));
    expect(
      scene.bondHalves.every(
        (h) => atomKeys.has(h.fromInstanceKey) && atomKeys.has(h.toInstanceKey),
      ),
    ).toBe(true);
  });
});

describe('buildRenderScene — single-atom visibility (hiddenAtomIds) and RenderBondHalf endpoint metadata', () => {
  it('populates paired fromAtomId and toAtomId on RenderBondHalf across both legacy and bondSpecs pipelines', () => {
    const state = loadSampleStructure('cspbbr3');
    const specs = detectBondSpecs(state);

    for (const settings of [
      { ...DEFAULT_VIEWER_SETTINGS, bondTolerance: 1.12 },
      { ...DEFAULT_VIEWER_SETTINGS, bondSpecs: specs, completeBoundaryLigands: true },
    ]) {
      const scene = buildRenderScene(state, settings);
      expect(scene.bondHalves.length).toBeGreaterThan(0);
      expect(scene.bondHalves.length % 2).toBe(0);

      const atomByKey = new Map(scene.atoms.map((a) => [a.instanceKey, a]));
      const byPair = new Map<string, typeof scene.bondHalves[number][]>();

      for (const half of scene.bondHalves) {
        const fromAtom = atomByKey.get(half.fromInstanceKey);
        const toAtom = atomByKey.get(half.toInstanceKey);
        expect(fromAtom).toBeDefined();
        expect(toAtom).toBeDefined();
        expect(half.fromAtomId).toBe(fromAtom!.atomId);
        expect(half.toAtomId).toBe(toAtom!.atomId);

        const pairId =
          half.fromInstanceKey < half.toInstanceKey
            ? `${half.fromInstanceKey}|${half.toInstanceKey}`
            : `${half.toInstanceKey}|${half.fromInstanceKey}`;
        const list = byPair.get(pairId) ?? [];
        list.push(half);
        byPair.set(pairId, list);
      }

      for (const pair of byPair.values()) {
        expect(pair).toHaveLength(2);
        expect(pair[0]!.fromAtomId).toBe(pair[1]!.toAtomId);
        expect(pair[0]!.toAtomId).toBe(pair[1]!.fromAtomId);
      }
    }
  });

  it('hides primary and PBC boundary images while maintaining even bondHalves and zero dangling halves', () => {
    const state = loadSampleStructure('cspbbr3');
    const hiddenBrId = state.atoms[2]!.id; // One of the 3 face-centered Br atoms (2 PBC images)
    const specs = detectBondSpecs(state);

    for (const settings of [
      { ...DEFAULT_VIEWER_SETTINGS, bondTolerance: 1.12, hiddenAtomIds: [hiddenBrId] },
      {
        ...DEFAULT_VIEWER_SETTINGS,
        bondSpecs: specs,
        completeBoundaryLigands: true,
        hiddenAtomIds: [hiddenBrId],
      },
    ]) {
      const scene = buildRenderScene(state, settings);
      expect(scene.atoms.some((a) => a.atomId === hiddenBrId)).toBe(false);
      // 8 Cs + 1 Pb + 4 remaining Br = 13 atoms
      expect(scene.atoms).toHaveLength(13);
      // 4 remaining Pb-Br bonds -> 8 halves (even, zero dangling)
      expect(scene.bondHalves).toHaveLength(8);
      expect(scene.bondHalves.length % 2).toBe(0);

      const visibleKeys = new Set(scene.atoms.map((a) => a.instanceKey));
      for (const half of scene.bondHalves) {
        expect(half.fromAtomId).not.toBe(hiddenBrId);
        expect(half.toAtomId).not.toBe(hiddenBrId);
        expect(visibleKeys.has(half.fromInstanceKey)).toBe(true);
        expect(visibleKeys.has(half.toInstanceKey)).toBe(true);
      }
    }
  });

  it('prevents Boundary Mode 2 inorganic 1-hop and molecular BFS from reviving hidden atoms', () => {
    // 1) Inorganic corner-Pb perovskite: hiding one Br must prevent Mode 2 from spawning it as an external ligand
    const cornerPerovskite = makeState(
      [
        [5.87, 0, 0],
        [0, 5.87, 0],
        [0, 0, 5.87],
      ],
      [
        ['Pb', [0, 0, 0]],
        ['Cs', [0.5, 0.5, 0.5]],
        ['Br', [0.5, 0, 0]],
        ['Br', [0, 0.5, 0]],
        ['Br', [0, 0, 0.5]],
      ],
    );
    const hiddenBrId = cornerPerovskite.atoms[2]!.id;
    const pbBrSpec = detectBondSpecs(cornerPerovskite).find((s) => s.id === 'Br-Pb')!;

    const inorganicScene = buildRenderScene(cornerPerovskite, {
      ...DEFAULT_VIEWER_SETTINGS,
      bondSpecs: [pbBrSpec],
      completeBoundaryLigands: true,
      hiddenAtomIds: [hiddenBrId],
    });
    expect(inorganicScene.atoms.some((a) => a.atomId === hiddenBrId)).toBe(false);
    expect(inorganicScene.bondHalves.length % 2).toBe(0);
    // Each of the 8 corner Pb atoms has 4 visible Br neighbors (along +-b and +-c), never +-a
    const pbInstances = inorganicScene.atoms.filter((a) => a.element === 'Pb');
    expect(pbInstances).toHaveLength(8);
    for (const pb of pbInstances) {
      const halves = inorganicScene.bondHalves.filter((h) => h.fromInstanceKey === pb.instanceKey);
      expect(halves).toHaveLength(4);
    }

    // 2) Molecular BFS across boundary: C(0.05) -- N(0.95) -- O(0.82) in 10 A box
    // Hiding bridge N must prevent external N from reviving AND stop BFS from adding external O across -a
    const chainCell = makeState(
      [
        [10, 0, 0],
        [0, 10, 0],
        [0, 0, 10],
      ],
      [
        ['C', [0.05, 0.5, 0.5]],
        ['N', [0.95, 0.5, 0.5]],
        ['O', [0.82, 0.5, 0.5]],
      ],
    );
    const chainSpecs: BondSpec[] = [
      { id: 'C-N', elementA: 'C', elementB: 'N', minLength: 0.4, maxLength: 1.6, enabled: true, style: 'solid' },
      { id: 'N-O', elementA: 'N', elementB: 'O', minLength: 0.4, maxLength: 1.6, enabled: true, style: 'solid' },
    ];
    const hiddenNId = chainCell.atoms[1]!.id;

    const fullChain = buildRenderScene(chainCell, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: false,
      bondSpecs: chainSpecs,
      completeBoundaryLigands: true,
    });
    expect(fullChain.atoms.some((a) => a.isBoundaryCompleted)).toBe(true);

    const brokenChain = buildRenderScene(chainCell, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: false,
      bondSpecs: chainSpecs,
      completeBoundaryLigands: true,
      hiddenAtomIds: [hiddenNId],
    });
    expect(brokenChain.atoms.some((a) => a.atomId === hiddenNId)).toBe(false);
    expect(brokenChain.atoms.filter((a) => a.isBoundaryCompleted)).toHaveLength(0);
    expect(brokenChain.bondHalves).toHaveLength(0);
  });

  it('unions hiddenAtomIds with polyhedral auto-hidden centers without overwriting either (ADR-059)', () => {
    const state = loadSampleStructure('cspbbr3');
    const csId = state.atoms[0]!.id;
    const brId = state.atoms[2]!.id;
    const rules = [
      {
        id: 'Pb-Br',
        centerElement: 'Pb',
        ligandElement: 'Br',
        maxDistance: 3.2,
        minCoordination: 6,
        enabled: true,
      },
    ];

    // Hide Cs in polyhedral mode: both Cs (user-hidden) and Pb (polyhedron center) are hidden, 6 Br stay visible
    const unionScene = buildRenderScene(state, {
      ...DEFAULT_VIEWER_SETTINGS,
      style: 'polyhedral',
      showPolyhedra: true,
      polyhedronRules: rules,
      hiddenAtomIds: [csId],
    });
    expect(unionScene.polyhedra.polyhedra).toHaveLength(1);
    expect(unionScene.atoms.filter((a) => a.element === 'Cs')).toHaveLength(0);
    expect(unionScene.atoms.filter((a) => a.element === 'Pb')).toHaveLength(0);
    expect(unionScene.atoms.filter((a) => a.element === 'Br')).toHaveLength(6);

    // Hide one Br: CN drops from 6 to 4 (< minCoordination 6), octahedron retires so Pb reappears,
    // while Cs and the hidden Br remain hidden.
    const collapsedScene = buildRenderScene(state, {
      ...DEFAULT_VIEWER_SETTINGS,
      style: 'polyhedral',
      showPolyhedra: true,
      polyhedronRules: rules,
      hiddenAtomIds: [csId, brId],
    });
    expect(collapsedScene.polyhedra.polyhedra).toHaveLength(0);
    expect(collapsedScene.atoms.filter((a) => a.element === 'Pb')).toHaveLength(1);
    expect(collapsedScene.atoms.filter((a) => a.element === 'Cs')).toHaveLength(0);
    expect(collapsedScene.atoms.some((a) => a.atomId === brId)).toBe(false);
    expect(collapsedScene.atoms.filter((a) => a.element === 'Br')).toHaveLength(4);
  });

  it('preserves unit cell wireframe and exact cellVertices bounding sphere when all atoms are hidden', () => {
    const state = loadSampleStructure('cspbbr3'); // cubic a = 5.87 A
    const allIds = state.atoms.map((a) => a.id);

    const allHidden = buildRenderScene(state, {
      ...DEFAULT_VIEWER_SETTINGS,
      hiddenAtomIds: allIds,
    });

    expect(allHidden.atoms).toHaveLength(0);
    expect(allHidden.bondHalves).toHaveLength(0);
    expect(allHidden.polyhedra.polyhedra).toHaveLength(0);
    expect(allHidden.unitCellEdges).toHaveLength(12);
    // Exact center and half body-diagonal of 5.87 A cube
    expectVecClose(allHidden.center, [2.935, 2.935, 2.935], 1e-12);
    expectClose(allHidden.boundingRadius, (5.87 * Math.sqrt(3)) / 2, 1e-12);
  });
});



