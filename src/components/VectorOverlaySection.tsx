import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { AlertTriangle, Check, Copy, Trash2, Upload } from 'lucide-react';
import { parsePoscar, type StructureState, type Vec3 } from '../core';
import { deserializeProjectArchive, detectImportFormat, parseCif, parseXyz } from '../io';
import {
  computeRelaxationDiff,
  DEFAULT_VECTOR_OVERLAY_SETTINGS,
  formatMagmomString,
  parseMagmomString,
  parseVectorTable,
  type VectorColorMode,
  type VectorFieldData,
  type VectorOriginMode,
  type VectorOverlaySettings,
  type ViewerSettings,
} from '../viewer';

export interface VectorOverlaySectionProps {
  readonly structure: StructureState;
  readonly settings: ViewerSettings;
  readonly selectedAtomIds: ReadonlySet<string>;
  readonly vectorField: VectorFieldData | null;
  readonly renderedVectorCount: number;
  readonly maxMagnitude: number;
  readonly xyzVacuumPadding: number;
  readonly onUpdateSettings: (patch: Partial<ViewerSettings>) => void;
  readonly onChangeVectorField: (next: VectorFieldData | null) => void;
}

type VectorInputTab = 'magmom' | 'table' | 'diff';

interface DiffSummary {
  readonly filename: string;
  readonly maxDisplacement: number;
  readonly rmsDisplacement: number;
  readonly latticeChanged: boolean;
}

