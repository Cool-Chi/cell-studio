/**
 * Coordination polyhedra auto-detection and cross-PBC geometry construction.
 *
 * Uses multi-shell periodic neighbor search (`findAllPeriodicNeighbors`) to complete
 * boundary polyhedra across periodic unit-cell boundaries without clipping, synchronizes
 * cutoffs and boundary mode with M9.9 `bondSpecs` when active, and computes exact
 * convex-hull volume and Baur bond-length distortion index delta_d.
 *
 * Architecture invariant: zero Three.js, React, DOM, Node.js, or WASM dependencies.
 */
import {
  add3,
  getElement,
  norm3,
  sub3,
  type StructureState,
  type Vec3,
} from '../core';
import {
  DEFAULT_MIN_BOND_LENGTH,
  findAllPeriodicNeighbors,
  getSuggestedMaxLengthFromBondSpecs,
  MAX_SHELL_HALF_WIDTH,
  type PeriodicAtomNeighbor,
} from './bondDetection';
import { computeConvexHull3D } from './convexHull3d';
import { getCovalentRadiusOrDefault, normalizeHexColor } from './cpkPalette';
import type {
  BondSpec,
  PolyhedronMetrics,
  PolyhedronRule,
  RenderAtomInstance,
  RenderPolyhedraData,
  RenderPolyhedron,
  ViewerSettings,
} from './types';

const MIN_BOND_DISTANCE = 0.1;
const CUTOFF_EPS = 1e-9;

/** Group 1 alkali metals (excluded by default as polyhedron centers). */
const ALKALI_METALS = new Set(['Li', 'Na', 'K', 'Rb', 'Cs', 'Fr']);

/** Group 2 alkaline-earth metals (excluded by default as polyhedron centers). */
const ALKALINE_EARTH_METALS = new Set(['Be', 'Mg', 'Ca', 'Sr', 'Ba', 'Ra']);

/** Non-metal ligand species recognized for automatic coordination polyhedra detection. */
const LIGAND_NONMETALS = new Set(['F', 'Cl', 'Br', 'I', 'O', 'S', 'Se', 'Te', 'N', 'C']);

/** Additional non-metals and noble gases excluded from auto-detected centers to avoid nonmetal-nonmetal pairs. */
const OTHER_NONMETALS = new Set([
  'H',
  'P',
  'At',
  'He',
  'Ne',
  'Ar',
  'Kr',
  'Xe',
  'Rn',
  'Og',
]);

function canonicalPairKey(elA: string, elB: string): string {
  return elA <= elB ? `${elA}-${elB}` : `${elB}-${elA}`;
}

function isEligibleAutoCenter(element: string): boolean {
  if (!getElement(element)) return false;
  if (ALKALI_METALS.has(element)) return false;
  if (ALKALINE_EARTH_METALS.has(element)) return false;
  if (LIGAND_NONMETALS.has(element)) return false;
  if (OTHER_NONMETALS.has(element)) return false;
  return true;
}

function isEligibleAutoLigand(element: string): boolean {
  return LIGAND_NONMETALS.has(element);
}

function findMatchingBondSpec(
  bondSpecs: readonly BondSpec[] | undefined,
  center: string,
  ligand: string,
): BondSpec | undefined {
  if (!bondSpecs || bondSpecs.length === 0) return undefined;
  const targetId = canonicalPairKey(center, ligand);
  let fallback: BondSpec | undefined;

  for (const spec of bondSpecs) {
    const specId = canonicalPairKey(spec.elementA, spec.elementB);
    if (specId !== targetId && spec.id !== targetId) continue;
    if (!Number.isFinite(spec.maxLength) || spec.maxLength <= 0) continue;
    if (spec.enabled) {
      return spec;
    }
    if (fallback === undefined) {
      fallback = spec;
    }
  }

  return fallback;
}

