import type { Vec3 } from '../../core/types';

export type AnalysisLocale = 'en' | 'zh-TW';

export type PerovskiteSiteRole = 'A' | 'B' | 'X' | 'none';

export type CutoffMode = 'halide-fixed' | 'adaptive' | 'covalent';

export type PairCategory = 'bond' | 'cation-distance' | 'general';

export type PairRoleGroup = 'host' | 'dopant' | 'site-average' | 'general';

export type SitePairType = 'B-X' | 'A-X' | 'A-B' | 'B-B' | 'A-A';

export type TiltAxis = 'a' | 'b' | 'c';

export interface FormulaStep {
  readonly key: string;
  readonly label: string;
  readonly formula: string;
  readonly substitution: string;
  readonly value: string;
}

export interface ShannonRadiusPreset {
  readonly id: string;
  readonly label: string;
  readonly oxidationState: string;
  readonly spinState?: 'HS' | 'LS';
  readonly cn: number;
  readonly radius: number;
  readonly note?: string;
}

export interface ResolvedShannonRadius {
  readonly element: string;
  readonly site: PerovskiteSiteRole;
  readonly count: number;
  readonly fraction: number;
  readonly radius: number | null;
  readonly presetId: string | null;
  readonly oxidationState: string | null;
  readonly source: 'default' | 'auto-anion' | 'preset' | 'override' | 'missing';
  readonly availablePresets: readonly ShannonRadiusPreset[];
}

export interface StructureAnalysisOptions {
  readonly structureName?: string;
  readonly referenceName?: string;
  /** Manual positive integer formula units Z override. */
  readonly formulaUnitsZ?: number;
  /** Cutoff strategy; omit for automatic selection per structure type. */
  readonly cutoffMode?: CutoffMode;
  /** Manual per-pair cutoff overrides in angstrom (keys like "Pb-Br" or "B-X"). */
  readonly pairCutoffOverrides?: Readonly<Record<string, number>>;
  /** Covalent radius multiplier for 'covalent' mode (default 1.20, range 1.00-1.50). */
  readonly covalentScale?: number;
  /** Manual element -> perovskite site assignment overrides. */
  readonly siteAssignments?: Readonly<Record<string, PerovskiteSiteRole>>;
  /** Manual element -> Shannon preset ID overrides (e.g. "Sn2+_travis", "Mn2+_LS"). */
  readonly shannonPresetOverrides?: Readonly<Record<string, string>>;
  /** Manual element -> custom Shannon ionic radius overrides in angstrom. */
  readonly shannonRadiusOverrides?: Readonly<Record<string, number>>;
  /** Optional center elements for octahedral distortion analysis in non-ABX3 crystals. */
  readonly octahedralCenterElements?: readonly string[];
}

export interface PeriodicNeighbor {
  readonly atomIndex: number;
  readonly atomId: string;
  readonly element: string;
  readonly distance: number;
  readonly deltaCart: Vec3;
  readonly imageShift: readonly [number, number, number];
}

export interface LatticeMetrics {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly alpha: number;
  readonly beta: number;
  readonly gamma: number;
  readonly volume: number;
  readonly atomCount: number;
  readonly elementCounts: Readonly<Record<string, number>>;
  readonly formulaUnitsZ: number;
  readonly zSource: 'abx3-nb' | 'gcd' | 'manual';
  readonly pseudocubicA: number;
  readonly formulaSteps: readonly FormulaStep[];
}

export interface LatticeReferenceComparison {
  readonly referenceName: string;
  readonly referenceVolume: number;
  readonly referenceA: number;
  readonly referenceB: number;
  readonly referenceC: number;
  readonly referencePseudocubicA: number;
  readonly deltaVolume: number;
  readonly relativeVolumeChangePct: number;
  readonly deltaA: number;
  readonly deltaB: number;
  readonly deltaC: number;
  readonly relativeDeltaAPct: number;
  readonly relativeDeltaBPct: number;
  readonly relativeDeltaCPct: number;
  readonly deltaPseudocubicA: number;
  readonly relativeDeltaPseudocubicAPct: number;
  readonly formulaSteps: readonly FormulaStep[];
}

export interface PerovskiteToleranceReport {
  readonly isPerovskite: boolean;
  readonly isHalidePerovskite: boolean;
  readonly detectionSource: 'auto' | 'manual';
  readonly siteCounts: {
    readonly A: number;
    readonly B: number;
    readonly X: number;
    readonly none: number;
  };
  readonly siteAssignments: Readonly<Record<string, PerovskiteSiteRole>>;
  readonly hostElements: {
    readonly A: readonly string[];
    readonly B: readonly string[];
    readonly X: readonly string[];
  };
  readonly dopantElements: {
    readonly A: readonly string[];
    readonly B: readonly string[];
    readonly X: readonly string[];
  };
  readonly resolvedRadii: readonly ResolvedShannonRadius[];
  readonly rAEff: number | null;
  readonly rBEff: number | null;
  readonly rXEff: number | null;
  readonly toleranceFactor: number | null;
  readonly octahedralFactor: number | null;
  readonly missingRadiusElements: readonly string[];
  readonly formulaSteps: readonly FormulaStep[];
}

