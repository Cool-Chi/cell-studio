/**
 * Pure projection from core `StructureState` + `ViewerSettings` to `RenderSceneData`.
 *
 * Implements:
 * 1. Periodic boundary condition (PBC) primary atom expansion with exact integer imageShift tracking.
 * 2. M9.9 BondSpec-driven bonding with VESTA Boundary Mode 2:
 *    - Unidirectional 1-hop inorganic ligand completion (`elementA` in primaryAtoms -> external `elementB`).
 *    - Bounded BFS (max 64 atoms per molecule) strictly for pure molecular nonmetal pairs ({H, C, N, O, S, P}).
 *    - Hydrogen maximum coordination number (CN = 1) pruning to nearest valid bonded partner.
 *    - Legacy fallback to `bondTolerance` + `customCutoffs` when `settings.bondSpecs` is omitted.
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
  isPureMolecularBfsElement,
  isPureMolecularBfsPair,
  normalizeChemistrySymbol,
} from './bondChemistry';
import {
  MAX_SHELL_HALF_WIDTH,
  findAllPeriodicNeighbors,
  type PeriodicAtomNeighbor,
} from './bondDetection';
import {
  getCovalentRadiusOrDefault,
  getDisplayRadius,
  resolveElementColor,
} from './cpkPalette';
import { buildLatticePlanes } from './latticePlane';
import { buildPolyhedra } from './polyhedra';
import { buildVectorField } from './vectorField';
import type {
  BondSpec,
  LatticeSummary,
  RenderAtomInstance,
  RenderBondHalf,
  RenderSceneData,
  UnitCellAxisSegment,
  UnitCellEdge,
  VectorFieldData,
  ViewerSettings,
} from './types';

const LEGACY_MIN_BOND_DISTANCE = 0.1;
const MOLECULAR_BFS_MAX_ATOMS = 64;
const EMPTY_HIDDEN_SET: ReadonlySet<string> = new Set<string>();

const AXIS_COLORS = {
  a: '#ef4444',
  b: '#22c55e',
  c: '#3b82f6',
} as const;

const noNegZero = (x: number): number => (x === 0 ? 0 : x);

function cleanVec3(v: Vec3): Vec3 {
  return [noNegZero(v[0]), noNegZero(v[1]), noNegZero(v[2])];
}

function makeInstanceKey(atomIndex: number, nx: number, ny: number, nz: number): string {
  return `${atomIndex}:${noNegZero(nx)},${noNegZero(ny)},${noNegZero(nz)}`;
}

function isHydrogenElement(element: string): boolean {
  return normalizeChemistrySymbol(element) === 'H';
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
 * Resolve effective legacy bond cutoff (Å) for a pair of elements when `bondSpecs` is omitted.
 */
