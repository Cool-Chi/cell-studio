import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  analyzeStructure,
  formatBatchBenchmarkCsv,
  formatBatchBenchmarkMarkdown,
} from '../../src/analysis';
import type { StructureState } from '../../src/core';
import {
  ANALYSIS_REF_PROJECT_VALUE,
  ANALYSIS_REF_SIBLING_POSCAR_VALUE,
  EMPTY_PER_TAB_ANALYSIS_SETTINGS,
  buildProjectBatchNodeList,
  buildStructureAnalysisOptions,
  computeBatchBenchmarkRows,
  createInitialAnalysisStoreState,
  findProjectReferenceCandidate,
  findSiblingPoscarCandidate,
  reconcileAnalysisStoreWithTabs,
  resolveEffectiveAnalysisReference,
  resolveReferenceTabSource,
  useStructureAnalysis,
  type StructureAnalysisStoreState,
  type WorkspaceTabAnalysisSource,
} from '../../src/hooks/useStructureAnalysis';
import {
  findProjectNodeById,
  scanProjectFiles,
  type ProjectFileEntry,
  type ProjectTreeNode,
} from '../../src/project';
import { createDeferred, flushMicrotasks } from '../helpers/deferred';
import {
  act,
  installTestDomGlobals,
  renderHook,
  uninstallTestDomGlobals,
} from '../helpers/reactHookHarness';

function makeCubicCsSnBr3(a: number): StructureState {
  return {
    comment: `CsSnBr3 a=${a}`,
    lattice: [
      [a, 0, 0],
      [0, a, 0],
      [0, 0, a],
    ],
    hasSelectiveDynamics: false,
    originalCoordMode: 'Direct',
    warnings: [],
    atoms: [
      { id: 'cs-1', element: 'Cs', rawLabel: 'Cs', frac: [0, 0, 0] },
      { id: 'sn-1', element: 'Sn', rawLabel: 'Sn', frac: [0.5, 0.5, 0.5] },
      { id: 'br-1', element: 'Br', rawLabel: 'Br', frac: [0.5, 0.5, 0] },
      { id: 'br-2', element: 'Br', rawLabel: 'Br', frac: [0.5, 0, 0.5] },
      { id: 'br-3', element: 'Br', rawLabel: 'Br', frac: [0, 0.5, 0.5] },
    ],
  };
}

function makeTabSource(
  id: string,
  a: number,
  isActive: boolean,
  sourceLabel = `CONTCAR_${id}`,
  extra?: { readonly projectNodeId?: string; readonly projectFilePath?: string },
): WorkspaceTabAnalysisSource {
  return {
    id,
    formula: 'CsSnBr3',
    sourceLabel,
    isActive,
    structure: makeCubicCsSnBr3(a),
    ...extra,
  };
}

