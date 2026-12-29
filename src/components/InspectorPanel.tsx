import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MutableRefObject,
} from 'react';
import { BarChart3, Diamond, Eye, SlidersHorizontal, Trash2 } from 'lucide-react';
import type { CutoffMode, PerovskiteSiteRole, StructureAnalysisReport } from '../analysis';
import type { SelectiveDynamicsFlags, StructureState, Vec3 } from '../core';
import { idsToIndices, type InteractionMode } from '../editor';
import type { InspectorMode } from '../hooks';
import type {
  PerTabAnalysisSettings,
  ProjectReferenceCandidate,
  SharedAnalysisSettings,
  SiblingPoscarCandidate,
  WorkspaceTabAnalysisSource,
} from '../hooks/useStructureAnalysis';
import type { BondSpecPatch } from '../hooks/useViewportSettings';
import { useI18n } from '../i18n';
import { useLiquidIndicator, type SheetAnchorMetrics } from '../motion';
import type { SymmetryAnalysisResult, WyckoffOrbit } from '../symmetry';
import {
  getElementColor,
  measureAngle,
  measureDistance,
  type RenderAtomInstance,
  type RenderPolyhedron,
  type RenderSceneData,
  type VectorFieldData,
  type ViewerSettings,
} from '../viewer';
import { AnalysisPanel } from './AnalysisPanel';
import { AtomEditSection } from './AtomEditSection';
import { ControlPanel } from './ControlPanel';
import { RightPanelShell, type MobileSheetSnap } from './RightPanelShell';
import { SymmetryPanel } from './SymmetryPanel';
import { Button, SectionHeader } from './ui';

export type { MobileSheetSnap };

export interface InspectorLayoutSlice {
  readonly inspectorMode: InspectorMode;
  readonly open: boolean;
  readonly onCloseOverlay: () => void;
  readonly mobileSheetSnap: MobileSheetSnap;
  readonly onChangeMobileSheetSnap: (next: MobileSheetSnap) => void;
  readonly onMobileSheetVisualHeightChange?: (
    visualHeightPx: number,
    anchors: SheetAnchorMetrics,
  ) => void;
  readonly sheetAnimateToRef?: MutableRefObject<((next: MobileSheetSnap) => void) | null>;
}

export interface InspectorInspectSlice {
  readonly structure: StructureState;
  readonly formula: string;
  readonly sourceLabel: string;
  readonly sceneData: RenderSceneData;
  readonly interactionMode: InteractionMode;
  readonly selectedAtomIds: ReadonlySet<string>;
  readonly lastPickedAtom: RenderAtomInstance | null;
  readonly measurementAtoms: readonly RenderAtomInstance[];
  readonly resolveElementColor?: (symbol: string) => string;
  readonly onClearMeasurement: () => void;
  readonly onSubstitute: (indices: readonly number[], newElement: string) => void;
  readonly onSetPosition: (index: number, coord: Vec3, mode: 'Direct' | 'Cartesian') => void;
  readonly onBatchShift: (indices: readonly number[], delta: Vec3, mode: 'Direct' | 'Cartesian') => void;
  readonly onSetSelectiveDynamics: (
    indices: readonly number[],
    flags: SelectiveDynamicsFlags,
  ) => void;
  readonly onClearSelection: () => void;
}

export interface InspectorDisplaySlice {
  readonly settings: ViewerSettings;
  readonly vectorField: VectorFieldData | null;
  readonly renderedVectorCount: number;
  readonly maxVectorMagnitude: number;
  readonly xyzVacuumPadding: number;
  readonly globalElementColors: Readonly<Record<string, string>>;
  readonly applyElementColorGlobally: boolean;
  readonly onUpdateSettings: (patch: Partial<ViewerSettings>) => void;
  readonly onUpdateBondSpec: (id: string, patch: BondSpecPatch) => void;
  readonly onAddBondSpec: (elementA: string, elementB: string, overrides?: BondSpecPatch) => void;
  readonly onRemoveBondSpec: (id: string) => void;
  readonly onResetBondSpecsAuto: () => void;
  readonly onChangeVectorField: (next: VectorFieldData | null) => void;
  readonly onSetApplyElementColorGlobally: (enabled: boolean) => void;
  readonly onSetElementColor: (symbol: string, hex: string, applyGlobally?: boolean) => void;
  readonly onResetElementColor: (symbol: string, applyGlobally?: boolean) => void;
  readonly onResetAllElementColors: (applyGlobally?: boolean) => void;
}

