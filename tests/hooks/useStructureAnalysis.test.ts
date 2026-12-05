import { describe, expect, it } from 'vitest';
import {
  analyzeStructure,
  formatBatchBenchmarkCsv,
  formatBatchBenchmarkMarkdown,
} from '../../src/analysis';
import type { StructureState } from '../../src/core';
import {
  EMPTY_PER_TAB_ANALYSIS_SETTINGS,
  buildStructureAnalysisOptions,
  computeBatchBenchmarkRows,
  createInitialAnalysisStoreState,
  reconcileAnalysisStoreWithTabs,
  resolveReferenceTabSource,
  type StructureAnalysisStoreState,
  type WorkspaceTabAnalysisSource,
} from '../../src/hooks/useStructureAnalysis';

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
): WorkspaceTabAnalysisSource {
  return {
    id,
    formula: 'CsSnBr3',
    sourceLabel,
    isActive,
    structure: makeCubicCsSnBr3(a),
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
});
