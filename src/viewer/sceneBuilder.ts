/**
 * Pure projection from core `StructureState` + `ViewerSettings` to `RenderSceneData`.
 *
 * Implements:
 * 1. Periodic boundary condition (PBC) boundary atom expansion with exact integer imageShift tracking.
 * 2. Cross-PBC two-color half-bond generation accelerated by a 3D spatial cell list.
 * 3. Unit cell 12 edges, RGB primary axes, lattice parameter summary, center, and bounding radius.
 *
 * Architecture invariant: zero Three.js, React, DOM, or Node.js dependencies.
 */
import {
  add3,
  cellVolume,
  fracToCart,
  latticeParameters,
  norm3,
  sub3,
  wrapFrac,
  type Mat3,
  type StructureState,
  type Vec3,
} from '../core';
import {
  getCovalentRadiusOrDefault,
  getDisplayRadius,
  resolveElementColor,
} from './cpkPalette';
import { buildLatticePlanes } from './latticePlane';
import { buildPolyhedra } from './polyhedra';
import { buildVectorField } from './vectorField';
import type {
  LatticeSummary,
  RenderAtomInstance,
  RenderBondHalf,
  RenderSceneData,
  UnitCellAxisSegment,
  UnitCellEdge,
  VectorFieldData,
  ViewerSettings,
} from './types';

const MIN_BOND_DISTANCE = 0.1;

const AXIS_COLORS = {
  a: '#ef4444',
  b: '#22c55e',
  c: '#3b82f6',
} as const;

const noNegZero = (x: number): number => (x === 0 ? 0 : x);

function cleanVec3(v: Vec3): Vec3 {
  return [noNegZero(v[0]), noNegZero(v[1]), noNegZero(v[2])];
}

/**
 * Create a canonical alphabetically sorted element-pair key, e.g. `("Pb", "Br") -> "Br-Pb"`.
 */
export function makePairKey(elA: string, elB: string): string {
  return elA <= elB ? `${elA}-${elB}` : `${elB}-${elA}`;
}

/**
 * List all unique element-pair keys present in `state.atoms` (including self-pairs),
 * sorted alphabetically.
 */
export function listElementPairs(state: StructureState): string[] {
  const uniqueElements = Array.from(new Set(state.atoms.map((a) => a.element))).sort();
  const pairs: string[] = [];
  for (let i = 0; i < uniqueElements.length; i++) {
    const elA = uniqueElements[i]!;
    for (let j = i; j < uniqueElements.length; j++) {
      const elB = uniqueElements[j]!;
      pairs.push(makePairKey(elA, elB));
    }
  }
  return pairs;
}

/**
 * Resolve effective bond cutoff (Å) for a pair of elements.
 */
function resolvePairCutoff(elA: string, elB: string, settings: ViewerSettings): number {
  const key = makePairKey(elA, elB);
  const custom = settings.customCutoffs;
  if (Object.prototype.hasOwnProperty.call(custom, key)) {
    const value = custom[key];
    return value !== undefined && Number.isFinite(value) && value > 0 ? value : 0;
  }
  const reverseKey = elA <= elB ? `${elB}-${elA}` : `${elA}-${elB}`;
  if (Object.prototype.hasOwnProperty.call(custom, reverseKey)) {
    const value = custom[reverseKey];
    return value !== undefined && Number.isFinite(value) && value > 0 ? value : 0;
  }
  const sumRadii = getCovalentRadiusOrDefault(elA) + getCovalentRadiusOrDefault(elB);
  const cutoff = sumRadii * settings.bondTolerance;
  return Number.isFinite(cutoff) && cutoff > 0 ? cutoff : 0;
}

/**
 * Expand atoms into visible `RenderAtomInstance[]`, optionally replicating atoms
 * near unit-cell faces/edges/corners across periodic boundaries.
 */
