import { covalentRadius } from '../../core/elements';
import type { StructureState } from '../../core/types';
import { computeShellLatticeInfo, findPeriodicNeighbors } from './neighborSearch';
import type {
  BondAnalysisReport,
  CutoffMode,
  FormulaStep,
  LatticeMetrics,
  PairBondStats,
  PairCategory,
  PairRoleGroup,
  PeriodicNeighbor,
  PerovskiteToleranceReport,
  SitePairType,
  StructureAnalysisOptions,
} from './types';

export const DEFAULT_COVALENT_SCALE = 1.20;
const FALLBACK_COVALENT_RADIUS = 1.50;
const CN_ANOMALY_TOL = 0.05;

export const HALIDE_FIXED_CUTOFFS: Readonly<Record<SitePairType, number>> = Object.freeze({
  'B-X': 3.8,
  'A-X': 4.9,
  'A-B': 5.8,
  'B-B': 6.5,
  'A-A': 6.5,
});

export const ADAPTIVE_CUTOFF_FACTORS: Readonly<Record<SitePairType, number>> = Object.freeze({
  'B-X': 0.65,
  'A-X': 0.83,
  'A-B': 0.97,
  'B-B': 1.12,
  'A-A': 1.12,
});

const SITE_PAIR_SPECS: readonly {
  readonly type: SitePairType;
  readonly site1: 'A' | 'B';
  readonly site2: 'A' | 'B' | 'X';
  readonly category: PairCategory;
  readonly expectedCN: number;
}[] = [
  { type: 'B-X', site1: 'B', site2: 'X', category: 'bond', expectedCN: 6 },
  { type: 'A-X', site1: 'A', site2: 'X', category: 'bond', expectedCN: 12 },
  { type: 'A-B', site1: 'A', site2: 'B', category: 'cation-distance', expectedCN: 8 },
  { type: 'B-B', site1: 'B', site2: 'B', category: 'cation-distance', expectedCN: 6 },
  { type: 'A-A', site1: 'A', site2: 'A', category: 'cation-distance', expectedCN: 6 },
];

export function resolveEffectiveCutoffMode(
  perovskite: PerovskiteToleranceReport,
  requestedMode?: CutoffMode,
): CutoffMode {
  if (requestedMode !== undefined) {
    return requestedMode;
  }
  if (perovskite.isPerovskite) {
    return perovskite.isHalidePerovskite ? 'halide-fixed' : 'adaptive';
  }
  return 'covalent';
}

export function resolveSitePairCutoffs(
  mode: CutoffMode,
  pseudocubicA: number,
  pairCutoffOverrides?: Readonly<Record<string, number>>,
): Readonly<Partial<Record<SitePairType, number>>> {
  if (mode === 'covalent') {
    return {};
  }
  const out: Partial<Record<SitePairType, number>> = {};
  for (const spec of SITE_PAIR_SPECS) {
    const manual = pairCutoffOverrides?.[spec.type];
    if (manual !== undefined && Number.isFinite(manual) && manual > 0) {
      out[spec.type] = manual;
    } else if (mode === 'halide-fixed') {
      out[spec.type] = HALIDE_FIXED_CUTOFFS[spec.type];
    } else {
      out[spec.type] = ADAPTIVE_CUTOFF_FACTORS[spec.type] * pseudocubicA;
    }
  }
  return out;
}

export function computeCovalentCutoff(elA: string, elB: string, scale: number): number {
  const rA = covalentRadius(elA) ?? FALLBACK_COVALENT_RADIUS;
  const rB = covalentRadius(elB) ?? FALLBACK_COVALENT_RADIUS;
  return scale * (rA + rB);
}

function lookupPairOverride(
  elA: string,
  elB: string,
  sitePairType: SitePairType | null,
  overrides?: Readonly<Record<string, number>>,
): number | undefined {
  if (!overrides) return undefined;
  const direct = overrides[`${elA}-${elB}`];
  if (direct !== undefined && Number.isFinite(direct) && direct > 0) return direct;
  const reversed = overrides[`${elB}-${elA}`];
  if (reversed !== undefined && Number.isFinite(reversed) && reversed > 0) return reversed;
  if (sitePairType !== null) {
    const siteLevel = overrides[sitePairType];
    if (siteLevel !== undefined && Number.isFinite(siteLevel) && siteLevel > 0) return siteLevel;
  }
  return undefined;
}

/**
 * Canonical direction predicate for undirected deduplication of homonuclear pairs:
 * retains (i < j) or (i === j && first non-zero imageShift component > 0).
 */