export function VectorOverlaySection({
  structure,
  settings,
  selectedAtomIds,
  vectorField,
  renderedVectorCount,
  maxMagnitude,
  xyzVacuumPadding,
  onUpdateSettings,
  onChangeVectorField,
}: VectorOverlaySectionProps) {
  const overlay: VectorOverlaySettings = settings.vectorOverlay ?? DEFAULT_VECTOR_OVERLAY_SETTINGS;

  const [inputTab, setInputTab] = useState<VectorInputTab>('magmom');
  const [nonCollinear, setNonCollinear] = useState(false);
  const [magmomText, setMagmomText] = useState('');
  const [customAssignZ, setCustomAssignZ] = useState('3.0');
  const [tableText, setTableText] = useState('');
  const [tableLabel, setTableLabel] = useState('Custom Vectors');
  const [tableUnit, setTableUnit] = useState('a.u.');
  const [diffSummary, setDiffSummary] = useState<DiffSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedMagmom, setCopiedMagmom] = useState(false);

  const diffFileInputRef = useRef<HTMLInputElement | null>(null);

  const updateOverlay = (patch: Partial<VectorOverlaySettings>) => {
    onUpdateSettings({
      vectorOverlay: {
        ...overlay,
        ...patch,
      },
    });
  };

  const handleApplyMagmom = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const parsed = parseMagmomString(magmomText, structure.atoms, {
        nonCollinear,
        axis: 'z',
      });
      setDiffSummary(null);
      onChangeVectorField(parsed);
      updateOverlay({ enabled: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse MAGMOM string.');
    }
  };

  const handleQuickAssignSelected = (mz: number) => {
    if (selectedAtomIds.size === 0 || !Number.isFinite(mz)) return;
    setError(null);
    const nextMap: Record<string, Vec3> = vectorField ? { ...vectorField.vectorsByAtomId } : {};
    for (const id of selectedAtomIds) {
      nextMap[id] = [0, 0, mz === 0 ? 0 : mz];
    }
    const nextField: VectorFieldData = {
      label: vectorField?.label ?? 'MAGMOM',
      unit: vectorField?.unit ?? 'μB',
      vectorsByAtomId: nextMap,
    };
    setDiffSummary(null);
    onChangeVectorField(nextField);
    setMagmomText(formatMagmomString(structure.atoms, nextField, nonCollinear));
    updateOverlay({ enabled: true });
  };

  const handleCopyMagmom = async () => {
    if (!vectorField) return;
    const content = formatMagmomString(structure.atoms, vectorField, nonCollinear);
    let ok = false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(content);
        ok = true;
      } catch {
        // Fallback below
      }
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = content;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopiedMagmom(true);
      window.setTimeout(() => setCopiedMagmom(false), 1800);
    }
  };

  const handleApplyTable = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const parsed = parseVectorTable(tableText, structure.atoms, {
        label: tableLabel.trim() || 'Custom Vectors',
        unit: tableUnit.trim() || 'a.u.',
      });
      setDiffSummary(null);
      onChangeVectorField(parsed);
      updateOverlay({ enabled: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse vector table.');
    }
  };

  const handleDiffFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    try {
      const text = await file.text();
      const format = detectImportFormat(text, file.name);
      let target: StructureState;

      if (format === 'project') {
        const { archive } = deserializeProjectArchive(text);
        target = archive.structure.current;
      } else if (format === 'cif') {
        target = parseCif(text).structure;
      } else if (format === 'xyz') {
        target = parseXyz(text, { vacuumPadding: xyzVacuumPadding }).structure;
      } else {
        target = parsePoscar(text);
      }

      const diff = computeRelaxationDiff(structure, target);
      setDiffSummary({
        filename: file.name,
        maxDisplacement: diff.maxDisplacement,
        rmsDisplacement: diff.rmsDisplacement,
        latticeChanged: diff.latticeChanged,
      });
      onChangeVectorField(diff.field);
      updateOverlay({
        enabled: true,
        originMode: 'atom',
        colorMode: 'magnitude',
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to parse comparison structure for relaxation diff.',
      );
    }
  };

  const handleClearField = () => {
    setError(null);
    setDiffSummary(null);
    onChangeVectorField(null);
    updateOverlay({ enabled: false });
  };

  return (
    <section className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-slate-700 dark:text-slate-300">
          3D Vector Overlay
        </h3>
        <span className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
          {vectorField ? `${renderedVectorCount} shown` : 'None'}
        </span>
      </div>

      {/* Main visibility toggle */}
      <label className="flex cursor-pointer items-center justify-between gap-3 py-0.5">
        <span className="text-slate-700 dark:text-slate-300">Show Vectors</span>
        <input
          type="checkbox"
          checked={overlay.enabled}
          disabled={!vectorField}
          onChange={(e) => updateOverlay({ enabled: e.target.checked })}
          className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-950"
        />
      </label>

      {/* Active field status pill */}
      {vectorField && (
        <div className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-800 dark:bg-slate-950/70">
          <div className="min-w-0">
            <div className="truncate font-semibold text-slate-800 dark:text-slate-100">
              {vectorField.label}
            </div>
            <div className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
              max |v| = {maxMagnitude.toFixed(3)} {vectorField.unit}
            </div>
          </div>
          <button
            type="button"
            onClick={handleClearField}
            aria-label="Clear vector field"
            className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/60 whitespace-nowrap"
          >
            <Trash2 className="h-3 w-3" aria-hidden="true" />
            Clear
          </button>
        </div>
      )}

      {/* Source sub-tabs */}
      <div
        role="tablist"
        aria-label="Vector field input source"
        className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-950"
      >
        {(
          [
            ['magmom', 'MAGMOM'],
            ['table', 'Table'],
            ['diff', 'Relax Diff'],
          ] as const
        ).map(([id, label]) => {
          const active = inputTab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setInputTab(id);
                setError(null);
              }}
              className={`rounded-md px-1.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* MAGMOM sub-tab */}
      {inputTab === 'magmom' && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={nonCollinear}
                onChange={(e) => setNonCollinear(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-900"
              />
              <span>Non-collinear (3N)</span>
            </label>
            <span className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
              {nonCollinear ? `${structure.atoms.length * 3} vals` : `${structure.atoms.length} vals`}
            </span>
          </div>

          <form onSubmit={handleApplyMagmom} className="space-y-2">
            <textarea
              rows={2}
              value={magmomText}
              onChange={(e) => setMagmomText(e.target.value)}
              placeholder={
                nonCollinear
                  ? 'e.g. 0 0 5  0 0 -5  ...'
                  : `e.g. ${structure.atoms.length}*0 or 2*5.0 2*-5.0`
              }
              aria-label="VASP MAGMOM string"
              className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <div className="flex items-center gap-1.5">
              <button
                type="submit"
                className="flex-1 rounded-md bg-sky-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-500 whitespace-nowrap"
              >
                Apply MAGMOM
              </button>
              <button
                type="button"
                disabled={!vectorField}
                onClick={() => void handleCopyMagmom()}
                title="Copy compressed INCAR MAGMOM string"
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                {copiedMagmom ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-500" aria-hidden="true" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" aria-hidden="true" />
                    INCAR
                  </>
                )}
              </button>
            </div>
          </form>

          {/* Quick assign to selected atoms */}
          <div className="space-y-1.5 rounded-md border border-slate-200/80 bg-slate-50/70 p-2 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
              <span>Quick Assign ±z ({selectedAtomIds.size} selected)</span>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {[5, -5, 0].map((val) => (
                <button
                  key={val}
                  type="button"
                  disabled={selectedAtomIds.size === 0}
                  onClick={() => handleQuickAssignSelected(val)}
                  className="rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] font-medium text-slate-700 hover:border-sky-400 hover:bg-sky-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-sky-500"
                >
                  {val > 0 ? `+${val}` : String(val)}
                </button>
              ))}
              <input
                type="number"
                step={0.5}
                value={customAssignZ}
                onChange={(e) => setCustomAssignZ(e.target.value)}
                aria-label="Custom magnetic moment z component"
                className="w-14 rounded border border-slate-300 bg-white px-1.5 py-1 text-right font-mono text-[11px] tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                disabled={selectedAtomIds.size === 0 || !Number.isFinite(Number(customAssignZ))}
                onClick={() => handleQuickAssignSelected(Number(customAssignZ))}
                className="rounded bg-slate-800 px-2 py-1 text-[11px] font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-slate-700 dark:hover:bg-slate-600 whitespace-nowrap"
              >
                Set
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Vector Table sub-tab */}
      {inputTab === 'table' && (
        <form onSubmit={handleApplyTable} className="space-y-2">
          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="text"
              value={tableLabel}
              onChange={(e) => setTableLabel(e.target.value)}
              placeholder="Label (e.g. Forces)"
              aria-label="Vector field label"
              className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <input
              type="text"
              value={tableUnit}
              onChange={(e) => setTableUnit(e.target.value)}
              placeholder="Unit (e.g. eV/Å)"
              aria-label="Vector field unit"
              className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
          <textarea
            rows={4}
            value={tableText}
            onChange={(e) => setTableText(e.target.value)}
            placeholder={`vx vy vz (${structure.atoms.length} rows, # comments allowed)`}
            aria-label="Cartesian vector table"
            className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
          <button
            type="submit"
            className="w-full rounded-md bg-sky-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-500"
          >
            Apply Vector Table
          </button>
        </form>
      )}

      {/* Relaxation Diff sub-tab */}
      {inputTab === 'diff' && (
        <div className="space-y-2.5">
          <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            Load a relaxed CONTCAR / POSCAR / CIF / XYZ with the same {structure.atoms.length} atoms
            to visualize MIC displacements.
          </p>
          {/* Intentionally NO accept attribute so mobile OS file pickers allow extensionless CONTCAR/POSCAR */}
          <input
            ref={diffFileInputRef}
            type="file"
            onChange={(e) => void handleDiffFileSelected(e)}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => diffFileInputRef.current?.click()}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
          >
            <Upload className="h-3.5 w-3.5 text-sky-500" aria-hidden="true" />
            Compare with CONTCAR / File...
          </button>

          {diffSummary && (
            <div className="space-y-1.5 rounded-md border border-slate-200 bg-slate-50 p-2 text-[11px] dark:border-slate-800 dark:bg-slate-950/70">
              <div className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                vs. {diffSummary.filename}
              </div>
              <div className="flex justify-between font-mono tabular-nums">
                <span className="font-sans text-slate-600 dark:text-slate-400">Max |Δr|</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {diffSummary.maxDisplacement.toFixed(4)} Å
                </span>
              </div>
              <div className="flex justify-between font-mono tabular-nums">
                <span className="font-sans text-slate-600 dark:text-slate-400">RMS |Δr|</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {diffSummary.rmsDisplacement.toFixed(4)} Å
                </span>
              </div>
              {diffSummary.latticeChanged && (
                <div className="flex items-start gap-1.5 rounded border border-amber-300 bg-amber-50 p-1.5 text-[10px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>
                    Lattice vectors changed (&gt; 10⁻³ Å); fractional displacements are projected in
                    the current cell basis.
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-md border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
        >
          {error}
        </div>
      )}

      {/* Visual style controls */}
      {vectorField && (
        <div className="space-y-2.5 border-t border-slate-200/80 pt-2.5 dark:border-slate-800/80">
          {/* Scale */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label htmlFor="vector-scale-slider" className="text-slate-700 dark:text-slate-300">
                Arrow Scale
              </label>
              <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {overlay.scale.toFixed(1)}×
              </span>
            </div>
            <input
              id="vector-scale-slider"
              type="range"
              min={0.1}
              max={20}
              step={0.1}
              value={Math.max(0.1, Math.min(20, overlay.scale))}
              onChange={(e) => updateOverlay({ scale: Number(e.target.value) })}
              className="w-full accent-sky-500"
            />
          </div>

          {/* Min magnitude */}
          <label className="flex items-center justify-between gap-2">
            <span className="text-slate-700 dark:text-slate-300">Min Magnitude</span>
            <input
              type="number"
              min={0}
              step={0.01}
              value={overlay.minMagnitude}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= 0) {
                  updateOverlay({ minMagnitude: v });
                }
              }}
              className="w-20 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-right font-mono text-xs tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </label>

          {/* Origin mode */}
          <div className="space-y-1">
            <span className="block text-[11px] text-slate-600 dark:text-slate-400">
              Arrow Origin
            </span>
            <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-0.5 dark:bg-slate-950">
              {(
                [
                  ['atom', 'Atom Center'],
                  ['centered', 'Centered'],
                ] as readonly [VectorOriginMode, string][]
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={overlay.originMode === mode}
                  onClick={() => updateOverlay({ originMode: mode })}
                  className={`rounded py-1 text-[11px] font-medium transition-colors ${
                    overlay.originMode === mode
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Color mode */}
          <div className="space-y-1.5">
            <span className="block text-[11px] text-slate-600 dark:text-slate-400">
              Color Mode
            </span>
            <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 p-0.5 dark:bg-slate-950">
              {(
                [
                  ['uniform', 'Uniform'],
                  ['magnitude', 'Magnitude'],
                  ['sign-z', '±Z Sign'],
                ] as readonly [VectorColorMode, string][]
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={overlay.colorMode === mode}
                  onClick={() => updateOverlay({ colorMode: mode })}
                  className={`rounded py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    overlay.colorMode === mode
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {overlay.colorMode === 'uniform' && (
              <label className="flex items-center justify-between pt-0.5">
                <span className="text-[11px] text-slate-600 dark:text-slate-400">Arrow Color</span>
                <input
                  type="color"
                  value={overlay.uniformColorHex}
                  onChange={(e) => updateOverlay({ uniformColorHex: e.target.value })}
                  className="h-5 w-10 cursor-pointer rounded border border-slate-300 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900"
                />
              </label>
            )}

            {overlay.colorMode === 'sign-z' && (
              <div className="grid grid-cols-2 gap-2 pt-0.5">
                <label className="flex items-center justify-between gap-1.5">
                  <span className="text-[11px] text-slate-600 dark:text-slate-400">+Z Up</span>
                  <input
                    type="color"
                    value={overlay.positiveColorHex}
                    onChange={(e) => updateOverlay({ positiveColorHex: e.target.value })}
                    className="h-5 w-8 cursor-pointer rounded border border-slate-300 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900"
                  />
                </label>
                <label className="flex items-center justify-between gap-1.5">
                  <span className="text-[11px] text-slate-600 dark:text-slate-400">−Z Down</span>
                  <input
                    type="color"
                    value={overlay.negativeColorHex}
                    onChange={(e) => updateOverlay({ negativeColorHex: e.target.value })}
                    className="h-5 w-8 cursor-pointer rounded border border-slate-300 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900"
                  />
                </label>
              </div>
            )}

            {overlay.colorMode === 'magnitude' && (
              <div className="space-y-0.5 pt-0.5">
                <div
                  className="h-2 w-full rounded-full"
                  style={{
                    background: 'linear-gradient(90deg, #3B82F6 0%, #22C55E 50%, #EF4444 100%)',
                  }}
                />
                <div className="flex justify-between font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                  <span>0</span>
                  <span>
                    {maxMagnitude.toFixed(2)} {vectorField.unit}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