function expandAtomInstances(
  state: StructureState,
  settings: ViewerSettings,
  selectedAtomIds?: ReadonlySet<string>,
  globalElementColors?: Readonly<Record<string, string>>,
): RenderAtomInstance[] {
  const { atoms, lattice } = state;
  const tol = Math.max(0, settings.boundaryTolerance);
  const paletteId = settings.colorPalette ?? 'cpk';
  const tabColorOverrides = settings.elementColorOverrides;
  const instances: RenderAtomInstance[] = [];
  const seenKeys = new Set<string>();

  for (let atomIndex = 0; atomIndex < atoms.length; atomIndex++) {
    const atom = atoms[atomIndex]!;
    const baseFrac = wrapFrac(atom.frac);
    const baseShift: Vec3 = [
      noNegZero(Math.round(baseFrac[0] - atom.frac[0])),
      noNegZero(Math.round(baseFrac[1] - atom.frac[1])),
      noNegZero(Math.round(baseFrac[2] - atom.frac[2])),
    ];

    const axisDeltas: [number[], number[], number[]] = [[0], [0], [0]];
    if (settings.showBoundaryAtoms) {
      for (let k = 0; k < 3; k++) {
        const fk = baseFrac[k]!;
        if (fk <= tol) axisDeltas[k]!.push(1);
        if (fk >= 1 - tol) axisDeltas[k]!.push(-1);
      }
    }

    const radius = getDisplayRadius(atom.element, settings);
    const colorHex = resolveElementColor(
      atom.element,
      paletteId,
      globalElementColors,
      tabColorOverrides,
    );
    const isSelected = selectedAtomIds ? selectedAtomIds.has(atom.id) : false;
    const isFixed =
      atom.selectiveDynamics !== undefined &&
      (!atom.selectiveDynamics.x || !atom.selectiveDynamics.y || !atom.selectiveDynamics.z);

    for (const dx of axisDeltas[0]) {
      for (const dy of axisDeltas[1]) {
        for (const dz of axisDeltas[2]) {
          const nx = noNegZero(baseShift[0] + dx);
          const ny = noNegZero(baseShift[1] + dy);
          const nz = noNegZero(baseShift[2] + dz);
          const instanceKey = `${atomIndex}:${nx},${ny},${nz}`;
          if (seenKeys.has(instanceKey)) continue;
          seenKeys.add(instanceKey);

          const frac: Vec3 = cleanVec3([
            atom.frac[0] + nx,
            atom.frac[1] + ny,
            atom.frac[2] + nz,
          ]);
          const cart: Vec3 = cleanVec3(fracToCart(frac, lattice));

          instances.push({
            instanceKey,
            atomIndex,
            atomId: atom.id,
            element: atom.element,
            rawLabel: atom.rawLabel,
            frac,
            cart,
            imageShift: [nx, ny, nz],
            isBoundaryImage: dx !== 0 || dy !== 0 || dz !== 0,
            radius,
            colorHex,
            isSelected,
            isFixed,
          });
        }
      }
    }
  }

  return instances;
}

/**
 * Generate deduplicated two-color half-bonds among visible atom instances using a
 * 3D spatial hash grid (Cell List) with cell edge length equal to the maximum cutoff.
 */
