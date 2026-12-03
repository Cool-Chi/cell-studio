import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Hexagon,
  Info,
  Ruler,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { SelectiveDynamicsFlags, StructureState, Vec3 } from '../core';
import { idsToIndices, type InteractionMode } from '../editor';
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
      return `${selectedIndices.length} atoms selected`;
    }
    if (selectedIndices.length === 1) {
      const idx = selectedIndices[0]!;
      const atom = structure.atoms[idx];
      if (atom) return `${atom.element} #${idx + 1}`;
    }
    return `${structure.atoms.length} atoms · V=${latticeParams.volume.toFixed(1)} Å³`;
  }, [selectedIndices, structure.atoms, latticeParams.volume]);

  const panelBody = (
    <div className="flex h-full flex-col">
      {/* Tab Switcher */}
      <div className="flex shrink-0 border-b border-slate-200 px-2 pt-2 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setActiveTab('inspect')}
          className={`inline-flex items-center gap-1.5 border-b-2 px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
            activeTab === 'inspect'
              ? 'border-sky-500 text-sky-700 dark:text-sky-400'
              : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <Info className="h-3.5 w-3.5" aria-hidden="true" />
          Inspect
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('display')}
          className={`inline-flex items-center gap-1.5 border-b-2 px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
            activeTab === 'display'
              ? 'border-sky-500 text-sky-700 dark:text-sky-400'
              : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          Display
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('symmetry')}
          className={`inline-flex items-center gap-1.5 border-b-2 px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
            activeTab === 'symmetry'
              ? 'border-sky-500 text-sky-700 dark:text-sky-400'
              : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          Symmetry
        </button>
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
          <div className="space-y-5 text-xs">
            {/* Structure Summary (includes diff_m2.md sourceLabel badge) */}
            <section className="space-y-2.5">
              <div className="space-y-0.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {formula}
                  </h2>
                  <span
                    title={sourceLabel}
                    className="max-w-[140px] truncate rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                  >
                    {sourceLabel}
                  </span>
                </div>
                {structure.comment && (
                  <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {structure.comment}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  <span>{structure.atoms.length} unit-cell atoms</span>
                  <span aria-hidden="true">·</span>
                  <span>{sceneData.atoms.length} rendered</span>
                  <span aria-hidden="true">·</span>
                  <span>{sceneData.bondHalves.length / 2} bonds</span>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-x-3 gap-y-2 border-t border-slate-200 pt-3 font-mono tabular-nums dark:border-slate-800">
                <div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">a (Å)</div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {latticeParams.a.toFixed(3)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">b (Å)</div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {latticeParams.b.toFixed(3)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">c (Å)</div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {latticeParams.c.toFixed(3)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">α (°)</div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {latticeParams.alpha.toFixed(2)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">β (°)</div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {latticeParams.beta.toFixed(2)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">γ (°)</div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {latticeParams.gamma.toFixed(2)}
                  </div>
                </div>
                <div className="col-span-3 flex items-baseline justify-between border-t border-slate-200/70 pt-2 dark:border-slate-800/70">
                  <span className="text-[11px] font-sans text-slate-500 dark:text-slate-400">
                    Cell Volume
                  </span>
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {latticeParams.volume.toFixed(2)} Å³
                  </span>
                </div>
              </div>
            </section>

            {/* Measurement Card */}
            {(interactionMode === 'measure' || measurementAtoms.length > 0) && (
              <section className="space-y-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                    <Ruler className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
                    Measurement
                  </h3>
                  {measurementAtoms.length > 0 && (
                    <button
                      type="button"
                      onClick={onClearMeasurement}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/60 whitespace-nowrap"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                      Clear
                    </button>
                  )}
                </div>

                {measurementAtoms.length === 0 ? (
                  <p className="text-slate-500 dark:text-slate-400">
                    Pick 2 atoms for bond length, or 3 atoms for bond angle. Picking a 4th atom
                    starts a new measurement.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    <ol className="space-y-1">
                      {measurementAtoms.map((atom, idx) => (
                        <li
                          key={`${atom.instanceKey}-${idx}`}
                          className="flex items-center justify-between font-mono text-[11px] tabular-nums"
                        >
                          <span className="flex items-center gap-2">
                            <span className="font-semibold text-amber-600 dark:text-amber-400">
                              P{idx + 1}
                            </span>
                            <span
                              className="h-2.5 w-2.5 rounded-full border border-black/20"
                              style={{ backgroundColor: getElementColor(atom.element) }}
                              aria-hidden="true"
                            />
                            <span className="text-slate-900 dark:text-slate-100">
                              {atom.element} #{atom.atomIndex + 1}
                            </span>
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">
                            [{atom.imageShift.join(',')}]
                          </span>
                        </li>
                      ))}
                    </ol>

                    {dist12 && (
                      <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2.5 font-mono tabular-nums dark:border-slate-800 dark:bg-slate-950/70">
                        <div className="flex items-baseline justify-between">
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            d(P1–P2)
                          </span>
                          <span className="text-sm font-semibold text-amber-700 dark:text-amber-300">
                            {dist12.distance.toFixed(4)} Å
                          </span>
                        </div>
                        {angle123 && (
                          <>
                            <div className="flex items-baseline justify-between">
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                d(P2–P3)
                              </span>
                              <span className="text-sm font-semibold text-amber-700 dark:text-amber-300">
                                {angle123.d23.toFixed(4)} Å
                              </span>
                            </div>
                            <div className="flex items-baseline justify-between border-t border-slate-200 pt-1.5 dark:border-slate-800">
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                ∠P1–P2–P3
                              </span>
                              <span className="text-sm font-semibold text-sky-700 dark:text-sky-300">
                                {angle123.degenerate
                                  ? 'Degenerate'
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
              <section
                data-testid="polyhedron-metrics-card"
                className="space-y-2.5 border-t border-slate-200 pt-4 dark:border-slate-800"
              >
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                    <Hexagon className="h-3.5 w-3.5 text-sky-500" aria-hidden="true" />
                    Coordination Polyhedron
                  </h3>
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    <span
                      className="h-2.5 w-2.5 rounded-sm border border-black/20"
                      style={{ backgroundColor: selectedPolyhedron.colorHex }}
                      aria-hidden="true"
                    />
                    {selectedPolyhedron.centerElement}–{selectedPolyhedron.ligandElement}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-lg border border-slate-200 bg-slate-50/80 p-2.5 font-mono tabular-nums dark:border-slate-800 dark:bg-slate-950/70">
                  <div>
                    <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">
                      CN
                    </div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {selectedPolyhedron.metrics.coordinationNumber}
                    </div>
                  </div>
                  <div>
                    <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">
                      Avg Bond (Å)
                    </div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {selectedPolyhedron.metrics.avgBondLength.toFixed(4)}
                    </div>
                  </div>
                  <div>
                    <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">
                      Distortion Δd
                    </div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {selectedPolyhedron.metrics.distortionIndex.toFixed(5)}
                    </div>
                  </div>
                  <div>
                    <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">
                      Volume (Å³)
                    </div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {selectedPolyhedron.metrics.volume.toFixed(3)}
                    </div>
                  </div>
                  <div className="col-span-2 flex items-baseline justify-between border-t border-slate-200/80 pt-1.5 text-[11px] dark:border-slate-800">
                    <span className="font-sans text-slate-500 dark:text-slate-400">
                      Min / Max Bond
                    </span>
                    <span className="font-medium text-slate-800 dark:text-slate-200">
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
          aria-label="Structure inspector and display settings"
          className="hidden h-full w-80 shrink-0 border-l border-slate-200 bg-white text-slate-900 md:block dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
        >
          {panelBody}
        </aside>
      )}

      {/* Mobile (< 768px): Collapsible bottom drawer with safe-area-inset-bottom */}
      <aside
        aria-label="Mobile inspector drawer"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white text-slate-900 shadow-lg pb-[env(safe-area-inset-bottom)] md:hidden dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
      >
        <button
          type="button"
          onClick={() => setMobileExpanded((prev) => !prev)}
          aria-expanded={mobileExpanded}
          className="flex h-12 w-full items-center justify-between px-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
        >
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <span className="font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
              {formula}
            </span>
            <span aria-hidden="true" className="text-slate-400">
              ·
            </span>
            <span className="truncate font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {mobileSummary}
            </span>
          </div>
          {mobileExpanded ? (
            <ChevronDown className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
          ) : (
            <ChevronUp className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
          )}
        </button>

        {mobileExpanded && (
          <div className="h-[58vh] border-t border-slate-200 dark:border-slate-800">
            {panelBody}
          </div>
        )}
      </aside>
    </>
  );
}
