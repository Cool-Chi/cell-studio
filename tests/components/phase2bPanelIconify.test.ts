import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { analyzeStructure } from '../../src/analysis';
import { AnalysisPanel } from '../../src/components/AnalysisPanel';
import { AtomEditSection } from '../../src/components/AtomEditSection';
import { ControlPanel } from '../../src/components/ControlPanel';
import { ViewportEditorBars } from '../../src/components/EditorToolbar';
import { ProjectTreeSidebar } from '../../src/components/ProjectTreeSidebar';
import { SymmetryPanel } from '../../src/components/SymmetryPanel';
import { VectorOverlaySection } from '../../src/components/VectorOverlaySection';
import { AnalysisBondsSection } from '../../src/components/analysis/AnalysisBondsSection';
import { AnalysisLatticeSection } from '../../src/components/analysis/AnalysisLatticeSection';
import { AnalysisToleranceSection } from '../../src/components/analysis/AnalysisToleranceSection';
import { ProjectConnectionBar } from '../../src/components/project/ProjectConnectionBar';
import { ProjectFileViewerContent } from '../../src/components/project/ProjectFileViewerContent';
import { ProjectOverviewTreeView } from '../../src/components/project/ProjectOverviewTreeView';
import {
  EMPTY_CACHE_QUOTA_SUMMARY,
  IDLE_PROGRESS,
} from '../../src/hooks/project/projectWorkspaceTypes';
import { EMPTY_PER_TAB_ANALYSIS_SETTINGS } from '../../src/hooks/useStructureAnalysis';
import {
  buildProjectOverviewTree,
  scanProjectFiles,
  type ProjectFileEntry,
  type ProjectIndex,
  type ProjectRegistryEntry,
} from '../../src/project';
import { DEFAULT_VIEWER_SETTINGS, loadSampleStructure } from '../../src/viewer';
import {
  act,
  installTestDomGlobals,
  renderReactTree,
  uninstallTestDomGlobals,
} from '../helpers/reactHookHarness';

interface FakeNodeLike {
  readonly tagName?: string;
  readonly childNodes?: readonly FakeNodeLike[];
  readonly nodeValue?: string | null;
  readonly textContent?: string;
  readonly getAttribute?: (name: string) => string | null;
}

function getReactProps(node: FakeNodeLike): Record<string, unknown> | null {
  const record = node as unknown as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key.startsWith('__reactProps$')) {
      return (record[key] as Record<string, unknown>) ?? null;
    }
  }
  return null;
}

function collectElements(
  root: FakeNodeLike,
  predicate: (node: FakeNodeLike, props: Record<string, unknown> | null) => boolean,
): Array<{ readonly node: FakeNodeLike; readonly props: Record<string, unknown> | null }> {
  const found: Array<{ readonly node: FakeNodeLike; readonly props: Record<string, unknown> | null }> = [];
  const walk = (node: FakeNodeLike) => {
    const props = getReactProps(node);
    if (predicate(node, props)) {
      found.push({ node, props });
    }
    for (const child of node.childNodes ?? []) {
      walk(child);
    }
  };
  walk(root);
  return found;
}

function findByTestId(
  root: FakeNodeLike,
  testId: string,
): { readonly node: FakeNodeLike; readonly props: Record<string, unknown> | null } | null {
  return (
    collectElements(
      root,
      (node, props) =>
        props?.['data-testid'] === testId || node.getAttribute?.('data-testid') === testId,
    )[0] ?? null
  );
}

function readAllText(root: FakeNodeLike): string {
  const parts: string[] = [];
  const walk = (node: FakeNodeLike) => {
    if (typeof node.nodeValue === 'string') {
      parts.push(node.nodeValue);
    } else if (
      (!node.childNodes || node.childNodes.length === 0) &&
      typeof node.textContent === 'string' &&
      node.textContent.length > 0
    ) {
      parts.push(node.textContent);
    }
    for (const child of node.childNodes ?? []) {
      walk(child);
    }
  };
  walk(root);
  return parts.join('').trim();
}

