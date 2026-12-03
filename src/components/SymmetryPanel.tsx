import { AlertCircle, Box, Layers, Loader2, RefreshCw } from 'lucide-react';
import type { StructureState } from '../core';
import type { SymmetryAnalysisResult, WyckoffOrbit } from '../symmetry';
import { getElementColor } from '../viewer';

export interface SymmetryPanelProps {
  readonly structure: StructureState;
  readonly symprec: number;
  readonly analysis: SymmetryAnalysisResult | null;
  readonly isAnalyzing: boolean;
  readonly isOutdated: boolean;
  readonly isStandardizing: boolean;
  readonly error: string | null;
  readonly selectedAtomIds: ReadonlySet<string>;
  readonly onChangeSymprec: (symprec: number) => void;
  readonly onAnalyze: () => void;
  readonly onSelectOrbit: (orbit: WyckoffOrbit) => void;
  readonly onStandardize: (mode: 'conventional' | 'primitive') => void;
}

const SYMPREC_PRESETS: readonly { readonly value: number; readonly label: string }[] = [
  { value: 1e-5, label: '1e-5' },
  { value: 1e-4, label: '1e-4' },
  { value: 1e-3, label: '1e-3' },
  { value: 1e-2, label: '1e-2' },
  { value: 1e-1, label: '1e-1' },
];

export const SYMMETRY_AUTO_ATOM_LIMIT = 500;

