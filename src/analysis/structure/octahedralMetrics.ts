import { dot3, norm3 } from '../../core/math';
import type { StructureState, Vec3 } from '../../core/types';
import { computeCovalentCutoff, HALIDE_FIXED_CUTOFFS } from './bondAnalysis';
import { computeShellLatticeInfo, findPeriodicNeighbors } from './neighborSearch';
import { HALIDE_ANIONS } from './shannonRadii';
import type {
  BondAnalysisReport,
  FormulaStep,
  OctahedralAnalysisReport,
  OctahedralBridgeMetric,
  OctahedralGroupSummary,
  OctahedronMetric,
  PeriodicNeighbor,
  PerovskiteToleranceReport,
  StructureAnalysisOptions,
  TiltAxis,
  TiltGroupSummary,
} from './types';

const RAD_TO_DEG = 180 / Math.PI;
const CUTOFF_TOL = 1e-9;

type Matching6 = readonly [
  readonly [number, number],
  readonly [number, number],
  readonly [number, number],
];

/**
 * All 15 perfect matchings partitioning 6 ligand indices {0..5} into 3 disjoint trans pairs.
 */
function buildAll15Matchings(): readonly Matching6[] {
  const result: Matching6[] = [];
  for (let a = 1; a <= 5; a++) {
    const rest: number[] = [];
    for (let i = 1; i <= 5; i++) {
      if (i !== a) rest.push(i);
    }
    const b = rest[0]!;
    for (let k = 1; k < rest.length; k++) {
      const c = rest[k]!;
      const tail = rest.filter((x) => x !== b && x !== c);
      result.push([
        [0, a],
        [b, c],
        [tail[0]!, tail[1]!],
      ]);
    }
  }
  return result;
}

const TRANS_MATCHINGS_6: readonly Matching6[] = buildAll15Matchings();

function angleDegBetween(u: Vec3, v: Vec3): number {
  const nu = norm3(u);
  const nv = norm3(v);
  if (nu <= 1e-12 || nv <= 1e-12) return 0;
  const cosTheta = Math.min(1, Math.max(-1, dot3(u, v) / (nu * nv)));
  return Math.acos(cosTheta) * RAD_TO_DEG;
}

function summarizeOctahedra(
  label: string,
  items: readonly OctahedronMetric[],
): OctahedralGroupSummary {
  const validItems = items.filter((item) => item.valid);
  if (validItems.length === 0) {
    return {
      label,
      count: items.length,
      validCount: 0,
      meanBondLength: null,
      meanD: null,
      minD: null,
      maxD: null,
      meanSigma2: null,
      minSigma2: null,
      maxSigma2: null,
    };
  }

  let sumLen = 0;
  let sumD = 0;
  let minD = Infinity;
  let maxD = -Infinity;
  let sumS2 = 0;
  let minS2 = Infinity;
  let maxS2 = -Infinity;

  for (const item of validItems) {
    const l = item.meanBondLength!;
    const d = item.distortionIndexD!;
    const s2 = item.bondAngleVarianceSigma2!;
    sumLen += l;
    sumD += d;
    if (d < minD) minD = d;
    if (d > maxD) maxD = d;
    sumS2 += s2;
    if (s2 < minS2) minS2 = s2;
    if (s2 > maxS2) maxS2 = s2;
  }

  const n = validItems.length;
  return {
    label,
    count: items.length,
    validCount: n,
    meanBondLength: sumLen / n,
    meanD: sumD / n,
    minD,
    maxD,
    meanSigma2: sumS2 / n,
    minSigma2: minS2,
    maxSigma2: maxS2,
  };
}

function summarizeTilts(bridges: readonly OctahedralBridgeMetric[]): TiltGroupSummary {
  if (bridges.length === 0) {
    return {
      count: 0,
      meanAngleDeg: null,
      meanTiltDeg: null,
      minTiltDeg: null,
      maxTiltDeg: null,
    };
  }

  let sumAngle = 0;
  let sumTilt = 0;
  let minTilt = Infinity;
  let maxTilt = -Infinity;

  for (const b of bridges) {
    sumAngle += b.bridgeAngleDeg;
    sumTilt += b.tiltAngleDeg;
    if (b.tiltAngleDeg < minTilt) minTilt = b.tiltAngleDeg;
    if (b.tiltAngleDeg > maxTilt) maxTilt = b.tiltAngleDeg;
  }

  const n = bridges.length;
  return {
    count: n,
    meanAngleDeg: sumAngle / n,
    meanTiltDeg: sumTilt / n,
    minTiltDeg: minTilt,
    maxTiltDeg: maxTilt,
  };
}

