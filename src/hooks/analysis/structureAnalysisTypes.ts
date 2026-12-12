import type {
  BatchAnalysisRow,
  CutoffMode,
  PerovskiteSiteRole,
  StructureAnalysisReport,
} from '../../analysis';
import type { StructureState } from '../../core';
import type { ProjectIndex, ProjectTreeNode } from '../../project';
import type {
  LoadNodeStructureResult,
  MutableBox,
  StateSetter,
} from '../project/projectWorkspaceTypes';

export const ANALYSIS_REF_PROJECT_VALUE = '__project_ref__';
export const ANALYSIS_REF_SIBLING_POSCAR_VALUE = '__sibling_poscar__';

export type AnalysisReferenceMode =
  | 'auto'
  | 'none'
  | 'project-ref'
  | 'sibling-poscar'
  | 'tab';

export interface WorkspaceTabAnalysisSource {
  readonly id: string;
  readonly formula: string;
  readonly sourceLabel: string;
  readonly isActive: boolean;
  readonly structure: StructureState;
  readonly projectNodeId?: string;
  readonly projectFilePath?: string;
}

export interface ProjectReferenceCandidate {
  readonly nodeId: string;
  readonly filePath: string;
  readonly label: string;
}

export interface SiblingPoscarCandidate {
  readonly nodeId: string;
  readonly filePath: string;
  readonly fileName: string;
  readonly label: string;
}

export interface PerTabAnalysisSettings {
  readonly formulaUnitsZ?: number;
  readonly cutoffMode?: CutoffMode;
  readonly pairCutoffOverrides: Readonly<Record<string, number>>;
  readonly covalentScale?: number;
  readonly siteAssignments: Readonly<Record<string, PerovskiteSiteRole>>;
}

export interface SharedAnalysisSettings {
  readonly referenceTabId: string | null;
  readonly shannonPresetOverrides: Readonly<Record<string, string>>;
  readonly shannonRadiusOverrides: Readonly<Record<string, number>>;
}

export interface StructureAnalysisStoreState {
  readonly shared: SharedAnalysisSettings;
  readonly byTabId: Readonly<Record<string, PerTabAnalysisSettings>>;
}

export const EMPTY_PER_TAB_ANALYSIS_SETTINGS: PerTabAnalysisSettings = Object.freeze({
  pairCutoffOverrides: Object.freeze({}),
  siteAssignments: Object.freeze({}),
});

export interface ResolvedReferenceTab {
  readonly effectiveReferenceTabId: string | null;
  readonly referenceTab: WorkspaceTabAnalysisSource | null;
  readonly isSelfReference: boolean;
}

export interface ExternalReferenceRequest {
  readonly key: string;
  readonly nodeId: string;
  readonly filePath: string;
  readonly label: string;
}

export interface ResolvedReferenceStructure {
  readonly structure: StructureState;
  readonly label: string;
}

export interface ResolvedAnalysisReference {
  readonly selectValue: string;
  readonly kind: 'none' | 'project-ref' | 'sibling-poscar' | 'tab';
  readonly isSelfReference: boolean;
  readonly selfReferenceKind: 'project' | 'tab' | null;
  readonly inlineReference: ResolvedReferenceStructure | null;
  readonly externalRequest: ExternalReferenceRequest | null;
}

export interface ProjectBatchNodeList {
  readonly nodes: readonly ProjectTreeNode[];
  readonly autoIncludedReferenceNodeId: string | null;
}

export interface BatchBenchmarkComputation {
  readonly referenceTabId: string | null;
  readonly referenceLabel: string | null;
  readonly rows: readonly BatchAnalysisRow[];
}

export interface CachedExternalReference {
  readonly projectId: string;
  readonly key: string;
  readonly structure: StructureState;
  readonly label: string;
}