function isCanonicalUndirectedEdge(
  centerIdx: number,
  neighborIdx: number,
  imageShift: readonly [number, number, number],
): boolean {
  if (centerIdx < neighborIdx) return true;
  if (centerIdx > neighborIdx) return false;
  if (imageShift[0] !== 0) return imageShift[0] > 0;
  if (imageShift[1] !== 0) return imageShift[1] > 0;
  return imageShift[2] > 0;
}

function computeDistanceStats(distances: readonly number[]): {
  readonly mean: number | null;
  readonly min: number | null;
  readonly max: number | null;
  readonly stdDev: number | null;
} {
  if (distances.length === 0) {
    return { mean: null, min: null, max: null, stdDev: null };
  }
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const d of distances) {
    sum += d;
    if (d < min) min = d;
    if (d > max) max = d;
  }
  const mean = sum / distances.length;
  let varSum = 0;
  for (const d of distances) {
    const diff = d - mean;
    varSum += diff * diff;
  }
  const stdDev = Math.sqrt(varSum / distances.length);
  return { mean, min, max, stdDev };
}

function isCnAnomalous(avgCN: number, expectedCN: number | null): boolean {
  if (expectedCN !== null) {
    return Math.abs(avgCN - expectedCN) > CN_ANOMALY_TOL;
  }
  if (avgCN === 0) return false;
  return Math.abs(avgCN - Math.round(avgCN)) > CN_ANOMALY_TOL;
}

/**
 * Compute pairwise bond lengths, nearest-neighbor cation distances, coordination numbers,
 * and host/dopant/site-average summaries.
 */