function resolvePairCutoff(
  elA: string,
  elB: string,
  bonds: BondAnalysisReport,
  fallbackSiteCutoff: number | null,
  overrides?: Readonly<Record<string, number>>,
): number {
  const direct = overrides?.[`${elA}-${elB}`];
  if (direct !== undefined && Number.isFinite(direct) && direct > 0) return direct;
  const reversed = overrides?.[`${elB}-${elA}`];
  if (reversed !== undefined && Number.isFinite(reversed) && reversed > 0) return reversed;
  const siteOverride = overrides?.['B-X'];
  if (siteOverride !== undefined && Number.isFinite(siteOverride) && siteOverride > 0) {
    return siteOverride;
  }
  const fromSite = bonds.sitePairCutoffs['B-X'];
  if (fromSite !== undefined && Number.isFinite(fromSite) && fromSite > 0) return fromSite;
  const fromPair = bonds.pairCutoffs[`${elA}-${elB}`] ?? bonds.pairCutoffs[`${elB}-${elA}`];
  if (fromPair !== undefined && Number.isFinite(fromPair) && fromPair > 0) return fromPair;
  if (fallbackSiteCutoff !== null && fallbackSiteCutoff > 0) return fallbackSiteCutoff;
  return computeCovalentCutoff(elA, elB, bonds.covalentScale);
}

function uniqueStrings(values: readonly string[]): readonly string[] {
  return Array.from(new Set(values));
}

function evaluateOctahedron(
  centerAtomIndex: number,
  centerAtomId: string,
  centerElement: string,
  isDopantCenter: boolean,
  ligands: readonly PeriodicNeighbor[],
): OctahedronMetric {
  const cn = ligands.length;
  const ligandAtomIds = uniqueStrings(ligands.map((nb) => nb.atomId));
  const highlightAtomIds = uniqueStrings([centerAtomId, ...ligandAtomIds]);
  const bondLengths = ligands.map((nb) => nb.distance);

  if (cn !== 6) {
    return {
      centerAtomIndex,
      centerAtomId,
      centerElement,
      isDopantCenter,
      cn,
      valid: false,
      ligandAtomIds,
      highlightAtomIds,
      bondLengths,
      meanBondLength:
        bondLengths.length > 0
          ? bondLengths.reduce((acc, v) => acc + v, 0) / bondLengths.length
          : null,
      distortionIndexD: null,
      bondAngleVarianceSigma2: null,
      cisAnglesDeg: [],
      transAnglesDeg: [],
    };
  }

  const meanBondLength = bondLengths.reduce((acc, v) => acc + v, 0) / 6;
  const distortionIndexD =
    meanBondLength > 1e-12
      ? bondLengths.reduce((acc, l) => acc + Math.abs(l - meanBondLength) / meanBondLength, 0) / 6
      : 0;

  // Build 6x6 symmetric inter-ligand angle matrix (degrees)
  const angleMatrix: number[][] = Array.from({ length: 6 }, () => new Array<number>(6).fill(0));
  for (let i = 0; i < 6; i++) {
    for (let j = i + 1; j < 6; j++) {
      const ang = angleDegBetween(ligands[i]!.deltaCart, ligands[j]!.deltaCart);
      angleMatrix[i]![j] = ang;
      angleMatrix[j]![i] = ang;
    }
  }

  // Deterministic optimal disjoint trans-pair selection over all 15 matchings
  let bestMatching: Matching6 = TRANS_MATCHINGS_6[0]!;
  let bestSum = -1;
  for (const matching of TRANS_MATCHINGS_6) {
    const sum =
      angleMatrix[matching[0][0]]![matching[0][1]]! +
      angleMatrix[matching[1][0]]![matching[1][1]]! +
      angleMatrix[matching[2][0]]![matching[2][1]]!;
    if (sum > bestSum) {
      bestSum = sum;
      bestMatching = matching;
    }
  }

  const transPairKeys = new Set<string>(
    bestMatching.map(([p, q]) => (p < q ? `${p}:${q}` : `${q}:${p}`)),
  );
  const transAnglesDeg: number[] = bestMatching
    .map(([p, q]) => angleMatrix[p]![q]!)
    .sort((a, b) => b - a);

  const cisAnglesDeg: number[] = [];
  for (let i = 0; i < 6; i++) {
    for (let j = i + 1; j < 6; j++) {
      if (!transPairKeys.has(`${i}:${j}`)) {
        cisAnglesDeg.push(angleMatrix[i]![j]!);
      }
    }
  }

  let varianceSum = 0;
  for (const alpha of cisAnglesDeg) {
    const diff = alpha - 90;
    varianceSum += diff * diff;
  }
  const bondAngleVarianceSigma2 = varianceSum / 11;

  return {
    centerAtomIndex,
    centerAtomId,
    centerElement,
    isDopantCenter,
    cn,
    valid: true,
    ligandAtomIds,
    highlightAtomIds,
    bondLengths,
    meanBondLength,
    distortionIndexD,
    bondAngleVarianceSigma2,
    cisAnglesDeg,
    transAnglesDeg,
  };
}