export interface InspectorSymmetrySlice {
  readonly symprec: number;
  readonly symmetryAnalysis: SymmetryAnalysisResult | null;
  readonly isSymmetryAnalyzing: boolean;
  readonly isSymmetryOutdated: boolean;
  readonly isStandardizing: boolean;
  readonly symmetryError: string | null;
  readonly onChangeSymprec: (symprec: number) => void;
  readonly onAnalyzeSymmetry: () => void;
  readonly onSelectWyckoffOrbit: (orbit: WyckoffOrbit) => void;
  readonly onStandardizeCell: (mode: 'conventional' | 'primitive') => void;
  readonly onSymmetryTabActiveChange?: (active: boolean) => void;
}

export interface InspectorAnalysisSlice {
  readonly analysisReport: StructureAnalysisReport | null;
  readonly analysisTabs: readonly WorkspaceTabAnalysisSource[];
  readonly referenceSelectValue: string;
  readonly isSelfReference: boolean;
  readonly selfReferenceKind: 'project' | 'tab' | null;
  readonly projectReferenceOption: ProjectReferenceCandidate | null;
  readonly siblingPoscarOption: SiblingPoscarCandidate | null;
  readonly isLoadingReference: boolean;
  readonly referenceLoadError: string | null;
  readonly sharedAnalysisSettings: SharedAnalysisSettings;
  readonly activeTabAnalysisSettings: PerTabAnalysisSettings;
  readonly onSelectReferenceValue: (value: string) => void;
  readonly onSetFormulaUnitsZ: (z: number | undefined) => void;
  readonly onSetCutoffMode: (mode: CutoffMode | undefined) => void;
  readonly onSetPairCutoffOverride: (pairKey: string, value: number | undefined) => void;
  readonly onClearPairCutoffOverrides: () => void;
  readonly onSetCovalentScale: (scale: number | undefined) => void;
  readonly onSetSiteAssignment: (element: string, role: PerovskiteSiteRole | undefined) => void;
  readonly onClearSiteAssignments: () => void;
  readonly onSetShannonPresetOverride: (element: string, presetId: string | undefined) => void;
  readonly onSetShannonRadiusOverride: (element: string, radius: number | undefined) => void;
  readonly onClearShannonOverrides: () => void;
  readonly onSelectAnalysisAtoms: (atomIds: readonly string[]) => void;
  readonly onAnalysisTabActiveChange?: (active: boolean) => void;
  readonly onOpenBatchAnalysis?: () => void;
}

export interface InspectorPanelProps {
  readonly layout: InspectorLayoutSlice;
  readonly inspect: InspectorInspectSlice;
  readonly display: InspectorDisplaySlice;
  readonly symmetry: InspectorSymmetrySlice;
  readonly analysis: InspectorAnalysisSlice;
}

type PanelTab = 'inspect' | 'display' | 'analysis' | 'symmetry';

export const INSPECTOR_TABS_ICON_ONLY_WIDTH_PX = 300;

const TAB_CONFIG: readonly {
  readonly id: PanelTab;
  readonly labelKey:
    | 'inspector.tabInspect'
    | 'inspector.tabDisplay'
    | 'inspector.tabAnalysis'
    | 'inspector.tabSymmetry';
  readonly icon: typeof Eye;
}[] = [
  { id: 'inspect', labelKey: 'inspector.tabInspect', icon: Eye },
  { id: 'display', labelKey: 'inspector.tabDisplay', icon: SlidersHorizontal },
  { id: 'analysis', labelKey: 'inspector.tabAnalysis', icon: BarChart3 },
  { id: 'symmetry', labelKey: 'inspector.tabSymmetry', icon: Diamond },
];

export interface InspectorTabBarProps {
  readonly activeTab: PanelTab;
  readonly inspectorMode: InspectorMode;
  readonly onChangeTab: (tab: PanelTab) => void;
}

