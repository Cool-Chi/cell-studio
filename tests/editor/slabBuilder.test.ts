import { describe, expect, it } from 'vitest';
import {
  det3,
  findNeighbors,
  fracToCart,
  latticeFromParameters,
  latticeParameters,
  parsePoscar,
  writePoscar,
  type StructureState,
} from '../../src/core';
import {
  buildSlab,
  computeSurfaceBasis,
  detectSlabTerminations,
  estimateSlabPreview,
  type SlabBuildParams,
} from '../../src/editor';
import { loadSampleStructure } from '../../src/viewer';

function defaultParams(overrides: Partial<SlabBuildParams> = {}): SlabBuildParams {
  return {
    hkl: [0, 0, 1],
    layers: 3,
    vacuumAngstrom: 15.0,
    terminationShift: 0,
    orthogonalizeC: true,
    centerSlab: true,
    fixBottomMode: 'none',
    fixBottomValue: 0.5,
    ...overrides,
  };
}

function getAtomZBounds(structure: StructureState): { minZ: number; maxZ: number } {
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const atom of structure.atoms) {
    const cart = fracToCart(atom.frac, structure.lattice);
    if (cart[2] < minZ) minZ = cart[2];
    if (cart[2] > maxZ) maxZ = cart[2];
  }
  return { minZ, maxZ };
}

