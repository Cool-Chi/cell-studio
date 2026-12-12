import {
  findProjectNodeById,
  isContcarName,
  isPoscarName,
  isPotentiallyNonEmptyFile,
  type ProjectIndex,
} from '../../project';
import type { LoadNodeStructureResult } from '../project/projectWorkspaceTypes';
import {
  ANALYSIS_REF_PROJECT_VALUE,
  ANALYSIS_REF_SIBLING_POSCAR_VALUE,
  type AnalysisReferenceMode,
  type CachedExternalReference,
  type ProjectReferenceCandidate,
  type ResolvedAnalysisReference,
  type ResolvedReferenceStructure,
  type ResolvedReferenceTab,
  type SiblingPoscarCandidate,
  type WorkspaceTabAnalysisSource,
} from './structureAnalysisTypes';

/**
 * Resolve the effective comparison reference tab for the active tab.
 * When referenceTabId === activeTabId, preserves referenceTabId while returning
 * referenceTab = null and isSelfReference = true so switching back to doped tabs
 * retains the user's chosen reference.
 */
export function resolveReferenceTabSource(
  tabs: readonly WorkspaceTabAnalysisSource[],
  activeTabId: string,
  referenceTabId: string | null,
): ResolvedReferenceTab {
  if (referenceTabId === null) {
    return {
      effectiveReferenceTabId: null,
      referenceTab: null,
      isSelfReference: false,
    };
  }
  const matched = tabs.find((tab) => tab.id === referenceTabId) ?? null;
  if (!matched) {
    return {
      effectiveReferenceTabId: null,
      referenceTab: null,
      isSelfReference: false,
    };
  }
  if (matched.id === activeTabId) {
    return {
      effectiveReferenceTabId: matched.id,
      referenceTab: null,
      isSelfReference: true,
    };
  }
  return {
    effectiveReferenceTabId: matched.id,
    referenceTab: matched,
    isSelfReference: false,
  };
}

/**
 * Pure helper: resolve the pinned Project Reference node into a concrete
 * structure file descriptor when its primary structure path exists.
 */
export function findProjectReferenceCandidate(
  projectIndex: ProjectIndex | null,
  projectReferenceNodeId: string | null,
): ProjectReferenceCandidate | null {
  if (!projectIndex || !projectReferenceNodeId) return null;
  const node = findProjectNodeById(projectIndex.rootNodes, projectReferenceNodeId);
  const primaryPath = node?.calculation?.primaryStructurePath ?? null;
  if (!node || !primaryPath) return null;
  return {
    nodeId: node.id,
    filePath: primaryPath,
    label: node.relativePath,
  };
}

/**
 * Pure helper: when the active workspace tab is viewing a calculation node's
 * CONTCAR and a non-empty POSCAR exists in the same calculation folder, returns
 * that sibling POSCAR for one-click pre-/post-relaxation comparison.
 */
export function findSiblingPoscarCandidate(
  projectIndex: ProjectIndex | null,
  activeProjectNodeId: string | null,
  activeProjectFilePath: string | null,
): SiblingPoscarCandidate | null {
  if (!projectIndex || !activeProjectNodeId || !activeProjectFilePath) return null;
  if (!isContcarName(activeProjectFilePath)) return null;

  const node = findProjectNodeById(projectIndex.rootNodes, activeProjectNodeId);
  const structureFiles = node?.calculation?.structureFiles;
  if (!node || !structureFiles || structureFiles.length < 2) return null;

  const candidates = structureFiles.filter(
    (entry) =>
      entry.relativePath !== activeProjectFilePath &&
      isPotentiallyNonEmptyFile(entry) &&
      isPoscarName(entry.name),
  );
  if (candidates.length === 0) return null;

  // Prefer canonical "POSCAR" over suffixed variants like "POSCAR_init"
  const exactPoscar = candidates.find((entry) => /^poscar$/i.test(entry.name.trim()));
  const chosen = exactPoscar ?? candidates[0]!;
  return {
    nodeId: node.id,
    filePath: chosen.relativePath,
    fileName: chosen.name,
    label: chosen.relativePath,
  };
}