function resolveRuleCutoff(
  center: string,
  ligand: string,
  settings: Pick<ViewerSettings, 'bondTolerance' | 'customCutoffs' | 'bondSpecs'>,
): number {
  const fromSpecs = getSuggestedMaxLengthFromBondSpecs(settings.bondSpecs, center, ligand);
  if (fromSpecs !== undefined && Number.isFinite(fromSpecs) && fromSpecs > 0) {
    return fromSpecs;
  }

  const key = canonicalPairKey(center, ligand);
  const custom = settings.customCutoffs;
  if (Object.prototype.hasOwnProperty.call(custom, key)) {
    const val = custom[key];
    return val !== undefined && Number.isFinite(val) && val > 0 ? val : 0;
  }
  const reverseKey = center <= ligand ? `${ligand}-${center}` : `${center}-${ligand}`;
  if (Object.prototype.hasOwnProperty.call(custom, reverseKey)) {
    const val = custom[reverseKey];
    return val !== undefined && Number.isFinite(val) && val > 0 ? val : 0;
  }
  const sumRadii = getCovalentRadiusOrDefault(center) + getCovalentRadiusOrDefault(ligand);
  const cutoff = sumRadii * settings.bondTolerance;
  return Number.isFinite(cutoff) && cutoff > 0 ? cutoff : 0;
}

/**
 * Automatically infer coordination polyhedron rules for a crystal structure.
 *
 * - Excludes Group 1 (alkali) and Group 2 (alkaline-earth) metals as centers.
 * - Excludes self-pairs (`center === ligand`) and nonmetal-nonmetal pairs (e.g. `S-S`, `P-S`).
 * - Pairs remaining metal/metalloid centers with nonmetal ligands (`F, Cl, Br, I, O, S, Se, Te, N, C`).
 * - Prioritizes active `settings.bondSpecs` cutoffs, then `settings.customCutoffs`, then
 *   `(r_cov(c) + r_cov(l)) * bondTolerance`.
 * - Uses multi-shell periodic neighbor search so thin/oblique/triclinic cells match bond rules.
 * - Retains only rules where at least one center atom actually achieves `CN >= 4`.
 */
export function autoDetectPolyhedronRules(
  state: StructureState,
  settings: Pick<ViewerSettings, 'bondTolerance' | 'customCutoffs' | 'bondSpecs'>,
): PolyhedronRule[] {
  if (state.atoms.length < 2) return [];

  const uniqueElements = Array.from(new Set(state.atoms.map((a) => a.element))).sort();
  const centers = uniqueElements.filter(isEligibleAutoCenter);
  const ligands = uniqueElements.filter(isEligibleAutoLigand);

  if (centers.length === 0 || ligands.length === 0) return [];

  // Map element -> atom indices in state.atoms for fast lookup.
  const indicesByElement = new Map<string, number[]>();
  for (let i = 0; i < state.atoms.length; i++) {
    const el = state.atoms[i]!.element;
    let list = indicesByElement.get(el);
    if (!list) {
      list = [];
      indicesByElement.set(el, list);
    }
    list.push(i);
  }

  interface CandidatePair {
    readonly centerEl: string;
    readonly ligandEl: string;
    readonly minDistance: number;
    readonly maxDistance: number;
  }

  const candidates: CandidatePair[] = [];
  let globalMaxDistance = 0;
  let globalMinDistance = Infinity;
  const usesBondSpecs = settings.bondSpecs !== undefined;

  for (const centerEl of centers) {
    const centerIndices = indicesByElement.get(centerEl) ?? [];
    if (centerIndices.length === 0) continue;

    for (const ligandEl of ligands) {
      if (centerEl === ligandEl) continue;

      const maxDistance = resolveRuleCutoff(centerEl, ligandEl, settings);
      const spec = findMatchingBondSpec(settings.bondSpecs, centerEl, ligandEl);
      const minDistance = usesBondSpecs
        ? Math.max(
            MIN_BOND_DISTANCE,
            spec && Number.isFinite(spec.minLength) ? spec.minLength : DEFAULT_MIN_BOND_LENGTH,
          )
        : MIN_BOND_DISTANCE;

      if (maxDistance <= minDistance) continue;

      candidates.push({ centerEl, ligandEl, minDistance, maxDistance });
      if (maxDistance > globalMaxDistance) globalMaxDistance = maxDistance;
      if (minDistance < globalMinDistance) globalMinDistance = minDistance;
    }
  }

  if (candidates.length === 0 || globalMaxDistance <= MIN_BOND_DISTANCE) {
    return [];
  }

  const allNeighbors = findAllPeriodicNeighbors(
    state,
    globalMaxDistance,
    Number.isFinite(globalMinDistance) ? globalMinDistance : MIN_BOND_DISTANCE,
    MAX_SHELL_HALF_WIDTH,
  );

  const rules: PolyhedronRule[] = [];

  for (const pair of candidates) {
    const centerIndices = indicesByElement.get(pair.centerEl) ?? [];
    let hasQualifiedCenter = false;

    for (const atomIdx of centerIndices) {
      const neighbors = allNeighbors[atomIdx] ?? [];
      let cn = 0;
      for (const n of neighbors) {
        if (
          n.element === pair.ligandEl &&
          n.distance >= pair.minDistance - CUTOFF_EPS &&
          n.distance <= pair.maxDistance + CUTOFF_EPS
        ) {
          cn += 1;
          if (cn >= 4) {
            hasQualifiedCenter = true;
            break;
          }
        }
      }
      if (hasQualifiedCenter) break;
    }

    if (hasQualifiedCenter) {
      rules.push({
        id: `${pair.centerEl}-${pair.ligandEl}`,
        centerElement: pair.centerEl,
        ligandElement: pair.ligandEl,
        maxDistance: pair.maxDistance,
        minCoordination: 4,
        enabled: true,
      });
    }
  }

  return rules;
}