export function SymmetryPanel({
  structure,
  symprec,
  analysis,
  isAnalyzing,
  isOutdated,
  isStandardizing,
  error,
  selectedAtomIds,
  onChangeSymprec,
  onAnalyze,
  onSelectOrbit,
  onStandardize,
}: SymmetryPanelProps) {
  const isLargeCell = structure.atoms.length > SYMMETRY_AUTO_ATOM_LIMIT;

  return (
    <div className="space-y-4 text-xs">
      {/* Tolerance & Analyze Control */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <h3 className="font-semibold text-slate-800 dark:text-slate-200">
              Symmetry Tolerance (Å)
            </h3>
            {isOutdated && (
              <span
                data-testid="symmetry-outdated-badge"
                className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300"
              >
                Outdated
              </span>
            )}
          </div>
          <button
            type="button"
            disabled={isAnalyzing || isStandardizing}
            onClick={onAnalyze}
            className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
          >
            {isAnalyzing ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
            )}
            <span>{isAnalyzing ? 'Analyzing...' : 'Analyze'}</span>
          </button>
        </div>

        <div
          role="group"
          aria-label="Symmetry tolerance presets in Angstroms"
          className="grid grid-cols-5 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-950"
        >
          {SYMPREC_PRESETS.map((preset) => {
            const active = Math.abs(symprec - preset.value) < 1e-12;
            return (
              <button
                key={preset.label}
                type="button"
                aria-pressed={active}
                onClick={() => onChangeSymprec(preset.value)}
                className={`rounded-md py-1 font-mono text-[11px] font-medium transition-colors tabular-nums ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        {isLargeCell && isOutdated && (
          <p className="rounded-md border border-amber-300/70 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800 dark:border-amber-800/80 dark:bg-amber-950/50 dark:text-amber-300">
            Structure has {structure.atoms.length} atoms (&gt; {SYMMETRY_AUTO_ATOM_LIMIT}). Click{' '}
            <strong>Analyze</strong> to run space group detection manually.
          </p>
        )}
      </section>

      {/* Error State */}
      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-rose-300 bg-rose-50 p-2.5 text-[11px] text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* Initial Loading State */}
      {isAnalyzing && !analysis && (
        <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-4 text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin text-sky-500" aria-hidden="true" />
          <span>Initializing symmetry engine and analyzing lattice...</span>
        </div>
      )}

      {/* Space Group Summary */}
      {analysis && (
        <>
          <section
            data-testid="space-group-summary"
            className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-slate-950/70"
          >
            <div className="flex items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-2">
                <span className="font-mono text-base font-bold text-slate-900 dark:text-slate-100">
                  {analysis.internationalSymbol}
                </span>
                <span className="font-mono text-xs font-semibold text-sky-700 dark:text-sky-400">
                  #{analysis.spaceGroupNumber}
                </span>
              </div>
              <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                {analysis.crystalSystem}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-slate-200/80 pt-2.5 font-mono tabular-nums dark:border-slate-800">
              <div>
                <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">
                  Hall Symbol
                </div>
                <div className="truncate text-[11px] font-medium text-slate-900 dark:text-slate-100">
                  {analysis.hallSymbol}
                </div>
              </div>
              <div>
                <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">
                  Operations
                </div>
                <div className="text-[11px] font-medium text-slate-900 dark:text-slate-100">
                  {analysis.operationCount}
                </div>
              </div>
              <div>
                <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">
                  Pearson
                </div>
                <div className="text-[11px] font-medium text-slate-900 dark:text-slate-100">
                  {analysis.pearsonSymbol || '—'}
                </div>
              </div>
              <div>
                <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">
                  Tolerance
                </div>
                <div className="text-[11px] font-medium text-slate-900 dark:text-slate-100">
                  {analysis.symprec.toExponential(0)} Å
                </div>
              </div>
            </div>
          </section>

          {/* Wyckoff Orbits List */}
          <section className="space-y-2 border-t border-slate-200 pt-3.5 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                <Layers className="h-3.5 w-3.5 text-sky-500" aria-hidden="true" />
                Wyckoff Orbits ({analysis.orbits.length})
              </h3>
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                Click row to select
              </span>
            </div>

            <div className="space-y-1">
              {analysis.orbits.map((orbit) => {
                const allSelected =
                  orbit.atomIds.length > 0 &&
                  orbit.atomIds.every((id) => selectedAtomIds.has(id));
                return (
                  <button
                    key={orbit.orbitId}
                    type="button"
                    data-testid={`wyckoff-orbit-${orbit.label}`}
                    onClick={() => onSelectOrbit(orbit)}
                    className={`flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left transition-colors ${
                      allSelected
                        ? 'border-sky-500 bg-sky-50 text-sky-950 dark:border-sky-500 dark:bg-sky-950/60 dark:text-sky-100'
                        : 'border-slate-200/80 bg-white text-slate-800 hover:border-sky-300 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-200 dark:hover:border-sky-700 dark:hover:bg-slate-900'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                        style={{ backgroundColor: getElementColor(orbit.element) }}
                        aria-hidden="true"
                      />
                      <span className="w-8 shrink-0 font-mono text-xs font-semibold">
                        {orbit.label}
                      </span>
                      <span className="font-mono text-xs font-medium">{orbit.element}</span>
                      {orbit.siteSymmetry && (
                        <span className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          {orbit.siteSymmetry}
                        </span>
                      )}
                    </div>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      {orbit.atomIds.length} {orbit.atomIds.length === 1 ? 'atom' : 'atoms'}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Cell Standardization */}
          <section className="space-y-2 border-t border-slate-200 pt-3.5 dark:border-slate-800">
            <h3 className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
              <Box className="h-3.5 w-3.5 text-sky-500" aria-hidden="true" />
              Standardize Cell
            </h3>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={isStandardizing || isAnalyzing}
                onClick={() => onStandardize('conventional')}
                className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-800 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                {isStandardizing ? (
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                ) : null}
                <span>To Conventional</span>
              </button>
              <button
                type="button"
                disabled={isStandardizing || isAnalyzing}
                onClick={() => onStandardize('primitive')}
                className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-800 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                {isStandardizing ? (
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                ) : null}
                <span>To Primitive</span>
              </button>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Converts lattice &amp; atomic basis using current tolerance. Undoable via Ctrl+Z.
            </p>
          </section>
        </>
      )}
    </div>
  );
}
