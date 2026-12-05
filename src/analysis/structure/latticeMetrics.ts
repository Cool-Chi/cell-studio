import { cellVolume, latticeParameters } from '../../core/math';
import type { StructureState } from '../../core/types';
import type {
  FormulaStep,
  LatticeMetrics,
  LatticeReferenceComparison,
  PerovskiteToleranceReport,
  StructureAnalysisOptions,
} from './types';

function gcdPair(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

function gcdList(values: readonly number[]): number {
  const positives = values.filter((v) => Number.isInteger(v) && v > 0);
  if (positives.length === 0) return 1;
  let result = positives[0]!;
  for (let i = 1; i < positives.length; i++) {
    result = gcdPair(result, positives[i]!);
  }
  return Math.max(1, result);
}

/**
 * Compute cell constants (a, b, c, alpha, beta, gamma, volume), smart formula units Z,
 * and pseudocubic lattice constant a_pc = (V / Z)^(1/3).
 *
 * Smart Z rule:
 * 1. Manual positive integer override if provided.
 * 2. Z = N_B for detected ABX3 perovskites (avoids doped-supercell GCD = 1 trap).
 * 3. GCD of all element counts for general crystals.
 */
export function computeLatticeMetrics(
  structure: StructureState,
  perovskite: PerovskiteToleranceReport,
  options?: StructureAnalysisOptions,
): LatticeMetrics {
  const params = latticeParameters(structure.lattice);
  const volume = Math.abs(cellVolume(structure.lattice));

  const elementCounts: Record<string, number> = {};
  for (const atom of structure.atoms) {
    elementCounts[atom.element] = (elementCounts[atom.element] ?? 0) + 1;
  }

  let formulaUnitsZ: number;
  let zSource: 'abx3-nb' | 'gcd' | 'manual';

  if (
    options?.formulaUnitsZ !== undefined &&
    Number.isInteger(options.formulaUnitsZ) &&
    options.formulaUnitsZ > 0
  ) {
    formulaUnitsZ = options.formulaUnitsZ;
    zSource = 'manual';
  } else if (perovskite.isPerovskite && perovskite.siteCounts.B > 0) {
    formulaUnitsZ = perovskite.siteCounts.B;
    zSource = 'abx3-nb';
  } else {
    formulaUnitsZ = gcdList(Object.values(elementCounts));
    zSource = 'gcd';
  }

  const pseudocubicA = volume > 0 ? Math.cbrt(volume / formulaUnitsZ) : 0;

  const zFormulaDesc =
    zSource === 'manual'
      ? 'Z = manual override'
      : zSource === 'abx3-nb'
        ? 'Z = N_B (ABX3 stoichiometry)'
        : 'Z = gcd(element counts)';

  const formulaSteps: FormulaStep[] = [
    {
      key: 'formula_units_z',
      label: 'Z',
      formula: zFormulaDesc,
      substitution: `Z = ${formulaUnitsZ}`,
      value: `${formulaUnitsZ}`,
    },
    {
      key: 'pseudocubic_a',
      label: 'a_pc',
      formula: 'a_pc = (V / Z)^(1/3)',
      substitution: `(${volume.toFixed(4)} / ${formulaUnitsZ})^(1/3) = ${pseudocubicA.toFixed(4)} A`,
      value: `${pseudocubicA.toFixed(4)} A`,
    },
  ];

  return {
    a: params.a,
    b: params.b,
    c: params.c,
    alpha: params.alpha,
    beta: params.beta,
    gamma: params.gamma,
    volume,
    atomCount: structure.atoms.length,
    elementCounts,
    formulaUnitsZ,
    zSource,
    pseudocubicA,
    formulaSteps,
  };
}

function relativePercent(delta: number, baseline: number): number {
  if (!Number.isFinite(baseline) || Math.abs(baseline) <= 1e-12) {
    return 0;
  }
  return (delta / baseline) * 100;
}

function formatSigned(value: number, decimals: number): string {
  const fixed = value.toFixed(decimals);
  return value >= 0 ? `+${fixed}` : fixed;
}

/**
 * Compare current lattice metrics against a reference structure's lattice metrics.
 */
export function compareLatticeToReference(
  current: LatticeMetrics,
  reference: LatticeMetrics,
  referenceName = 'Reference',
): LatticeReferenceComparison {
  const deltaVolume = current.volume - reference.volume;
  const relativeVolumeChangePct = relativePercent(deltaVolume, reference.volume);

  const deltaA = current.a - reference.a;
  const deltaB = current.b - reference.b;
  const deltaC = current.c - reference.c;
  const relativeDeltaAPct = relativePercent(deltaA, reference.a);
  const relativeDeltaBPct = relativePercent(deltaB, reference.b);
  const relativeDeltaCPct = relativePercent(deltaC, reference.c);

  const deltaPseudocubicA = current.pseudocubicA - reference.pseudocubicA;
  const relativeDeltaPseudocubicAPct = relativePercent(deltaPseudocubicA, reference.pseudocubicA);

  const formulaSteps: FormulaStep[] = [
    {
      key: 'delta_volume',
      label: 'dV / V0',
      formula: 'dV / V0 = ((V_cur - V_ref) / V_ref) * 100%',
      substitution: `((${current.volume.toFixed(4)} - ${reference.volume.toFixed(4)}) / ${reference.volume.toFixed(4)}) * 100% = ${formatSigned(relativeVolumeChangePct, 2)}%`,
      value: `${formatSigned(relativeVolumeChangePct, 2)}%`,
    },
    {
      key: 'delta_axes',
      label: 'da, db, dc',
      formula: 'da = a_cur - a_ref, db = b_cur - b_ref, dc = c_cur - c_ref',
      substitution: `da=${formatSigned(deltaA, 4)} A (${formatSigned(relativeDeltaAPct, 2)}%), db=${formatSigned(deltaB, 4)} A (${formatSigned(relativeDeltaBPct, 2)}%), dc=${formatSigned(deltaC, 4)} A (${formatSigned(relativeDeltaCPct, 2)}%)`,
      value: `${formatSigned(deltaA, 4)} / ${formatSigned(deltaB, 4)} / ${formatSigned(deltaC, 4)} A`,
    },
    {
      key: 'delta_apc',
      label: 'da_pc',
      formula: 'da_pc = a_pc,cur - a_pc,ref',
      substitution: `${current.pseudocubicA.toFixed(4)} - ${reference.pseudocubicA.toFixed(4)} = ${formatSigned(deltaPseudocubicA, 4)} A (${formatSigned(relativeDeltaPseudocubicAPct, 2)}%)`,
      value: `${formatSigned(deltaPseudocubicA, 4)} A`,
    },
  ];

  return {
    referenceName,
    referenceVolume: reference.volume,
    referenceA: reference.a,
    referenceB: reference.b,
    referenceC: reference.c,
    referencePseudocubicA: reference.pseudocubicA,
    deltaVolume,
    relativeVolumeChangePct,
    deltaA,
    deltaB,
    deltaC,
    relativeDeltaAPct,
    relativeDeltaBPct,
    relativeDeltaCPct,
    deltaPseudocubicA,
    relativeDeltaPseudocubicAPct,
    formulaSteps,
  };
}
