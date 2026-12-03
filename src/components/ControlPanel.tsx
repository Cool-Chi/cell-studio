import { RotateCcw } from 'lucide-react';
import type { StructureState } from '../core';
import {
  getCovalentRadiusOrDefault,
  getElementColor,
  listElementPairs,
  type DisplayStyle,
  type ThemeMode,
  type VectorFieldData,
  type ViewerSettings,
} from '../viewer';
import { LatticePlaneSection } from './LatticePlaneSection';
import { PolyhedraSection } from './PolyhedraSection';
import { VectorOverlaySection } from './VectorOverlaySection';

export interface ControlPanelProps {
  readonly structure: StructureState;
  readonly settings: ViewerSettings;
  readonly selectedAtomIds: ReadonlySet<string>;
  readonly vectorField: VectorFieldData | null;
  readonly renderedVectorCount: number;
  readonly maxVectorMagnitude: number;
  readonly xyzVacuumPadding: number;
  readonly onUpdateSettings: (patch: Partial<ViewerSettings>) => void;
  readonly onChangeVectorField: (next: VectorFieldData | null) => void;
  readonly onSetCustomCutoff: (pairKey: string, value: number | undefined) => void;
  readonly onClearCustomCutoffs: () => void;
}

const STYLE_OPTIONS: readonly { readonly value: DisplayStyle; readonly label: string }[] = [
  { value: 'ball-and-stick', label: 'Ball & Stick' },
  { value: 'space-filling', label: 'Space-Fill' },
  { value: 'stick', label: 'Stick' },
];

