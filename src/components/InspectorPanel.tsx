import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Info,
  PanelRightClose,
  PanelRightOpen,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { SelectiveDynamicsFlags, StructureState, Vec3 } from '../core';
import { idsToIndices, type InteractionMode } from '../editor';
import { useI18n } from '../i18n';
import { useLiquidIndicator, type ThemeTransitionOrigin } from '../motion';
import type { SymmetryAnalysisResult, WyckoffOrbit } from '../symmetry';
import {
  getElementColor,
  measureAngle,
  measureDistance,
  type RenderAtomInstance,
  type RenderPolyhedron,
  type RenderSceneData,
  type ThemeMode,
  type VectorFieldData,
  type ViewerSettings,
} from '../viewer';
import { AtomEditSection } from './AtomEditSection';
import { ControlPanel } from './ControlPanel';
import { SymmetryPanel } from './SymmetryPanel';
import { Button, SectionHeader } from './ui';

export type MobileSheetSnap = 'collapsed' | 'half' | 'full';

const SHEET_DRAG_THRESHOLD_PX = 36;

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
  readonly desktopOpen: boolean;
  readonly mobileSheetSnap: MobileSheetSnap;
  readonly isCompactLandscape: boolean;
  readonly onChangeMobileSheetSnap: (next: MobileSheetSnap) => void;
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
  readonly onUpdateSettings: (patch: Partial<ViewerSettings>) => void;
  readonly onChangeTheme?: (
    theme: ThemeMode,
    origin: ThemeTransitionOrigin | null,
  ) => void;
  readonly onChangeVectorField: (next: VectorFieldData | null) => void;
  readonly onSetCustomCutoff: (pairKey: string, value: number | undefined) => void;
  readonly onClearCustomCutoffs: () => void;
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
}

type PanelTab = 'inspect' | 'display' | 'symmetry';

const TAB_CONFIG: readonly {
  readonly id: PanelTab;
  readonly labelKey: 'inspector.tabInspect' | 'inspector.tabDisplay' | 'inspector.tabSymmetry';
  readonly Icon: typeof Info;
}[] = [
  { id: 'inspect', labelKey: 'inspector.tabInspect', Icon: Info },
  { id: 'display', labelKey: 'inspector.tabDisplay', Icon: SlidersHorizontal },
  { id: 'symmetry', labelKey: 'inspector.tabSymmetry', Icon: Sparkles },
];

interface InspectorTabBarProps {
  readonly activeTab: PanelTab;
  readonly onChangeTab: (tab: PanelTab) => void;
}

