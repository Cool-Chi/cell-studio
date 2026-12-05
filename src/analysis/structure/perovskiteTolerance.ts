import type { StructureState } from '../../core/types';
import {
  HALIDE_ANIONS,
  getDefaultPerovskiteSite,
  resolveShannonRadiusForElement,
} from './shannonRadii';
import type {
  FormulaStep,
  PerovskiteSiteRole,
  PerovskiteToleranceReport,
  ResolvedShannonRadius,
  StructureAnalysisOptions,
} from './types';

function countElementsOrdered(structure: StructureState): readonly (readonly [string, number])[] {
  const counts = new Map<string, number>();
  for (const atom of structure.atoms) {
    counts.set(atom.element, (counts.get(atom.element) ?? 0) + 1);
  }
  return Array.from(counts.entries());
}

function splitHostAndDopant(
  entries: readonly (readonly [string, number])[],
): { readonly host: readonly string[]; readonly dopant: readonly string[] } {
  if (entries.length === 0) {
    return { host: [], dopant: [] };
  }
  if (entries.length === 1) {
    return { host: [entries[0]![0]], dopant: [] };
  }
  let maxCount = 0;
  for (const [, count] of entries) {
    if (count > maxCount) maxCount = count;
  }
  const host: string[] = [];
  const dopant: string[] = [];
  for (const [el, count] of entries) {
    if (count === maxCount) {
      host.push(el);
    } else {
      dopant.push(el);
    }
  }
  return { host, dopant };
}

function buildWeightedRadiusStep(
  site: 'A' | 'B' | 'X',
  members: readonly ResolvedShannonRadius[],
  totalCount: number,
  effectiveRadius: number,
): FormulaStep {
  const terms = members.map((m) => `${m.count} * ${(m.radius ?? 0).toFixed(4)}`);
  const substitution =
    members.length === 1
      ? `(${terms[0]}) / ${totalCount} = ${effectiveRadius.toFixed(4)} A`
      : `(${terms.join(' + ')}) / ${totalCount} = ${effectiveRadius.toFixed(4)} A`;
  return {
    key: `r_${site}_eff`,
    label: `r_${site},eff`,
    formula: `r_${site},eff = sum(n_i * r_i) / N_${site}`,
    substitution,
    value: `${effectiveRadius.toFixed(4)} A`,
  };
}

/**
 * Analyze ABX3 perovskite stoichiometry, effective Shannon ionic radii,
 * Goldschmidt tolerance factor t, and octahedral factor mu.
 *
 * Strictly uses Shannon ionic radii (never DFT bond-length ratios).
 */