export function ControlPanel({
  structure,
  settings,
  selectedAtomIds,
  vectorField,
  renderedVectorCount,
  maxVectorMagnitude,
  xyzVacuumPadding,
  onUpdateSettings,
  onChangeVectorField,
  onSetCustomCutoff,
  onClearCustomCutoffs,
}: ControlPanelProps) {
  const elementPairs = listElementPairs(structure);
  const customCount = Object.keys(settings.customCutoffs).length;

  return (
    <div className="space-y-5 text-xs">
      {/* Display Style */}
      <section className="space-y-2">
        <h3 className="font-semibold text-slate-700 dark:text-slate-300">Display Style</h3>
        <div
          role="group"
          aria-label="Display style"
          className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-950"
        >
          {STYLE_OPTIONS.map((opt) => {
            const active = settings.style === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                aria-pressed={active}
                onClick={() => onUpdateSettings({ style: opt.value })}
                className={`rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                  active
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Canvas Theme */}
      <section className="space-y-2">
        <h3 className="font-semibold text-slate-700 dark:text-slate-300">Canvas Theme</h3>
        <div
          role="group"
          aria-label="Canvas theme"
          className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-950"
        >
          {(['dark', 'light'] as readonly ThemeMode[]).map((mode) => {
            const active = settings.theme === mode;
            return (
              <button
                key={mode}
                type="button"
                aria-pressed={active}
                onClick={() => onUpdateSettings({ theme: mode })}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                  active
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {mode === 'dark' ? 'Dark Slate' : 'Light Lab'}
              </button>
            );
          })}
        </div>
      </section>

      {/* Visibility Toggles */}
      <section className="space-y-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
        <h3 className="font-semibold text-slate-700 dark:text-slate-300">Cell &amp; Periodicity</h3>
        <label className="flex cursor-pointer items-center justify-between gap-3 py-0.5">
          <span className="text-slate-700 dark:text-slate-300">Show Unit Cell Frame</span>
          <input
            type="checkbox"
            checked={settings.showUnitCell}
            onChange={(e) => onUpdateSettings({ showUnitCell: e.target.checked })}
            className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950"
          />
        </label>
        <label className="flex cursor-pointer items-center justify-between gap-3 py-0.5">
          <span className="text-slate-700 dark:text-slate-300">PBC Boundary Atoms</span>
          <input
            type="checkbox"
            checked={settings.showBoundaryAtoms}
            onChange={(e) => onUpdateSettings({ showBoundaryAtoms: e.target.checked })}
            className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950"
          />
        </label>
        <label className="flex cursor-pointer items-center justify-between gap-3 py-0.5">
          <span className="text-slate-700 dark:text-slate-300">Show Bonds</span>
          <input
            type="checkbox"
            checked={settings.showBonds}
            onChange={(e) => onUpdateSettings({ showBonds: e.target.checked })}
            className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950"
          />
        </label>
        <label className="flex cursor-pointer items-center justify-between gap-3 py-0.5">
          <span className="text-slate-700 dark:text-slate-300">Selective Dynamics Markers</span>
          <input
            type="checkbox"
            checked={settings.showSelectiveDynamics}
            onChange={(e) => onUpdateSettings({ showSelectiveDynamics: e.target.checked })}
            className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950"
          />
        </label>
      </section>

      {/* Coordination Polyhedra */}
      <PolyhedraSection
        structure={structure}
        settings={settings}
        onUpdateSettings={onUpdateSettings}
      />

      {/* Miller-Index Lattice Planes */}
      <LatticePlaneSection
        structure={structure}
        settings={settings}
        onUpdateSettings={onUpdateSettings}
      />

      {/* 3D Atomic Vector Overlay */}
      <VectorOverlaySection
        structure={structure}
        settings={settings}
        selectedAtomIds={selectedAtomIds}
        vectorField={vectorField}
        renderedVectorCount={renderedVectorCount}
        maxMagnitude={maxVectorMagnitude}
        xyzVacuumPadding={xyzVacuumPadding}
        onUpdateSettings={onUpdateSettings}
        onChangeVectorField={onChangeVectorField}
      />

      {/* Sliders */}
      <section className="space-y-3.5 border-t border-slate-200 pt-4 dark:border-slate-800">
        <h3 className="font-semibold text-slate-700 dark:text-slate-300">Geometry Scales</h3>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="bond-tolerance-slider" className="text-slate-700 dark:text-slate-300">
              Bond Cutoff Factor
            </label>
            <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {settings.bondTolerance.toFixed(2)}×
            </span>
          </div>
          <input
            id="bond-tolerance-slider"
            type="range"
            min={0.6}
            max={1.6}
            step={0.02}
            value={settings.bondTolerance}
            onChange={(e) => onUpdateSettings({ bondTolerance: Number(e.target.value) })}
            className="w-full accent-sky-500"
          />
          <div className="flex justify-between font-mono text-[10px] tabular-nums text-slate-400">
            <span>0.60×</span>
            <span>1.10×</span>
            <span>1.60×</span>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="atom-scale-slider" className="text-slate-700 dark:text-slate-300">
              Atom Sphere Scale
            </label>
            <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {settings.atomRadiusScale.toFixed(2)}×
            </span>
          </div>
          <input
            id="atom-scale-slider"
            type="range"
            min={0.2}
            max={0.8}
            step={0.01}
            disabled={settings.style !== 'ball-and-stick'}
            value={settings.atomRadiusScale}
            onChange={(e) => onUpdateSettings({ atomRadiusScale: Number(e.target.value) })}
            className="w-full accent-sky-500 disabled:opacity-40"
          />
          {settings.style !== 'ball-and-stick' && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {settings.style === 'space-filling'
                ? 'Space-fill uses fixed 1.45× covalent radius.'
                : 'Stick mode matches atom joints to bond radius.'}
            </p>
          )}
        </div>
      </section>

      {/* Per-Element-Pair Custom Cutoffs */}
      <section className="space-y-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-slate-700 dark:text-slate-300">
            Pair Cutoffs (Å)
          </h3>
          {customCount > 0 && (
            <button
              type="button"
              onClick={onClearCustomCutoffs}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-600 hover:text-sky-500 dark:text-sky-400 dark:hover:text-sky-300 whitespace-nowrap"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Reset all
            </button>
          )}
        </div>

        {elementPairs.length === 0 ? (
          <p className="text-slate-500 dark:text-slate-400">No element pairs in structure.</p>
        ) : (
          <div className="space-y-1.5">
            {elementPairs.map((pairKey) => {
              const [elA, elB] = pairKey.split('-') as [string, string];
              const defaultCutoff =
                (getCovalentRadiusOrDefault(elA) + getCovalentRadiusOrDefault(elB)) *
                settings.bondTolerance;
              const hasOverride = Object.prototype.hasOwnProperty.call(
                settings.customCutoffs,
                pairKey,
              );
              const activeValue = hasOverride ? settings.customCutoffs[pairKey]! : defaultCutoff;

              return (
                <div
                  key={pairKey}
                  className="flex items-center justify-between gap-2 rounded-md border border-slate-200/80 bg-slate-50/70 px-2.5 py-1.5 dark:border-slate-800 dark:bg-slate-950/60"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                      style={{ backgroundColor: getElementColor(elA) }}
                      aria-hidden="true"
                    />
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                      style={{ backgroundColor: getElementColor(elB) }}
                      aria-hidden="true"
                    />
                    <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                      {pairKey}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={10}
                      step={0.05}
                      aria-label={`Bond cutoff for ${pairKey} in Angstroms`}
                      value={Number(activeValue.toFixed(2))}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (raw === '') {
                          onSetCustomCutoff(pairKey, undefined);
                          return;
                        }
                        const num = Number(raw);
                        if (Number.isFinite(num) && num >= 0) {
                          onSetCustomCutoff(pairKey, num);
                        }
                      }}
                      className={`w-16 rounded border px-1.5 py-0.5 text-right font-mono text-xs tabular-nums focus:border-sky-500 focus:outline-none ${
                        hasOverride
                          ? 'border-sky-500 bg-sky-50/70 text-sky-900 dark:border-sky-500 dark:bg-sky-950/50 dark:text-sky-200'
                          : 'border-slate-300 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                      }`}
                    />
                    {hasOverride && (
                      <button
                        type="button"
                        onClick={() => onSetCustomCutoff(pairKey, undefined)}
                        aria-label={`Reset ${pairKey} cutoff`}
                        className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
