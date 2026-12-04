import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Info,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { SelectiveDynamicsFlags, StructureState, Vec3 } from '../core';
import { idsToIndices, type InteractionMode } from '../editor';
import { useI18n } from '../i18n';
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
import { AtomEditSection } from './AtomEditSection';
import { ControlPanel } from './ControlPanel';
import { SymmetryPanel } from './SymmetryPanel';
import { Button, SectionHeader } from './ui';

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
  const [mobileExpanded, setMobileExpanded] = useState(false);

  useEffect(() => {
    onSymmetryTabActiveChange?.(activeTab === 'symmetry');
  }, [activeTab, onSymmetryTabActiveChange]);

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
    <div className="flex h-full flex-col bg-[var(--color-surface)] text-[var(--color-text)]">
      {/* Tab Switcher */}
      <div
        role="tablist"
        aria-label={t('inspector.tabsAria')}
        className="grid shrink-0 grid-cols-3 border-b border-[var(--color-border)] bg-[var(--color-surface)] px-2 pt-1"
      >
        {TAB_CONFIG.map(({ id, labelKey, Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(id)}
              className={`inline-flex items-center justify-center gap-1.5 border-b-2 px-2 py-2.5 text-[length:var(--text-body)] font-medium leading-[1.4] whitespace-nowrap transition-[color,border-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)] ${
                isActive
                  ? 'border-[var(--color-accent)] text-[var(--color-text)]'
                  : 'border-transparent text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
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
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-4">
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

      {/* Mobile (< 768px): Collapsible bottom drawer with safe-area-inset-bottom */}
      <aside
        aria-label={t('inspector.mobileAsideAria')}
        className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--color-border)] bg-[var(--color-surface)] pb-[env(safe-area-inset-bottom)] text-[var(--color-text)] shadow-lg md:hidden"
      >
        <button
          type="button"
          onClick={() => setMobileExpanded((prev) => !prev)}
          aria-expanded={mobileExpanded}
          className="flex h-12 w-full items-center justify-between px-4 text-left transition-[background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)]"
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
          {mobileExpanded ? (
            <ChevronDown
              className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]"
              aria-hidden="true"
            />
          ) : (
            <ChevronUp
              className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]"
              aria-hidden="true"
            />
          )}
        </button>

        {mobileExpanded && (
          <div className="h-[58vh] border-t border-[var(--color-border)]">{panelBody}</div>
        )}
      </aside>
    </>
  );
}