function getAttr(
  el: { readonly node: FakeNodeLike; readonly props: Record<string, unknown> | null },
  name: string,
): unknown {
  return el.props?.[name] ?? el.node.getAttribute?.(name) ?? null;
}

function countHiddenSvgIcons(root: FakeNodeLike): number {
  return collectElements(
    root,
    (node, props) =>
      node.tagName === 'SVG' &&
      (props?.['aria-hidden'] === 'true' ||
        props?.['aria-hidden'] === true ||
        node.getAttribute?.('aria-hidden') === 'true'),
  ).length;
}

describe('Phase 2B: 3D, analysis, and project sidebar P1 iconification', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
    vi.restoreAllMocks();
  });

  it('adds decorative icons to ControlPanel shading/style 2x2 radios and polyhedra expand action', async () => {
    const structure = loadSampleStructure('cspbbr3');
    const mounted = await renderReactTree(
      createElement(ControlPanel, {
        structure,
        settings: {
          ...DEFAULT_VIEWER_SETTINGS,
          style: 'polyhedral',
          showPolyhedra: false,
        },
        selectedAtomIds: new Set<string>(),
        vectorField: null,
        renderedVectorCount: 0,
        maxVectorMagnitude: 0,
        xyzVacuumPadding: 5,
        globalElementColors: {},
        applyElementColorGlobally: false,
        onUpdateSettings: vi.fn(),
        onUpdateBondSpec: vi.fn(),
        onAddBondSpec: vi.fn(),
        onRemoveBondSpec: vi.fn(),
        onResetBondSpecsAuto: vi.fn(),
        onChangeVectorField: vi.fn(),
        onSetApplyElementColorGlobally: vi.fn(),
        onSetElementColor: vi.fn(),
        onResetElementColor: vi.fn(),
        onResetAllElementColors: vi.fn(),
      }),
    );

    // Expand Rendering section so the shading 2x2 radiogroup is visible
    const renderingSection = findByTestId(mounted.container, 'display-section-rendering')!;
    const renderingToggle = collectElements(
      renderingSection.node,
      (node) => node.tagName === 'BUTTON',
    )[0]!;
    await act(async () => {
      (renderingToggle.props?.onClick as () => void)();
    });

    const shadingGroup = collectElements(
      mounted.container,
      (_n, p) => p?.role === 'radiogroup' && p?.['aria-label'] === 'Shading style',
    )[0]!;
    const shadingRadios = collectElements(shadingGroup.node, (_n, p) => p?.role === 'radio');
    expect(shadingRadios).toHaveLength(4);
    for (const radio of shadingRadios) {
      expect(countHiddenSvgIcons(radio.node)).toBe(1);
      expect(readAllText(radio.node).length).toBeGreaterThan(0);
    }

    const styleGroup = collectElements(
      mounted.container,
      (_n, p) => p?.role === 'radiogroup' && p?.['aria-label'] === 'Display style',
    )[0]!;
    const styleRadios = collectElements(styleGroup.node, (_n, p) => p?.role === 'radio');
    expect(styleRadios).toHaveLength(4);
    for (const radio of styleRadios) {
      expect(countHiddenSvgIcons(radio.node)).toBe(1);
      expect(readAllText(radio.node).length).toBeGreaterThan(0);
    }

    const expandPolyBtn = collectElements(
      mounted.container,
      (node) =>
        node.tagName === 'BUTTON' && readAllText(node).includes('Open coordination polyhedra'),
    )[0]!;
    expect(expandPolyBtn).toBeDefined();
    expect(countHiddenSvgIcons(expandPolyBtn.node)).toBe(1);

    await mounted.unmount();
  });

  it('adds Check, X, Lock, Unlock, and ArrowDownToLine icons to AtomEditSection while keeping Direct/Cart text-only', async () => {
    const structure = loadSampleStructure('cspbbr3');
    const atom0Id = structure.atoms[0]!.id;
    const atom1Id = structure.atoms[1]!.id;

    // Single selection mode
    const singleMounted = await renderReactTree(
      createElement(AtomEditSection, {
        structure,
        selectedAtomIds: new Set([atom0Id]),
        lastPickedAtom: null,
        onSubstitute: vi.fn(),
        onSetPosition: vi.fn(),
        onBatchShift: vi.fn(),
        onSetSelectiveDynamics: vi.fn(),
        onClearSelection: vi.fn(),
      }),
    );

    const applyPosBtn = collectElements(
      singleMounted.container,
      (node) => node.tagName === 'BUTTON' && readAllText(node) === 'Apply position',
    )[0]!;
    expect(applyPosBtn).toBeDefined();
    expect(countHiddenSvgIcons(applyPosBtn.node)).toBe(1);

    // P2 Direct / Cart segmented control remains icon-free
    const coordGroup = collectElements(
      singleMounted.container,
      (_n, p) => p?.role === 'radiogroup' && p?.['aria-label'] === 'Coordinate mode',
    )[0]!;
    expect(countHiddenSvgIcons(coordGroup.node)).toBe(0);

    await singleMounted.unmount();

    // Multi selection mode
    const multiMounted = await renderReactTree(
      createElement(AtomEditSection, {
        structure,
        selectedAtomIds: new Set([atom0Id, atom1Id]),
        lastPickedAtom: null,
        onSubstitute: vi.fn(),
        onSetPosition: vi.fn(),
        onBatchShift: vi.fn(),
        onSetSelectiveDynamics: vi.fn(),
        onClearSelection: vi.fn(),
      }),
    );

    for (const label of ['Clear', 'Apply to 2', 'Apply shift', 'Fix all', 'Relax all', 'Fix Z']) {
      const btn = collectElements(
        multiMounted.container,
        (node) => node.tagName === 'BUTTON' && readAllText(node) === label,
      )[0]!;
      expect(btn).toBeDefined();
      expect(countHiddenSvgIcons(btn.node)).toBe(1);
    }

    await multiMounted.unmount();
  });

  it('adds Cuboid and Box icons to SymmetryPanel standardization buttons while keeping symprec presets text-only', async () => {
    const structure = loadSampleStructure('cspbbr3');
    const baseProps = {
      structure,
      symprec: 1e-3,
      analysis: {
        spaceGroupNumber: 221,
        internationalSymbol: 'Pm-3m',
        hallNumber: 517,
        hallSymbol: '-P 4 2 3',
        crystalSystem: 'Cubic' as const,
        pearsonSymbol: 'cP5',
        operationCount: 48,
        symprec: 1e-3,
        orbits: [],
        atomOrbitIds: [],
      },
      isAnalyzing: false,
      isOutdated: false,
      isStandardizing: false,
      error: null,
      selectedAtomIds: new Set<string>(),
      onChangeSymprec: vi.fn(),
      onAnalyze: vi.fn(),
      onSelectOrbit: vi.fn(),
      onStandardize: vi.fn(),
    };

    const mounted = await renderReactTree(createElement(SymmetryPanel, baseProps));

    const convBtn = collectElements(
      mounted.container,
      (node) => node.tagName === 'BUTTON' && readAllText(node) === 'To conventional cell',
    )[0]!;
    expect(convBtn).toBeDefined();
    expect(countHiddenSvgIcons(convBtn.node)).toBe(1);

    const primBtn = collectElements(
      mounted.container,
      (node) => node.tagName === 'BUTTON' && readAllText(node) === 'To primitive cell',
    )[0]!;
    expect(primBtn).toBeDefined();
    expect(countHiddenSvgIcons(primBtn.node)).toBe(1);

    // P2 tolerance presets remain icon-free
    const symprecGroup = collectElements(
      mounted.container,
      (_n, p) => p?.role === 'radiogroup' && p?.['aria-label'] === 'Symmetry tolerance presets in Angstroms',
    )[0]!;
    expect(countHiddenSvgIcons(symprecGroup.node)).toBe(0);

    // Loading state still displays spinner icon
    await mounted.rerender(
      createElement(SymmetryPanel, {
        ...baseProps,
        isStandardizing: true,
      }),
    );
    const convertingBtns = collectElements(
      mounted.container,
      (node) => node.tagName === 'BUTTON' && readAllText(node) === 'Converting...',
    );
    expect(convertingBtns).toHaveLength(2);
    for (const btn of convertingBtns) {
      expect(countHiddenSvgIcons(btn.node)).toBe(1);
    }

    await mounted.unmount();
  });

  it('adds source icons and Check icons to VectorOverlaySection while preserving Relaxation diff text and +5/-5/0 controls', async () => {
    const structure = loadSampleStructure('cspbbr3');
    const mounted = await renderReactTree(
      createElement(VectorOverlaySection, {
        structure,
        settings: DEFAULT_VIEWER_SETTINGS,
        selectedAtomIds: new Set([structure.atoms[0]!.id]),
        vectorField: null,
        renderedVectorCount: 0,
        maxMagnitude: 0,
        xyzVacuumPadding: 5,
        onUpdateSettings: vi.fn(),
        onChangeVectorField: vi.fn(),
      }),
    );

    const sourceGroup = collectElements(
      mounted.container,
      (_n, p) => p?.role === 'radiogroup' && p?.['aria-label'] === 'Vector field input source',
    )[0]!;
    const sourceRadios = collectElements(sourceGroup.node, (_n, p) => p?.role === 'radio');
    expect(sourceRadios).toHaveLength(3);
    expect(sourceRadios.map((r) => readAllText(r.node))).toContain('Relaxation diff');
    for (const radio of sourceRadios) {
      expect(countHiddenSvgIcons(radio.node)).toBe(1);
    }

    const applyMagmomBtn = collectElements(
      mounted.container,
      (node) => node.tagName === 'BUTTON' && readAllText(node) === 'Apply MAGMOM',
    )[0]!;
    expect(applyMagmomBtn).toBeDefined();
    expect(countHiddenSvgIcons(applyMagmomBtn.node)).toBe(1);

    // P2 quick numeric buttons remain icon-free
    for (const label of ['+5', '-5', '0']) {
      const btn = collectElements(
        mounted.container,
        (node) => node.tagName === 'BUTTON' && readAllText(node) === label,
      )[0]!;
      expect(btn).toBeDefined();
      expect(countHiddenSvgIcons(btn.node)).toBe(0);
    }

    // Switch to table tab and verify Apply table button has Check icon
    await act(async () => {
      (sourceRadios[1]!.props?.onClick as () => void)();
    });
    const applyTableBtn = collectElements(
      mounted.container,
      (node) => node.tagName === 'BUTTON' && readAllText(node) === 'Apply vector table',
    )[0]!;
    expect(applyTableBtn).toBeDefined();
    expect(countHiddenSvgIcons(applyTableBtn.node)).toBe(1);

    await mounted.unmount();
  });

  it('adds Replace icon with tooltip and aria-label to EditorToolbar selection custom substitute button', async () => {
    const structure = loadSampleStructure('cspbbr3');
    const mounted = await renderReactTree(
      createElement(ViewportEditorBars, {
        structure,
        canUndo: false,
        canRedo: false,
        canResetToBase: false,
        pastCount: 0,
        futureCount: 0,
        lastUndoLabel: null,
        lastRedoLabel: null,
        multiSelectMode: false,
        interactionMode: 'inspect',
        selectedAtomIds: new Set([structure.atoms[0]!.id]),
        isSelectingEquivalent: false,
        onUndo: vi.fn(),
        onRedo: vi.fn(),
        onResetToBase: vi.fn(),
        onToggleMultiSelect: vi.fn(),
        onOpenBatchSelect: vi.fn(),
        onOpenSupercell: vi.fn(),
        onOpenSlab: vi.fn(),
        onOpenAddAtom: vi.fn(),
        onWrapCoordinates: vi.fn(),
        onSelectEquivalent: vi.fn(),
        onQuickSubstitute: vi.fn(),
        onInsertMidpoint: vi.fn(),
        onDeleteSelected: vi.fn(),
        onClearSelection: vi.fn(),
      }),
    );

    const subBtn = collectElements(
      mounted.container,
      (node, props) => node.tagName === 'BUTTON' && props?.type === 'submit',
    )[0]!;
    expect(subBtn).toBeDefined();
    expect(countHiddenSvgIcons(subBtn.node)).toBe(1);
    expect(getAttr(subBtn, 'title')).toBe('Sub');
    expect(getAttr(subBtn, 'aria-label')).toBe('Sub');
    expect(readAllText(subBtn.node)).toBe('Sub');

    await mounted.unmount();
  });

  it('adds icons to AnalysisPanel toggle-all and analysis section reset/auto buttons while keeping cutoff mode text-only', async () => {
    const structure = loadSampleStructure('cspbbr3');
    const report = analyzeStructure(structure, null, {
      structureName: 'CsPbBr3',
    });

    const panelMounted = await renderReactTree(
      createElement(AnalysisPanel, {
        report,
        sourceLabel: 'CONTCAR',
        analysisTabs: [],
        referenceSelectValue: 'none',
        isSelfReference: false,
        selfReferenceKind: null,
        projectReferenceOption: null,
        siblingPoscarOption: null,
        isLoadingReference: false,
        referenceLoadError: null,
        sharedSettings: {
          referenceTabId: null,
          shannonPresetOverrides: {},
          shannonRadiusOverrides: {},
        },
        activeTabSettings: EMPTY_PER_TAB_ANALYSIS_SETTINGS,
        selectedAtomIds: new Set<string>(),
        onSelectReferenceValue: vi.fn(),
        onSetFormulaUnitsZ: vi.fn(),
        onSetCutoffMode: vi.fn(),
        onSetPairCutoffOverride: vi.fn(),
        onClearPairCutoffOverrides: vi.fn(),
        onSetCovalentScale: vi.fn(),
        onSetSiteAssignment: vi.fn(),
        onClearSiteAssignments: vi.fn(),
        onSetShannonPresetOverride: vi.fn(),
        onSetShannonRadiusOverride: vi.fn(),
        onClearShannonOverrides: vi.fn(),
        onSelectAtoms: vi.fn(),
      }),
    );

    const toggleAllBtn = findByTestId(panelMounted.container, 'analysis-toggle-all-sections')!;
    expect(toggleAllBtn).not.toBeNull();
    expect(countHiddenSvgIcons(toggleAllBtn.node)).toBe(1);
    expect(readAllText(toggleAllBtn.node)).toBe('Expand all');

    await act(async () => {
      (toggleAllBtn.props?.onClick as () => void)();
    });
    const toggleAllAfter = findByTestId(panelMounted.container, 'analysis-toggle-all-sections')!;
    expect(countHiddenSvgIcons(toggleAllAfter.node)).toBe(1);
    expect(readAllText(toggleAllAfter.node)).toBe('Collapse all');

    await panelMounted.unmount();

    const latticeMounted = await renderReactTree(
      createElement(AnalysisLatticeSection, {
        report,
        expanded: true,
        onToggle: vi.fn(),
        formulaUnitsZOverride: 2,
        onSetFormulaUnitsZ: vi.fn(),
      }),
    );
    const zAutoBtn = collectElements(
      latticeMounted.container,
      (node) => node.tagName === 'BUTTON' && readAllText(node) === 'Auto',
    )[0]!;
    expect(zAutoBtn).toBeDefined();
    expect(countHiddenSvgIcons(zAutoBtn.node)).toBe(1);
    await latticeMounted.unmount();

    const tolMounted = await renderReactTree(
      createElement(AnalysisToleranceSection, {
        report,
        expanded: true,
        onToggle: vi.fn(),
        sharedSettings: {
          referenceTabId: null,
          shannonPresetOverrides: {},
          shannonRadiusOverrides: { Cs: 1.9 },
        },
        activeTabSettings: EMPTY_PER_TAB_ANALYSIS_SETTINGS,
        resolveElementColor: () => '#888888',
        onSetSiteAssignment: vi.fn(),
        onClearSiteAssignments: vi.fn(),
        onSetShannonPresetOverride: vi.fn(),
        onSetShannonRadiusOverride: vi.fn(),
        onClearShannonOverrides: vi.fn(),
      }),
    );
    const resetRadiiBtn = collectElements(
      tolMounted.container,
      (node) => node.tagName === 'BUTTON' && readAllText(node) === 'Reset radii',
    )[0]!;
    expect(resetRadiiBtn).toBeDefined();
    expect(countHiddenSvgIcons(resetRadiiBtn.node)).toBe(1);
    await tolMounted.unmount();

    const bondsMounted = await renderReactTree(
      createElement(AnalysisBondsSection, {
        report,
        expanded: true,
        onToggle: vi.fn(),
        activeTabSettings: {
          ...EMPTY_PER_TAB_ANALYSIS_SETTINGS,
          pairCutoffOverrides: { 'Pb-Br': 3.5 },
        },
        bondRows: report.bonds.pairs,
        cationDistanceRows: [],
        generalPairRows: [],
        onSetCutoffMode: vi.fn(),
        onSetPairCutoffOverride: vi.fn(),
        onClearPairCutoffOverrides: vi.fn(),
        onSetCovalentScale: vi.fn(),
      }),
    );
    const resetCutoffsBtn = collectElements(
      bondsMounted.container,
      (node) => node.tagName === 'BUTTON' && readAllText(node) === 'Reset',
    )[0]!;
    expect(resetCutoffsBtn).toBeDefined();
    expect(countHiddenSvgIcons(resetCutoffsBtn.node)).toBe(1);

    // P2 cutoff mode segmented control remains icon-free
    const cutoffGroup = collectElements(
      bondsMounted.container,
      (_n, p) => p?.role === 'radiogroup' && p?.['aria-label'] === 'Distance cutoff mode',
    )[0]!;
    expect(countHiddenSvgIcons(cutoffGroup.node)).toBe(0);
    await bondsMounted.unmount();
  });

  it('adds ListTree/FolderTree, Layers, and KeyRound icons across project sidebar and file viewer', async () => {
    const index = scanProjectFiles(
      [{ path: 'Series/Mat1/relax/CONTCAR', size: 1200 }],
      { projectName: 'Series', sourceType: 'folder', projectId: 'proj-2b' },
    );
    const overviewTree = buildProjectOverviewTree(index);

    const sidebarMounted = await renderReactTree(
      createElement(ProjectTreeSidebar, {
        layout: {
          mode: 'docked',
          open: true,
          onCloseOverlay: vi.fn(),
          mainView: '3d',
        },
        tree: {
          projectIndex: index,
          registeredProjects: [],
          activeProjectId: index.id,
          cacheQuotaSummary: EMPTY_CACHE_QUOTA_SUMMARY,
          overviewTree,
          importProgress: IDLE_PROGRESS,
          storageWarnings: [],
          activeNodeId: null,
          activeFilePath: null,
          selectedNodeIds: new Set<string>(),
          projectReferenceNodeId: null,
          onToggleNodeSelected: vi.fn(),
          onClearNodeSelection: vi.fn(),
          onSetReferenceNodeId: vi.fn(),
          onOpenStructureByNodeId: vi.fn(),
          onImportZipFile: vi.fn(),
          onImportFolderFiles: vi.fn(),
          onClearProject: vi.fn(),
        },
        electronic: {},
        liveSync: {},
      }),
    );

    const viewRadios = collectElements(
      sidebarMounted.container,
      (_n, p) => p?.role === 'radio',
    );
    expect(viewRadios).toHaveLength(2);
    for (const radio of viewRadios) {
      expect(countHiddenSvgIcons(radio.node)).toBe(1);
      expect(readAllText(radio.node).length).toBeGreaterThan(0);
    }
    await sidebarMounted.unmount();

    const overviewMounted = await renderReactTree(
      createElement(ProjectOverviewTreeView, {
        projectId: index.id,
        overviewTree,
        mainView: '3d',
        activeNodeId: null,
        activeFilePath: null,
        activeElectronicGroupId: null,
        selectedNodeIds: new Set(['Mat1/relax']),
        projectReferenceNodeId: null,
        isOverlayMode: false,
        supportsHoverReveal: true,
        useTouchTargetSizing: false,
        onCloseOverlay: vi.fn(),
        onToggleNodeSelected: vi.fn(),
        onClearNodeSelection: vi.fn(),
        onSetReferenceNodeId: vi.fn(),
        onOpenStructureByNodeId: vi.fn(),
        onSelectElectronicGroupById: vi.fn(),
        onOpenBatchAnalysis: vi.fn(),
      }),
    );
    const batchBar = findByTestId(overviewMounted.container, 'overview-batch-bar')!;
    const batchBtn = collectElements(
      batchBar.node,
      (node) => node.tagName === 'BUTTON' && readAllText(node).includes('Batch analysis'),
    )[0]!;
    expect(batchBtn).toBeDefined();
    expect(countHiddenSvgIcons(batchBtn.node)).toBe(1);
    await overviewMounted.unmount();

    const entry: ProjectRegistryEntry = {
      projectId: 'proj-conn-2b',
      name: 'ConnProj',
      sourceKind: 'directory-handle',
      createdAt: 1000,
      lastOpenedAt: 2000,
      fileCount: 1,
      nodeCount: 1,
      cachedFileBytes: 0,
      cachedElectronicBytes: 0,
      hasPersistedHandle: true,
      rootPathLabel: 'ConnProj',
    };
    const connIndex: ProjectIndex = {
      id: entry.projectId,
      name: entry.name,
      sourceType: 'folder',
      importedAt: 1000,
      calculationCount: 1,
      ignoredLargeFileCount: 0,
      commonSubfolderNames: [],
      rootNodes: [],
    };
    const connMounted = await renderReactTree(
      createElement(ProjectConnectionBar, {
        projectIndex: connIndex,
        registeredProjects: [entry],
        activeProjectId: entry.projectId,
        cacheQuotaSummary: EMPTY_CACHE_QUOTA_SUMMARY,
        importProgress: IDLE_PROGRESS,
        storageWarnings: [],
        isOverlayMode: false,
        useTouchTargetSizing: false,
        canOpenFolder: true,
        supportsDirectoryHandle: true,
        mountedHandleKind: 'directory',
        handlePermission: 'prompt',
        syncEngineMode: 'foreground',
        isSyncing: false,
        syncProgress: null,
        onOpenZipAction: vi.fn(),
        onOpenFolderAction: vi.fn(),
        onClearProject: vi.fn(),
        onCloseOverlay: vi.fn(),
        onReconnectHandle: vi.fn(),
      }),
    );
    const statusBar = findByTestId(connMounted.container, 'project-handle-status-bar')!;
    const connReconnectBtn = collectElements(
      statusBar.node,
      (node) => node.tagName === 'BUTTON',
    )[0]!;
    expect(connReconnectBtn).toBeDefined();
    expect(countHiddenSvgIcons(connReconnectBtn.node)).toBe(1);
    await connMounted.unmount();

    const fileEntry: ProjectFileEntry = {
      id: 'calc/OUTCAR',
      relativePath: 'calc/OUTCAR',
      sourcePath: 'calc/OUTCAR',
      name: 'OUTCAR',
      role: 'other',
      size: 2048,
      cached: false,
      isTextViewable: true,
    };
    const viewerMounted = await renderReactTree(
      createElement(ProjectFileViewerContent, {
        fileEntry,
        preview: {
          status: 'permission-required',
          message: 'Local folder permission paused',
        },
        isLoading: false,
        onChangeSliceMode: vi.fn(),
        onReconnectHandle: vi.fn(),
      }),
    );
    const permPrompt = findByTestId(viewerMounted.container, 'file-viewer-permission-prompt')!;
    const viewerReconnectBtn = collectElements(
      permPrompt.node,
      (node) => node.tagName === 'BUTTON',
    )[0]!;
    expect(viewerReconnectBtn).toBeDefined();
    expect(countHiddenSvgIcons(viewerReconnectBtn.node)).toBe(1);
    await viewerMounted.unmount();
  });
});