function computePolyhedronMetrics(
  bondLengths: readonly number[],
  volume: number,
): PolyhedronMetrics {
  const n = bondLengths.length;
  let sum = 0;
  let minL = Infinity;
  let maxL = -Infinity;
  for (const l of bondLengths) {
    sum += l;
    if (l < minL) minL = l;
    if (l > maxL) maxL = l;
  }
  const avg = n > 0 ? sum / n : 0;

  let absDevSum = 0;
  if (avg > 0) {
    for (const l of bondLengths) {
      absDevSum += Math.abs(l - avg) / avg;
    }
  }
  const distortionIndex = n > 0 ? absDevSum / n : 0;

  return {
    coordinationNumber: n,
    avgBondLength: avg,
    minBondLength: Number.isFinite(minL) ? minL : 0,
    maxBondLength: Number.isFinite(maxL) ? maxL : 0,
    distortionIndex,
    volume,
  };
}

/**
 * Build renderable coordination polyhedra for all visible center atom instances
 * matching enabled `settings.polyhedronRules`.
 *
 * When `settings.bondSpecs` is active:
 * - Effective `[minDistance, maxDistance]` cutoffs synchronize with matching `BondSpec` entries.
 * - Boundary completion aligns with `settings.completeBoundaryLigands` (Boundary Mode 2 vs Mode 1).
 * - Multi-shell periodic neighbor search ensures polyhedron vertices coincide 1:1 with
 *   boundary-completed ligand coordinates even in thin or oblique unit cells.
 * When `settings.bondSpecs` is omitted, legacy `rule.maxDistance` and `completeBoundaryPolyhedra`
 * behavior is preserved for full backward compatibility.
 */