function InspectorTabBar({ activeTab, onChangeTab }: InspectorTabBarProps) {
  const { t } = useI18n();
  const activeTabIndex = TAB_CONFIG.findIndex((tab) => tab.id === activeTab);
  const { containerRef, indicatorRef, registerItem } = useLiquidIndicator<
    HTMLDivElement,
    HTMLDivElement
  >({
    activeIndex: activeTabIndex >= 0 ? activeTabIndex : 0,
    itemCount: TAB_CONFIG.length,
  });

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={t('inspector.tabsAria')}
      className="relative grid shrink-0 grid-cols-3 border-b border-[var(--color-border)] bg-[var(--color-surface)] px-2 pt-1"
    >
      {TAB_CONFIG.map(({ id, labelKey, Icon }, index) => {
        const isActive = activeTab === id;
        return (
          <button
            key={id}
            ref={(el) => registerItem(index, el)}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChangeTab(id)}
            className={`inline-flex items-center justify-center gap-1.5 border-b-2 border-transparent px-2 py-2.5 text-[length:var(--text-body)] font-medium leading-[1.4] whitespace-nowrap transition-[color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)] ${
              isActive
                ? 'text-[var(--color-text)]'
                : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
            }`}
          >
            <Icon
              className={`h-4 w-4 shrink-0 ${
                isActive ? 'text-[var(--color-accent)]' : 'text-[var(--color-text-muted)]'
              }`}
              aria-hidden="true"
            />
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
  desktopOpen,
  mobileSheetSnap,
  isCompactLandscape,
  onChangeMobileSheetSnap,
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
  onUpdateSettings,
  onChangeTheme,
  onChangeVectorField,
  onSetCustomCutoff,
  onClearCustomCutoffs,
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
}: InspectorPanelProps) {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<PanelTab>('inspect');
  const dragStartRef = useRef<{ readonly pointerId: number; readonly startY: number } | null>(null);
  const suppressCollapsedClickRef = useRef(false);

  useEffect(() => {
    onSymmetryTabActiveChange?.(activeTab === 'symmetry');
  }, [activeTab, onSymmetryTabActiveChange]);

  const releasePointerCaptureSafe = (el: HTMLElement, pointerId: number) => {
    try {
      if (el.hasPointerCapture(pointerId)) {
        el.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore synthetic/non-captured pointer events
    }
  };

  const handleCollapsedPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    suppressCollapsedClickRef.current = false;
    dragStartRef.current = { pointerId: e.pointerId, startY: e.clientY };
  };

  const handleCollapsedPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const start = dragStartRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    const deltaY = e.clientY - start.startY;
    if (Math.abs(deltaY) < SHEET_DRAG_THRESHOLD_PX) return;
    suppressCollapsedClickRef.current = true;
    dragStartRef.current = null;
    if (deltaY <= -SHEET_DRAG_THRESHOLD_PX) {
      onChangeMobileSheetSnap('half');
    }
  };

  const handleCollapsedPointerEnd = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const start = dragStartRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    const deltaY = e.clientY - start.startY;
    dragStartRef.current = null;
    if (deltaY <= -SHEET_DRAG_THRESHOLD_PX) {
      suppressCollapsedClickRef.current = true;
      onChangeMobileSheetSnap('half');
    }
  };

  const handleCollapsedBarClick = () => {
    if (suppressCollapsedClickRef.current) {
      suppressCollapsedClickRef.current = false;
      return;
    }
    onChangeMobileSheetSnap('half');
  };

  const handleSheetHandlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if ((e.target as HTMLElement).closest('button')) return;
    dragStartRef.current = { pointerId: e.pointerId, startY: e.clientY };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture errors in synthetic test environments
    }
  };

  const handleSheetHandlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    const deltaY = e.clientY - start.startY;
    if (Math.abs(deltaY) < SHEET_DRAG_THRESHOLD_PX) return;

    dragStartRef.current = null;
    releasePointerCaptureSafe(e.currentTarget, e.pointerId);

    if (deltaY <= -SHEET_DRAG_THRESHOLD_PX) {
      if (mobileSheetSnap === 'half') {
        onChangeMobileSheetSnap('full');
      } else if (mobileSheetSnap === 'collapsed') {
        onChangeMobileSheetSnap('half');
      }
    } else if (deltaY >= SHEET_DRAG_THRESHOLD_PX) {
      if (mobileSheetSnap === 'full') {
        onChangeMobileSheetSnap('half');
      } else if (mobileSheetSnap === 'half') {
        onChangeMobileSheetSnap('collapsed');
      }
    }
  };

  const handleSheetHandlePointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    dragStartRef.current = null;
    releasePointerCaptureSafe(e.currentTarget, e.pointerId);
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

  const { latticeParams } = sceneData;

  const mobileSummary = useMemo(() => {
    if (selectedIndices.length > 1) {
      return t('inspector.mobileSelectedMultiple', { count: selectedIndices.length });
    }
    if (selectedIndices.length === 1) {
      const idx = selectedIndices[0]!;
      const atom = structure.atoms[idx];
      if (atom) return `${atom.element} #${idx + 1}`;
    }
    return t('inspector.mobileSummary', {
      count: structure.atoms.length,
      volume: latticeParams.volume.toFixed(1),
    });
  }, [selectedIndices, structure.atoms, latticeParams.volume, t]);

  const panelBody = (
    <div className="flex h-full min-h-0 flex-col bg-[var(--color-surface)] text-[var(--color-text)]">
      {/* Tab Switcher */}
      <InspectorTabBar activeTab={activeTab} onChangeTab={setActiveTab} />

      {/* Content */}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {activeTab === 'display' ? (
          <ControlPanel
            structure={structure}
            settings={settings}
            selectedAtomIds={selectedAtomIds}
            vectorField={vectorField}
            renderedVectorCount={renderedVectorCount}
            maxVectorMagnitude={maxVectorMagnitude}
            xyzVacuumPadding={xyzVacuumPadding}
            onUpdateSettings={onUpdateSettings}
            onChangeTheme={onChangeTheme}
            onChangeVectorField={onChangeVectorField}
            onSetCustomCutoff={onSetCustomCutoff}
            onClearCustomCutoffs={onClearCustomCutoffs}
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
            onChangeSymprec={onChangeSymprec}
            onAnalyze={onAnalyzeSymmetry}
            onSelectOrbit={onSelectWyckoffOrbit}
            onStandardize={onStandardizeCell}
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
                              style={{ backgroundColor: getElementColor(atom.element) }}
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

  const renderMobileHandleBar = (snap: 'half' | 'full') => (
    <div
      role="group"
      aria-label={t('inspector.dragHandleAria')}
      onPointerDown={handleSheetHandlePointerDown}
      onPointerMove={handleSheetHandlePointerMove}
      onPointerUp={handleSheetHandlePointerEnd}
      onPointerCancel={handleSheetHandlePointerEnd}
      className="shrink-0 touch-none select-none border-b border-[var(--color-border)] bg-[var(--color-surface)] px-3 pb-1.5 pt-1.5"
    >
      <div
        aria-hidden="true"
        className="mx-auto mb-1.5 h-1 w-9 rounded-full bg-[var(--color-border-strong)]"
      />
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="whitespace-nowrap text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)] tabular-nums">
            {formula}
          </span>
          <span aria-hidden="true" className="text-[var(--color-text-muted)]">
            ·
          </span>
          <span className="truncate text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
            {mobileSummary}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {snap === 'half' ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onChangeMobileSheetSnap('full')}
              className="min-h-7! px-2!"
            >
              <ChevronUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('inspector.expandMore')}</span>
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onChangeMobileSheetSnap('half')}
              className="min-h-7! px-2!"
            >
              <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('inspector.halfHeight')}</span>
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onChangeMobileSheetSnap('collapsed')}
            className="min-h-7! px-2!"
          >
            {snap === 'half' ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{t('inspector.collapseSheet')}</span>
          </Button>
        </div>
      </div>
    </div>
  );

  const isMobileExpanded = mobileSheetSnap !== 'collapsed';

  return (
    <>
      {/* Desktop (>= 768px): Collapsible right inspector sidebar */}
      {desktopOpen && (
        <aside
          aria-label={t('inspector.desktopAsideAria')}
          className="hidden h-full w-[344px] shrink-0 border-l border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] md:block"
        >
          {panelBody}
        </aside>
      )}

      {/* Mobile (< 768px): Landscape short-screen guard vs Portrait three-snap sheet */}
      {isCompactLandscape ? (
        isMobileExpanded ? (
          <aside
            aria-label={t('inspector.mobileAsideAria')}
            data-mobile-sheet-snap="landscape-docked"
            className="flex h-full w-[min(320px,48vw)] shrink-0 flex-col border-l border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] md:hidden"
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
            className="pointer-events-none fixed bottom-2 right-2 z-30 md:hidden"
          >
            <button
              type="button"
              onClick={() => onChangeMobileSheetSnap('half')}
              aria-expanded={false}
              aria-label={t('header.expandInspectorAria')}
              className="pointer-events-auto inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)]/95 px-3 py-1.5 text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)] shadow-lg backdrop-blur-sm transition-[background-color,border-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
            >
              <PanelRightOpen className="h-4 w-4 shrink-0 text-[var(--color-accent)]" aria-hidden="true" />
              <span>{t('inspector.openPanel')}</span>
            </button>
          </div>
        )
      ) : mobileSheetSnap === 'collapsed' ? (
        <aside
          aria-label={t('inspector.mobileAsideAria')}
          data-mobile-sheet-snap="collapsed"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--color-border)] bg-[var(--color-surface)] pb-[env(safe-area-inset-bottom)] text-[var(--color-text)] shadow-lg md:hidden"
        >
          <button
            type="button"
            onClick={handleCollapsedBarClick}
            onPointerDown={handleCollapsedPointerDown}
            onPointerMove={handleCollapsedPointerMove}
            onPointerUp={handleCollapsedPointerEnd}
            onPointerCancel={handleCollapsedPointerEnd}
            aria-expanded={false}
            className="flex h-12 w-full touch-none items-center justify-between px-4 text-left transition-[background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)]"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span className="whitespace-nowrap text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)] tabular-nums">
                {formula}
              </span>
              <span aria-hidden="true" className="text-[var(--color-text-muted)]">
                ·
              </span>
              <span className="truncate text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
                {mobileSummary}
              </span>
            </div>
            <ChevronUp
              className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]"
              aria-hidden="true"
            />
          </button>
        </aside>
      ) : mobileSheetSnap === 'half' ? (
        <aside
          aria-label={t('inspector.mobileAsideAria')}
          data-mobile-sheet-snap="half"
          className="relative z-30 flex h-[min(40dvh,340px)] w-full shrink-0 flex-col border-t border-[var(--color-border)] bg-[var(--color-surface)] pb-[env(safe-area-inset-bottom)] text-[var(--color-text)] shadow-lg md:hidden"
        >
          {renderMobileHandleBar('half')}
          <div className="min-h-0 flex-1">{panelBody}</div>
        </aside>
      ) : (
        <>
          {/* Keep the 3D WebGL stage at half-sheet height during full overlay to prevent resize jitter */}
          <div
            aria-hidden="true"
            className="h-[min(40dvh,340px)] w-full shrink-0 md:hidden"
          />
          <aside
            aria-label={t('inspector.mobileAsideAria')}
            data-mobile-sheet-snap="full"
            className="fixed inset-x-0 bottom-0 z-30 flex h-[78dvh] flex-col rounded-t-xl border-t border-[var(--color-border)] bg-[var(--color-surface)] pb-[env(safe-area-inset-bottom)] text-[var(--color-text)] shadow-2xl md:hidden"
          >
            {renderMobileHandleBar('full')}
            <div className="min-h-0 flex-1">{panelBody}</div>
          </aside>
        </>
      )}
    </>
  );
}