export interface UseStructureAnalysisParams {
  readonly activeTabId: string;
  readonly analysisTabs: readonly WorkspaceTabAnalysisSource[];
  readonly structure: StructureState;
  readonly sourceLabel: string;
  readonly formula: string;
  readonly isAnalysisTabActive?: boolean;
  readonly projectIndex?: ProjectIndex | null;
  readonly projectReferenceNodeId?: string | null;
  readonly loadProjectNodeStructure?: (
    nodeId: string,
    overrideFilePath?: string,
  ) => Promise<LoadNodeStructureResult>;
}

export interface UseStructureAnalysisReturn {
  readonly report: StructureAnalysisReport | null;
  readonly referenceTabId: string | null;
  readonly referenceSelectValue: string;
  readonly isSelfReference: boolean;
  readonly selfReferenceKind: 'project' | 'tab' | null;
  readonly projectReferenceOption: ProjectReferenceCandidate | null;
  readonly siblingPoscarOption: SiblingPoscarCandidate | null;
  readonly isLoadingReference: boolean;
  readonly referenceLoadError: string | null;
  readonly sharedSettings: SharedAnalysisSettings;
  readonly activeTabSettings: PerTabAnalysisSettings;
  readonly perTabSettingsByTabId: Readonly<Record<string, PerTabAnalysisSettings>>;
  readonly setReferenceTabId: (tabId: string | null) => void;
  readonly setReferenceSelectValue: (value: string) => void;
  readonly setFormulaUnitsZ: (z: number | undefined) => void;
  readonly setCutoffMode: (mode: CutoffMode | undefined) => void;
  readonly setPairCutoffOverride: (pairKey: string, value: number | undefined) => void;
  readonly clearPairCutoffOverrides: () => void;
  readonly setCovalentScale: (scale: number | undefined) => void;
  readonly setSiteAssignment: (element: string, role: PerovskiteSiteRole | undefined) => void;
  readonly clearSiteAssignments: () => void;
  readonly setShannonPresetOverride: (element: string, presetId: string | undefined) => void;
  readonly setShannonRadiusOverride: (element: string, radius: number | undefined) => void;
  readonly clearShannonOverrides: () => void;
  readonly resetActiveTabSettings: () => void;
}

export interface StructureAnalysisRuntimeContext {
  readonly refs: {
    readonly activeTabIdRef: MutableBox<string>;
  };
  readonly setters: {
    readonly setStore: StateSetter<StructureAnalysisStoreState>;
    readonly setReferenceMode: StateSetter<AnalysisReferenceMode>;
    readonly setReferenceLoadError: StateSetter<string | null>;
  };
}

export interface StructureAnalysisActionsController {
  readonly setReferenceTabId: UseStructureAnalysisReturn['setReferenceTabId'];
  readonly setReferenceSelectValue: UseStructureAnalysisReturn['setReferenceSelectValue'];
  readonly setFormulaUnitsZ: UseStructureAnalysisReturn['setFormulaUnitsZ'];
  readonly setCutoffMode: UseStructureAnalysisReturn['setCutoffMode'];
  readonly setPairCutoffOverride: UseStructureAnalysisReturn['setPairCutoffOverride'];
  readonly clearPairCutoffOverrides: UseStructureAnalysisReturn['clearPairCutoffOverrides'];
  readonly setCovalentScale: UseStructureAnalysisReturn['setCovalentScale'];
  readonly setSiteAssignment: UseStructureAnalysisReturn['setSiteAssignment'];
  readonly clearSiteAssignments: UseStructureAnalysisReturn['clearSiteAssignments'];
  readonly setShannonPresetOverride: UseStructureAnalysisReturn['setShannonPresetOverride'];
  readonly setShannonRadiusOverride: UseStructureAnalysisReturn['setShannonRadiusOverride'];
  readonly clearShannonOverrides: UseStructureAnalysisReturn['clearShannonOverrides'];
  readonly resetActiveTabSettings: UseStructureAnalysisReturn['resetActiveTabSettings'];
}