function resolveLegacyPairCutoff(elA: string, elB: string, settings: ViewerSettings): number {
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

interface AtomVisualPrototype {
  readonly radius: number;
  readonly colorHex: string;
  readonly isSelected: boolean;
  readonly isFixed: boolean;
}

function buildAtomVisualPrototypes(
  state: StructureState,
  settings: ViewerSettings,
  selectedAtomIds?: ReadonlySet<string>,
  globalElementColors?: Readonly<Record<string, string>>,
): readonly AtomVisualPrototype[] {
  const paletteId = settings.colorPalette ?? 'cpk';
  const tabColorOverrides = settings.elementColorOverrides;
  return state.atoms.map((atom) => ({
    radius: getDisplayRadius(atom.element, settings),
    colorHex: resolveElementColor(
      atom.element,
      paletteId,
      globalElementColors,
      tabColorOverrides,
    ),
    isSelected: selectedAtomIds ? selectedAtomIds.has(atom.id) : false,
    isFixed:
      atom.selectiveDynamics !== undefined &&
      (!atom.selectiveDynamics.x || !atom.selectiveDynamics.y || !atom.selectiveDynamics.z),
  }));
}

function createAtomInstance(
  state: StructureState,
  prototypes: readonly AtomVisualPrototype[],
  atomIndex: number,
  shift: Vec3,
  isBoundaryImage: boolean,
  isBoundaryCompleted: boolean,
): RenderAtomInstance {
  const atom = state.atoms[atomIndex]!;
  const proto = prototypes[atomIndex]!;
  const nx = noNegZero(shift[0]);
  const ny = noNegZero(shift[1]);
  const nz = noNegZero(shift[2]);
  const frac: Vec3 = cleanVec3([
    atom.frac[0] + nx,
    atom.frac[1] + ny,
    atom.frac[2] + nz,
  ]);
  const cart: Vec3 = cleanVec3(fracToCart(frac, state.lattice));

  return {
    instanceKey: makeInstanceKey(atomIndex, nx, ny, nz),
    atomIndex,
    atomId: atom.id,
    element: atom.element,
    rawLabel: atom.rawLabel,
    frac,
    cart,
    imageShift: [nx, ny, nz],
    isBoundaryImage,
    isBoundaryCompleted,
    radius: proto.radius,
    colorHex: proto.colorHex,
    isSelected: proto.isSelected,
    isFixed: proto.isFixed,
  };
}

/**
 * Expand atoms into primary visible `RenderAtomInstance[]`, optionally replicating atoms
 * near unit-cell faces/edges/corners across periodic boundaries.
 */
function expandPrimaryAtomInstances(
  state: StructureState,
  settings: ViewerSettings,
  prototypes: readonly AtomVisualPrototype[],
  hiddenSet: ReadonlySet<string>,
): RenderAtomInstance[] {
  const { atoms } = state;
  const tol = Math.max(0, settings.boundaryTolerance);
  const instances: RenderAtomInstance[] = [];
  const seenKeys = new Set<string>();

  for (let atomIndex = 0; atomIndex < atoms.length; atomIndex++) {
    const atom = atoms[atomIndex]!;
    if (hiddenSet.has(atom.id)) continue;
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

    for (const dx of axisDeltas[0]) {
      for (const dy of axisDeltas[1]) {
        for (const dz of axisDeltas[2]) {
          const nx = noNegZero(baseShift[0] + dx);
          const ny = noNegZero(baseShift[1] + dy);
          const nz = noNegZero(baseShift[2] + dz);
          const instanceKey = makeInstanceKey(atomIndex, nx, ny, nz);
          if (seenKeys.has(instanceKey)) continue;
          seenKeys.add(instanceKey);

          instances.push(
            createAtomInstance(
              state,
              prototypes,
              atomIndex,
              [nx, ny, nz],
              dx !== 0 || dy !== 0 || dz !== 0,
              false,
            ),
          );
        }
      }
    }
  }

  return instances;
}

/**
 * Legacy fallback bond generator using `bondTolerance` + `customCutoffs` when
 * `settings.bondSpecs` is omitted.
 */
function buildLegacyBondHalves(
  atoms: readonly RenderAtomInstance[],
  settings: ViewerSettings,
  hiddenSet: ReadonlySet<string>,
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
      const cutoff = resolveLegacyPairCutoff(elA, elB, settings);
      pairCutoffs.set(key, cutoff);
      if (cutoff > maxCutoff) {
        maxCutoff = cutoff;
      }
    }
  }

  if (maxCutoff <= LEGACY_MIN_BOND_DISTANCE) {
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
            if (hiddenSet.has(atomA.atomId)) continue;

            for (let bIdx = 0; bIdx < neighborIndices.length; bIdx++) {
              const j = neighborIndices[bIdx]!;
              if (j <= i) continue;

              const atomB = atoms[j]!;
              if (hiddenSet.has(atomB.atomId)) continue;
              const pairKey = makePairKey(atomA.element, atomB.element);
              const cutoff = pairCutoffs.get(pairKey) ?? 0;
              if (cutoff <= LEGACY_MIN_BOND_DISTANCE) continue;

              const ddx = atomB.cart[0] - atomA.cart[0];
              const ddy = atomB.cart[1] - atomA.cart[1];
              const ddz = atomB.cart[2] - atomA.cart[2];
              const distSq = ddx * ddx + ddy * ddy + ddz * ddz;
              if (distSq > cutoff * cutoff) continue;

              const dist = Math.sqrt(distSq);
              if (dist <= LEGACY_MIN_BOND_DISTANCE || dist > cutoff) continue;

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
                  fromAtomId: atomA.atomId,
                  toAtomId: atomB.atomId,
                  bondLength: dist,
                  style: 'solid',
                  specId: pairKey,
                },
                {
                  from: atomB.cart,
                  to: mid,
                  radius: bondRadius,
                  colorHex: atomB.colorHex,
                  fromInstanceKey: atomB.instanceKey,
                  toInstanceKey: atomA.instanceKey,
                  fromAtomId: atomB.atomId,
                  toAtomId: atomA.atomId,
                  bondLength: dist,
                  style: 'solid',
                  specId: pairKey,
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

interface CandidateBond {
  readonly pairKey: string;
  readonly keyA: string;
  readonly keyB: string;
  readonly distance: number;
  readonly spec: BondSpec;
}

function makeUndirectedInstancePairKey(key1: string, key2: string): string {
  return key1 < key2 ? `${key1}|${key2}` : `${key2}|${key1}`;
}

function findMatchingSpec(
  specsByPair: ReadonlyMap<string, readonly BondSpec[]>,
  el1: string,
  el2: string,
  distance: number,
): BondSpec | undefined {
  const list = specsByPair.get(makePairKey(el1, el2));
  if (!list) return undefined;
  for (let i = 0; i < list.length; i++) {
    const spec = list[i]!;
    if (distance >= spec.minLength && distance <= spec.maxLength) {
      return spec;
    }
  }
  return undefined;
}

/**
 * M9.9 BondSpec-driven bond construction with VESTA Boundary Mode 2:
 * - Mode 1 (`completeBoundaryLigands === false`): bonds strictly among `primaryAtoms`.
 * - Mode 2 (`completeBoundaryLigands !== false`):
 *   1. Unidirectional inorganic 1-hop completion from `elementA` in `primaryAtoms` to external `elementB`.
 *      (Never pulls external cations from boundary anions; homonuclear metallic bonds never grow 1-hop.)
 *   2. Bounded BFS (max 64 atoms per molecule) strictly for pure molecular nonmetal pairs ({H, C, N, O, S, P}).
 * - Enforces hydrogen maximum coordination number (CN = 1) by keeping only the single shortest bond per H instance.
 */
function buildBondSpecsScene(
  state: StructureState,
  primaryAtoms: readonly RenderAtomInstance[],
  prototypes: readonly AtomVisualPrototype[],
  settings: ViewerSettings,
  bondSpecs: readonly BondSpec[],
  hiddenSet: ReadonlySet<string>,
): { readonly atoms: RenderAtomInstance[]; readonly bondHalves: RenderBondHalf[] } {
  const atomsOut = [...primaryAtoms];
  if (!settings.showBonds || settings.style === 'space-filling' || primaryAtoms.length === 0) {
    return { atoms: atomsOut, bondHalves: [] };
  }

  const activeSpecs = bondSpecs.filter(
    (s) =>
      s.enabled &&
      Number.isFinite(s.minLength) &&
      Number.isFinite(s.maxLength) &&
      s.minLength >= 0 &&
      s.maxLength > s.minLength &&
      s.elementA.length > 0 &&
      s.elementB.length > 0,
  );

  if (activeSpecs.length === 0) {
    return { atoms: atomsOut, bondHalves: [] };
  }

  let globalMaxCutoff = 0;
  let globalMinLength = Infinity;
  const specsByPair = new Map<string, BondSpec[]>();
  const bfsSpecsByPair = new Map<string, BondSpec[]>();
  const inorganicOneHopSpecsByCenter = new Map<string, BondSpec[]>();

  for (const spec of activeSpecs) {
    if (spec.maxLength > globalMaxCutoff) globalMaxCutoff = spec.maxLength;
    if (spec.minLength < globalMinLength) globalMinLength = spec.minLength;

    const pKey = makePairKey(spec.elementA, spec.elementB);
    const list = specsByPair.get(pKey) ?? [];
    list.push(spec);
    specsByPair.set(pKey, list);

    if (isPureMolecularBfsPair(spec.elementA, spec.elementB)) {
      const bfsList = bfsSpecsByPair.get(pKey) ?? [];
      bfsList.push(spec);
      bfsSpecsByPair.set(pKey, bfsList);
    } else if (spec.elementA !== spec.elementB) {
      // Unidirectional 1-hop completion strictly from elementA (lower electronegativity center)
      // to external elementB (higher electronegativity ligand); homonuclear metallic pairs excluded.
      const centerList = inorganicOneHopSpecsByCenter.get(spec.elementA) ?? [];
      centerList.push(spec);
      inorganicOneHopSpecsByCenter.set(spec.elementA, centerList);
    }
  }

  if (globalMaxCutoff <= 0) {
    return { atoms: atomsOut, bondHalves: [] };
  }

  const neighborLists = findAllPeriodicNeighbors(
    state,
    globalMaxCutoff,
    Number.isFinite(globalMinLength) ? globalMinLength : 0,
    MAX_SHELL_HALF_WIDTH,
  );

  const atomsByKey = new Map<string, RenderAtomInstance>();
  const primaryKeySet = new Set<string>();
  for (const atom of primaryAtoms) {
    atomsByKey.set(atom.instanceKey, atom);
    primaryKeySet.add(atom.instanceKey);
  }

  const ensureExternalAtom = (
    atomIndex: number,
    shift: Vec3,
  ): RenderAtomInstance | undefined => {
    const atom = state.atoms[atomIndex];
    if (!atom || hiddenSet.has(atom.id)) {
      return undefined;
    }
    const key = makeInstanceKey(atomIndex, shift[0], shift[1], shift[2]);
    const existing = atomsByKey.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const created = createAtomInstance(state, prototypes, atomIndex, shift, true, true);
    atomsByKey.set(created.instanceKey, created);
    return created;
  };

  const bondsByPairKey = new Map<string, CandidateBond>();

  const recordBond = (
    inst1: RenderAtomInstance,
    inst2: RenderAtomInstance,
    distance: number,
    spec: BondSpec,
  ): void => {
    if (inst1.instanceKey === inst2.instanceKey) return;
    const pairKey = makeUndirectedInstancePairKey(inst1.instanceKey, inst2.instanceKey);
    if (bondsByPairKey.has(pairKey)) return;
    bondsByPairKey.set(pairKey, {
      pairKey,
      keyA: inst1.instanceKey,
      keyB: inst2.instanceKey,
      distance,
      spec,
    });
  };

  // Step A: Intra-primary bonds (VESTA Boundary Mode 1 baseline)
  for (let i = 0; i < primaryAtoms.length; i++) {
    const inst = primaryAtoms[i]!;
    if (hiddenSet.has(inst.atomId)) continue;
    const neighbors = neighborLists[inst.atomIndex]!;
    for (let k = 0; k < neighbors.length; k++) {
      const n = neighbors[k]!;
      const neighborAtom = state.atoms[n.atomIndex];
      if (!neighborAtom || hiddenSet.has(neighborAtom.id)) continue;
      const targetShift: Vec3 = [
        noNegZero(inst.imageShift[0] + n.imageShift[0]),
        noNegZero(inst.imageShift[1] + n.imageShift[1]),
        noNegZero(inst.imageShift[2] + n.imageShift[2]),
      ];
      const targetKey = makeInstanceKey(n.atomIndex, targetShift[0], targetShift[1], targetShift[2]);
      if (!primaryKeySet.has(targetKey)) continue;
      const spec = findMatchingSpec(specsByPair, inst.element, n.element, n.distance);
      if (!spec) continue;
      const targetInst = atomsByKey.get(targetKey);
      if (targetInst) {
        recordBond(inst, targetInst, n.distance, spec);
      }
    }
  }

  // Step B & C: VESTA Boundary Mode 2 completion
  if (settings.completeBoundaryLigands !== false) {
    // Step B: Unidirectional inorganic 1-hop completion (elementA in primaryAtoms -> external elementB)
    if (inorganicOneHopSpecsByCenter.size > 0) {
      for (let i = 0; i < primaryAtoms.length; i++) {
        const center = primaryAtoms[i]!;
        if (hiddenSet.has(center.atomId)) continue;
        const centerSpecs = inorganicOneHopSpecsByCenter.get(center.element);
        if (!centerSpecs || centerSpecs.length === 0) continue;

        const neighbors = neighborLists[center.atomIndex]!;
        for (let k = 0; k < neighbors.length; k++) {
          const n = neighbors[k]!;
          const neighborAtom = state.atoms[n.atomIndex];
          if (!neighborAtom || hiddenSet.has(neighborAtom.id)) continue;
          let matchedSpec: BondSpec | undefined;
          for (let s = 0; s < centerSpecs.length; s++) {
            const cand = centerSpecs[s]!;
            if (
              cand.elementB === n.element &&
              n.distance >= cand.minLength &&
              n.distance <= cand.maxLength
            ) {
              matchedSpec = cand;
              break;
            }
          }
          if (!matchedSpec) continue;

          const targetShift: Vec3 = [
            noNegZero(center.imageShift[0] + n.imageShift[0]),
            noNegZero(center.imageShift[1] + n.imageShift[1]),
            noNegZero(center.imageShift[2] + n.imageShift[2]),
          ];
          const ligandInst = ensureExternalAtom(n.atomIndex, targetShift);
          if (!ligandInst) continue;
          recordBond(center, ligandInst, n.distance, matchedSpec);
        }
      }
    }

    // Step C: Bounded molecular BFS (<= 64 atoms/molecule) strictly for {H, C, N, O, S, P} pairs
    if (bfsSpecsByPair.size > 0) {
      const globalVisitedBfs = new Set<string>();

      for (let i = 0; i < primaryAtoms.length; i++) {
        const seed = primaryAtoms[i]!;
        if (hiddenSet.has(seed.atomId)) continue;
        if (!isPureMolecularBfsElement(seed.element)) continue;
        if (globalVisitedBfs.has(seed.instanceKey)) continue;

        const queue: RenderAtomInstance[] = [seed];
        const componentKeys = new Set<string>([seed.instanceKey]);
        globalVisitedBfs.add(seed.instanceKey);

        while (queue.length > 0) {
          const curr = queue.shift()!;
          const neighbors = neighborLists[curr.atomIndex]!;
          const matchingNeighbors: { readonly n: PeriodicAtomNeighbor; readonly spec: BondSpec }[] =
            [];

          for (let k = 0; k < neighbors.length; k++) {
            const n = neighbors[k]!;
            const neighborAtom = state.atoms[n.atomIndex];
            if (!neighborAtom || hiddenSet.has(neighborAtom.id)) continue;
            if (!isPureMolecularBfsElement(n.element)) continue;
            const spec = findMatchingSpec(bfsSpecsByPair, curr.element, n.element, n.distance);
            if (!spec) continue;
            matchingNeighbors.push({ n, spec });
          }

          // Respect H max coordination = 1 during BFS traversal so H never bridges molecules
          const limit = isHydrogenElement(curr.element)
            ? Math.min(1, matchingNeighbors.length)
            : matchingNeighbors.length;

          for (let m = 0; m < limit; m++) {
            const { n, spec } = matchingNeighbors[m]!;
            const targetShift: Vec3 = [
              noNegZero(curr.imageShift[0] + n.imageShift[0]),
              noNegZero(curr.imageShift[1] + n.imageShift[1]),
              noNegZero(curr.imageShift[2] + n.imageShift[2]),
            ];
            const targetKey = makeInstanceKey(
              n.atomIndex,
              targetShift[0],
              targetShift[1],
              targetShift[2],
            );

            const existing = atomsByKey.get(targetKey);
            if (existing !== undefined) {
              if (hiddenSet.has(existing.atomId)) continue;
              recordBond(curr, existing, n.distance, spec);
              if (
                !componentKeys.has(targetKey) &&
                componentKeys.size < MOLECULAR_BFS_MAX_ATOMS
              ) {
                componentKeys.add(targetKey);
                globalVisitedBfs.add(targetKey);
                queue.push(existing);
              }
            } else if (componentKeys.size < MOLECULAR_BFS_MAX_ATOMS) {
              const created = ensureExternalAtom(n.atomIndex, targetShift);
              if (!created) continue;
              recordBond(curr, created, n.distance, spec);
              componentKeys.add(created.instanceKey);
              globalVisitedBfs.add(created.instanceKey);
              queue.push(created);
            }
          }
        }
      }
    }
  }

  // Step D: Hydrogen maximum coordination number (CN = 1) pruning
  const incidentByHydrogenKey = new Map<string, CandidateBond[]>();
  for (const bond of bondsByPairKey.values()) {
    const atomA = atomsByKey.get(bond.keyA);
    const atomB = atomsByKey.get(bond.keyB);
    if (atomA && isHydrogenElement(atomA.element)) {
      const list = incidentByHydrogenKey.get(bond.keyA) ?? [];
      list.push(bond);
      incidentByHydrogenKey.set(bond.keyA, list);
    }
    if (atomB && isHydrogenElement(atomB.element)) {
      const list = incidentByHydrogenKey.get(bond.keyB) ?? [];
      list.push(bond);
      incidentByHydrogenKey.set(bond.keyB, list);
    }
  }

  const prunedBondKeys = new Set<string>();
  for (const [hKey, bonds] of incidentByHydrogenKey.entries()) {
    if (bonds.length <= 1) continue;
    bonds.sort((a, b) => {
      if (Math.abs(a.distance - b.distance) > 1e-12) {
        return a.distance - b.distance;
      }
      const partnerA = a.keyA === hKey ? a.keyB : a.keyA;
      const partnerB = b.keyA === hKey ? b.keyB : b.keyA;
      return partnerA.localeCompare(partnerB);
    });
    for (let k = 1; k < bonds.length; k++) {
      prunedBondKeys.add(bonds[k]!.pairKey);
    }
  }

  for (const key of prunedBondKeys) {
    bondsByPairKey.delete(key);
  }

  // Prune any boundary-completed atoms disconnected from primary atoms after H CN=1 pruning
  if (prunedBondKeys.size > 0) {
    const adjacency = new Map<string, string[]>();
    for (const bond of bondsByPairKey.values()) {
      let listA = adjacency.get(bond.keyA);
      if (!listA) {
        listA = [];
        adjacency.set(bond.keyA, listA);
      }
      listA.push(bond.keyB);
      let listB = adjacency.get(bond.keyB);
      if (!listB) {
        listB = [];
        adjacency.set(bond.keyB, listB);
      }
      listB.push(bond.keyA);
    }

    const reachable = new Set<string>(primaryKeySet);
    const queue: string[] = Array.from(primaryKeySet);
    for (let head = 0; head < queue.length; head++) {
      const currKey = queue[head]!;
      const neighbors = adjacency.get(currKey);
      if (!neighbors) continue;
      for (const nextKey of neighbors) {
        if (!reachable.has(nextKey)) {
          reachable.add(nextKey);
          queue.push(nextKey);
        }
      }
    }

    for (const [key, inst] of atomsByKey.entries()) {
      if (inst.isBoundaryCompleted && !reachable.has(key)) {
        atomsByKey.delete(key);
      }
    }
    for (const [pairKey, bond] of bondsByPairKey.entries()) {
      if (!atomsByKey.has(bond.keyA) || !atomsByKey.has(bond.keyB)) {
        bondsByPairKey.delete(pairKey);
      }
    }
  }

  // Step E: Emit deduplicated two-color bond halves
  const bondRadius = settings.bondRadius;
  const bondHalves: RenderBondHalf[] = [];

  for (const bond of bondsByPairKey.values()) {
    const atomA = atomsByKey.get(bond.keyA);
    const atomB = atomsByKey.get(bond.keyB);
    if (!atomA || !atomB || hiddenSet.has(atomA.atomId) || hiddenSet.has(atomB.atomId)) {
      continue;
    }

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
        fromAtomId: atomA.atomId,
        toAtomId: atomB.atomId,
        bondLength: bond.distance,
        style: bond.spec.style,
        specId: bond.spec.id,
      },
      {
        from: atomB.cart,
        to: mid,
        radius: bondRadius,
        colorHex: atomB.colorHex,
        fromInstanceKey: atomB.instanceKey,
        toInstanceKey: atomA.instanceKey,
        fromAtomId: atomB.atomId,
        toAtomId: atomA.atomId,
        bondLength: bond.distance,
        style: bond.spec.style,
        specId: bond.spec.id,
      },
    );
  }

  return {
    atoms: Array.from(atomsByKey.values()),
    bondHalves,
  };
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
  const hiddenSet: ReadonlySet<string> =
    settings.hiddenAtomIds && settings.hiddenAtomIds.length > 0
      ? new Set(settings.hiddenAtomIds)
      : EMPTY_HIDDEN_SET;

  const prototypes = buildAtomVisualPrototypes(
    state,
    settings,
    selectedAtomIds,
    globalElementColors,
  );
  const primaryAtoms = expandPrimaryAtomInstances(state, settings, prototypes, hiddenSet);

  let fullAtoms: RenderAtomInstance[];
  let fullBondHalves: RenderBondHalf[];

  if (settings.bondSpecs !== undefined) {
    const built = buildBondSpecsScene(
      state,
      primaryAtoms,
      prototypes,
      settings,
      settings.bondSpecs,
      hiddenSet,
    );
    fullAtoms = built.atoms;
    fullBondHalves = built.bondHalves;
  } else {
    fullAtoms = primaryAtoms;
    fullBondHalves = buildLegacyBondHalves(primaryAtoms, settings, hiddenSet);
  }

  const polyhedra = buildPolyhedra(state, primaryAtoms, settings, hiddenSet);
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
