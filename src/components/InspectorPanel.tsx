import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MutableRefObject,
} from 'react';
import {
  BarChart3,
  Diamond,
  Eye,
  Highlighter,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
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
  DEFAULT_BOND_HIGHLIGHT_THICKNESS,
  DEFAULT_HIGHLIGHT_COLOR_HEX,
  EMPTY_HIGHLIGHT_ANNOTATIONS,
  getElementColor,
  type BondHighlightThickness,
  type HighlightAnnotationState,
  type MeasurementMode,
  type RenderAtomInstance,
  type RenderPolyhedron,
  type RenderSceneData,
  type ResolvedMeasurement,
  type VectorFieldData,
  type ViewerSettings,
} from '../viewer';
import { AnalysisPanel } from './AnalysisPanel';
import { AtomEditSection } from './AtomEditSection';
import { ControlPanel } from './ControlPanel';
import { HighlightAnnotationSection } from './HighlightAnnotationSection';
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
  readonly measurementMode?: MeasurementMode;
  readonly selectedAtomIds: ReadonlySet<string>;
  readonly hiddenAtomIds?: readonly string[];
  readonly highlightAnnotations?: HighlightAnnotationState;
  readonly lastPickedAtom: RenderAtomInstance | null;
  readonly measurementAtoms: readonly RenderAtomInstance[];
  readonly resolvedMeasurements?: readonly ResolvedMeasurement[];
  readonly pendingMeasurementAtoms?: readonly RenderAtomInstance[];
  readonly resolveElementColor?: (symbol: string) => string;
  readonly onClearMeasurement: () => void;
  readonly onRemoveMeasurement?: (id: string) => void;
  readonly onAddAtomHighlights?: (atomIds: readonly string[], colorHex: string) => void;
  readonly onAddBondHighlight?: (
    atomIdA: string,
    atomIdB: string,
    colorHex: string,
    thicknessScale: BondHighlightThickness,
  ) => void;
  readonly onAddAngleHighlight?: (
    atomIdA: string,
    vertexAtomId: string,
    atomIdC: string,
    colorHex: string,
    showSector?: boolean,
  ) => void;
  readonly onPromoteMeasurementToHighlight?: (
    measurement: ResolvedMeasurement,
    colorHex: string,
    thicknessScale?: BondHighlightThickness,
    showSector?: boolean,
  ) => void;
  readonly onToggleAngleHighlightSector?: (id: string) => void;
  readonly onRemoveHighlightAnnotation?: (kind: 'atom' | 'bond' | 'angle', id: string) => void;
  readonly onClearHighlightAnnotations?: () => void;
  readonly onSubstitute: (indices: readonly number[], newElement: string) => void;
  readonly onSetPosition: (index: number, coord: Vec3, mode: 'Direct' | 'Cartesian') => void;
  readonly onBatchShift: (indices: readonly number[], delta: Vec3, mode: 'Direct' | 'Cartesian') => void;
  readonly onSetSelectiveDynamics: (
    indices: readonly number[],
    flags: SelectiveDynamicsFlags,
  ) => void;
  readonly onClearSelection: () => void;
  readonly onShowAtoms?: (ids: readonly string[]) => void;
  readonly onShowAllAtoms?: () => void;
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
  readonly onShowAtoms?: (ids: readonly string[]) => void;
  readonly onShowAllAtoms?: () => void;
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
  const [activeHighlightColor, setActiveHighlightColor] = useState<string>(
    DEFAULT_HIGHLIGHT_COLOR_HEX,
  );
  const [activeBondThickness, setActiveBondThickness] = useState<BondHighlightThickness>(
    DEFAULT_BOND_HIGHLIGHT_THICKNESS,
  );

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

  const measurementMode: MeasurementMode = inspect.measurementMode ?? 'distance';
  const targetMeasurementPoints = measurementMode === 'angle' ? 3 : 2;
  const resolvedMeasurements = inspect.resolvedMeasurements ?? [];
  const pendingMeasurementAtoms = inspect.pendingMeasurementAtoms ?? [];
  const hasAnyMeasurements =
    resolvedMeasurements.length > 0 || pendingMeasurementAtoms.length > 0;

  const latestMeasurement = resolvedMeasurements[resolvedMeasurements.length - 1] ?? null;
  const latestMeasurementShortValue = latestMeasurement
    ? latestMeasurement.kind === 'distance'
      ? `${latestMeasurement.distance.distance.toFixed(3)} Å`
      : latestMeasurement.angle.degenerate
        ? t('inspector.angleDegenerate')
        : `${latestMeasurement.angle.angleDeg.toFixed(1)}°`
    : null;

  // Minimal single-line mobile bottom bar status: latest measurement + total count, live pick progress, or selection count (ADR-026)
  const isMeasureStatus =
    resolvedMeasurements.length > 0 ||
    (inspect.interactionMode === 'measure' && pendingMeasurementAtoms.length > 0);
  const mobileBottomStatus =
    latestMeasurementShortValue !== null
      ? t('inspector.mobileMeasureSummary', {
          value: latestMeasurementShortValue,
          count: resolvedMeasurements.length,
        })
      : inspect.interactionMode === 'measure' && pendingMeasurementAtoms.length > 0
        ? t('inspector.mobileMeasureProgress', {
            count: pendingMeasurementAtoms.length,
            target: targetMeasurementPoints,
          })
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
            onShowAtoms={display.onShowAtoms}
            onShowAllAtoms={display.onShowAllAtoms}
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
            {(inspect.interactionMode === 'measure' || hasAnyMeasurements) && (
              <section data-testid="inspector-measurement-section" className="space-y-3">
                <SectionHeader
                  title={
                    resolvedMeasurements.length > 0
                      ? `${t('inspector.measurementTitle')} (${resolvedMeasurements.length})`
                      : t('inspector.measurementTitle')
                  }
                  action={
                    hasAnyMeasurements ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={inspect.onClearMeasurement}
                        data-testid="inspector-clear-measurements-btn"
                        className="min-h-7! px-2! text-[var(--color-danger)] hover:bg-[var(--color-danger-subtle)] hover:text-[var(--color-danger)]"
                      >
                        <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{t('inspector.measurementClear')}</span>
                      </Button>
                    ) : undefined
                  }
                />

                {!hasAnyMeasurements ? (
                  <p className="text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text-muted)]">
                    {t(
                      measurementMode === 'angle'
                        ? 'inspector.measurementHintAngle'
                        : 'inspector.measurementHintDistance',
                    )}
                  </p>
                ) : (
                  <div className="space-y-3">
                    {pendingMeasurementAtoms.length > 0 && (
                      <div data-testid="inspector-pending-measurements" className="space-y-1.5">
                        <div className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
                          {t('inspector.measurementPendingTitle', {
                            count: pendingMeasurementAtoms.length,
                            target: targetMeasurementPoints,
                          })}
                        </div>
                        <ol className="space-y-1.5">
                          {pendingMeasurementAtoms.map((atom, idx) => (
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
                      </div>
                    )}

                    {resolvedMeasurements.length > 0 && (
                      <ul
                        data-testid="inspector-measurement-list"
                        className="divide-y divide-[var(--color-border)] rounded-lg bg-[var(--color-surface-subtle)] tabular-nums"
                      >
                        {resolvedMeasurements.map((rec) => {
                          if (rec.kind === 'distance') {
                            const [atomA, atomB] = rec.atoms;
                            const valueText = `${rec.distance.distance.toFixed(4)} Å`;
                            return (
                              <li
                                key={rec.id}
                                data-testid={`inspector-measurement-item-${rec.id}`}
                                className="flex items-center justify-between gap-2 px-3 py-2"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="truncate text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                                    {atomA.element} #{atomA.atomIndex + 1} - {atomB.element} #
                                    {atomB.atomIndex + 1}
                                  </div>
                                  <div className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-warning)]">
                                    {valueText}
                                  </div>
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                  {inspect.onPromoteMeasurementToHighlight && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        inspect.onPromoteMeasurementToHighlight?.(
                                          rec,
                                          activeHighlightColor,
                                          activeBondThickness,
                                          true,
                                        )
                                      }
                                      aria-label={t('inspector.measurementHighlightAria', {
                                        value: valueText,
                                      })}
                                      data-testid={`inspector-highlight-measurement-${rec.id}`}
                                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[length:var(--text-sm)] text-[var(--color-text-muted)] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-accent-subtle)] hover:text-[var(--color-accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                                    >
                                      <Highlighter className="h-3.5 w-3.5" aria-hidden="true" />
                                    </button>
                                  )}
                                  {inspect.onRemoveMeasurement && (
                                    <button
                                      type="button"
                                      onClick={() => inspect.onRemoveMeasurement?.(rec.id)}
                                      aria-label={t('inspector.measurementRemoveAria', {
                                        value: valueText,
                                      })}
                                      data-testid={`inspector-remove-measurement-${rec.id}`}
                                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[length:var(--text-sm)] text-[var(--color-text-muted)] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-danger-subtle)] hover:text-[var(--color-danger)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                                    >
                                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                                    </button>
                                  )}
                                </div>
                              </li>
                            );
                          }

                          const [atomA, atomV, atomC] = rec.atoms;
                          const valueText = rec.angle.degenerate
                            ? t('inspector.angleDegenerate')
                            : `${rec.angle.angleDeg.toFixed(2)}°`;
                          return (
                            <li
                              key={rec.id}
                              data-testid={`inspector-measurement-item-${rec.id}`}
                              className="flex items-center justify-between gap-2 px-3 py-2"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                                  ∠{atomA.element} #{atomA.atomIndex + 1} - {atomV.element} #
                                  {atomV.atomIndex + 1} - {atomC.element} #{atomC.atomIndex + 1}
                                </div>
                                <div className="flex flex-wrap items-baseline gap-x-2">
                                  <span className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-accent)]">
                                    {valueText}
                                  </span>
                                  <span className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                                    {rec.angle.d12.toFixed(3)} / {rec.angle.d23.toFixed(3)} Å
                                  </span>
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                {inspect.onPromoteMeasurementToHighlight && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      inspect.onPromoteMeasurementToHighlight?.(
                                        rec,
                                        activeHighlightColor,
                                        activeBondThickness,
                                        true,
                                      )
                                    }
                                    aria-label={t('inspector.measurementHighlightAria', {
                                      value: valueText,
                                    })}
                                    data-testid={`inspector-highlight-measurement-${rec.id}`}
                                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[length:var(--text-sm)] text-[var(--color-text-muted)] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-accent-subtle)] hover:text-[var(--color-accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                                  >
                                    <Highlighter className="h-3.5 w-3.5" aria-hidden="true" />
                                  </button>
                                )}
                                {inspect.onRemoveMeasurement && (
                                  <button
                                    type="button"
                                    onClick={() => inspect.onRemoveMeasurement?.(rec.id)}
                                    aria-label={t('inspector.measurementRemoveAria', {
                                      value: valueText,
                                    })}
                                    data-testid={`inspector-remove-measurement-${rec.id}`}
                                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[length:var(--text-sm)] text-[var(--color-text-muted)] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-danger-subtle)] hover:text-[var(--color-danger)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                                  >
                                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                                  </button>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                )}
              </section>
            )}

            {/* Presentation Highlight Annotations */}
            <HighlightAnnotationSection
              structure={inspect.structure}
              selectedAtomIds={inspect.selectedAtomIds}
              highlightAnnotations={inspect.highlightAnnotations ?? EMPTY_HIGHLIGHT_ANNOTATIONS}
              activeColorHex={activeHighlightColor}
              activeBondThickness={activeBondThickness}
              onChangeActiveColorHex={setActiveHighlightColor}
              onChangeActiveBondThickness={setActiveBondThickness}
              onAddAtomHighlights={inspect.onAddAtomHighlights}
              onAddBondHighlight={inspect.onAddBondHighlight}
              onAddAngleHighlight={inspect.onAddAngleHighlight}
              onToggleAngleSector={inspect.onToggleAngleHighlightSector}
              onRemoveAnnotation={inspect.onRemoveHighlightAnnotation}
              onClearAll={inspect.onClearHighlightAnnotations}
            />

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
              hiddenAtomIds={inspect.hiddenAtomIds}
              lastPickedAtom={inspect.lastPickedAtom}
              resolveElementColor={resolveElementColor}
              onSubstitute={inspect.onSubstitute}
              onSetPosition={inspect.onSetPosition}
              onBatchShift={inspect.onBatchShift}
              onSetSelectiveDynamics={inspect.onSetSelectiveDynamics}
              onClearSelection={inspect.onClearSelection}
              onShowAtoms={inspect.onShowAtoms}
              onShowAllAtoms={inspect.onShowAllAtoms}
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