export interface PairBondStats {
  readonly pairKey: string;
  readonly elementA: string;
  readonly elementB: string;
  readonly category: PairCategory;
  readonly roleGroup: PairRoleGroup;
  readonly sitePairType: SitePairType | null;
  readonly cutoffUsed: number;
  readonly cutoffOverridden: boolean;
  readonly pairCount: number;
  readonly mean: number | null;
  readonly min: number | null;
  readonly max: number | null;
  readonly stdDev: number | null;
  readonly avgCN: number;
  readonly expectedCN: number | null;
  readonly cnAnomaly: boolean;
}

export interface BondAnalysisReport {
  readonly effectiveCutoffMode: CutoffMode;
  readonly requestedCutoffMode: CutoffMode | null;
  readonly covalentScale: number;
  readonly pairCutoffs: Readonly<Record<string, number>>;
  readonly sitePairCutoffs: Readonly<Partial<Record<SitePairType, number>>>;
  readonly pairs: readonly PairBondStats[];
  readonly siteAverages: readonly PairBondStats[];
  readonly hasCnAnomaly: boolean;
  readonly formulaSteps: readonly FormulaStep[];
}

export interface OctahedronMetric {
  readonly centerAtomIndex: number;
  readonly centerAtomId: string;
  readonly centerElement: string;
  readonly isDopantCenter: boolean;
  readonly cn: number;
  readonly valid: boolean;
  /** Unique ligand AtomSite IDs (ordered by bond length ascending). */
  readonly ligandAtomIds: readonly string[];
  /** Center + unique ligand AtomSite IDs for 3D selection highlighting. */
  readonly highlightAtomIds: readonly string[];
  readonly bondLengths: readonly number[];
  readonly meanBondLength: number | null;
  readonly distortionIndexD: number | null;
  readonly bondAngleVarianceSigma2: number | null;
  readonly cisAnglesDeg: readonly number[];
  readonly transAnglesDeg: readonly number[];
}

export interface OctahedralGroupSummary {
  readonly label: string;
  readonly count: number;
  readonly validCount: number;
  readonly meanBondLength: number | null;
  readonly meanD: number | null;
  readonly minD: number | null;
  readonly maxD: number | null;
  readonly meanSigma2: number | null;
  readonly minSigma2: number | null;
  readonly maxSigma2: number | null;
}

export interface OctahedralBridgeMetric {
  readonly bridgeAtomIds: readonly [string, string, string];
  readonly b1AtomId: string;
  readonly xAtomId: string;
  readonly b2AtomId: string;
  readonly b1Element: string;
  readonly xElement: string;
  readonly b2Element: string;
  readonly bridgeAngleDeg: number;
  readonly tiltAngleDeg: number;
  readonly axis: TiltAxis;
  readonly involvesDopant: boolean;
}

export interface TiltGroupSummary {
  readonly count: number;
  readonly meanAngleDeg: number | null;
  readonly meanTiltDeg: number | null;
  readonly minTiltDeg: number | null;
  readonly maxTiltDeg: number | null;
}

export interface OctahedralAnalysisReport {
  readonly cutoffUsed: number | null;
  readonly octahedra: readonly OctahedronMetric[];
  readonly overall: OctahedralGroupSummary;
  readonly hostSummary: OctahedralGroupSummary | null;
  readonly dopantSummary: OctahedralGroupSummary | null;
  readonly byElement: Readonly<Record<string, OctahedralGroupSummary>>;
  readonly bridges: readonly OctahedralBridgeMetric[];
  readonly tiltOverall: TiltGroupSummary;
  readonly tiltByAxis: {
    readonly a: TiltGroupSummary;
    readonly b: TiltGroupSummary;
    readonly c: TiltGroupSummary;
  };
  readonly tiltDopantAdjacent: TiltGroupSummary | null;
  readonly tiltRemoteHost: TiltGroupSummary | null;
  readonly formulaSteps: readonly FormulaStep[];
}

export interface StructureAnalysisReport {
  readonly structureName: string;
  readonly lattice: LatticeMetrics;
  readonly referenceComparison: LatticeReferenceComparison | null;
  readonly perovskite: PerovskiteToleranceReport;
  readonly bonds: BondAnalysisReport;
  readonly octahedral: OctahedralAnalysisReport;
}

export interface BatchAnalysisRow {
  readonly id: string;
  readonly label: string;
  readonly sourceTag?: string;
  readonly isReference: boolean;
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly volume: number;
  readonly relativeVolumeChangePct: number | null;
  readonly pseudocubicA: number;
  readonly toleranceFactor: number | null;
  readonly octahedralFactor: number | null;
  readonly meanBX: number | null;
  readonly meanAX: number | null;
  readonly meanTiltDeg: number | null;
  readonly meanD: number | null;
  readonly meanSigma2: number | null;
}