describe('useStructureAnalysis pure state helpers', () => {
  it('initializes with empty shared and per-tab settings', () => {
    const initial = createInitialAnalysisStoreState();
    expect(initial.shared.referenceTabId).toBeNull();
    expect(initial.shared.shannonPresetOverrides).toEqual({});
    expect(initial.shared.shannonRadiusOverrides).toEqual({});
    expect(initial.byTabId).toEqual({});
  });

  it('keeps state reference unchanged when all tabs remain open', () => {
    const state: StructureAnalysisStoreState = {
      shared: {
        referenceTabId: 'tab-1',
        shannonPresetOverrides: { Sn: 'Sn2+_travis' },
        shannonRadiusOverrides: {},
      },
      byTabId: {
        'tab-1': { ...EMPTY_PER_TAB_ANALYSIS_SETTINGS, formulaUnitsZ: 1 },
        'tab-2': { ...EMPTY_PER_TAB_ANALYSIS_SETTINGS, cutoffMode: 'adaptive' },
      },
    };

    const next = reconcileAnalysisStoreWithTabs(state, ['tab-1', 'tab-2']);
    expect(next).toBe(state);
  });

  it('auto-clears referenceTabId and prunes closed tab settings when a tab closes', () => {
    const state: StructureAnalysisStoreState = {
      shared: {
        referenceTabId: 'tab-ref',
        shannonPresetOverrides: { Sn: 'Sn2+_travis' },
        shannonRadiusOverrides: { Cs: 1.9 },
      },
      byTabId: {
        'tab-ref': { ...EMPTY_PER_TAB_ANALYSIS_SETTINGS, formulaUnitsZ: 4 },
        'tab-doped': {
          ...EMPTY_PER_TAB_ANALYSIS_SETTINGS,
          cutoffMode: 'halide-fixed',
          pairCutoffOverrides: { 'Sn-Br': 3.5 },
        },
      },
    };

    const reconciled = reconcileAnalysisStoreWithTabs(state, ['tab-doped']);
    expect(reconciled.shared.referenceTabId).toBeNull();
    // Shared Shannon overrides must persist across tab closures
    expect(reconciled.shared.shannonPresetOverrides).toEqual({ Sn: 'Sn2+_travis' });
    expect(reconciled.shared.shannonRadiusOverrides).toEqual({ Cs: 1.9 });
    // Closed tab's per-tab overrides are pruned; active tab's overrides remain
    expect(reconciled.byTabId['tab-ref']).toBeUndefined();
    expect(reconciled.byTabId['tab-doped']).toEqual(state.byTabId['tab-doped']);
  });

  it('preserves referenceTabId and flags self-reference when active tab is the reference', () => {
    const tabs: WorkspaceTabAnalysisSource[] = [
      makeTabSource('tab-1', 5.8, true),
      makeTabSource('tab-2', 5.86, false),
    ];

    const selfResolved = resolveReferenceTabSource(tabs, 'tab-1', 'tab-1');
    expect(selfResolved.effectiveReferenceTabId).toBe('tab-1');
    expect(selfResolved.referenceTab).toBeNull();
    expect(selfResolved.isSelfReference).toBe(true);

    const otherResolved = resolveReferenceTabSource(tabs, 'tab-2', 'tab-1');
    expect(otherResolved.effectiveReferenceTabId).toBe('tab-1');
    expect(otherResolved.referenceTab?.id).toBe('tab-1');
    expect(otherResolved.isSelfReference).toBe(false);

    const missingResolved = resolveReferenceTabSource(tabs, 'tab-2', 'tab-closed');
    expect(missingResolved.effectiveReferenceTabId).toBeNull();
    expect(missingResolved.referenceTab).toBeNull();
    expect(missingResolved.isSelfReference).toBe(false);
  });

  it('builds combined options and drives immediate recomputation in analyzeStructure', () => {
    const refStructure = makeCubicCsSnBr3(5.8);
    const dopedStructure = makeCubicCsSnBr3(5.9);

    const baseOptions = buildStructureAnalysisOptions({
      structureName: 'doped_CONTCAR',
      referenceName: 'pristine_CONTCAR',
      shared: {
        referenceTabId: 'tab-ref',
        shannonPresetOverrides: {},
        shannonRadiusOverrides: {},
      },
      perTab: EMPTY_PER_TAB_ANALYSIS_SETTINGS,
    });

    const baseReport = analyzeStructure(dopedStructure, refStructure, baseOptions);
    expect(baseReport.lattice.formulaUnitsZ).toBe(1);
    expect(baseReport.lattice.zSource).toBe('abx3-nb');
    expect(baseReport.referenceComparison).not.toBeNull();
    expect(baseReport.referenceComparison!.deltaVolume).toBeCloseTo(
      Math.pow(5.9, 3) - Math.pow(5.8, 3),
      4,
    );

    const overriddenOptions = buildStructureAnalysisOptions({
      structureName: 'doped_CONTCAR',
      referenceName: 'pristine_CONTCAR',
      shared: {
        referenceTabId: 'tab-ref',
        shannonPresetOverrides: { Sn: 'Sn2+_travis' },
        shannonRadiusOverrides: {},
      },
      perTab: {
        formulaUnitsZ: 2,
        cutoffMode: 'adaptive',
        pairCutoffOverrides: { 'Sn-Br': 3.4 },
        covalentScale: 1.25,
        siteAssignments: {},
      },
    });

    const overriddenReport = analyzeStructure(dopedStructure, refStructure, overriddenOptions);
    expect(overriddenReport.lattice.formulaUnitsZ).toBe(2);
    expect(overriddenReport.lattice.zSource).toBe('manual');
    expect(overriddenReport.lattice.pseudocubicA).toBeLessThan(baseReport.lattice.pseudocubicA);
    expect(overriddenReport.bonds.effectiveCutoffMode).toBe('adaptive');
    expect(overriddenReport.bonds.pairCutoffs['Sn-Br']).toBeCloseTo(3.4, 5);
    // Sn2+ preset 1.15 A yields a slightly smaller tolerance factor than default 1.10 A
    expect(overriddenReport.perovskite.toleranceFactor).not.toBeNull();
    expect(baseReport.perovskite.toleranceFactor).not.toBeNull();
    expect(overriddenReport.perovskite.toleranceFactor!).toBeLessThan(
      baseReport.perovskite.toleranceFactor!,
    );
  });

  it('aggregates batch benchmark rows across tabs with fallback reference, uniform cutoff, and inherited Shannon overrides', () => {
    const tabs: WorkspaceTabAnalysisSource[] = [
      makeTabSource('tab-ref', 5.8, false, 'CONTCAR_pristine'),
      makeTabSource('tab-exp', 5.9, true, 'CONTCAR_doped'),
    ];

    // Fallback to first tab when referenceTabId is null
    const batchDefault = computeBatchBenchmarkRows({
      analysisTabs: tabs,
      referenceTabId: null,
      cutoffMode: 'halide-fixed',
      sharedSettings: {
        referenceTabId: null,
        shannonPresetOverrides: {},
        shannonRadiusOverrides: {},
      },
      perTabSettingsByTabId: {},
    });

    expect(batchDefault.referenceTabId).toBe('tab-ref');
    expect(batchDefault.referenceLabel).toBe('CONTCAR_pristine');
    expect(batchDefault.rows).toHaveLength(2);
    expect(batchDefault.rows[0]?.isReference).toBe(true);
    expect(batchDefault.rows[0]?.relativeVolumeChangePct).toBe(0);
    expect(batchDefault.rows[0]?.sourceTag).toBe('CONTCAR_pristine');
    expect(batchDefault.rows[1]?.isReference).toBe(false);
    expect(batchDefault.rows[1]?.relativeVolumeChangePct).toBeCloseTo(
      ((Math.pow(5.9, 3) - Math.pow(5.8, 3)) / Math.pow(5.8, 3)) * 100,
      2,
    );

    // Explicit reference tab + inherited Shannon override + per-tab Z preservation
    const batchCustom = computeBatchBenchmarkRows({
      analysisTabs: tabs,
      referenceTabId: 'tab-exp',
      cutoffMode: 'adaptive',
      sharedSettings: {
        referenceTabId: 'tab-exp',
        shannonPresetOverrides: { Sn: 'Sn2+_travis' },
        shannonRadiusOverrides: {},
      },
      perTabSettingsByTabId: {
        'tab-ref': { ...EMPTY_PER_TAB_ANALYSIS_SETTINGS, formulaUnitsZ: 2 },
      },
    });

    expect(batchCustom.referenceTabId).toBe('tab-exp');
    expect(batchCustom.rows[1]?.isReference).toBe(true);
    expect(batchCustom.rows[0]?.relativeVolumeChangePct).toBeLessThan(0);
    // Per-tab manual Z=2 reduces pseudocubic a_pc on tab-ref while preserving batch cutoff
    expect(batchCustom.rows[0]!.pseudocubicA).toBeLessThan(batchDefault.rows[0]!.pseudocubicA);
    // Inherited Sn2+_travis (1.15 A) lowers tolerance factor on both tabs
    expect(batchCustom.rows[1]!.toleranceFactor!).toBeLessThan(
      batchDefault.rows[1]!.toleranceFactor!,
    );

    const md = formatBatchBenchmarkMarkdown(batchDefault.rows, batchDefault.referenceLabel, 'en');
    expect(md).toContain('Ref (0.00%)');
    expect(md).toContain('CONTCAR_pristine');
    expect(md).toContain('CONTCAR_doped');

    const csv = formatBatchBenchmarkCsv(batchDefault.rows, batchDefault.referenceLabel);
    expect(csv.startsWith('structure,source_tag,is_reference,reference_name,')).toBe(true);
    expect(csv).toContain('CONTCAR_pristine,true,CONTCAR_pristine');
  });

  it('resolves Project Reference and same-folder POSCAR candidates cleanly', () => {
    const projectIndex = scanProjectFiles(
      [
        { path: 'Project/Vanilla/relax/CONTCAR', size: 1200 },
        { path: 'Project/Vanilla/relax/POSCAR', size: 1100 },
        { path: 'Project/Doped_Sn/relax/CONTCAR', size: 1250 },
        { path: 'Project/Doped_Sn/relax/POSCAR_init', size: 1150 },
        { path: 'Project/Doped_Sn/relax/POSCAR', size: 1180 },
        { path: 'Project/Empty_Poscar/relax/CONTCAR', size: 1250 },
        { path: 'Project/Empty_Poscar/relax/POSCAR', size: 0 },
      ],
      { projectName: 'Project', sourceType: 'folder' },
    );

    const refCand = findProjectReferenceCandidate(projectIndex, 'Vanilla/relax');
    expect(refCand).toEqual({
      nodeId: 'Vanilla/relax',
      filePath: 'Vanilla/relax/CONTCAR',
      label: 'Vanilla/relax',
    });

    // Prefers canonical POSCAR over POSCAR_init when viewing CONTCAR
    const siblingCand = findSiblingPoscarCandidate(
      projectIndex,
      'Doped_Sn/relax',
      'Doped_Sn/relax/CONTCAR',
    );
    expect(siblingCand).toEqual({
      nodeId: 'Doped_Sn/relax',
      filePath: 'Doped_Sn/relax/POSCAR',
      fileName: 'POSCAR',
      label: 'Doped_Sn/relax/POSCAR',
    });

    // Does not suggest sibling POSCAR when already viewing POSCAR or when POSCAR is 0 bytes
    expect(
      findSiblingPoscarCandidate(projectIndex, 'Doped_Sn/relax', 'Doped_Sn/relax/POSCAR'),
    ).toBeNull();
    expect(
      findSiblingPoscarCandidate(
        projectIndex,
        'Empty_Poscar/relax',
        'Empty_Poscar/relax/CONTCAR',
      ),
    ).toBeNull();
  });

  it('enforces M9.7 Phase 4 reference precedence across Project Ref, sibling POSCAR, open tabs, and manual None', () => {
    const projectRefCandidate = {
      nodeId: 'Vanilla/relax',
      filePath: 'Vanilla/relax/CONTCAR',
      label: 'Vanilla/relax',
    };
    const siblingPoscarCandidate = {
      nodeId: 'Doped_Sn/relax',
      filePath: 'Doped_Sn/relax/POSCAR',
      fileName: 'POSCAR',
      label: 'Doped_Sn/relax/POSCAR',
    };
    const dopedTab = makeTabSource('tab-doped', 5.9, true, 'Doped_Sn/relax/CONTCAR', {
      projectNodeId: 'Doped_Sn/relax',
      projectFilePath: 'Doped_Sn/relax/CONTCAR',
    });

    // 1. Auto mode aligns to pinned Project Reference on-demand without opening it as a tab
    const autoExternal = resolveEffectiveAnalysisReference({
      mode: 'auto',
      referenceTabId: null,
      analysisTabs: [dopedTab],
      activeTabId: 'tab-doped',
      activeProjectNodeId: 'Doped_Sn/relax',
      activeProjectFilePath: 'Doped_Sn/relax/CONTCAR',
      projectRefCandidate,
      siblingPoscarCandidate,
    });
    expect(autoExternal.selectValue).toBe(ANALYSIS_REF_PROJECT_VALUE);
    expect(autoExternal.kind).toBe('project-ref');
    expect(autoExternal.isSelfReference).toBe(false);
    expect(autoExternal.inlineReference).toBeNull();
    expect(autoExternal.externalRequest?.filePath).toBe('Vanilla/relax/CONTCAR');

    // 2. When Project Reference is also open as a tab, reuses its live structure synchronously
    const refTab = makeTabSource('tab-ref', 5.8, false, 'Vanilla/relax/CONTCAR', {
      projectNodeId: 'Vanilla/relax',
      projectFilePath: 'Vanilla/relax/CONTCAR',
    });
    const autoInline = resolveEffectiveAnalysisReference({
      mode: 'auto',
      referenceTabId: null,
      analysisTabs: [refTab, dopedTab],
      activeTabId: 'tab-doped',
      activeProjectNodeId: 'Doped_Sn/relax',
      activeProjectFilePath: 'Doped_Sn/relax/CONTCAR',
      projectRefCandidate,
      siblingPoscarCandidate,
    });
    expect(autoInline.inlineReference?.label).toBe('Vanilla/relax');
    expect(autoInline.externalRequest).toBeNull();

    // 3. Viewing the pinned Project Reference node itself flags self-reference
    const selfProjectRef = resolveEffectiveAnalysisReference({
      mode: 'auto',
      referenceTabId: null,
      analysisTabs: [refTab],
      activeTabId: 'tab-ref',
      activeProjectNodeId: 'Vanilla/relax',
      activeProjectFilePath: 'Vanilla/relax/CONTCAR',
      projectRefCandidate,
      siblingPoscarCandidate: null,
    });
    expect(selfProjectRef.isSelfReference).toBe(true);
    expect(selfProjectRef.selfReferenceKind).toBe('project');
    expect(selfProjectRef.externalRequest).toBeNull();

    // 4. Manual None explicitly overrides pinned Project Reference
    const manualNone = resolveEffectiveAnalysisReference({
      mode: 'none',
      referenceTabId: null,
      analysisTabs: [dopedTab],
      activeTabId: 'tab-doped',
      activeProjectNodeId: 'Doped_Sn/relax',
      activeProjectFilePath: 'Doped_Sn/relax/CONTCAR',
      projectRefCandidate,
      siblingPoscarCandidate,
    });
    expect(manualNone.selectValue).toBe('');
    expect(manualNone.kind).toBe('none');
    expect(manualNone.externalRequest).toBeNull();

    // 5. Same-folder POSCAR mode targets sibling POSCAR for relaxation comparison
    const siblingMode = resolveEffectiveAnalysisReference({
      mode: 'sibling-poscar',
      referenceTabId: null,
      analysisTabs: [dopedTab],
      activeTabId: 'tab-doped',
      activeProjectNodeId: 'Doped_Sn/relax',
      activeProjectFilePath: 'Doped_Sn/relax/CONTCAR',
      projectRefCandidate,
      siblingPoscarCandidate,
    });
    expect(siblingMode.selectValue).toBe(ANALYSIS_REF_SIBLING_POSCAR_VALUE);
    expect(siblingMode.kind).toBe('sibling-poscar');
    expect(siblingMode.externalRequest?.filePath).toBe('Doped_Sn/relax/POSCAR');
  });

  it('prepends unselected pinned Project Reference and benchmarks >12 project nodes', () => {
    const rawFiles: { path: string; size: number }[] = [
      { path: 'Series/Vanilla/relax/CONTCAR', size: 1000 },
    ];
    for (let i = 1; i <= 15; i++) {
      rawFiles.push({ path: `Series/Doped_${String(i).padStart(2, '0')}/relax/CONTCAR`, size: 1000 });
    }
    const projectIndex = scanProjectFiles(rawFiles, {
      projectName: 'Series',
      sourceType: 'zip',
    });

    const selectedIds = new Set<string>();
    for (let i = 1; i <= 15; i++) {
      selectedIds.add(`Doped_${String(i).padStart(2, '0')}/relax`);
    }

    // Pinned reference not in selected set -> automatically prepended at index 0
    const batchList = buildProjectBatchNodeList(projectIndex, selectedIds, 'Vanilla/relax');
    expect(batchList.autoIncludedReferenceNodeId).toBe('Vanilla/relax');
    expect(batchList.nodes).toHaveLength(16);
    expect(batchList.nodes[0]?.id).toBe('Vanilla/relax');

    // Already selected -> no duplicate row added
    const selectedWithRef = new Set(selectedIds);
    selectedWithRef.add('Vanilla/relax');
    const noDupList = buildProjectBatchNodeList(projectIndex, selectedWithRef, 'Vanilla/relax');
    expect(noDupList.autoIncludedReferenceNodeId).toBeNull();
    expect(noDupList.nodes).toHaveLength(16);

    // Run computeBatchBenchmarkRows across all 16 project nodes (exceeding 12-tab cap)
    const projectSources: WorkspaceTabAnalysisSource[] = batchList.nodes.map((node, idx) =>
      makeTabSource(node.id, 5.8 + idx * 0.01, idx === 1, node.relativePath, {
        projectNodeId: node.id,
        projectFilePath: node.calculation?.primaryStructurePath ?? undefined,
      }),
    );
    const result = computeBatchBenchmarkRows({
      analysisTabs: projectSources,
      referenceTabId: 'Vanilla/relax',
      cutoffMode: 'halide-fixed',
      sharedSettings: {
        referenceTabId: null,
        shannonPresetOverrides: {},
        shannonRadiusOverrides: {},
      },
      perTabSettingsByTabId: {},
    });

    expect(result.referenceTabId).toBe('Vanilla/relax');
    expect(result.rows).toHaveLength(16);
    expect(result.rows[0]?.isReference).toBe(true);
    expect(result.rows[15]?.relativeVolumeChangePct).toBeGreaterThan(0);

    const csv = formatBatchBenchmarkCsv(result.rows, result.referenceLabel);
    expect(csv.trimEnd().split('\n')).toHaveLength(17); // header + 16 project rows
  });
});