export const InspectorTabBar = memo(function InspectorTabBar({
  activeTab,
  inspectorMode,
  onChangeTab,
}: InspectorTabBarProps) {
  const { t } = useI18n();
  const activeTabIndex = TAB_CONFIG.findIndex((tab) => tab.id === activeTab);
  const tabButtonRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [barWidth, setBarWidth] = useState<number | null>(null);
  const { containerRef, indicatorRef, registerItem } = useLiquidIndicator<
    HTMLDivElement,
    HTMLDivElement
  >({
    activeIndex: activeTabIndex >= 0 ? activeTabIndex : 0,
    itemCount: TAB_CONFIG.length,
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateWidth = (rawWidth: number) => {
      if (!Number.isFinite(rawWidth) || rawWidth <= 0) return;
      const rounded = Math.round(rawWidth);
      setBarWidth((prev) => (prev === rounded ? prev : rounded));
    };

    const initialWidth = typeof el.clientWidth === 'number' ? el.clientWidth : 0;
    updateWidth(initialWidth);

    if (typeof ResizeObserver === 'undefined') {
      return;
    }

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      const measured =
        entry && entry.contentRect && entry.contentRect.width > 0
          ? entry.contentRect.width
          : typeof el.clientWidth === 'number'
            ? el.clientWidth
            : 0;
      updateWidth(measured);
    });

    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [containerRef]);

  const isIconOnly =
    inspectorMode === 'compact-landscape' ||
    (barWidth !== null && barWidth < INSPECTOR_TABS_ICON_ONLY_WIDTH_PX);

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const count = TAB_CONFIG.length;
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % count;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + count) % count;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = count - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const target = TAB_CONFIG[nextIndex];
    if (!target) return;
    onChangeTab(target.id);
    tabButtonRefs.current[nextIndex]?.focus();
  };

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={t('inspector.tabsAria')}
      data-testid="inspector-tab-bar"
      data-icon-only={isIconOnly ? 'true' : 'false'}
      className="relative grid shrink-0 grid-cols-4 border-b border-[var(--color-border)] bg-[var(--color-surface)] px-2 pt-1"
    >
      {TAB_CONFIG.map(({ id, labelKey, icon: Icon }, index) => {
        const isActive = activeTab === id;
        const label = t(labelKey);
        return (
          <button
            key={id}
            ref={(el) => {
              tabButtonRefs.current[index] = el;
              registerItem(index, el);
            }}
            type="button"
            role="tab"
            tabIndex={isActive ? 0 : -1}
            aria-selected={isActive}
            aria-label={isIconOnly ? label : undefined}
            title={label}
            data-tab-id={id}
            data-icon-only={isIconOnly ? 'true' : 'false'}
            onClick={() => onChangeTab(id)}
            onKeyDown={(event) => handleTabKeyDown(event, index)}
            className={`inline-flex min-h-9 min-w-0 items-center justify-center gap-1 overflow-hidden border-b-2 border-transparent px-1.5 py-2 text-[length:var(--text-sm)] font-medium leading-[1.4] whitespace-nowrap transition-[color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)] ${
              isActive
                ? 'text-[var(--color-text)]'
                : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
            }`}
          >
            <Icon
              className={`${isIconOnly ? 'h-4 w-4' : 'h-3.5 w-3.5'} shrink-0`}
              aria-hidden="true"
            />
            {!isIconOnly && <span className="min-w-0 truncate">{label}</span>}
          </button>
        );
      })}
      <div
        ref={indicatorRef}
        aria-hidden="true"
        className="pointer-events-none absolute bottom-0 left-0 h-0.5 bg-[var(--color-accent)] opacity-0"
      />
    </div>
  );
});

