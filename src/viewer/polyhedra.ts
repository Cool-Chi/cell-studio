/**
 * Coordination polyhedra auto-detection and cross-PBC geometry construction.
 *
 * Uses M1 core `findNeighbors` to complete boundary polyhedra across periodic unit-cell
 * boundaries without clipping, and computes exact convex-hull volume and Baur bond-length
 * distortion index Δd.
 *
 * Architecture invariant: zero Three.js, React, DOM, Node.js, or WASM dependencies.
 */
import {
  add3,
  findNeighbors,
  getElement,
  norm3,
  sub3,
  type NeighborResult,
  type StructureState,
  type Vec3,
} from '../core';
import { computeConvexHull3D } from './convexHull3d';
import { getCovalentRadiusOrDefault, getElementColor } from './cpkPalette';
import type {
  PolyhedronMetrics,
  PolyhedronRule,
  RenderAtomInstance,
  RenderPolyhedraData,
  RenderPolyhedron,
  ViewerSettings,
} from './types';

const MIN_BOND_DISTANCE = 0.1;

/** Group 1 alkali metals (excluded by default as polyhedron centers). */
const ALKALI_METALS = new Set(['Li', 'Na', 'K', 'Rb', 'Cs', 'Fr']);

/** Group 2 alkaline-earth metals (excluded by default as polyhedron centers). */
const ALKALINE_EARTH_METALS = new Set(['Be', 'Mg', 'Ca', 'Sr', 'Ba', 'Ra']);

/** Non-metal ligand species recognized for automatic coordination polyhedra detection. */
const LIGAND_NONMETALS = new Set(['F', 'Cl', 'Br', 'I', 'O', 'S', 'Se', 'Te', 'N', 'C']);

/** Additional non-metals and noble gases excluded from auto-detected centers to avoid nonmetal–nonmetal pairs. */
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

function resolveRuleCutoff(
  center: string,
  ligand: string,
  settings: Pick<ViewerSettings, 'bondTolerance' | 'customCutoffs'>,
): number {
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
 * - Excludes self-pairs (`center === ligand`) and nonmetal–nonmetal pairs (e.g. `S–S`, `P–S`).
 * - Pairs remaining metal/metalloid centers with nonmetal ligands (`F, Cl, Br, I, O, S, Se, Te, N, C`).
 * - Honors `settings.customCutoffs` before falling back to `(r_cov(c) + r_cov(l)) * bondTolerance`.
 * - Retains only rules where at least one center atom actually achieves `CN >= 4`.
 */
export function autoDetectPolyhedronRules(
  state: StructureState,
  settings: Pick<ViewerSettings, 'bondTolerance' | 'customCutoffs'>,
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

  const rules: PolyhedronRule[] = [];

  for (const centerEl of centers) {
    const centerIndices = indicesByElement.get(centerEl) ?? [];
    if (centerIndices.length === 0) continue;

    for (const ligandEl of ligands) {
      if (centerEl === ligandEl) continue;

      const maxDistance = resolveRuleCutoff(centerEl, ligandEl, settings);
      if (maxDistance <= MIN_BOND_DISTANCE) continue;

      // Keep rule only if at least one center atom has >= 4 ligand neighbors within maxDistance.
      let hasQualifiedCenter = false;
      for (const atomIdx of centerIndices) {
        const neighbors = findNeighbors(state, atomIdx, maxDistance);
        let cn = 0;
        for (const n of neighbors) {
          if (n.element === ligandEl && n.distance > MIN_BOND_DISTANCE) {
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
          id: `${centerEl}-${ligandEl}`,
          centerElement: centerEl,
          ligandElement: ligandEl,
          maxDistance,
          minCoordination: 4,
          colorHex: getElementColor(centerEl),
          enabled: true,
        });
      }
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
 */
export function buildPolyhedra(
  state: StructureState,
  atomInstances: readonly RenderAtomInstance[],
  settings: ViewerSettings,
): RenderPolyhedraData {
  if (!(settings.showPolyhedra ?? false)) {
    return { polyhedra: [] };
  }

  const activeRules = (settings.polyhedronRules ?? []).filter(
    (rule) =>
      rule.enabled &&
      Number.isFinite(rule.maxDistance) &&
      rule.maxDistance > MIN_BOND_DISTANCE &&
      rule.centerElement.length > 0 &&
      rule.ligandElement.length > 0,
  );

  if (activeRules.length === 0 || atomInstances.length === 0) {
    return { polyhedra: [] };
  }

  const completeBoundary = settings.completeBoundaryPolyhedra ?? true;
  const polyhedra: RenderPolyhedron[] = [];

  for (const rule of activeRules) {
    const minCN = Math.max(4, Math.floor(rule.minCoordination));
    // Cache M1 findNeighbors results by physical atomIndex for this rule.
    const neighborCache = new Map<number, readonly NeighborResult[]>();

    for (const center of atomInstances) {
      if (center.element !== rule.centerElement) continue;

      const ligandPoints: Vec3[] = [];
      const bondLengths: number[] = [];

      if (completeBoundary) {
        let filteredNeighbors = neighborCache.get(center.atomIndex);
        if (filteredNeighbors === undefined) {
          const rawNeighbors = findNeighbors(state, center.atomIndex, rule.maxDistance);
          filteredNeighbors = rawNeighbors.filter(
            (n) => n.element === rule.ligandElement && n.distance > MIN_BOND_DISTANCE,
          );
          neighborCache.set(center.atomIndex, filteredNeighbors);
        }

        for (const n of filteredNeighbors) {
          ligandPoints.push(add3(center.cart, n.deltaCart));
          bondLengths.push(n.distance);
        }
      } else {
        const maxDistSq = rule.maxDistance * rule.maxDistance;
        for (const cand of atomInstances) {
          if (cand.element !== rule.ligandElement) continue;
          if (cand.instanceKey === center.instanceKey) continue;
          const delta = sub3(cand.cart, center.cart);
          const distSq = delta[0] * delta[0] + delta[1] * delta[1] + delta[2] * delta[2];
          if (distSq > maxDistSq) continue;
          const dist = norm3(delta);
          if (dist <= MIN_BOND_DISTANCE || dist > rule.maxDistance) continue;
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
        colorHex: rule.colorHex ?? center.colorHex,
        vertices: hull.vertices,
        triangleIndices: hull.triangleIndices,
        edgeIndices: hull.edgeIndices,
        metrics,
      });
    }
  }

  return { polyhedra };
}
