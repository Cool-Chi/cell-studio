import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, Layers, X } from 'lucide-react';
import type { StructureState } from '../core';
import {
  buildSlab,
  detectSlabTerminations,
  estimateSlabPreview,
  type SlabBuildParams,
  type SlabBuildResult,
  type SlabFixBottomMode,
  type SlabTerminationCandidate,
} from '../editor';

export interface SlabBuilderModalProps {
  readonly structure: StructureState;
  readonly onConfirm: (
    result: SlabBuildResult,
    params: SlabBuildParams,
    disableBonds: boolean,
  ) => void;
  readonly onClose: () => void;
}

const SLAB_HKL_PRESETS: readonly {
  readonly label: string;
  readonly hkl: readonly [number, number, number];
}[] = [
  { label: '(001)', hkl: [0, 0, 1] },
  { label: '(100)', hkl: [1, 0, 0] },
  { label: '(110)', hkl: [1, 1, 0] },
  { label: '(111)', hkl: [1, 1, 1] },
];

export function SlabBuilderModal({ structure, onConfirm, onClose }: SlabBuilderModalProps) {
  const [hDraft, setHDraft] = useState('0');
  const [kDraft, setKDraft] = useState('0');
  const [lDraft, setLDraft] = useState('1');
  const [layersDraft, setLayersDraft] = useState('3');
  const [vacuumDraft, setVacuumDraft] = useState('15.0');
  const [orthogonalizeC, setOrthogonalizeC] = useState(true);
  const [centerSlab, setCenterSlab] = useState(true);
  const [terminationShiftDraft, setTerminationShiftDraft] = useState('0');
  const [fixBottomMode, setFixBottomMode] = useState<SlabFixBottomMode>('none');
  const [fixBottomValueDraft, setFixBottomValueDraft] = useState('0.5');
  const [disableBondsForHeavy, setDisableBondsForHeavy] = useState(true);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const parsedHkl: readonly [number, number, number] = useMemo(
    () => [Number(hDraft), Number(kDraft), Number(lDraft)],
    [hDraft, kDraft, lDraft],
  );

  const parsedLayers = Number(layersDraft);
  const parsedVacuum = Number(vacuumDraft);
  const parsedShift = Number(terminationShiftDraft);
  const parsedFixVal = Number(fixBottomValueDraft);

  const estimate = useMemo(
    () => estimateSlabPreview(structure, parsedHkl, parsedLayers, orthogonalizeC),
    [structure, parsedHkl, parsedLayers, orthogonalizeC],
  );

  useEffect(() => {
    if (estimate.isHeavy) {
      setDisableBondsForHeavy(true);
    }
  }, [estimate.isHeavy]);

  const terminations: readonly SlabTerminationCandidate[] = useMemo(() => {
    if (!estimate.isValid) return [];
    try {
      return detectSlabTerminations(structure, parsedHkl, orthogonalizeC);
    } catch {
      return [];
    }
  }, [structure, parsedHkl, orthogonalizeC, estimate.isValid]);

  const buildParams: SlabBuildParams | null = useMemo(() => {
    if (!estimate.isValid) return null;
    if (!Number.isFinite(parsedVacuum) || parsedVacuum < 0) return null;
    if (!Number.isFinite(parsedShift)) return null;
    if (fixBottomMode !== 'none' && (!Number.isFinite(parsedFixVal) || parsedFixVal < 0)) {
      return null;
    }
    if (fixBottomMode === 'layers-fraction' && parsedFixVal > 1) {
      return null;
    }

    return {
      hkl: parsedHkl,
      layers: parsedLayers,
      vacuumAngstrom: parsedVacuum,
      terminationShift: parsedShift,
      orthogonalizeC,
      centerSlab,
      fixBottomMode,
      fixBottomValue: fixBottomMode === 'none' ? 0 : parsedFixVal,
    };
  }, [
    estimate.isValid,
    parsedHkl,
    parsedLayers,
    parsedVacuum,
    parsedShift,
    orthogonalizeC,
    centerSlab,
    fixBottomMode,
    parsedFixVal,
  ]);

  // Compute exact slab metrics live when slab is lightweight (<= 2000 atoms)
  const exactPreview = useMemo<{
    readonly result?: SlabBuildResult;
    readonly error?: string;
  }>(() => {
    if (!buildParams || estimate.isHeavy) return {};
    try {
      return { result: buildSlab(structure, buildParams) };
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : 'Unable to preview slab geometry.',
      };
    }
  }, [structure, buildParams, estimate.isHeavy]);

  const applyPreset = (hkl: readonly [number, number, number]) => {
    setHDraft(String(hkl[0]));
    setKDraft(String(hkl[1]));
    setLDraft(String(hkl[2]));
    setTerminationShiftDraft('0');
    setSubmitError(null);
  };

  const handleModeChange = (nextMode: SlabFixBottomMode) => {
    setFixBottomMode(nextMode);
    if (nextMode === 'layers-fraction') {
      setFixBottomValueDraft('0.5');
    } else if (nextMode === 'thickness-angstrom') {
      setFixBottomValueDraft('3.0');
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!buildParams) return;
    setSubmitError(null);
    try {
      const result = exactPreview.result ?? buildSlab(structure, buildParams);
      onConfirm(result, buildParams, estimate.isHeavy && disableBondsForHeavy);
      onClose();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to build surface slab.');
    }
  };

  const canSubmit = buildParams !== null && !exactPreview.error;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="slab-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-sky-500" aria-hidden="true" />
            <h2 id="slab-modal-title" className="text-base font-semibold tracking-tight">
              Surface Slab Builder
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close slab builder modal"
            className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {/* Miller indices (h, k, l) + presets */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                Surface Orientation (h k l)
              </span>
              <div className="flex items-center gap-1">
                {SLAB_HKL_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => applyPreset(preset.hkl)}
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-700 hover:border-sky-400 hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-sky-500"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              {(
                [
                  ['h', hDraft, setHDraft],
                  ['k', kDraft, setKDraft],
                  ['l', lDraft, setLDraft],
                ] as const
              ).map(([label, val, setter]) => (
                <label key={label} className="space-y-1">
                  <span className="block font-mono font-semibold text-slate-600 dark:text-slate-400">
                    {label}
                  </span>
                  <input
                    type="number"
                    step={1}
                    aria-label={`Surface Miller index ${label}`}
                    value={val}
                    onChange={(e) => {
                      setter(e.target.value);
                      setSubmitError(null);
                    }}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-center font-mono text-sm tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </label>
              ))}
            </div>
          </div>

          {/* Layers & Vacuum */}
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="block font-semibold text-slate-700 dark:text-slate-300">
                Repeating Layers
              </span>
              <input
                type="number"
                min={1}
                step={1}
                value={layersDraft}
                onChange={(e) => setLayersDraft(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-sm tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="block font-semibold text-slate-700 dark:text-slate-300">
                Vacuum Thickness (Å)
              </span>
              <input
                type="number"
                min={0}
                step={0.5}
                value={vacuumDraft}
                onChange={(e) => setVacuumDraft(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-sm tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </label>
          </div>

          {/* Geometry checkboxes */}
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={orthogonalizeC}
                onChange={(e) => setOrthogonalizeC(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950"
              />
              <span className="text-slate-700 dark:text-slate-300">Orthogonalize c-axis</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={centerSlab}
                onChange={(e) => setCenterSlab(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950"
              />
              <span className="text-slate-700 dark:text-slate-300">Center slab in cell</span>
            </label>
          </div>

          {/* Termination candidates + manual shift */}
          <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                Surface Termination
              </span>
              <label className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                <span>Shift</span>
                <input
                  type="number"
                  min={0}
                  max={1}
                  step={0.01}
                  aria-label="Termination fractional shift"
                  value={terminationShiftDraft}
                  onChange={(e) => setTerminationShiftDraft(e.target.value)}
                  className="w-20 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-right font-mono text-xs tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </label>
            </div>

            {terminations.length > 0 && (
              <div className="grid max-h-28 grid-cols-2 gap-1.5 overflow-y-auto pr-0.5">
                {terminations.map((cand) => {
                  const selected = Math.abs(parsedShift - cand.shift) < 1e-3;
                  return (
                    <button
                      key={cand.index}
                      type="button"
                      onClick={() => setTerminationShiftDraft(cand.shift.toFixed(4))}
                      className={`rounded-md border px-2.5 py-1.5 text-left transition-colors ${
                        selected
                          ? 'border-sky-500 bg-sky-50 text-sky-900 dark:border-sky-500 dark:bg-sky-950/60 dark:text-sky-100'
                          : 'border-slate-200 bg-slate-50/80 text-slate-700 hover:border-sky-400 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 font-mono text-[11px] font-semibold">
                        <span className="truncate">{cand.topLayerElements.join('-')}</span>
                        <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
                          #{cand.index + 1}
                        </span>
                      </div>
                      <div className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                        gap {cand.gapAngstrom.toFixed(2)} Å · s={cand.shift.toFixed(3)}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Selective Dynamics Bottom Fixing */}
          <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <span className="block font-semibold text-slate-700 dark:text-slate-300">
              Selective Dynamics (Fix Bottom Layers)
            </span>
            <div className="grid grid-cols-2 gap-2.5">
              <select
                value={fixBottomMode}
                aria-label="Bottom fixing mode"
                onChange={(e) => handleModeChange(e.target.value as SlabFixBottomMode)}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="none">None (all relaxed)</option>
                <option value="layers-fraction">Bottom fraction (0–1)</option>
                <option value="thickness-angstrom">Bottom thickness (Å)</option>
              </select>

              {fixBottomMode !== 'none' && (
                <label className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={fixBottomMode === 'layers-fraction' ? 1 : undefined}
                    step={fixBottomMode === 'layers-fraction' ? 0.05 : 0.5}
                    aria-label="Bottom fixing threshold value"
                    value={fixBottomValueDraft}
                    onChange={(e) => setFixBottomValueDraft(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {fixBottomMode === 'layers-fraction' ? 'frac' : 'Å'}
                  </span>
                </label>
              )}
            </div>
          </div>

          {/* Live Preview Summary */}
          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950/70">
            {!estimate.isValid ? (
              <p className="font-medium text-rose-600 dark:text-rose-400">
                {estimate.error ?? 'Invalid slab orientation or layer count.'}
              </p>
            ) : exactPreview.error ? (
              <p className="font-medium text-rose-600 dark:text-rose-400">{exactPreview.error}</p>
            ) : !buildParams ? (
              <p className="font-medium text-rose-600 dark:text-rose-400">
                Check vacuum thickness (≥ 0), shift, and bottom-fixing value.
              </p>
            ) : (
              <>
                <div className="flex items-center justify-between font-mono tabular-nums">
                  <span className="font-sans text-slate-600 dark:text-slate-400">
                    Resulting Atoms
                  </span>
                  <span
                    className={`font-semibold ${
                      estimate.isHeavy
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-sky-700 dark:text-sky-400'
                    }`}
                  >
                    {structure.atoms.length} →{' '}
                    {exactPreview.result
                      ? exactPreview.result.structure.atoms.length
                      : estimate.estimatedAtoms}{' '}
                    atoms
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-slate-200 pt-2 font-mono text-[11px] tabular-nums dark:border-slate-800">
                  <div className="flex justify-between">
                    <span className="font-sans text-slate-500">d_hkl</span>
                    <span>{estimate.dSpacing.toFixed(3)} Å</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="font-sans text-slate-500">Area</span>
                    <span>{estimate.surfaceAreaAngstrom2.toFixed(2)} Å²</span>
                  </div>
                  {exactPreview.result && (
                    <>
                      <div className="flex justify-between">
                        <span className="font-sans text-slate-500">Slab</span>
                        <span>{exactPreview.result.slabThicknessAngstrom.toFixed(2)} Å</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="font-sans text-slate-500">Total c</span>
                        <span>{exactPreview.result.totalHeightAngstrom.toFixed(2)} Å</span>
                      </div>
                      {fixBottomMode !== 'none' && (
                        <div className="col-span-2 flex justify-between border-t border-slate-200/70 pt-1.5 dark:border-slate-800/70">
                          <span className="font-sans text-slate-500">Fixed Bottom Atoms</span>
                          <span className="font-semibold text-amber-700 dark:text-amber-300">
                            {exactPreview.result.fixedAtomCount} /{' '}
                            {exactPreview.result.structure.atoms.length} (F F F)
                          </span>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Heavy Slab Warning (> 2000 atoms) */}
          {estimate.isValid && estimate.isHeavy && (
            <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-800/80 dark:bg-amber-950/60 dark:text-amber-100">
              <div className="flex items-start gap-2">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                  aria-hidden="true"
                />
                <p className="leading-relaxed">
                  Large slab detected (
                  <strong className="font-mono">{estimate.estimatedAtoms}</strong> atoms). Bond
                  generation can be heavy on mobile GPUs; you can keep or uncheck the protection
                  below.
                </p>
              </div>
              <label className="flex cursor-pointer items-center gap-2 pl-6">
                <input
                  type="checkbox"
                  checked={disableBondsForHeavy}
                  onChange={(e) => setDisableBondsForHeavy(e.target.checked)}
                  className="h-4 w-4 rounded border-amber-400 text-sky-600 focus:ring-sky-500 dark:border-amber-700 dark:bg-slate-950"
                />
                <span className="font-medium">Disable bonds for large slab</span>
              </label>
            </div>
          )}

          {submitError && (
            <div
              role="alert"
              className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
            >
              {submitError}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!canSubmit}
            className="rounded-md bg-sky-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Build Slab
          </button>
        </div>
      </form>
    </div>
  );
}