function buildBondHalves(
  atoms: readonly RenderAtomInstance[],
  settings: ViewerSettings,
): RenderBondHalf[] {
  if (!settings.showBonds || settings.style === 'space-filling' || atoms.length < 2) {
    return [];
  }

  const uniqueElements = Array.from(new Set(atoms.map((a) => a.element)));
  const pairCutoffs = new Map<string, number>();
  let maxCutoff = 0;

  for (let i = 0; i < uniqueElements.length; i++) {
    const elA = uniqueElements[i]!;
    for (let j = i; j < uniqueElements.length; j++) {
      const elB = uniqueElements[j]!;
      const key = makePairKey(elA, elB);
      const cutoff = resolvePairCutoff(elA, elB, settings);
      pairCutoffs.set(key, cutoff);
      if (cutoff > maxCutoff) {
        maxCutoff = cutoff;
      }
    }
  }

  if (maxCutoff <= MIN_BOND_DISTANCE) {
    return [];
  }

  const cellSize = maxCutoff;
  const invCellSize = 1 / cellSize;

  interface GridCell {
    readonly ix: number;
    readonly iy: number;
    readonly iz: number;
    readonly indices: number[];
  }

  const grid = new Map<string, GridCell>();
  for (let i = 0; i < atoms.length; i++) {
    const cart = atoms[i]!.cart;
    const ix = Math.floor(cart[0] * invCellSize);
    const iy = Math.floor(cart[1] * invCellSize);
    const iz = Math.floor(cart[2] * invCellSize);
    const cellKey = `${ix},${iy},${iz}`;
    let cell = grid.get(cellKey);
    if (cell === undefined) {
      cell = { ix, iy, iz, indices: [] };
      grid.set(cellKey, cell);
    }
    cell.indices.push(i);
  }

  const bondHalves: RenderBondHalf[] = [];
  const bondRadius = settings.bondRadius;

  for (const cell of grid.values()) {
    const { ix, iy, iz, indices: cellIndices } = cell;

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const neighbor = grid.get(`${ix + dx},${iy + dy},${iz + dz}`);
          if (neighbor === undefined) continue;
          const neighborIndices = neighbor.indices;

          for (let aIdx = 0; aIdx < cellIndices.length; aIdx++) {
            const i = cellIndices[aIdx]!;
            const atomA = atoms[i]!;

            for (let bIdx = 0; bIdx < neighborIndices.length; bIdx++) {
              const j = neighborIndices[bIdx]!;
              // Strict ordering guarantees each undirected pair {i, j} is tested exactly once.
              if (j <= i) continue;

              const atomB = atoms[j]!;
              const cutoff = pairCutoffs.get(makePairKey(atomA.element, atomB.element)) ?? 0;
              if (cutoff <= MIN_BOND_DISTANCE) continue;

              const ddx = atomB.cart[0] - atomA.cart[0];
              const ddy = atomB.cart[1] - atomA.cart[1];
              const ddz = atomB.cart[2] - atomA.cart[2];
              const distSq = ddx * ddx + ddy * ddy + ddz * ddz;
              if (distSq > cutoff * cutoff) continue;

              const dist = Math.sqrt(distSq);
              if (dist <= MIN_BOND_DISTANCE || dist > cutoff) continue;

              const mid: Vec3 = cleanVec3([
                (atomA.cart[0] + atomB.cart[0]) * 0.5,
                (atomA.cart[1] + atomB.cart[1]) * 0.5,
                (atomA.cart[2] + atomB.cart[2]) * 0.5,
              ]);

              bondHalves.push(
                {
                  from: atomA.cart,
                  to: mid,
                  radius: bondRadius,
                  colorHex: atomA.colorHex,
                  fromInstanceKey: atomA.instanceKey,
                  toInstanceKey: atomB.instanceKey,
                  bondLength: dist,
                },
                {
                  from: atomB.cart,
                  to: mid,
                  radius: bondRadius,
                  colorHex: atomB.colorHex,
                  fromInstanceKey: atomB.instanceKey,
                  toInstanceKey: atomA.instanceKey,
                  bondLength: dist,
                },
              );
            }
          }
        }
      }
    }
  }

  return bondHalves;
}

function buildUnitCellGeometry(lattice: Mat3): {
  vertices: readonly Vec3[];
  edges: readonly UnitCellEdge[];
  axes: readonly UnitCellAxisSegment[];
} {
  const [a1, a2, a3] = lattice;
  const v000: Vec3 = [0, 0, 0];
  const v100: Vec3 = cleanVec3(a1);
  const v010: Vec3 = cleanVec3(a2);
  const v001: Vec3 = cleanVec3(a3);
  const v110: Vec3 = cleanVec3(add3(a1, a2));
  const v101: Vec3 = cleanVec3(add3(a1, a3));
  const v011: Vec3 = cleanVec3(add3(a2, a3));
  const v111: Vec3 = cleanVec3(add3(v110, a3));

  const vertices: readonly Vec3[] = [v000, v100, v010, v001, v110, v101, v011, v111];

  const edges: readonly UnitCellEdge[] = [
    // Along a1
    { from: v000, to: v100 },
    { from: v010, to: v110 },
    { from: v001, to: v101 },
    { from: v011, to: v111 },
    // Along a2
    { from: v000, to: v010 },
    { from: v100, to: v110 },
    { from: v001, to: v011 },
    { from: v101, to: v111 },
    // Along a3
    { from: v000, to: v001 },
    { from: v100, to: v101 },
    { from: v010, to: v011 },
    { from: v110, to: v111 },
  ];

  const axes: readonly UnitCellAxisSegment[] = [
    { axis: 'a', from: v000, to: v100, colorHex: AXIS_COLORS.a },
    { axis: 'b', from: v000, to: v010, colorHex: AXIS_COLORS.b },
    { axis: 'c', from: v000, to: v001, colorHex: AXIS_COLORS.c },
  ];

  return { vertices, edges, axes };
}