export const InspectorPanel = memo(function InspectorPanel({
  layout,
  inspect,
  display,
  symmetry,
  analysis,
}: InspectorPanelProps) {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<PanelTab>('inspect');

  const resolveElementColor = inspect.resolveElementColor ?? getElementColor;
  const { onSymmetryTabActiveChange } = symmetry;
  const { onAnalysisTabActiveChange } = analysis;

  useEffect(() => {
    onSymmetryTabActiveChange?.(activeTab === 'symmetry');
  }, [activeTab, onSymmetryTabActiveChange]);

  useEffect(() => {
    onAnalysisTabActiveChange?.(activeTab === 'analysis');
  }, [activeTab, onAnalysisTabActiveChange]);

  const selectedIndices = useMemo(
    () => idsToIndices(inspect.structure, inspect.selectedAtomIds),
    [inspect.structure, inspect.selectedAtomIds],
  );

  // Match active coordination polyhedron when a single center atom is selected
  const selectedPolyhedron = useMemo<RenderPolyhedron | null>(() => {
    if (selectedIndices.length !== 1) return null;
    const polys = inspect.sceneData.polyhedra.polyhedra;
    if (polys.length === 0) return null;
    const singleIndex = selectedIndices[0];
    if (singleIndex === undefined) return null;
    const singleAtom = inspect.structure.atoms[singleIndex];
    if (!singleAtom) return null;

    if (inspect.lastPickedAtom && inspect.lastPickedAtom.atomId === singleAtom.id) {
      const exact = polys.find((p) => p.centerInstanceKey === inspect.lastPickedAtom?.instanceKey);
      if (exact) return exact;
    }
    return (
      polys.find((p) => p.centerAtomId === singleAtom.id || p.centerAtomIndex === singleIndex) ??
      null
    );
  }, [
    selectedIndices,
    inspect.structure.atoms,
    inspect.sceneData.polyhedra.polyhedra,
    inspect.lastPickedAtom,
  ]);

  const firstMeasureAtom = inspect.measurementAtoms[0];
  const secondMeasureAtom = inspect.measurementAtoms[1];
  const thirdMeasureAtom = inspect.measurementAtoms[2];

  const dist12 =
    firstMeasureAtom && secondMeasureAtom
      ? measureDistance(firstMeasureAtom, secondMeasureAtom)
      : null;
  const angle123 =
    firstMeasureAtom && secondMeasureAtom && thirdMeasureAtom
      ? measureAngle(firstMeasureAtom, secondMeasureAtom, thirdMeasureAtom)
      : null;

  // Minimal single-line mobile bottom bar status: live measurement or selection count; idle stays blank
  const isMeasureStatus =
    inspect.interactionMode === 'measure' && inspect.measurementAtoms.length > 0;
  const mobileBottomStatus = isMeasureStatus
    ? angle123
      ? angle123.degenerate
        ? t('inspector.angleDegenerate')
        : `${angle123.angleDeg.toFixed(1)}°`
      : dist12
        ? `${dist12.distance.toFixed(3)} Å`
        : t('inspector.mobileMeasureProgress', { count: inspect.measurementAtoms.length })
    : inspect.selectedAtomIds.size > 0
      ? t('inspector.mobileSelected', { count: inspect.selectedAtomIds.size })
      : null;

  const { latticeParams } = inspect.sceneData;

  const panelBody = (
    <div className="flex h-full min-h-0 flex-col bg-[var(--color-surface)] text-[var(--color-text)]">
      {/* Tab Switcher */}
      <InspectorTabBar
        activeTab={activeTab}
        inspectorMode={layout.inspectorMode}
        onChangeTab={setActiveTab}
      />

      {/* Content */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3 md:p-4">
        {activeTab === 'display' ? (
          <ControlPanel
            structure={inspect.structure}
            settings={display.settings}
            selectedAtomIds={inspect.selectedAtomIds}
            vectorField={display.vectorField}
            renderedVectorCount={display.renderedVectorCount}
            maxVectorMagnitude={display.maxVectorMagnitude}
            xyzVacuumPadding={display.xyzVacuumPadding}
            globalElementColors={display.globalElementColors}
            applyElementColorGlobally={display.applyElementColorGlobally}
            resolveElementColor={resolveElementColor}
            onUpdateSettings={display.onUpdateSettings}
            onUpdateBondSpec={display.onUpdateBondSpec}
            onAddBondSpec={display.onAddBondSpec}
            onRemoveBondSpec={display.onRemoveBondSpec}
            onResetBondSpecsAuto={display.onResetBondSpecsAuto}
            onChangeVectorField={display.onChangeVectorField}
            onSetApplyElementColorGlobally={display.onSetApplyElementColorGlobally}
            onSetElementColor={display.onSetElementColor}
            onResetElementColor={display.onResetElementColor}
            onResetAllElementColors={display.onResetAllElementColors}
          />
        ) : activeTab === 'symmetry' ? (
          <SymmetryPanel
            structure={inspect.structure}
            symprec={symmetry.symprec}
            analysis={symmetry.symmetryAnalysis}
            isAnalyzing={symmetry.isSymmetryAnalyzing}
            isOutdated={symmetry.isSymmetryOutdated}
            isStandardizing={symmetry.isStandardizing}
            error={symmetry.symmetryError}
            selectedAtomIds={inspect.selectedAtomIds}
            resolveElementColor={resolveElementColor}
            onChangeSymprec={symmetry.onChangeSymprec}
            onAnalyze={symmetry.onAnalyzeSymmetry}
            onSelectOrbit={symmetry.onSelectWyckoffOrbit}
            onStandardize={symmetry.onStandardizeCell}
          />
        ) : activeTab === 'analysis' ? (
          <AnalysisPanel
            report={analysis.analysisReport}
            sourceLabel={inspect.sourceLabel}
            analysisTabs={analysis.analysisTabs}
            referenceSelectValue={analysis.referenceSelectValue}
            isSelfReference={analysis.isSelfReference}
            selfReferenceKind={analysis.selfReferenceKind}
            projectReferenceOption={analysis.projectReferenceOption}
            siblingPoscarOption={analysis.siblingPoscarOption}
            isLoadingReference={analysis.isLoadingReference}
            referenceLoadError={analysis.referenceLoadError}
            sharedSettings={analysis.sharedAnalysisSettings}
            activeTabSettings={analysis.activeTabAnalysisSettings}
            selectedAtomIds={inspect.selectedAtomIds}
            resolveElementColor={resolveElementColor}
            onSelectReferenceValue={analysis.onSelectReferenceValue}
            onSetFormulaUnitsZ={analysis.onSetFormulaUnitsZ}
            onSetCutoffMode={analysis.onSetCutoffMode}
            onSetPairCutoffOverride={analysis.onSetPairCutoffOverride}
            onClearPairCutoffOverrides={analysis.onClearPairCutoffOverrides}
            onSetCovalentScale={analysis.onSetCovalentScale}
            onSetSiteAssignment={analysis.onSetSiteAssignment}
            onClearSiteAssignments={analysis.onClearSiteAssignments}
            onSetShannonPresetOverride={analysis.onSetShannonPresetOverride}
            onSetShannonRadiusOverride={analysis.onSetShannonRadiusOverride}
            onClearShannonOverrides={analysis.onClearShannonOverrides}
            onSelectAtoms={analysis.onSelectAnalysisAtoms}
            onOpenBatchAnalysis={analysis.onOpenBatchAnalysis}
          />
        ) : (
          <div className="space-y-5 text-[length:var(--text-body)]">
            {/* Structure Summary */}
            <section className="space-y-3">
              <div className="space-y-1">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="min-w-0 text-[length:var(--text-heading)] font-semibold leading-[1.35] tracking-[-0.015em] text-[var(--color-text)] tabular-nums">
                    {inspect.formula}
                  </h2>
                  <span
                    title={inspect.sourceLabel}
                    className="max-w-[155px] shrink-0 truncate text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
                  >
                    {inspect.sourceLabel}
                  </span>
                </div>
                {inspect.structure.comment && (
                  <p className="truncate text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                    {inspect.structure.comment}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-x-2 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
                  <span>
                    {t('inspector.unitCellAtoms', { count: inspect.structure.atoms.length })}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {t('inspector.renderedAtoms', { count: inspect.sceneData.atoms.length })}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {t('inspector.bondsCount', {
                      count: inspect.sceneData.bondHalves.length / 2,
                    })}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-x-3 gap-y-2.5 border-t border-[var(--color-border)] pt-3 tabular-nums">
                <div>
                  <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                    a (Å)
                  </div>
                  <div className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
                    {latticeParams.a.toFixed(3)}
                  </div>
                </div>
                <div>
                  <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                    b (Å)
                  </div>
                  <div className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
                    {latticeParams.b.toFixed(3)}
                  </div>
                </div>
                <div>
                  <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                    c (Å)
                  </div>
                  <div className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
                    {latticeParams.c.toFixed(3)}
                  </div>
                </div>
                <div>
                  <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                    α (°)
                  </div>
                  <div className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
                    {latticeParams.alpha.toFixed(2)}
                  </div>
                </div>
                <div>
                  <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                    β (°)
                  </div>
                  <div className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
                    {latticeParams.beta.toFixed(2)}
                  </div>
                </div>
                <div>
                  <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                    γ (°)
                  </div>
                  <div className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
                    {latticeParams.gamma.toFixed(2)}
                  </div>
                </div>
                <div className="col-span-3 flex items-baseline justify-between border-t border-[var(--color-border)] pt-2.5">
                  <span className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                    {t('inspector.cellVolume')}
                  </span>
                  <span className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
                    {latticeParams.volume.toFixed(2)} Å³
                  </span>
                </div>
              </div>
            </section>

            {/* Measurement Section */}
            {(inspect.interactionMode === 'measure' || inspect.measurementAtoms.length > 0) && (
              <section className="space-y-3">
                <SectionHeader
                  title={t('inspector.measurementTitle')}
                  action={
                    inspect.measurementAtoms.length > 0 ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={inspect.onClearMeasurement}
                        className="min-h-7! px-2! text-[var(--color-danger)] hover:bg-[var(--color-danger-subtle)] hover:text-[var(--color-danger)]"
                      >
                        <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{t('inspector.measurementClear')}</span>
                      </Button>
                    ) : undefined
                  }
                />

                {inspect.measurementAtoms.length === 0 ? (
                  <p className="text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text-muted)]">
                    {t('inspector.measurementHint')}
                  </p>
                ) : (
                  <div className="space-y-3">
                    <ol className="space-y-1.5">
                      {inspect.measurementAtoms.map((atom, idx) => (
                        <li
                          key={`${atom.instanceKey}-${idx}`}
                          className="flex items-center justify-between text-[length:var(--text-sm)] leading-[1.4] tabular-nums"
                        >
                          <span className="flex items-center gap-2">
                            <span className="font-semibold text-[var(--color-warning)]">
                              P{idx + 1}
                            </span>
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                              style={{ backgroundColor: resolveElementColor(atom.element) }}
                              aria-hidden="true"
                            />
                            <span className="font-medium text-[var(--color-text)]">
                              {atom.element} #{atom.atomIndex + 1}
                            </span>
                          </span>
                          <span className="text-[var(--color-text-muted)]">
                            [{atom.imageShift.join(', ')}]
                          </span>
                        </li>
                      ))}
                    </ol>

                    {dist12 && (
                      <div className="space-y-2 rounded-lg bg-[var(--color-surface-subtle)] p-3 tabular-nums">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                            d(P1-P2)
                          </span>
                          <span className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-warning)]">
                            {dist12.distance.toFixed(4)} Å
                          </span>
                        </div>
                        {angle123 && (
                          <>
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                                d(P2-P3)
                              </span>
                              <span className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-warning)]">
                                {angle123.d23.toFixed(4)} Å
                              </span>
                            </div>
                            <div className="flex items-baseline justify-between gap-2 border-t border-[var(--color-border)] pt-2">
                              <span className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                                ∠P1-P2-P3
                              </span>
                              <span className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-accent)]">
                                {angle123.degenerate
                                  ? t('inspector.angleDegenerate')
                                  : `${angle123.angleDeg.toFixed(2)}°`}
                              </span>
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </section>
            )}

            {/* Coordination Polyhedron Metrics (when selected atom is an active polyhedron center) */}
            {selectedPolyhedron && (
              <section data-testid="polyhedron-metrics-card" className="space-y-3">
                <SectionHeader
                  title={t('inspector.polyhedronTitle')}
                  action={
                    <span className="inline-flex items-center gap-1.5 text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-sm border border-black/20"
                        style={{ backgroundColor: selectedPolyhedron.colorHex }}
                        aria-hidden="true"
                      />
                      <span>
                        {selectedPolyhedron.centerElement}-{selectedPolyhedron.ligandElement}
                      </span>
                    </span>
                  }
                />

                <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 rounded-lg bg-[var(--color-surface-subtle)] p-3 tabular-nums">
                  <div>
                    <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                      {t('inspector.polyhedronCn')}
                    </div>
                    <div className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
                      {selectedPolyhedron.metrics.coordinationNumber}
                    </div>
                  </div>
                  <div>
                    <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                      {t('inspector.polyhedronAvgBond')}
                    </div>
                    <div className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
                      {selectedPolyhedron.metrics.avgBondLength.toFixed(4)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                      {t('inspector.polyhedronDistortion')}
                    </div>
                    <div className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
                      {selectedPolyhedron.metrics.distortionIndex.toFixed(5)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                      {t('inspector.polyhedronVolume')}
                    </div>
                    <div className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
                      {selectedPolyhedron.metrics.volume.toFixed(3)}
                    </div>
                  </div>
                  <div className="col-span-2 flex items-baseline justify-between gap-2 border-t border-[var(--color-border)] pt-2 text-[length:var(--text-sm)] leading-[1.4]">
                    <span className="text-[var(--color-text-muted)]">
                      {t('inspector.polyhedronMinMax')}
                    </span>
                    <span className="font-medium text-[var(--color-text)]">
                      {selectedPolyhedron.metrics.minBondLength.toFixed(3)} /{' '}
                      {selectedPolyhedron.metrics.maxBondLength.toFixed(3)} Å
                    </span>
                  </div>
                </div>
              </section>
            )}

            {/* Interactive Atom Editor (Single & Multi Selection) */}
            <AtomEditSection
              structure={inspect.structure}
              selectedAtomIds={inspect.selectedAtomIds}
              lastPickedAtom={inspect.lastPickedAtom}
              resolveElementColor={resolveElementColor}
              onSubstitute={inspect.onSubstitute}
              onSetPosition={inspect.onSetPosition}
              onBatchShift={inspect.onBatchShift}
              onSetSelectiveDynamics={inspect.onSetSelectiveDynamics}
              onClearSelection={inspect.onClearSelection}
            />
          </div>
        )}
      </div>
    </div>
  );

  const statusToneClass = isMeasureStatus
    ? 'text-[var(--color-warning)]'
    : 'text-[var(--color-accent)]';

  const overlayHeaderContent = (
    <>
      <span className="min-w-0 truncate text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)] tabular-nums">
        {inspect.formula}
      </span>
      {mobileBottomStatus && (
        <>
          <span
            aria-hidden="true"
            className="shrink-0 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
          >
            ·
          </span>
          <span
            className={`shrink-0 text-[length:var(--text-sm)] font-medium leading-[1.4] tabular-nums ${statusToneClass}`}
          >
            {mobileBottomStatus}
          </span>
        </>
      )}
    </>
  );

  const compactHeaderContent = (
    <span className="min-w-0 truncate text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)] tabular-nums">
      {inspect.formula}
    </span>
  );

  const bottomSheetHeaderContent = (
    <>
      <span className="min-w-0 truncate text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)] tabular-nums">
        {inspect.formula}
      </span>
      {mobileBottomStatus && (
        <>
          <span
            aria-hidden="true"
            className="shrink-0 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
          >
            ·
          </span>
          <span
            data-testid="mobile-sheet-status"
            className={`shrink-0 text-[length:var(--text-sm)] font-medium leading-[1.4] tabular-nums ${statusToneClass}`}
          >
            {mobileBottomStatus}
          </span>
        </>
      )}
    </>
  );

  return (
    <RightPanelShell
      inspectorMode={layout.inspectorMode}
      open={layout.open}
      onCloseOverlay={layout.onCloseOverlay}
      mobileSheetSnap={layout.mobileSheetSnap}
      onChangeMobileSheetSnap={layout.onChangeMobileSheetSnap}
      onMobileSheetVisualHeightChange={layout.onMobileSheetVisualHeightChange}
      sheetAnimateToRef={layout.sheetAnimateToRef}
      dockedTestId="inspector-panel-docked"
      overlayTestId="inspector-overlay-drawer"
      overlayCloseTestId="inspector-overlay-close-btn"
      desktopAsideAriaLabel={t('inspector.desktopAsideAria')}
      overlayDrawerAriaLabel={t('inspector.overlayDrawerAria')}
      overlayCloseAriaLabel={t('inspector.closeOverlayAria')}
      mobileAsideAriaLabel={t('inspector.mobileAsideAria')}
      compactOpenButtonLabel={t('inspector.openPanel')}
      overlayHeaderContent={overlayHeaderContent}
      compactHeaderContent={compactHeaderContent}
      bottomSheetHeaderContent={bottomSheetHeaderContent}
    >
      {panelBody}
    </RightPanelShell>
  );
});