export function analyzePerovskiteTolerance(
  structure: StructureState,
  options?: StructureAnalysisOptions,
): PerovskiteToleranceReport {
  const orderedCounts = countElementsOrdered(structure);
  const manualAssignments = options?.siteAssignments;

  const siteAssignments: Record<string, PerovskiteSiteRole> = {};
  let hasManualAssignment = false;

  const siteBuckets: Record<PerovskiteSiteRole, Array<readonly [string, number]>> = {
    A: [],
    B: [],
    X: [],
    none: [],
  };
  const siteCounts = { A: 0, B: 0, X: 0, none: 0 };

  for (const [element, count] of orderedCounts) {
    const manualRole = manualAssignments?.[element];
    const role: PerovskiteSiteRole = manualRole ?? getDefaultPerovskiteSite(element);
    if (manualRole !== undefined) {
      hasManualAssignment = true;
    }
    siteAssignments[element] = role;
    siteBuckets[role].push([element, count]);
    siteCounts[role] += count;
  }

  const isPerovskite =
    siteCounts.A > 0 &&
    siteCounts.B > 0 &&
    siteCounts.X > 0 &&
    siteCounts.none === 0 &&
    siteCounts.A === siteCounts.B &&
    siteCounts.X === 3 * siteCounts.B;

  const xSiteElements = siteBuckets.X.map(([el]) => el);
  const isHalidePerovskite =
    isPerovskite && xSiteElements.some((el) => HALIDE_ANIONS.has(el));

  const aSplit = splitHostAndDopant(siteBuckets.A);
  const bSplit = splitHostAndDopant(siteBuckets.B);
  const xSplit = splitHostAndDopant(siteBuckets.X);

  const resolvedRadii: ResolvedShannonRadius[] = [];
  const missingRadiusElements: string[] = [];

  for (const [element, count] of orderedCounts) {
    const site = siteAssignments[element]!;
    const siteTotal = siteCounts[site];
    const fraction = siteTotal > 0 ? count / siteTotal : 0;
    const resolved = resolveShannonRadiusForElement(
      element,
      xSiteElements,
      options?.shannonPresetOverrides,
      options?.shannonRadiusOverrides,
    );
    if (site !== 'none' && resolved.radius === null) {
      missingRadiusElements.push(element);
    }
    resolvedRadii.push({
      element,
      site,
      count,
      fraction,
      radius: resolved.radius,
      presetId: resolved.presetId,
      oxidationState: resolved.oxidationState,
      source: resolved.source,
      availablePresets: resolved.availablePresets,
    });
  }

  const computeEffectiveRadius = (
    site: 'A' | 'B' | 'X',
  ): { readonly value: number | null; readonly members: readonly ResolvedShannonRadius[] } => {
    const members = resolvedRadii.filter((item) => item.site === site);
    if (members.length === 0 || siteCounts[site] === 0) {
      return { value: null, members };
    }
    let weightedSum = 0;
    for (const member of members) {
      if (member.radius === null) {
        return { value: null, members };
      }
      weightedSum += member.count * member.radius;
    }
    return { value: weightedSum / siteCounts[site], members };
  };

  const aEff = computeEffectiveRadius('A');
  const bEff = computeEffectiveRadius('B');
  const xEff = computeEffectiveRadius('X');

  const canComputeFactors =
    isPerovskite && aEff.value !== null && bEff.value !== null && xEff.value !== null;

  const rAEff = aEff.value;
  const rBEff = bEff.value;
  const rXEff = xEff.value;

  const toleranceFactor =
    canComputeFactors && rAEff !== null && rBEff !== null && rXEff !== null && rBEff + rXEff > 0
      ? (rAEff + rXEff) / (Math.SQRT2 * (rBEff + rXEff))
      : null;

  const octahedralFactor =
    canComputeFactors && rBEff !== null && rXEff !== null && rXEff > 0
      ? rBEff / rXEff
      : null;

  const formulaSteps: FormulaStep[] = [];
  if (rAEff !== null) {
    formulaSteps.push(buildWeightedRadiusStep('A', aEff.members, siteCounts.A, rAEff));
  }
  if (rBEff !== null) {
    formulaSteps.push(buildWeightedRadiusStep('B', bEff.members, siteCounts.B, rBEff));
  }
  if (rXEff !== null) {
    formulaSteps.push(buildWeightedRadiusStep('X', xEff.members, siteCounts.X, rXEff));
  }
  if (
    toleranceFactor !== null &&
    rAEff !== null &&
    rBEff !== null &&
    rXEff !== null
  ) {
    formulaSteps.push({
      key: 'tolerance_factor',
      label: 't',
      formula: 't = (r_A,eff + r_X,eff) / (sqrt(2) * (r_B,eff + r_X,eff))',
      substitution: `(${rAEff.toFixed(4)} + ${rXEff.toFixed(4)}) / (1.414214 * (${rBEff.toFixed(4)} + ${rXEff.toFixed(4)})) = ${toleranceFactor.toFixed(4)}`,
      value: toleranceFactor.toFixed(4),
    });
  }
  if (octahedralFactor !== null && rBEff !== null && rXEff !== null) {
    formulaSteps.push({
      key: 'octahedral_factor',
      label: 'mu',
      formula: 'mu = r_B,eff / r_X,eff',
      substitution: `${rBEff.toFixed(4)} / ${rXEff.toFixed(4)} = ${octahedralFactor.toFixed(4)}`,
      value: octahedralFactor.toFixed(4),
    });
  }

  return {
    isPerovskite,
    isHalidePerovskite,
    detectionSource: hasManualAssignment ? 'manual' : 'auto',
    siteCounts,
    siteAssignments,
    hostElements: {
      A: aSplit.host,
      B: bSplit.host,
      X: xSplit.host,
    },
    dopantElements: {
      A: aSplit.dopant,
      B: bSplit.dopant,
      X: xSplit.dopant,
    },
    resolvedRadii,
    rAEff,
    rBEff,
    rXEff,
    toleranceFactor,
    octahedralFactor,
    missingRadiusElements,
    formulaSteps,
  };
}
