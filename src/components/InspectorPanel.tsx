import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type MutableRefObject,
} from 'react';
import {
  ChevronDown,
  ChevronUp,
  PanelRightClose,
  PanelRightOpen,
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
import {
  isWithinDrawerEdgeGuard,
  useExitPresence,
  useLiquidIndicator,
  useMagneticSheet,
  useReducedMotion,
  useSwipeDismissDrawer,
  useTactilePress,
  type SheetAnchorMetrics,
} from '../motion';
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
import { SymmetryPanel } from './SymmetryPanel';
import { Button, SectionHeader } from './ui';

export type MobileSheetSnap = 'collapsed' | 'half' | 'full';

export interface InspectorPanelProps {
  readonly structure: StructureState;
  readonly formula: string;
  readonly sourceLabel: string;
  readonly sceneData: RenderSceneData;
  readonly settings: ViewerSettings;
  readonly interactionMode: InteractionMode;
  readonly selectedAtomIds: ReadonlySet<string>;
  readonly lastPickedAtom: RenderAtomInstance | null;
  readonly measurementAtoms: readonly RenderAtomInstance[];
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
  readonly symprec: number;
  readonly symmetryAnalysis: SymmetryAnalysisResult | null;
  readonly isSymmetryAnalyzing: boolean;
  readonly isSymmetryOutdated: boolean;
  readonly isStandardizing: boolean;
  readonly symmetryError: string | null;
  readonly vectorField: VectorFieldData | null;
  readonly renderedVectorCount: number;
  readonly maxVectorMagnitude: number;
  readonly xyzVacuumPadding: number;
  readonly globalElementColors: Readonly<Record<string, string>>;
  readonly applyElementColorGlobally: boolean;
  readonly resolveElementColor?: (symbol: string) => string;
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
  readonly onClearMeasurement: () => void;
  readonly onSubstitute: (indices: readonly number[], newElement: string) => void;
  readonly onSetPosition: (index: number, coord: Vec3, mode: 'Direct' | 'Cartesian') => void;
  readonly onBatchShift: (indices: readonly number[], delta: Vec3, mode: 'Direct' | 'Cartesian') => void;
  readonly onSetSelectiveDynamics: (indices: readonly number[], flags: SelectiveDynamicsFlags) => void;
  readonly onClearSelection: () => void;
  readonly onChangeSymprec: (symprec: number) => void;
  readonly onAnalyzeSymmetry: () => void;
  readonly onSelectWyckoffOrbit: (orbit: WyckoffOrbit) => void;
  readonly onStandardizeCell: (mode: 'conventional' | 'primitive') => void;
  readonly onSymmetryTabActiveChange?: (active: boolean) => void;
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

type PanelTab = 'inspect' | 'display' | 'analysis' | 'symmetry';

const TAB_CONFIG: readonly {
  readonly id: PanelTab;
  readonly labelKey:
    | 'inspector.tabInspect'
    | 'inspector.tabDisplay'
    | 'inspector.tabAnalysis'
    | 'inspector.tabSymmetry';
}[] = [
  { id: 'inspect', labelKey: 'inspector.tabInspect' },
  { id: 'display', labelKey: 'inspector.tabDisplay' },
  { id: 'analysis', labelKey: 'inspector.tabAnalysis' },
  { id: 'symmetry', labelKey: 'inspector.tabSymmetry' },
];

interface InspectorTabBarProps {
  readonly activeTab: PanelTab;
  readonly onChangeTab: (tab: PanelTab) => void;
}

function InspectorTabBar({ activeTab, onChangeTab }: InspectorTabBarProps) {
  const { t } = useI18n();
  const activeTabIndex = TAB_CONFIG.findIndex((tab) => tab.id === activeTab);
  const tabButtonRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const { containerRef, indicatorRef, registerItem } = useLiquidIndicator<
    HTMLDivElement,
    HTMLDivElement
  >({
    activeIndex: activeTabIndex >= 0 ? activeTabIndex : 0,
    itemCount: TAB_CONFIG.length,
  });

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
      className="relative grid shrink-0 grid-cols-4 border-b border-[var(--color-border)] bg-[var(--color-surface)] px-2 pt-1"
    >
      {TAB_CONFIG.map(({ id, labelKey }, index) => {
        const isActive = activeTab === id;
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
            onClick={() => onChangeTab(id)}
            onKeyDown={(event) => handleTabKeyDown(event, index)}
            className={`inline-flex items-center justify-center border-b-2 border-transparent px-1.5 py-2.5 text-[length:var(--text-sm)] font-medium leading-[1.4] whitespace-nowrap transition-[color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)] ${
              isActive
                ? 'text-[var(--color-text)]'
                : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
            }`}
          >
            <span>{t(labelKey)}</span>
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
}

export function InspectorPanel({
  structure,
  formula,
  sourceLabel,
  sceneData,
  settings,
  interactionMode,
  selectedAtomIds,
  lastPickedAtom,
  measurementAtoms,
  inspectorMode,
  open,
  onCloseOverlay,
  mobileSheetSnap,
  onChangeMobileSheetSnap,
  onMobileSheetVisualHeightChange,
  sheetAnimateToRef,
  symprec,
  symmetryAnalysis,
  isSymmetryAnalyzing,
  isSymmetryOutdated,
  isStandardizing,
  symmetryError,
  vectorField,
  renderedVectorCount,
  maxVectorMagnitude,
  xyzVacuumPadding,
  globalElementColors,
  applyElementColorGlobally,
  resolveElementColor = getElementColor,
  onUpdateSettings,
  onUpdateBondSpec,
  onAddBondSpec,
  onRemoveBondSpec,
  onResetBondSpecsAuto,
  onChangeVectorField,
  onSetApplyElementColorGlobally,
  onSetElementColor,
  onResetElementColor,
  onResetAllElementColors,
  onClearMeasurement,
  onSubstitute,
  onSetPosition,
  onBatchShift,
  onSetSelectiveDynamics,
  onClearSelection,
  onChangeSymprec,
  onAnalyzeSymmetry,
  onSelectWyckoffOrbit,
  onStandardizeCell,
  onSymmetryTabActiveChange,
  analysisReport,
  analysisTabs,
  referenceSelectValue,
  isSelfReference,
  selfReferenceKind,
  projectReferenceOption,
  siblingPoscarOption,
  isLoadingReference,
  referenceLoadError,
  sharedAnalysisSettings,
  activeTabAnalysisSettings,
  onSelectReferenceValue,
  onSetFormulaUnitsZ,
  onSetCutoffMode,
  onSetPairCutoffOverride,
  onClearPairCutoffOverrides,
  onSetCovalentScale,
  onSetSiteAssignment,
  onClearSiteAssignments,
  onSetShannonPresetOverride,
  onSetShannonRadiusOverride,
  onClearShannonOverrides,
  onSelectAnalysisAtoms,
  onAnalysisTabActiveChange,
  onOpenBatchAnalysis,
}: InspectorPanelProps) {
  const { t } = useI18n();
  const reducedMotion = useReducedMotion();
  const [activeTab, setActiveTab] = useState<PanelTab>('inspect');
  const [overlayEntered, setOverlayEntered] = useState(false);

  const isDockedMode = inspectorMode === 'docked';
  const isOverlayMode = inspectorMode === 'overlay-drawer';
  const isBottomSheetMode = inspectorMode === 'bottom-sheet';
  const isCompactLandscapeMode = inspectorMode === 'compact-landscape';

  useEffect(() => {
    onSymmetryTabActiveChange?.(activeTab === 'symmetry');
  }, [activeTab, onSymmetryTabActiveChange]);

  useEffect(() => {
    onAnalysisTabActiveChange?.(activeTab === 'analysis');
  }, [activeTab, onAnalysisTabActiveChange]);

  const magneticSheet = useMagneticSheet({
    snap: mobileSheetSnap,
    enabled: isBottomSheetMode,
    onCommitSnap: onChangeMobileSheetSnap,
    onVisualHeightChange: onMobileSheetVisualHeightChange,
  });

  useEffect(() => {
    if (!sheetAnimateToRef) return;
    sheetAnimateToRef.current = isBottomSheetMode
      ? magneticSheet.animateToSnap
      : onChangeMobileSheetSnap;
    return () => {
      sheetAnimateToRef.current = null;
    };
  }, [sheetAnimateToRef, isBottomSheetMode, magneticSheet.animateToSnap, onChangeMobileSheetSnap]);

  // Right slide-over overlay drawer lifecycle & symmetric right-swipe dismissal
  const overlayDrawerPresent = useExitPresence(
    isOverlayMode && open,
    reducedMotion ? 0 : 150,
  );
  const swipeDrawer = useSwipeDismissDrawer({
    enabled: isOverlayMode,
    open,
    side: 'right',
    onClose: onCloseOverlay,
  });

  useEffect(() => {
    if (!isOverlayMode || !open) {
      setOverlayEntered(false);
      return;
    }
    if (reducedMotion) {
      setOverlayEntered(true);
      return;
    }
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        setOverlayEntered(true);
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [isOverlayMode, open, reducedMotion]);

  // Close right overlay drawer on Escape (capture phase)
  useEffect(() => {
    if (!isOverlayMode || !open) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseOverlay();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOverlayMode, open, onCloseOverlay]);

  const handleOverlayScrimClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (typeof window !== 'undefined') {
      if (isWithinDrawerEdgeGuard(event.clientX, window.innerWidth, 'right')) {
        return;
      }
    }
    onCloseOverlay();
  };

  const landscapeOpenTactile = useTactilePress<HTMLButtonElement>({
    onClick: () => onChangeMobileSheetSnap('half'),
  });

  const handleCollapsedBarClick = () => {
    if (magneticSheet.consumeSuppressedCollapsedClick()) {
      return;
    }
    magneticSheet.animateToSnap('half');
  };

  const selectedIndices = useMemo(
    () => idsToIndices(structure, selectedAtomIds),
    [structure, selectedAtomIds],
  );

  // Match active coordination polyhedron when a single center atom is selected
  const selectedPolyhedron = useMemo<RenderPolyhedron | null>(() => {
    if (selectedIndices.length !== 1) return null;
    const polys = sceneData.polyhedra.polyhedra;
    if (polys.length === 0) return null;
    const singleIndex = selectedIndices[0]!;
    const singleAtom = structure.atoms[singleIndex];
    if (!singleAtom) return null;

    if (lastPickedAtom && lastPickedAtom.atomId === singleAtom.id) {
      const exact = polys.find((p) => p.centerInstanceKey === lastPickedAtom.instanceKey);
      if (exact) return exact;
    }
    return (
      polys.find((p) => p.centerAtomId === singleAtom.id || p.centerAtomIndex === singleIndex) ??
      null
    );
  }, [selectedIndices, structure.atoms, sceneData.polyhedra.polyhedra, lastPickedAtom]);

  const dist12 =
    measurementAtoms.length >= 2
      ? measureDistance(measurementAtoms[0]!, measurementAtoms[1]!)
      : null;
  const angle123 =
    measurementAtoms.length === 3
      ? measureAngle(measurementAtoms[0]!, measurementAtoms[1]!, measurementAtoms[2]!)
      : null;

  // Minimal single-line mobile bottom bar status: live measurement or selection count; idle stays blank
  const isMeasureStatus = interactionMode === 'measure' && measurementAtoms.length > 0;
  const mobileBottomStatus = isMeasureStatus
    ? angle123
      ? angle123.degenerate
        ? t('inspector.angleDegenerate')
        : `${angle123.angleDeg.toFixed(1)}°`
      : dist12
        ? `${dist12.distance.toFixed(3)} Å`
        : t('inspector.mobileMeasureProgress', { count: measurementAtoms.length })
    : selectedAtomIds.size > 0
      ? t('inspector.mobileSelected', { count: selectedAtomIds.size })
      : null;

  const { latticeParams } = sceneData;

  const panelBody = (
    <div className="flex h-full min-h-0 flex-col bg-[var(--color-surface)] text-[var(--color-text)]">
      {/* Tab Switcher */}
      <InspectorTabBar activeTab={activeTab} onChangeTab={setActiveTab} />

      {/* Content */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3 md:p-4">
        {activeTab === 'display' ? (
          <ControlPanel
            structure={structure}
            settings={settings}
            selectedAtomIds={selectedAtomIds}
            vectorField={vectorField}
            renderedVectorCount={renderedVectorCount}
            maxVectorMagnitude={maxVectorMagnitude}
            xyzVacuumPadding={xyzVacuumPadding}
            globalElementColors={globalElementColors}
            applyElementColorGlobally={applyElementColorGlobally}
            resolveElementColor={resolveElementColor}
            onUpdateSettings={onUpdateSettings}
            onUpdateBondSpec={onUpdateBondSpec}
            onAddBondSpec={onAddBondSpec}
            onRemoveBondSpec={onRemoveBondSpec}
            onResetBondSpecsAuto={onResetBondSpecsAuto}
            onChangeVectorField={onChangeVectorField}
            onSetApplyElementColorGlobally={onSetApplyElementColorGlobally}
            onSetElementColor={onSetElementColor}
            onResetElementColor={onResetElementColor}
            onResetAllElementColors={onResetAllElementColors}
          />
        ) : activeTab === 'symmetry' ? (
          <SymmetryPanel
            structure={structure}
            symprec={symprec}
            analysis={symmetryAnalysis}
            isAnalyzing={isSymmetryAnalyzing}
            isOutdated={isSymmetryOutdated}
            isStandardizing={isStandardizing}
            error={symmetryError}
            selectedAtomIds={selectedAtomIds}
            resolveElementColor={resolveElementColor}
            onChangeSymprec={onChangeSymprec}
            onAnalyze={onAnalyzeSymmetry}
            onSelectOrbit={onSelectWyckoffOrbit}
            onStandardize={onStandardizeCell}
          />
        ) : activeTab === 'analysis' ? (
          <AnalysisPanel
            report={analysisReport}
            sourceLabel={sourceLabel}
            analysisTabs={analysisTabs}
            referenceSelectValue={referenceSelectValue}
            isSelfReference={isSelfReference}
            selfReferenceKind={selfReferenceKind}
            projectReferenceOption={projectReferenceOption}
            siblingPoscarOption={siblingPoscarOption}
            isLoadingReference={isLoadingReference}
            referenceLoadError={referenceLoadError}
            sharedSettings={sharedAnalysisSettings}
            activeTabSettings={activeTabAnalysisSettings}
            selectedAtomIds={selectedAtomIds}
            resolveElementColor={resolveElementColor}
            onSelectReferenceValue={onSelectReferenceValue}
            onSetFormulaUnitsZ={onSetFormulaUnitsZ}
            onSetCutoffMode={onSetCutoffMode}
            onSetPairCutoffOverride={onSetPairCutoffOverride}
            onClearPairCutoffOverrides={onClearPairCutoffOverrides}
            onSetCovalentScale={onSetCovalentScale}
            onSetSiteAssignment={onSetSiteAssignment}
            onClearSiteAssignments={onClearSiteAssignments}
            onSetShannonPresetOverride={onSetShannonPresetOverride}
            onSetShannonRadiusOverride={onSetShannonRadiusOverride}
            onClearShannonOverrides={onClearShannonOverrides}
            onSelectAtoms={onSelectAnalysisAtoms}
            onOpenBatchAnalysis={onOpenBatchAnalysis}
          />
        ) : (
          <div className="space-y-5 text-[length:var(--text-body)]">
            {/* Structure Summary */}
            <section className="space-y-3">
              <div className="space-y-1">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="min-w-0 text-[length:var(--text-heading)] font-semibold leading-[1.35] tracking-[-0.015em] text-[var(--color-text)] tabular-nums">
                    {formula}
                  </h2>
                  <span
                    title={sourceLabel}
                    className="max-w-[155px] shrink-0 truncate text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
                  >
                    {sourceLabel}
                  </span>
                </div>
                {structure.comment && (
                  <p className="truncate text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                    {structure.comment}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-x-2 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
                  <span>{t('inspector.unitCellAtoms', { count: structure.atoms.length })}</span>
                  <span aria-hidden="true">·</span>
                  <span>{t('inspector.renderedAtoms', { count: sceneData.atoms.length })}</span>
                  <span aria-hidden="true">·</span>
                  <span>{t('inspector.bondsCount', { count: sceneData.bondHalves.length / 2 })}</span>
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
            {(interactionMode === 'measure' || measurementAtoms.length > 0) && (
              <section className="space-y-3">
                <SectionHeader
                  title={t('inspector.measurementTitle')}
                  action={
                    measurementAtoms.length > 0 ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={onClearMeasurement}
                        className="min-h-7! px-2! text-[var(--color-danger)] hover:bg-[var(--color-danger-subtle)] hover:text-[var(--color-danger)]"
                      >
                        <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{t('inspector.measurementClear')}</span>
                      </Button>
                    ) : undefined
                  }
                />

                {measurementAtoms.length === 0 ? (
                  <p className="text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text-muted)]">
                    {t('inspector.measurementHint')}
                  </p>
                ) : (
                  <div className="space-y-3">
                    <ol className="space-y-1.5">
                      {measurementAtoms.map((atom, idx) => (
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
              structure={structure}
              selectedAtomIds={selectedAtomIds}
              lastPickedAtom={lastPickedAtom}
              resolveElementColor={resolveElementColor}
              onSubstitute={onSubstitute}
              onSetPosition={onSetPosition}
              onBatchShift={onBatchShift}
              onSetSelectiveDynamics={onSetSelectiveDynamics}
              onClearSelection={onClearSelection}
            />
          </div>
        )}
      </div>
    </div>
  );

  const isMobileExpanded = mobileSheetSnap !== 'collapsed';
  const isVisualExpanded = magneticSheet.visualSnap !== 'collapsed';
  const isVisualFull = magneticSheet.visualSnap === 'full';
  const isPortraitBodyVisible = isMobileExpanded || magneticSheet.isTransitioning;
  const isCollapsedAtRest = mobileSheetSnap === 'collapsed' && !magneticSheet.isTransitioning;

  // 1. Docked right rail (344px, asymmetric 220ms/150ms width + GPU translate3d/opacity slide; zero md: visibility overrides)
  if (isDockedMode) {
    const dockedDurationClass = reducedMotion
      ? 'duration-0'
      : open
        ? 'duration-[220ms]'
        : 'duration-[150ms]';

    return (
      <div
        data-testid="inspector-panel-docked"
        data-inspector-mode="docked"
        data-open={open ? 'true' : 'false'}
        aria-hidden={!open || undefined}
        inert={!open}
        className={`h-full shrink-0 overflow-hidden transition-[width] ${dockedDurationClass} [transition-timing-function:var(--ease-instrument)] ${
          open ? 'w-[344px]' : 'w-0'
        }`}
      >
        <aside
          aria-label={t('inspector.desktopAsideAria')}
          className={`flex h-full w-[344px] flex-col bg-[var(--color-surface)] text-[var(--color-text)] will-change-[transform,opacity] transition-[transform,opacity] ${dockedDurationClass} [transition-timing-function:var(--ease-instrument)] ${
            open
              ? 'border-l border-[var(--color-border)] [transform:translate3d(0,0,0)] opacity-100'
              : 'pointer-events-none border-l border-transparent [transform:translate3d(100%,0,0)] opacity-0'
          }`}
        >
          {panelBody}
        </aside>
      </div>
    );
  }

  // 2. Right overlay slide-over drawer (narrow desktop & tablet split-screen)
  if (isOverlayMode) {
    if (!overlayDrawerPresent) return null;

    const drawerVisible = open && overlayEntered;
    const durationClass = reducedMotion
      ? 'duration-0'
      : drawerVisible
        ? 'duration-[220ms]'
        : 'duration-[150ms]';

    return (
      <div
        className="fixed inset-0 z-50 flex justify-end"
        role="dialog"
        aria-modal="true"
        aria-label={t('inspector.overlayDrawerAria')}
        data-testid="inspector-overlay-drawer"
        data-inspector-mode="overlay-drawer"
        onPointerDown={swipeDrawer.onPointerDown}
        onPointerMove={swipeDrawer.onPointerMove}
        onPointerUp={swipeDrawer.onPointerUp}
        onPointerCancel={swipeDrawer.onPointerCancel}
        onClickCapture={swipeDrawer.onClickCapture}
      >
        <div
          ref={swipeDrawer.scrimRef}
          aria-hidden="true"
          onClick={handleOverlayScrimClick}
          className={`fixed inset-0 touch-none bg-black/40 transition-[opacity] ${durationClass} [transition-timing-function:var(--ease-instrument)] ${
            drawerVisible ? 'opacity-100' : 'pointer-events-none opacity-0'
          }`}
        />

        <aside
          ref={swipeDrawer.drawerRef}
          className={`relative z-10 flex h-full w-[min(88vw,344px)] max-w-full touch-pan-y flex-col border-l border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] shadow-2xl will-change-transform transition-[transform] ${durationClass} [transition-timing-function:var(--ease-instrument)] ${
            drawerVisible
              ? '[transform:translate3d(0,0,0)]'
              : '[transform:translate3d(100%,0,0)]'
          }`}
        >
          <div className="flex h-10 shrink-0 touch-none items-center justify-between gap-2 border-b border-[var(--color-border)] px-3">
            <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
              <span className="min-w-0 truncate text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)] tabular-nums">
                {formula}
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
                    className={`shrink-0 text-[length:var(--text-sm)] font-medium leading-[1.4] tabular-nums ${
                      isMeasureStatus
                        ? 'text-[var(--color-warning)]'
                        : 'text-[var(--color-accent)]'
                    }`}
                  >
                    {mobileBottomStatus}
                  </span>
                </>
              )}
            </div>
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={onCloseOverlay}
              aria-label={t('inspector.closeOverlayAria')}
              title={t('inspector.closeOverlayAria')}
              data-testid="inspector-overlay-close-btn"
              className="h-8! w-8! shrink-0"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
          <div className="min-h-0 flex-1">{panelBody}</div>
        </aside>
      </div>
    );
  }

  // 3. Compact landscape phone guard (docked side drawer + floating reopen button)
  if (isCompactLandscapeMode) {
    return isMobileExpanded ? (
      <aside
        aria-label={t('inspector.mobileAsideAria')}
        data-mobile-sheet-snap="landscape-docked"
        data-inspector-mode="compact-landscape"
        className="flex h-full w-[min(320px,48vw)] shrink-0 flex-col border-l border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
      >
        <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[var(--color-border)] px-3">
          <span className="min-w-0 truncate text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)] tabular-nums">
            {formula}
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onChangeMobileSheetSnap('collapsed')}
            aria-label={t('inspector.collapseSheet')}
            className="min-h-7! shrink-0 px-2!"
          >
            <PanelRightClose className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('inspector.collapseSheet')}</span>
          </Button>
        </div>
        <div className="min-h-0 flex-1">{panelBody}</div>
      </aside>
    ) : (
      <div
        data-mobile-sheet-snap="landscape-collapsed"
        data-inspector-mode="compact-landscape"
        className="pointer-events-none fixed bottom-2 right-2 z-30"
      >
        <button
          ref={landscapeOpenTactile.ref}
          type="button"
          onPointerDown={landscapeOpenTactile.onPointerDown}
          onPointerMove={landscapeOpenTactile.onPointerMove}
          onPointerUp={landscapeOpenTactile.onPointerUp}
          onPointerCancel={landscapeOpenTactile.onPointerCancel}
          onLostPointerCapture={landscapeOpenTactile.onLostPointerCapture}
          onClick={landscapeOpenTactile.onClick}
          aria-expanded={false}
          aria-label={t('header.expandInspectorAria')}
          className="tactile-press-surface pointer-events-auto inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)]/95 px-3 py-1.5 text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)] shadow-lg backdrop-blur-sm transition-[background-color,border-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
        >
          <PanelRightOpen className="h-4 w-4 shrink-0 text-[var(--color-accent)]" aria-hidden="true" />
          <span>{t('inspector.openPanel')}</span>
        </button>
      </div>
    );
  }

  // 4. Portrait touch bottom sheet (phones and portrait tablets, zero md:hidden)
  return (
    <aside
      ref={magneticSheet.sheetRef}
      aria-label={t('inspector.mobileAsideAria')}
      data-mobile-sheet-snap={mobileSheetSnap}
      data-inspector-mode="bottom-sheet"
      className={`fixed inset-x-0 bottom-0 z-30 flex flex-col overflow-hidden border-t border-[var(--color-border)] bg-[var(--color-surface)] pb-[env(safe-area-inset-bottom)] text-[var(--color-text)] ${
        mobileSheetSnap === 'full'
          ? 'h-[78dvh] rounded-t-xl shadow-2xl'
          : mobileSheetSnap === 'half'
            ? 'h-[min(48dvh,440px)] rounded-t-xl shadow-lg'
            : magneticSheet.isTransitioning
              ? 'rounded-t-xl shadow-2xl'
              : 'h-[calc(48px+env(safe-area-inset-bottom))] shadow-lg'
      }`}
    >
      {/* Persistent fixed-height (48px) drag header bar: preserves pointer capture & prevents settle height jump */}
      <div
        role="group"
        aria-label={t('inspector.dragHandleAria')}
        onClick={isCollapsedAtRest ? handleCollapsedBarClick : undefined}
        onPointerDown={(e) =>
          magneticSheet.handleDragPointerDown(e, {
            allowInteractiveChild: isCollapsedAtRest,
          })
        }
        onPointerMove={magneticSheet.handleDragPointerMove}
        onPointerUp={magneticSheet.handleDragPointerEnd}
        onPointerCancel={magneticSheet.handleDragPointerEnd}
        className={`flex h-12 shrink-0 touch-none select-none flex-col justify-center bg-[var(--color-surface)] px-3 ${
          isPortraitBodyVisible ? 'border-b border-[var(--color-border)]' : ''
        } ${
          isCollapsedAtRest
            ? 'cursor-pointer transition-[background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)]'
            : ''
        }`}
      >
        <div
          aria-hidden="true"
          className="mx-auto mb-1 h-1 w-9 rounded-full bg-[var(--color-border-strong)]"
        />
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="min-w-0 truncate text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)] tabular-nums">
              {formula}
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
                  className={`shrink-0 text-[length:var(--text-sm)] font-medium leading-[1.4] tabular-nums ${
                    isMeasureStatus
                      ? 'text-[var(--color-warning)]'
                      : 'text-[var(--color-accent)]'
                  }`}
                >
                  {mobileBottomStatus}
                </span>
              </>
            )}
          </div>

          {/* Intent-synced cross-fading action slot: smoothly transitions on trigger/drag with zero late settle snap */}
          <div className="relative flex min-w-7 shrink-0 items-center justify-end">
            <div
              aria-hidden={!isVisualExpanded || undefined}
              className={`grid transition-[grid-template-columns,opacity,transform] [transition-duration:150ms] [transition-timing-function:var(--ease-instrument)] ${
                isVisualExpanded
                  ? 'pointer-events-auto grid-cols-[1fr] translate-x-0 opacity-100'
                  : 'pointer-events-none grid-cols-[0fr] translate-x-1 opacity-0'
              }`}
            >
              <div className="flex min-w-0 items-center gap-1 overflow-hidden whitespace-nowrap">
                <Button
                  variant="ghost"
                  size="sm"
                  tabIndex={isVisualExpanded ? 0 : -1}
                  onClick={() => magneticSheet.animateToSnap(isVisualFull ? 'half' : 'full')}
                  className="min-h-7! shrink-0 px-2!"
                >
                  <ChevronUp
                    className={`h-3.5 w-3.5 shrink-0 transition-transform [transition-duration:150ms] [transition-timing-function:var(--ease-instrument)] ${
                      isVisualFull ? 'rotate-180' : 'rotate-0'
                    }`}
                    aria-hidden="true"
                  />
                  <span>
                    {isVisualFull ? t('inspector.halfHeight') : t('inspector.expandMore')}
                  </span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  tabIndex={isVisualExpanded ? 0 : -1}
                  onClick={() => magneticSheet.animateToSnap('collapsed')}
                  className="min-h-7! shrink-0 px-2!"
                >
                  {isVisualFull ? (
                    <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span>{t('inspector.collapseSheet')}</span>
                </Button>
              </div>
            </div>

            <button
              type="button"
              tabIndex={isVisualExpanded ? -1 : 0}
              aria-hidden={isVisualExpanded || undefined}
              aria-expanded={false}
              aria-label={t('header.expandInspectorAria')}
              onClick={(e) => {
                e.stopPropagation();
                handleCollapsedBarClick();
              }}
              className={`absolute right-0 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-[var(--color-text-muted)] transition-[opacity,transform] [transition-duration:150ms] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                isVisualExpanded
                  ? 'pointer-events-none scale-90 opacity-0'
                  : 'pointer-events-auto scale-100 opacity-100'
              }`}
            >
              <ChevronUp className="h-4 w-4 shrink-0" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Persistent slot: panelBody & InspectorTabBar never unmount/remount across drag or snap transitions */}
      <div
        aria-hidden={!isPortraitBodyVisible || undefined}
        className={isPortraitBodyVisible ? 'min-h-0 flex-1' : 'hidden'}
      >
        {panelBody}
      </div>
    </aside>
  );
}
