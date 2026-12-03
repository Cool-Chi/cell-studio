import { AlertCircle, Loader2, RefreshCw } from 'lucide-react';
import type { StructureState } from '../core';
import type { SymmetryAnalysisResult, WyckoffOrbit } from '../symmetry';
import { getElementColor } from '../viewer';
import {
  Button,
  SectionHeader,
  SegmentedControl,
  type SegmentedControlOption,
} from './ui';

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

const SYMPREC_OPTIONS: readonly SegmentedControlOption<string>[] = SYMPREC_PRESETS.map((p) => ({
  value: p.label,
  label: p.label,
  ariaLabel: `Symmetry tolerance ${p.label} Angstroms`,
}));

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
  const activeSymprecKey =
    SYMPREC_PRESETS.find((preset) => Math.abs(symprec - preset.value) < 1e-12)?.label ?? '';

  return (
    <div className="space-y-5 text-[length:var(--text-body)]">
      {/* Tolerance & Analyze Control */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-baseline gap-2">
            <h3 className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
              Symmetry tolerance (Å)
            </h3>
            {isOutdated && (
              <span
                data-testid="symmetry-outdated-badge"
                className="shrink-0 text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-warning)]"
              >
                Outdated
              </span>
            )}
          </div>
          <Button
            variant="primary"
            size="sm"
            disabled={isAnalyzing || isStandardizing}
            onClick={onAnalyze}
          >
            {isAnalyzing ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{isAnalyzing ? 'Analyzing...' : 'Analyze'}</span>
          </Button>
        </div>

        <SegmentedControl
          options={SYMPREC_OPTIONS}
          value={activeSymprecKey}
          onChange={(label) => {
            const preset = SYMPREC_PRESETS.find((item) => item.label === label);
            if (preset) {
              onChangeSymprec(preset.value);
            }
          }}
          ariaLabel="Symmetry tolerance presets in Angstroms"
          size="sm"
          fullWidth
          className="[&>button]:px-1.5!"
        />

        {isLargeCell && isOutdated && (
          <p className="rounded-md bg-[var(--color-warning-subtle)] px-3 py-2 text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-warning)] tabular-nums">
            Structure has {structure.atoms.length} atoms (&gt; {SYMMETRY_AUTO_ATOM_LIMIT}). Click{' '}
            <strong className="font-semibold">Analyze</strong> to run space group detection
            manually.
          </p>
        )}
      </section>

      {/* Error State */}
      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md bg-[var(--color-danger-subtle)] px-3 py-2.5 text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-danger)]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* Initial Loading State */}
      {isAnalyzing && !analysis && (
        <div className="flex items-center gap-2 rounded-md bg-[var(--color-surface-subtle)] px-3 py-3 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
          <Loader2
            className="h-4 w-4 shrink-0 animate-spin text-[var(--color-accent)]"
            aria-hidden="true"
          />
          <span>Initializing symmetry engine and analyzing lattice...</span>
        </div>
      )}

      {/* Space Group Summary */}
      {analysis && (
        <>
          <section
            data-testid="space-group-summary"
            className="space-y-3 border-t border-[var(--color-border)] pt-4"
          >
            <div className="flex items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-2 tabular-nums">
                <span className="text-[length:var(--text-heading)] font-semibold leading-[1.35] tracking-[-0.015em] text-[var(--color-text)]">
                  {analysis.internationalSymbol}
                </span>
                <span className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-accent)]">
                  #{analysis.spaceGroupNumber}
                </span>
              </div>
              <span className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                {analysis.crystalSystem}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 rounded-lg bg-[var(--color-surface-subtle)] p-3 tabular-nums">
              <div>
                <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                  Hall symbol
                </div>
                <div className="truncate text-[length:var(--text-body)] font-medium leading-[1.4] text-[var(--color-text)]">
                  {analysis.hallSymbol}
                </div>
              </div>
              <div>
                <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                  Operations
                </div>
                <div className="text-[length:var(--text-body)] font-medium leading-[1.4] text-[var(--color-text)]">
                  {analysis.operationCount}
                </div>
              </div>
              <div>
                <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                  Pearson
                </div>
                <div className="text-[length:var(--text-body)] font-medium leading-[1.4] text-[var(--color-text)]">
                  {analysis.pearsonSymbol || '-'}
                </div>
              </div>
              <div>
                <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                  Tolerance
                </div>
                <div className="text-[length:var(--text-body)] font-medium leading-[1.4] text-[var(--color-text)]">
                  {analysis.symprec.toExponential(0)} Å
                </div>
              </div>
            </div>
          </section>

          {/* Wyckoff Orbits List */}
          <section className="space-y-3">
            <SectionHeader
              title={`Wyckoff orbits (${analysis.orbits.length})`}
              action={
                <span className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                  Click row to select
                </span>
              }
            />

            <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
              {analysis.orbits.map((orbit) => {
                const allSelected =
                  orbit.atomIds.length > 0 &&
                  orbit.atomIds.every((id) => selectedAtomIds.has(id));
                return (
                  <button
                    key={orbit.orbitId}
                    type="button"
                    aria-pressed={allSelected}
                    data-testid={`wyckoff-orbit-${orbit.label}`}
                    onClick={() => onSelectOrbit(orbit)}
                    className={`flex w-full items-center justify-between gap-2 px-2 py-2 text-left transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)] ${
                      allSelected
                        ? 'bg-[var(--color-accent-subtle)] text-[var(--color-text)]'
                        : 'bg-transparent text-[var(--color-text)] hover:bg-[var(--color-surface-hover)]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2 tabular-nums">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                        style={{ backgroundColor: getElementColor(orbit.element) }}
                        aria-hidden="true"
                      />
                      <span className="w-9 shrink-0 text-[length:var(--text-body)] font-semibold leading-[1.4]">
                        {orbit.label}
                      </span>
                      <span className="text-[length:var(--text-body)] font-medium leading-[1.4]">
                        {orbit.element}
                      </span>
                      {orbit.siteSymmetry && (
                        <span className="truncate text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                          {orbit.siteSymmetry}
                        </span>
                      )}
                    </div>
                    <span className="shrink-0 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
                      {orbit.atomIds.length} {orbit.atomIds.length === 1 ? 'atom' : 'atoms'}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Cell Standardization */}
          <section className="space-y-3">
            <SectionHeader
              title="Standardize cell"
              description="Converts lattice and atomic basis using current tolerance. Undoable via Ctrl+Z."
            />
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="secondary"
                size="sm"
                fullWidth
                disabled={isStandardizing || isAnalyzing}
                onClick={() => onStandardize('conventional')}
                className="px-2!"
              >
                {isStandardizing ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                ) : null}
                <span>{isStandardizing ? 'Converting...' : 'To conventional cell'}</span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                fullWidth
                disabled={isStandardizing || isAnalyzing}
                onClick={() => onStandardize('primitive')}
                className="px-2!"
              >
                {isStandardizing ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                ) : null}
                <span>{isStandardizing ? 'Converting...' : 'To primitive cell'}</span>
              </Button>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