function classifyBridgeAxis(v: Vec3, latticeUnitAxes: readonly [Vec3, Vec3, Vec3]): TiltAxis {
  const pa = Math.abs(dot3(v, latticeUnitAxes[0]));
  const pb = Math.abs(dot3(v, latticeUnitAxes[1]));
  const pc = Math.abs(dot3(v, latticeUnitAxes[2]));
  if (pa >= pb && pa >= pc) return 'a';
  if (pb >= pa && pb >= pc) return 'b';
  return 'c';
}

function unitVec3(v: Vec3): Vec3 {
  const n = norm3(v);
  if (n <= 1e-12) return [0, 0, 0];
  return [v[0] / n, v[1] / n, v[2] / n];
}

/**
 * Compute octahedral distortion metrics (D, 12-cis sigma^2) and B-X-B' tilting angles (phi).
 */
export function analyzeOctahedra(
  structure: StructureState,
  perovskite: PerovskiteToleranceReport,
  bonds: BondAnalysisReport,
  options?: StructureAnalysisOptions,
): OctahedralAnalysisReport {
  const hasExplicitCenters =
    options?.octahedralCenterElements !== undefined && options.octahedralCenterElements.length > 0;
  const hasPerovskiteBX =
    perovskite.isPerovskite ||
    (perovskite.siteCounts.B > 0 &&
      perovskite.siteCounts.X > 0 &&
      perovskite.siteCounts.none === 0);

  const emptyTilt = summarizeTilts([]);

  if (!hasExplicitCenters && !hasPerovskiteBX) {
    return {
      cutoffUsed: null,
      octahedra: [],
      overall: summarizeOctahedra('All', []),
      hostSummary: null,
      dopantSummary: null,
      byElement: {},
      bridges: [],
      tiltOverall: emptyTilt,
      tiltByAxis: { a: emptyTilt, b: emptyTilt, c: emptyTilt },
      tiltDopantAdjacent: null,
      tiltRemoteHost: null,
      formulaSteps: [],
    };
  }

  const centerElementSet = new Set<string>(
    hasExplicitCenters
      ? options!.octahedralCenterElements!
      : Object.entries(perovskite.siteAssignments)
          .filter(([, role]) => role === 'B')
          .map(([el]) => el),
  );

  const restrictLigandsToX = !hasExplicitCenters && hasPerovskiteBX;
  const xElementSet = new Set<string>(
    Object.entries(perovskite.siteAssignments)
      .filter(([, role]) => role === 'X')
      .map(([el]) => el),
  );
  const hasHalideX = Array.from(xElementSet).some((el) => HALIDE_ANIONS.has(el));
  const fallbackBXCutoff =
    bonds.sitePairCutoffs['B-X'] ?? (hasPerovskiteBX && hasHalideX ? HALIDE_FIXED_CUTOFFS['B-X'] : null);

  const uniqueElements = Array.from(new Set(structure.atoms.map((a) => a.element)));
  let maxCutoff = 0;
  for (const cEl of centerElementSet) {
    for (const lEl of uniqueElements) {
      if (restrictLigandsToX && !xElementSet.has(lEl)) continue;
      if (!restrictLigandsToX && centerElementSet.has(lEl)) continue;
      const cut = resolvePairCutoff(cEl, lEl, bonds, fallbackBXCutoff, options?.pairCutoffOverrides);
      if (cut > maxCutoff) maxCutoff = cut;
    }
  }

  const latticeInfo = computeShellLatticeInfo(structure.lattice);
  const dopantBSet = new Set(perovskite.dopantElements.B);
  const dopantXSet = new Set(perovskite.dopantElements.X);

  const octahedra: OctahedronMetric[] = [];
  let representativeCutoff: number | null = fallbackBXCutoff;

  if (latticeInfo.valid && maxCutoff > 0) {
    for (let i = 0; i < structure.atoms.length; i++) {
      const center = structure.atoms[i]!;
      if (!centerElementSet.has(center.element)) continue;

      const allNbs = findPeriodicNeighbors(structure, i, maxCutoff, latticeInfo);
      const ligands: PeriodicNeighbor[] = [];
      for (const nb of allNbs) {
        if (restrictLigandsToX) {
          if (!xElementSet.has(nb.element)) continue;
        } else if (centerElementSet.has(nb.element)) {
          continue;
        }
        const pairCut = resolvePairCutoff(
          center.element,
          nb.element,
          bonds,
          fallbackBXCutoff,
          options?.pairCutoffOverrides,
        );
        if (representativeCutoff === null) representativeCutoff = pairCut;
        if (nb.distance <= pairCut + CUTOFF_TOL) {
          ligands.push(nb);
        }
      }

      octahedra.push(
        evaluateOctahedron(
          i,
          center.id,
          center.element,
          dopantBSet.has(center.element),
          ligands,
        ),
      );
    }
  }

  const overall = summarizeOctahedra('All', octahedra);
  const byElementMap = new Map<string, OctahedronMetric[]>();
  for (const oct of octahedra) {
    const list = byElementMap.get(oct.centerElement);
    if (list) {
      list.push(oct);
    } else {
      byElementMap.set(oct.centerElement, [oct]);
    }
  }
  const byElement: Record<string, OctahedralGroupSummary> = {};
  for (const [el, list] of byElementMap.entries()) {
    byElement[el] = summarizeOctahedra(el, list);
  }

  const hasBDopant = dopantBSet.size > 0;
  const hostSummary = hasBDopant
    ? summarizeOctahedra(
        'Host',
        octahedra.filter((o) => !o.isDopantCenter),
      )
    : null;
  const dopantSummary = hasBDopant
    ? summarizeOctahedra(
        'Dopant',
        octahedra.filter((o) => o.isDopantCenter),
      )
    : null;

  // B-X-B' bridging tilt angles (ABX3 or B/X perovskite frameworks)
  const bridges: OctahedralBridgeMetric[] = [];
  if (hasPerovskiteBX && latticeInfo.valid && maxCutoff > 0) {
    const unitAxes: readonly [Vec3, Vec3, Vec3] = [
      unitVec3(structure.lattice[0]),
      unitVec3(structure.lattice[1]),
      unitVec3(structure.lattice[2]),
    ];

    for (let xIdx = 0; xIdx < structure.atoms.length; xIdx++) {
      const xAtom = structure.atoms[xIdx]!;
      if (!xElementSet.has(xAtom.element)) continue;

      const allNbs = findPeriodicNeighbors(structure, xIdx, maxCutoff, latticeInfo);
      const bNeighbors: PeriodicNeighbor[] = [];
      for (const nb of allNbs) {
        if (!centerElementSet.has(nb.element)) continue;
        const pairCut = resolvePairCutoff(
          nb.element,
          xAtom.element,
          bonds,
          fallbackBXCutoff,
          options?.pairCutoffOverrides,
        );
        if (nb.distance <= pairCut + CUTOFF_TOL) {
          bNeighbors.push(nb);
        }
      }

      if (bNeighbors.length < 2) continue;
      // Pick the 2 nearest B neighbors (exact for corner-sharing perovskites)
      const b1 = bNeighbors[0]!;
      const b2 = bNeighbors[1]!;

      const bridgeAngleDeg = angleDegBetween(b1.deltaCart, b2.deltaCart);
      const tiltAngleDeg = (180 - bridgeAngleDeg) / 2;
      const connectingVec: Vec3 = [
        b2.deltaCart[0] - b1.deltaCart[0],
        b2.deltaCart[1] - b1.deltaCart[1],
        b2.deltaCart[2] - b1.deltaCart[2],
      ];
      const axis = classifyBridgeAxis(connectingVec, unitAxes);
      const involvesDopant =
        dopantBSet.has(b1.element) || dopantBSet.has(b2.element) || dopantXSet.has(xAtom.element);

      bridges.push({
        bridgeAtomIds: [b1.atomId, xAtom.id, b2.atomId],
        b1AtomId: b1.atomId,
        xAtomId: xAtom.id,
        b2AtomId: b2.atomId,
        b1Element: b1.element,
        xElement: xAtom.element,
        b2Element: b2.element,
        bridgeAngleDeg,
        tiltAngleDeg,
        axis,
        involvesDopant,
      });
    }
  }

  const tiltOverall = summarizeTilts(bridges);
  const tiltByAxis = {
    a: summarizeTilts(bridges.filter((b) => b.axis === 'a')),
    b: summarizeTilts(bridges.filter((b) => b.axis === 'b')),
    c: summarizeTilts(bridges.filter((b) => b.axis === 'c')),
  };

  const hasBXOrXDopant = dopantBSet.size > 0 || dopantXSet.size > 0;
  const tiltDopantAdjacent = hasBXOrXDopant
    ? summarizeTilts(bridges.filter((b) => b.involvesDopant))
    : null;
  const tiltRemoteHost = hasBXOrXDopant
    ? summarizeTilts(bridges.filter((b) => !b.involvesDopant))
    : null;

  const formulaSteps: FormulaStep[] = [];
  if (overall.validCount > 0 && overall.meanD !== null && overall.meanSigma2 !== null) {
    formulaSteps.push({
      key: 'distortion_index_d',
      label: 'D',
      formula: 'D = (1 / 6) * sum(|l_i - l_avg| / l_avg)',
      substitution: `mean over ${overall.validCount} valid octahedra = ${overall.meanD.toFixed(5)}`,
      value: overall.meanD.toFixed(5),
    });
    formulaSteps.push({
      key: 'bond_angle_variance',
      label: 'sigma^2',
      formula: 'sigma^2 = (1 / 11) * sum((alpha_i - 90 deg)^2) over 12 cis angles',
      substitution: `mean over ${overall.validCount} valid octahedra = ${overall.meanSigma2.toFixed(2)} deg^2`,
      value: `${overall.meanSigma2.toFixed(2)} deg^2`,
    });
  }
  if (tiltOverall.count > 0 && tiltOverall.meanTiltDeg !== null && tiltOverall.meanAngleDeg !== null) {
    formulaSteps.push({
      key: 'octahedral_tilt_phi',
      label: 'phi',
      formula: "phi = (180 deg - theta_B-X-B') / 2",
      substitution: `(180.00 - ${tiltOverall.meanAngleDeg.toFixed(2)}) / 2 = ${tiltOverall.meanTiltDeg.toFixed(2)} deg (n=${tiltOverall.count})`,
      value: `${tiltOverall.meanTiltDeg.toFixed(2)} deg`,
    });
  }

  return {
    cutoffUsed: representativeCutoff,
    octahedra,
    overall,
    hostSummary,
    dopantSummary,
    byElement,
    bridges,
    tiltOverall,
    tiltByAxis,
    tiltDopantAdjacent,
    tiltRemoteHost,
    formulaSteps,
  };
}