export function analyzeBonds(
  structure: StructureState,
  lattice: LatticeMetrics,
  perovskite: PerovskiteToleranceReport,
  options?: StructureAnalysisOptions,
): BondAnalysisReport {
  const requestedCutoffMode = options?.cutoffMode ?? null;
  const effectiveCutoffMode = resolveEffectiveCutoffMode(perovskite, options?.cutoffMode);
  const covalentScale =
    options?.covalentScale !== undefined &&
    Number.isFinite(options.covalentScale) &&
    options.covalentScale > 0
      ? options.covalentScale
      : DEFAULT_COVALENT_SCALE;

  const sitePairCutoffs = resolveSitePairCutoffs(
    effectiveCutoffMode,
    lattice.pseudocubicA,
    options?.pairCutoffOverrides,
  );

  const elementOrder = Object.keys(lattice.elementCounts);
  const atomIndicesByElement = new Map<string, number[]>();
  for (let i = 0; i < structure.atoms.length; i++) {
    const el = structure.atoms[i]!.element;
    const list = atomIndicesByElement.get(el);
    if (list) {
      list.push(i);
    } else {
      atomIndicesByElement.set(el, [i]);
    }
  }

  const pairCutoffs: Record<string, number> = {};
  const pairOverriddenFlags = new Map<string, boolean>();

  interface PlannedPair {
    readonly pairKey: string;
    readonly elementA: string;
    readonly elementB: string;
    readonly category: PairCategory;
    readonly roleGroup: PairRoleGroup;
    readonly sitePairType: SitePairType | null;
    readonly cutoff: number;
    readonly cutoffOverridden: boolean;
    readonly expectedCN: number | null;
    readonly homonuclear: boolean;
  }

  const plannedPairs: PlannedPair[] = [];
  let maxCutoffNeeded = 0;

  if (perovskite.isPerovskite && effectiveCutoffMode !== 'covalent') {
    const siteElements: Record<'A' | 'B' | 'X', readonly string[]> = {
      A: elementOrder.filter((el) => perovskite.siteAssignments[el] === 'A'),
      B: elementOrder.filter((el) => perovskite.siteAssignments[el] === 'B'),
      X: elementOrder.filter((el) => perovskite.siteAssignments[el] === 'X'),
    };
    const dopantSets = {
      A: new Set(perovskite.dopantElements.A),
      B: new Set(perovskite.dopantElements.B),
      X: new Set(perovskite.dopantElements.X),
    };

    for (const spec of SITE_PAIR_SPECS) {
      const list1 = siteElements[spec.site1];
      const list2 = siteElements[spec.site2];
      const sameSite = spec.site1 === spec.site2;
      const singleTargetSpecies = list2.length === 1;

      for (let i = 0; i < list1.length; i++) {
        const elA = list1[i]!;
        const startJ = sameSite ? i : 0;
        for (let j = startJ; j < list2.length; j++) {
          const elB = list2[j]!;
          const pairKey = `${elA}-${elB}`;
          const manualOverride = lookupPairOverride(
            elA,
            elB,
            spec.type,
            options?.pairCutoffOverrides,
          );
          const defaultCutoff =
            effectiveCutoffMode === 'halide-fixed'
              ? HALIDE_FIXED_CUTOFFS[spec.type]
              : ADAPTIVE_CUTOFF_FACTORS[spec.type] * lattice.pseudocubicA;
          const cutoff = manualOverride ?? defaultCutoff;
          const cutoffOverridden = manualOverride !== undefined;

          pairCutoffs[pairKey] = cutoff;
          pairOverriddenFlags.set(pairKey, cutoffOverridden);
          if (cutoff > maxCutoffNeeded) maxCutoffNeeded = cutoff;

          const isDopant = dopantSets[spec.site1].has(elA) || dopantSets[spec.site2].has(elB);
          plannedPairs.push({
            pairKey,
            elementA: elA,
            elementB: elB,
            category: spec.category,
            roleGroup: isDopant ? 'dopant' : 'host',
            sitePairType: spec.type,
            cutoff,
            cutoffOverridden,
            expectedCN: singleTargetSpecies ? spec.expectedCN : null,
            homonuclear: elA === elB,
          });
        }
      }
    }
  } else {
    // General crystal or explicit covalent mode
    for (let i = 0; i < elementOrder.length; i++) {
      const elA = elementOrder[i]!;
      for (let j = i; j < elementOrder.length; j++) {
        const elB = elementOrder[j]!;
        const pairKey = `${elA}-${elB}`;
        const manualOverride = lookupPairOverride(elA, elB, null, options?.pairCutoffOverrides);
        const defaultCutoff = computeCovalentCutoff(elA, elB, covalentScale);
        const cutoff = manualOverride ?? defaultCutoff;
        const cutoffOverridden = manualOverride !== undefined;

        pairCutoffs[pairKey] = cutoff;
        pairOverriddenFlags.set(pairKey, cutoffOverridden);
        if (cutoff > maxCutoffNeeded) maxCutoffNeeded = cutoff;

        plannedPairs.push({
          pairKey,
          elementA: elA,
          elementB: elB,
          category: 'general',
          roleGroup: 'general',
          sitePairType: null,
          cutoff,
          cutoffOverridden,
          expectedCN: null,
          homonuclear: elA === elB,
        });
      }
    }
  }

  // Run one periodic neighbor search per atom up to maxCutoffNeeded
  const latticeInfo = computeShellLatticeInfo(structure.lattice);
  const neighborsByAtom: readonly (readonly PeriodicNeighbor[])[] =
    maxCutoffNeeded > 0 && latticeInfo.valid
      ? structure.atoms.map((_, idx) =>
          findPeriodicNeighbors(structure, idx, maxCutoffNeeded, latticeInfo),
        )
      : structure.atoms.map(() => []);

  const pairs: PairBondStats[] = [];

  for (const plan of plannedPairs) {
    const centersA = atomIndicesByElement.get(plan.elementA) ?? [];
    let directedCount = 0;
    const distances: number[] = [];

    for (const centerIdx of centersA) {
      const nbs = neighborsByAtom[centerIdx]!;
      for (const nb of nbs) {
        if (nb.distance > plan.cutoff + 1e-9) break;
        if (nb.element !== plan.elementB) continue;
        directedCount += 1;
        if (plan.homonuclear) {
          if (isCanonicalUndirectedEdge(centerIdx, nb.atomIndex, nb.imageShift)) {
            distances.push(nb.distance);
          }
        } else {
          distances.push(nb.distance);
        }
      }
    }

    // In general/covalent mode, omit zero-count non-overridden pairs to keep reports focused.
    if (
      plan.sitePairType === null &&
      distances.length === 0 &&
      !plan.cutoffOverridden
    ) {
      continue;
    }

    const avgCN = centersA.length > 0 ? directedCount / centersA.length : 0;
    const stats = computeDistanceStats(distances);
    const cnAnomaly =
      plan.sitePairType !== null
        ? plan.expectedCN !== null && isCnAnomalous(avgCN, plan.expectedCN)
        : isCnAnomalous(avgCN, null);

    pairs.push({
      pairKey: plan.pairKey,
      elementA: plan.elementA,
      elementB: plan.elementB,
      category: plan.category,
      roleGroup: plan.roleGroup,
      sitePairType: plan.sitePairType,
      cutoffUsed: plan.cutoff,
      cutoffOverridden: plan.cutoffOverridden,
      pairCount: distances.length,
      mean: stats.mean,
      min: stats.min,
      max: stats.max,
      stdDev: stats.stdDev,
      avgCN,
      expectedCN: plan.expectedCN,
      cnAnomaly,
    });
  }

  // Build ABX3 site-average summary rows (e.g. overall B-X, A-X, A-B, B-B, A-A)
  const siteAverages: PairBondStats[] = [];
  if (perovskite.isPerovskite && effectiveCutoffMode !== 'covalent') {
    const indicesBySite: Record<'A' | 'B' | 'X', number[]> = { A: [], B: [], X: [] };
    for (let i = 0; i < structure.atoms.length; i++) {
      const role = perovskite.siteAssignments[structure.atoms[i]!.element];
      if (role === 'A' || role === 'B' || role === 'X') {
        indicesBySite[role].push(i);
      }
    }

    for (const spec of SITE_PAIR_SPECS) {
      const centers = indicesBySite[spec.site1];
      const sameSite = spec.site1 === spec.site2;
      const siteCutoff = sitePairCutoffs[spec.type] ?? 0;
      let directedCount = 0;
      const distances: number[] = [];

      for (const centerIdx of centers) {
        const centerEl = structure.atoms[centerIdx]!.element;
        const nbs = neighborsByAtom[centerIdx]!;
        for (const nb of nbs) {
          const nbRole = perovskite.siteAssignments[nb.element];
          if (nbRole !== spec.site2) continue;
          const pairCutoff =
            pairCutoffs[`${centerEl}-${nb.element}`] ??
            pairCutoffs[`${nb.element}-${centerEl}`] ??
            siteCutoff;
          if (nb.distance > pairCutoff + 1e-9) continue;

          directedCount += 1;
          if (sameSite) {
            if (isCanonicalUndirectedEdge(centerIdx, nb.atomIndex, nb.imageShift)) {
              distances.push(nb.distance);
            }
          } else {
            distances.push(nb.distance);
          }
        }
      }

      const avgCN = centers.length > 0 ? directedCount / centers.length : 0;
      const stats = computeDistanceStats(distances);
      const cnAnomaly = isCnAnomalous(avgCN, spec.expectedCN);

      siteAverages.push({
        pairKey: spec.type,
        elementA: spec.site1,
        elementB: spec.site2,
        category: spec.category,
        roleGroup: 'site-average',
        sitePairType: spec.type,
        cutoffUsed: siteCutoff,
        cutoffOverridden: options?.pairCutoffOverrides?.[spec.type] !== undefined,
        pairCount: distances.length,
        mean: stats.mean,
        min: stats.min,
        max: stats.max,
        stdDev: stats.stdDev,
        avgCN,
        expectedCN: spec.expectedCN,
        cnAnomaly,
      });
    }
  }

  const hasCnAnomaly =
    pairs.some((p) => p.cnAnomaly) || siteAverages.some((p) => p.cnAnomaly);

  const formulaSteps: FormulaStep[] = [];
  if (effectiveCutoffMode === 'halide-fixed') {
    formulaSteps.push({
      key: 'cutoff_strategy',
      label: 'Cutoffs (halide-fixed)',
      formula: 'B-X=3.80 A, A-X=4.90 A, A-B=5.80 A, B-B/A-A=6.50 A',
      substitution: `B-X=${(sitePairCutoffs['B-X'] ?? 3.8).toFixed(2)} A, A-X=${(sitePairCutoffs['A-X'] ?? 4.9).toFixed(2)} A, A-B=${(sitePairCutoffs['A-B'] ?? 5.8).toFixed(2)} A, B-B=${(sitePairCutoffs['B-B'] ?? 6.5).toFixed(2)} A`,
      value: 'halide-fixed',
    });
  } else if (effectiveCutoffMode === 'adaptive') {
    formulaSteps.push({
      key: 'cutoff_strategy',
      label: 'Cutoffs (adaptive)',
      formula: 'B-X=0.65*a_pc, A-X=0.83*a_pc, A-B=0.97*a_pc, B-B/A-A=1.12*a_pc',
      substitution: `a_pc=${lattice.pseudocubicA.toFixed(4)} A -> B-X=${(sitePairCutoffs['B-X'] ?? 0).toFixed(4)} A, A-X=${(sitePairCutoffs['A-X'] ?? 0).toFixed(4)} A`,
      value: 'adaptive',
    });
  } else {
    formulaSteps.push({
      key: 'cutoff_strategy',
      label: 'Cutoffs (covalent)',
      formula: 'R_cut(i, j) = f_scale * (r_cov(i) + r_cov(j))',
      substitution: `f_scale = ${covalentScale.toFixed(2)}`,
      value: 'covalent',
    });
  }

  return {
    effectiveCutoffMode,
    requestedCutoffMode,
    covalentScale,
    pairCutoffs,
    sitePairCutoffs,
    pairs,
    siteAverages,
    hasCnAnomaly,
    formulaSteps,
  };
}