describe('slabBuilder pure engine', () => {
  const csPbBr3 = loadSampleStructure('cspbbr3');

  it('builds CsPbBr3 (001), (110), and (111) slabs with +x/+z alignment, right-handedness, preserved Pb-Br bond lengths, and exact vacuum', () => {
    const bulkPbIndex = csPbBr3.atoms.findIndex((a) => a.element === 'Pb');
    const bulkPbBrDist = findNeighbors(csPbBr3, bulkPbIndex, 3.5).find(
      (n) => n.element === 'Br',
    )!.distance;

    const planes: readonly (readonly [number, number, number])[] = [
      [0, 0, 1],
      [1, 1, 0],
      [1, 1, 1],
    ];

    for (const hkl of planes) {
      const result = buildSlab(
        csPbBr3,
        defaultParams({ hkl, layers: 3, vacuumAngstrom: 15.0, centerSlab: true }),
      );
      const { lattice, atoms } = result.structure;

      // Right-handed cell with a' ∥ +x, b' ∈ xy-plane, c_final ∥ +z
      expect(det3(lattice)).toBeGreaterThan(0);
      expect(lattice[0][0]).toBeGreaterThan(0);
      expect(lattice[0][1]).toBeCloseTo(0, 10);
      expect(lattice[0][2]).toBeCloseTo(0, 10);
      expect(lattice[1][2]).toBeCloseTo(0, 10);
      expect(lattice[2][0]).toBeCloseTo(0, 10);
      expect(lattice[2][1]).toBeCloseTo(0, 10);
      expect(lattice[2][2]).toBeGreaterThan(15.0);

      // Exact vacuum clearance and vertical centering
      const { minZ, maxZ } = getAtomZBounds(result.structure);
      const measuredThickness = maxZ - minZ;
      const measuredVacuum = lattice[2][2] - measuredThickness;
      expect(measuredVacuum).toBeCloseTo(15.0, 6);
      expect((minZ + maxZ) * 0.5).toBeCloseTo(lattice[2][2] * 0.5, 6);

      // Nearest-neighbor Pb-Br distance inside slab matches bulk (< 1e-6 Å)
      const pbIndices = atoms
        .map((a, idx) => (a.element === 'Pb' ? idx : -1))
        .filter((idx) => idx >= 0);
      expect(pbIndices.length).toBeGreaterThan(0);
      const nearestPbBr = findNeighbors(result.structure, pbIndices[0]!, 3.5).find(
        (n) => n.element === 'Br',
      );
      expect(nearestPbBr).toBeDefined();
      expect(Math.abs(nearestPbBr!.distance - bulkPbBrDist)).toBeLessThan(1e-6);
    }
  });

  it('places bottom layer at min(1.0, vacuum / 2) when centerSlab is false', () => {
    const largeVac = buildSlab(
      csPbBr3,
      defaultParams({ hkl: [0, 0, 1], layers: 2, vacuumAngstrom: 15.0, centerSlab: false }),
    );
    expect(getAtomZBounds(largeVac.structure).minZ).toBeCloseTo(1.0, 6);

    const smallVac = buildSlab(
      csPbBr3,
      defaultParams({ hkl: [0, 0, 1], layers: 2, vacuumAngstrom: 1.2, centerSlab: false }),
    );
    expect(getAtomZBounds(smallVac.structure).minZ).toBeCloseTo(0.6, 6);
  });

  it('detects both Cs-Br and Pb-Br terminations on cubic CsPbBr3 (001)', () => {
    const terms = detectSlabTerminations(csPbBr3, [0, 0, 1], true);
    expect(terms).toHaveLength(2);

    const signatures = terms.map((t) => t.topLayerElements.join('-')).sort();
    expect(signatures).toEqual(['Br-Cs', 'Br-Pb']);
    for (const term of terms) {
      expect(term.gapAngstrom).toBeCloseTo(5.87 / 2, 6);
    }

    // Verify applying each termination shift actually exposes those elements at maxZ
    for (const term of terms) {
      const built = buildSlab(
        csPbBr3,
        defaultParams({
          hkl: [0, 0, 1],
          layers: 3,
          vacuumAngstrom: 12,
          terminationShift: term.shift,
        }),
      );
      const { maxZ } = getAtomZBounds(built.structure);
      const topElements = Array.from(
        new Set(
          built.structure.atoms
            .filter((a) => Math.abs(fracToCart(a.frac, built.structure.lattice)[2] - maxZ) < 0.05)
            .map((a) => a.element),
        ),
      ).sort();
      expect(topElements).toEqual(term.topLayerElements);
    }
  });

  it('applies Selective dynamics bottom fixing (F F F bottom, T T T top) and exports valid POSCAR', () => {
    const byFraction = buildSlab(
      csPbBr3,
      defaultParams({
        hkl: [0, 0, 1],
        layers: 3,
        vacuumAngstrom: 15.0,
        fixBottomMode: 'layers-fraction',
        fixBottomValue: 0.5,
      }),
    );

    expect(byFraction.structure.hasSelectiveDynamics).toBe(true);
    expect(byFraction.fixedAtomCount).toBeGreaterThan(0);
    expect(byFraction.fixedAtomCount).toBeLessThan(byFraction.structure.atoms.length);

    const { minZ, maxZ } = getAtomZBounds(byFraction.structure);
    const bottomAtoms = byFraction.structure.atoms.filter(
      (a) => Math.abs(fracToCart(a.frac, byFraction.structure.lattice)[2] - minZ) < 0.05,
    );
    const topAtoms = byFraction.structure.atoms.filter(
      (a) => Math.abs(fracToCart(a.frac, byFraction.structure.lattice)[2] - maxZ) < 0.05,
    );
    for (const a of bottomAtoms) {
      expect(a.selectiveDynamics).toEqual({ x: false, y: false, z: false });
    }
    for (const a of topAtoms) {
      expect(a.selectiveDynamics).toEqual({ x: true, y: true, z: true });
    }

    // Export and re-parse POSCAR cleanly
    const exported = writePoscar(byFraction.structure, { includeSelectiveDynamics: true });
    expect(exported.content).toContain('Selective dynamics');
    const reparsed = parsePoscar(exported.content);
    expect(reparsed.hasSelectiveDynamics).toBe(true);
    expect(reparsed.atoms).toHaveLength(byFraction.structure.atoms.length);

    // Also verify thickness-angstrom mode
    const byThick = buildSlab(
      csPbBr3,
      defaultParams({
        hkl: [0, 0, 1],
        layers: 3,
        vacuumAngstrom: 15.0,
        fixBottomMode: 'thickness-angstrom',
        fixBottomValue: 4.0,
      }),
    );
    expect(byThick.fixedAtomCount).toBeGreaterThan(0);
    expect(byThick.fixedAtomCount).toBeLessThan(byThick.structure.atoms.length);
  });

  it('reduces non-orthogonal hexagonal and monoclinic surface cells via 2D Gauss reduction to gamma in [60°, 120°]', () => {
    const mgHcp = loadSampleStructure('mg-hcp');
    const hexSlab = buildSlab(
      mgHcp,
      defaultParams({ hkl: [1, 0, 1], layers: 2, vacuumAngstrom: 12.0 }),
    );
    const hexParams = latticeParameters(hexSlab.structure.lattice);
    expect(hexParams.gamma).toBeGreaterThanOrEqual(60 - 1e-6);
    expect(hexParams.gamma).toBeLessThanOrEqual(120 + 1e-6);

    // Skewed monoclinic cell
    const monoLattice = latticeFromParameters(4.2, 5.1, 6.3, 90, 114, 90);
    const monoState: StructureState = {
      comment: 'monoclinic test',
      lattice: monoLattice,
      atoms: [{ id: 'a1', element: 'Cu', rawLabel: 'Cu', frac: [0, 0, 0] }],
      hasSelectiveDynamics: false,
      originalCoordMode: 'Direct',
      warnings: [],
    };
    const monoSlab = buildSlab(
      monoState,
      defaultParams({ hkl: [1, 1, 1], layers: 2, vacuumAngstrom: 10.0 }),
    );
    const monoParams = latticeParameters(monoSlab.structure.lattice);
    expect(monoParams.gamma).toBeGreaterThanOrEqual(60 - 1e-6);
    expect(monoParams.gamma).toBeLessThanOrEqual(120 + 1e-6);

    // Non-coprime indices (2, 2, 2) reduce cleanly to (1, 1, 1)
    const basis222 = computeSurfaceBasis(csPbBr3.lattice, [2, 2, 2], true);
    const basis111 = computeSurfaceBasis(csPbBr3.lattice, [1, 1, 1], true);
    expect(basis222.reducedHkl).toEqual([1, 1, 1]);
    expect(basis222.dSpacing).toBeCloseTo(basis111.dSpacing, 10);
  });

  it('estimates preview atom counts and flags > 2000 heavy slabs cleanly', () => {
    const invalid = estimateSlabPreview(csPbBr3, [0, 0, 0], 3);
    expect(invalid.isValid).toBe(false);

    const heavy = estimateSlabPreview(csPbBr3, [0, 0, 1], 500);
    expect(heavy.isValid).toBe(true);
    expect(heavy.estimatedAtoms).toBe(2500);
    expect(heavy.isHeavy).toBe(true);
  });
});