describe('useStructureAnalysis external reference async cleanup', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });

  it('invalidates in-flight external reference load when leaving analysis tab or unmounting', async () => {
    const projectIndex = scanProjectFiles(
      [
        { path: 'Study/Vanilla/relax/CONTCAR', size: 1200 },
        { path: 'Study/Doped/relax/CONTCAR', size: 1250 },
      ],
      { projectName: 'Study', sourceType: 'folder', projectId: 'study-1' },
    );
    const dopedTab = makeTabSource('tab-doped', 5.9, true, 'Doped/relax/CONTCAR', {
      projectNodeId: 'Doped/relax',
      projectFilePath: 'Doped/relax/CONTCAR',
    });

    const refLoadDeferred = createDeferred<{
      readonly ok: true;
      readonly structure: StructureState;
      readonly node: ProjectTreeNode;
      readonly fileEntry: ProjectFileEntry;
      readonly ioWarnings: readonly [];
      readonly usedEmptyContcarFallback: false;
    }>();
    const loadProjectNodeStructure = vi.fn(() => refLoadDeferred.promise);

    const mounted = await renderHook(
      ({ isAnalysisTabActive }) =>
        useStructureAnalysis({
          isAnalysisTabActive,
          activeTabId: 'tab-doped',
          structure: dopedTab.structure,
          formula: dopedTab.formula,
          sourceLabel: dopedTab.sourceLabel,
          analysisTabs: [dopedTab],
          projectIndex,
          projectReferenceNodeId: 'Vanilla/relax',
          loadProjectNodeStructure,
        }),
      {
        initialProps: { isAnalysisTabActive: true },
      },
    );

    expect(loadProjectNodeStructure).toHaveBeenCalledTimes(1);
    expect(mounted.result.current.isLoadingReference).toBe(true);

    // Leave Analysis tab before external reference finishes loading
    await mounted.rerender({ isAnalysisTabActive: false });
    expect(mounted.result.current.isLoadingReference).toBe(false);

    // Resolve the stale in-flight load: must be ignored
    const vanillaNode = findProjectNodeById(projectIndex.rootNodes, 'Vanilla/relax')!;
    await act(async () => {
      refLoadDeferred.resolve({
        ok: true,
        structure: makeCubicCsSnBr3(5.8),
        node: vanillaNode,
        fileEntry: vanillaNode.calculation!.structureFiles[0]!,
        ioWarnings: [],
        usedEmptyContcarFallback: false,
      });
      await flushMicrotasks(8);
    });

    expect(mounted.result.current.isLoadingReference).toBe(false);
    expect(mounted.result.current.referenceLoadError).toBeNull();
    expect(mounted.result.current.report).toBeNull();

    await mounted.unmount();
  });
});