function computeBoundingSphere(
  cellVertices: readonly Vec3[],
  atoms: readonly RenderAtomInstance[],
): { center: Vec3; boundingRadius: number } {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  const includePoint = (p: Vec3): void => {
    if (p[0] < minX) minX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[2] < minZ) minZ = p[2];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] > maxY) maxY = p[1];
    if (p[2] > maxZ) maxZ = p[2];
  };

  for (const v of cellVertices) includePoint(v);
  for (const atom of atoms) includePoint(atom.cart);

  const center: Vec3 = cleanVec3([
    (minX + maxX) * 0.5,
    (minY + maxY) * 0.5,
    (minZ + maxZ) * 0.5,
  ]);

  let maxRadius = 0;
  for (const v of cellVertices) {
    const d = norm3(sub3(v, center));
    if (d > maxRadius) maxRadius = d;
  }
  for (const atom of atoms) {
    const d = norm3(sub3(atom.cart, center));
    if (d > maxRadius) maxRadius = d;
  }

  return { center, boundingRadius: maxRadius };
}

/**
 * Pure projection of a `StructureState` and `ViewerSettings` into renderable scene data.
 * Never mutates inputs.
 */
export function buildRenderScene(
  state: StructureState,
  settings: ViewerSettings,
  selectedAtomIds?: ReadonlySet<string>,
  vectorFieldData?: VectorFieldData | null,
  globalElementColors?: Readonly<Record<string, string>>,
): RenderSceneData {
  const fullAtoms = expandAtomInstances(state, settings, selectedAtomIds, globalElementColors);
  const fullBondHalves = buildBondHalves(fullAtoms, settings);
  const polyhedra = buildPolyhedra(state, fullAtoms, settings);
  const latticePlanes = buildLatticePlanes(state.lattice, settings.latticePlanes);
  const vectorField = buildVectorField(fullAtoms, vectorFieldData, settings.vectorOverlay);
  const { vertices, edges, axes } = buildUnitCellGeometry(state.lattice);
  const lp = latticeParameters(state.lattice);
  const latticeParams: LatticeSummary = {
    a: lp.a,
    b: lp.b,
    c: lp.c,
    alpha: lp.alpha,
    beta: lp.beta,
    gamma: lp.gamma,
    volume: Math.abs(cellVolume(state.lattice)),
  };
  const { center, boundingRadius } = computeBoundingSphere(vertices, fullAtoms);

  // Polyhedral display mode: hide center atoms encapsulated inside rendered polyhedra
  // and their internal coordination bonds while keeping ligand spheres and unencapsulated atoms.
  // Safeguard: when 0 polyhedra are produced, fall back to full atoms and bonds.
  let atoms: readonly RenderAtomInstance[] = fullAtoms;
  let bondHalves: readonly RenderBondHalf[] = fullBondHalves;
  if (settings.style === 'polyhedral' && polyhedra.polyhedra.length > 0) {
    const encapsulatedCenterKeys = new Set(
      polyhedra.polyhedra.map((poly) => poly.centerInstanceKey),
    );
    atoms = fullAtoms.filter((atom) => !encapsulatedCenterKeys.has(atom.instanceKey));
    bondHalves = fullBondHalves.filter(
      (half) =>
        !encapsulatedCenterKeys.has(half.fromInstanceKey) &&
        !encapsulatedCenterKeys.has(half.toInstanceKey),
    );
  }

  return {
    atoms,
    bondHalves,
    polyhedra,
    latticePlanes,
    vectorField,
    unitCellEdges: edges,
    unitCellAxes: axes,
    latticeParams,
    center,
    boundingRadius,
  };
}