/**
 * Pure reference resolver uniting pinned Project Reference, same-folder POSCAR,
 * and open workspace tabs according to M9.7 Phase 4 precedence rules.
 */
export function resolveEffectiveAnalysisReference(params: {
  readonly mode: AnalysisReferenceMode;
  readonly referenceTabId: string | null;
  readonly analysisTabs: readonly WorkspaceTabAnalysisSource[];
  readonly activeTabId: string;
  readonly activeProjectNodeId: string | null;
  readonly activeProjectFilePath: string | null;
  readonly projectRefCandidate: ProjectReferenceCandidate | null;
  readonly siblingPoscarCandidate: SiblingPoscarCandidate | null;
}): ResolvedAnalysisReference {
  const {
    mode,
    referenceTabId,
    analysisTabs,
    activeTabId,
    activeProjectNodeId,
    activeProjectFilePath,
    projectRefCandidate,
    siblingPoscarCandidate,
  } = params;

  if (mode === 'none') {
    return {
      selectValue: '',
      kind: 'none',
      isSelfReference: false,
      selfReferenceKind: null,
      inlineReference: null,
      externalRequest: null,
    };
  }

  if (mode === 'sibling-poscar' && siblingPoscarCandidate) {
    const openMatch = analysisTabs.find(
      (tab) =>
        tab.id !== activeTabId &&
        tab.projectNodeId === siblingPoscarCandidate.nodeId &&
        tab.projectFilePath === siblingPoscarCandidate.filePath,
    );
    if (openMatch) {
      return {
        selectValue: ANALYSIS_REF_SIBLING_POSCAR_VALUE,
        kind: 'sibling-poscar',
        isSelfReference: false,
        selfReferenceKind: null,
        inlineReference: {
          structure: openMatch.structure,
          label: siblingPoscarCandidate.label,
        },
        externalRequest: null,
      };
    }
    return {
      selectValue: ANALYSIS_REF_SIBLING_POSCAR_VALUE,
      kind: 'sibling-poscar',
      isSelfReference: false,
      selfReferenceKind: null,
      inlineReference: null,
      externalRequest: {
        key: `${siblingPoscarCandidate.nodeId}\0${siblingPoscarCandidate.filePath}`,
        nodeId: siblingPoscarCandidate.nodeId,
        filePath: siblingPoscarCandidate.filePath,
        label: siblingPoscarCandidate.label,
      },
    };
  }

  if (mode === 'tab') {
    const tabResolved = resolveReferenceTabSource(analysisTabs, activeTabId, referenceTabId);
    if (tabResolved.effectiveReferenceTabId !== null) {
      return {
        selectValue: tabResolved.effectiveReferenceTabId,
        kind: 'tab',
        isSelfReference: tabResolved.isSelfReference,
        selfReferenceKind: tabResolved.isSelfReference ? 'tab' : null,
        inlineReference: tabResolved.referenceTab
          ? {
              structure: tabResolved.referenceTab.structure,
              label:
                tabResolved.referenceTab.sourceLabel.trim() ||
                tabResolved.referenceTab.formula,
            }
          : null,
        externalRequest: null,
      };
    }
  }

  if (projectRefCandidate) {
    const isSelfProjectRef =
      activeProjectNodeId !== null &&
      activeProjectNodeId === projectRefCandidate.nodeId &&
      (activeProjectFilePath === null ||
        activeProjectFilePath === projectRefCandidate.filePath);

    if (isSelfProjectRef) {
      return {
        selectValue: ANALYSIS_REF_PROJECT_VALUE,
        kind: 'project-ref',
        isSelfReference: true,
        selfReferenceKind: 'project',
        inlineReference: null,
        externalRequest: null,
      };
    }

    const openMatch = analysisTabs.find(
      (tab) =>
        tab.id !== activeTabId &&
        tab.projectNodeId === projectRefCandidate.nodeId &&
        tab.projectFilePath === projectRefCandidate.filePath,
    );
    if (openMatch) {
      return {
        selectValue: ANALYSIS_REF_PROJECT_VALUE,
        kind: 'project-ref',
        isSelfReference: false,
        selfReferenceKind: null,
        inlineReference: {
          structure: openMatch.structure,
          label: projectRefCandidate.label,
        },
        externalRequest: null,
      };
    }

    return {
      selectValue: ANALYSIS_REF_PROJECT_VALUE,
      kind: 'project-ref',
      isSelfReference: false,
      selfReferenceKind: null,
      inlineReference: null,
      externalRequest: {
        key: `${projectRefCandidate.nodeId}\0${projectRefCandidate.filePath}`,
        nodeId: projectRefCandidate.nodeId,
        filePath: projectRefCandidate.filePath,
        label: projectRefCandidate.label,
      },
    };
  }

  return {
    selectValue: '',
    kind: 'none',
    isSelfReference: false,
    selfReferenceKind: null,
    inlineReference: null,
    externalRequest: null,
  };
}