export function buildPolyhedra(
  state: StructureState,
  atomInstances: readonly RenderAtomInstance[],
  settings: ViewerSettings,
  hiddenAtomIds?: ReadonlySet<string>,
): RenderPolyhedraData {
  if (!(settings.showPolyhedra ?? false)) {
    return { polyhedra: [] };
  }

  const effectiveHiddenSet: ReadonlySet<string> | null =
    hiddenAtomIds !== undefined
      ? hiddenAtomIds.size > 0
        ? hiddenAtomIds
        : null
      : settings.hiddenAtomIds && settings.hiddenAtomIds.length > 0
        ? new Set(settings.hiddenAtomIds)
        : null;

  const usesBondSpecs = settings.bondSpecs !== undefined;
  const completeBoundary = usesBondSpecs
    ? (settings.completeBoundaryLigands ?? true)
    : (settings.completeBoundaryPolyhedra ?? true);

  interface ResolvedRule {
    readonly rule: PolyhedronRule;
    readonly minDistance: number;
    readonly maxDistance: number;
    readonly minCN: number;
  }

  const resolvedRules: ResolvedRule[] = [];
  let globalMaxDistance = 0;
  let globalMinDistance = Infinity;

  for (const rule of settings.polyhedronRules ?? []) {
    if (!rule.enabled || rule.centerElement.length === 0 || rule.ligandElement.length === 0) {
      continue;
    }

    const matchingSpec = usesBondSpecs
      ? findMatchingBondSpec(settings.bondSpecs, rule.centerElement, rule.ligandElement)
      : undefined;

    const maxDistance =
      Number.isFinite(rule.maxDistance) && rule.maxDistance > 0
        ? rule.maxDistance
        : (matchingSpec?.maxLength ?? rule.maxDistance);
    const minDistance = matchingSpec?.enabled
      ? Math.max(
          MIN_BOND_DISTANCE,
          Number.isFinite(matchingSpec.minLength) ? matchingSpec.minLength : DEFAULT_MIN_BOND_LENGTH,
        )
      : usesBondSpecs
        ? DEFAULT_MIN_BOND_LENGTH
        : MIN_BOND_DISTANCE;

    if (!Number.isFinite(maxDistance) || maxDistance <= minDistance) {
      continue;
    }

    resolvedRules.push({
      rule,
      minDistance,
      maxDistance,
      minCN: Math.max(4, Math.floor(rule.minCoordination)),
    });
    if (maxDistance > globalMaxDistance) globalMaxDistance = maxDistance;
    if (minDistance < globalMinDistance) globalMinDistance = minDistance;
  }

  if (resolvedRules.length === 0 || atomInstances.length === 0) {
    return { polyhedra: [] };
  }

  const allPeriodicNeighbors: readonly (readonly PeriodicAtomNeighbor[])[] | null = completeBoundary
    ? findAllPeriodicNeighbors(
        state,
        globalMaxDistance,
        Number.isFinite(globalMinDistance) ? globalMinDistance : MIN_BOND_DISTANCE,
        MAX_SHELL_HALF_WIDTH,
      )
    : null;

  const polyhedra: RenderPolyhedron[] = [];

  for (const resolved of resolvedRules) {
    const { rule, minDistance, maxDistance, minCN } = resolved;
    const maxDistSq = (maxDistance + CUTOFF_EPS) * (maxDistance + CUTOFF_EPS);

    for (const center of atomInstances) {
      if (center.isBoundaryCompleted) continue;
      if (effectiveHiddenSet && effectiveHiddenSet.has(center.atomId)) continue;
      if (center.element !== rule.centerElement) continue;

      const ligandPoints: Vec3[] = [];
      const bondLengths: number[] = [];

      if (completeBoundary && allPeriodicNeighbors) {
        const rawNeighbors = allPeriodicNeighbors[center.atomIndex] ?? [];
        for (const n of rawNeighbors) {
          const ligandAtom = state.atoms[n.atomIndex];
          if (!ligandAtom || (effectiveHiddenSet && effectiveHiddenSet.has(ligandAtom.id))) {
            continue;
          }
          if (
            n.element === rule.ligandElement &&
            n.distance >= minDistance - CUTOFF_EPS &&
            n.distance <= maxDistance + CUTOFF_EPS
          ) {
            ligandPoints.push(add3(center.cart, n.deltaCart));
            bondLengths.push(n.distance);
          }
        }
      } else {
        for (const cand of atomInstances) {
          if (effectiveHiddenSet && effectiveHiddenSet.has(cand.atomId)) continue;
          if (cand.element !== rule.ligandElement) continue;
          if (cand.instanceKey === center.instanceKey) continue;
          const delta = sub3(cand.cart, center.cart);
          const distSq = delta[0] * delta[0] + delta[1] * delta[1] + delta[2] * delta[2];
          if (distSq > maxDistSq) continue;
          const dist = norm3(delta);
          if (dist < minDistance - CUTOFF_EPS || dist > maxDistance + CUTOFF_EPS) continue;
          ligandPoints.push(cand.cart);
          bondLengths.push(dist);
        }
      }

      if (ligandPoints.length < minCN) continue;

      const hull = computeConvexHull3D(ligandPoints);
      if (!hull) continue;

      const metrics = computePolyhedronMetrics(bondLengths, hull.volume);
      polyhedra.push({
        centerInstanceKey: center.instanceKey,
        centerAtomIndex: center.atomIndex,
        centerAtomId: center.atomId,
        centerElement: center.element,
        ligandElement: rule.ligandElement,
        colorHex: normalizeHexColor(rule.colorHex) ?? center.colorHex,
        vertices: hull.vertices,
        triangleIndices: hull.triangleIndices,
        edgeIndices: hull.edgeIndices,
        metrics,
      });
    }
  }

  return { polyhedra };
}