export function matchesCachedExternalReference(
  cached: CachedExternalReference | null,
  currentProjectId: string | null,
  externalRequestKey: string | null,
): boolean {
  return (
    externalRequestKey !== null &&
    currentProjectId !== null &&
    cached !== null &&
    cached.projectId === currentProjectId &&
    cached.key === externalRequestKey
  );
}

export function resolveEffectiveReferenceStructure(
  resolvedRef: ResolvedAnalysisReference,
  cachedExternalRef: CachedExternalReference | null,
  hasMatchingCachedExternal: boolean,
): ResolvedReferenceStructure | null {
  if (resolvedRef.isSelfReference || resolvedRef.kind === 'none') return null;
  if (resolvedRef.inlineReference) return resolvedRef.inlineReference;
  if (hasMatchingCachedExternal && cachedExternalRef) {
    return {
      structure: cachedExternalRef.structure,
      label: cachedExternalRef.label,
    };
  }
  return null;
}

export function normalizeReferenceLoadError(err: unknown): string {
  return err instanceof Error ? err.message : 'Failed to load reference structure';
}

export interface ExecuteExternalReferenceLoadParams {
  readonly projectId: string;
  readonly requestKey: string;
  readonly nodeId: string;
  readonly filePath: string;
  readonly label: string;
  readonly loadProjectNodeStructure: (
    nodeId: string,
    overrideFilePath?: string,
  ) => Promise<LoadNodeStructureResult>;
  readonly isCurrent: () => boolean;
  readonly onLoadingChange: (loading: boolean) => void;
  readonly onError: (message: string) => void;
  readonly onLoaded: (cached: CachedExternalReference) => void;
}

/**
 * Pure async coordinator for on-demand external reference structure loading
 * (pinned project reference or same-folder POSCAR). Guards every state commit
 * behind `isCurrent()` so stale or unmounted requests never overwrite newer state.
 */
export function executeExternalReferenceLoad(params: ExecuteExternalReferenceLoadParams): void {
  const {
    projectId,
    requestKey,
    nodeId,
    filePath,
    label,
    loadProjectNodeStructure,
    isCurrent,
    onLoadingChange,
    onError,
    onLoaded,
  } = params;

  void loadProjectNodeStructure(nodeId, filePath)
    .then((result) => {
      if (!isCurrent()) return;
      onLoadingChange(false);
      if (!result.ok) {
        onError(result.message);
        return;
      }
      onLoaded({
        projectId,
        key: requestKey,
        structure: result.structure,
        label,
      });
    })
    .catch((err) => {
      if (!isCurrent()) return;
      onLoadingChange(false);
      onError(normalizeReferenceLoadError(err));
    });
}
