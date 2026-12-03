import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, Crosshair, X } from 'lucide-react';
import {
  cartToFrac,
  fracToCart,
  getElement,
  normalizeElementSymbol,
  type SelectiveDynamicsFlags,
  type StructureState,
  type Vec3,
} from '../core';
import { checkOverlap, computeSelectionCentroid, idsToIndices } from '../editor';
import { getElementColor } from '../viewer';

export interface AddAtomModalProps {
  readonly structure: StructureState;
  readonly selectedAtomIds: ReadonlySet<string>;
  readonly initialFrac?: Vec3 | null;
  readonly onConfirm: (params: {
    readonly element: string;
    readonly frac: Vec3;
    readonly selectiveDynamics?: SelectiveDynamicsFlags;
  }) => void;
  readonly onClose: () => void;
}

function fmt(n: number, digits: number): string {
  const clean = Math.abs(n) < 1e-12 ? 0 : n;
  return clean.toFixed(digits);
}

export function AddAtomModal({
  structure,
  selectedAtomIds,
  initialFrac = null,
  onConfirm,
  onClose,
}: AddAtomModalProps) {
  const [elementInput, setElementInput] = useState('H');
  const [coordMode, setCoordMode] = useState<'Direct' | 'Cartesian'>('Direct');
  const [coords, setCoords] = useState<[string, string, string]>(() => {
    const f = initialFrac ?? [0.5, 0.5, 0.5];
    return [fmt(f[0], 6), fmt(f[1], 6), fmt(f[2], 6)];
  });
  const [enableSd, setEnableSd] = useState<boolean>(structure.hasSelectiveDynamics);
  const [sdFlags, setSdFlags] = useState<SelectiveDynamicsFlags>({ x: true, y: true, z: true });

  const selectedIndices = useMemo(
    () => idsToIndices(structure, selectedAtomIds),
    [structure, selectedAtomIds],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const elemCheck = useMemo(() => {
    const trimmed = elementInput.trim();
    if (!trimmed) return null;
    const norm = normalizeElementSymbol(trimmed);
    const info = norm.isKnown ? getElement(norm.element) : undefined;
    return { trimmed, norm, info };
  }, [elementInput]);

  const parsedCoord = useMemo(() => {
    const a = Number(coords[0]);
    const b = Number(coords[1]);
    const c = Number(coords[2]);
    if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c)) {
      return null;
    }
    const vec: Vec3 = [a, b, c];
    try {
      const frac = coordMode === 'Cartesian' ? cartToFrac(vec, structure.lattice) : vec;
      const overlap = checkOverlap(structure, frac, 0.8);
      return { frac, overlap };
    } catch {
      return null;
    }
  }, [coords, coordMode, structure]);

  const handleModeSwitch = (nextMode: 'Direct' | 'Cartesian') => {
    if (nextMode === coordMode) return;
    if (parsedCoord) {
      const converted =
        nextMode === 'Cartesian'
          ? fracToCart(parsedCoord.frac, structure.lattice)
          : parsedCoord.frac;
      const digits = nextMode === 'Cartesian' ? 4 : 6;
      setCoords([fmt(converted[0], digits), fmt(converted[1], digits), fmt(converted[2], digits)]);
    }
    setCoordMode(nextMode);
  };

  const handleFillCentroid = () => {
    const centroid = computeSelectionCentroid(structure, selectedIndices);
    if (!centroid) return;
    const target = coordMode === 'Cartesian' ? centroid.cart : centroid.frac;
    const digits = coordMode === 'Cartesian' ? 4 : 6;
    setCoords([fmt(target[0], digits), fmt(target[1], digits), fmt(target[2], digits)]);
  };

  const canSubmit = elemCheck !== null && elemCheck.norm.isKnown && parsedCoord !== null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit || !elemCheck || !parsedCoord) return;
    onConfirm({
      element: elemCheck.trimmed,
      frac: parsedCoord.frac,
      ...(enableSd ? { selectiveDynamics: sdFlags } : {}),
    });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-atom-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h2 id="add-atom-title" className="text-base font-semibold tracking-tight">
            {initialFrac ? 'Insert Interstitial Atom' : 'Add Atom'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close add atom modal"
            className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {/* Element input */}
          <div className="space-y-1.5">
            <label
              htmlFor="add-atom-element"
              className="block font-semibold text-slate-700 dark:text-slate-300"
            >
              Element Symbol (or POTCAR Label)
            </label>
            <input
              id="add-atom-element"
              type="text"
              autoFocus
              value={elementInput}
              onChange={(e) => setElementInput(e.target.value)}
              placeholder="e.g. Li, O, Pb_d"
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            {elemCheck && (
              <div className="flex items-center gap-1.5 text-[11px]">
                {elemCheck.norm.isKnown ? (
                  <>
                    <span
                      className="h-2.5 w-2.5 rounded-full border border-black/20"
                      style={{ backgroundColor: getElementColor(elemCheck.norm.element) }}
                      aria-hidden="true"
                    />
                    <span className="text-slate-600 dark:text-slate-400">
                      {elemCheck.norm.element}
                      {elemCheck.info
                        ? ` · Z=${elemCheck.info.z}, r=${elemCheck.info.covalentRadius.toFixed(2)} Å`
                        : ''}
                    </span>
                  </>
                ) : (
                  <span className="text-rose-600 dark:text-rose-400">
                    Unknown element symbol &ldquo;{elemCheck.trimmed}&rdquo;
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Coordinates */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Position</span>
              <div className="flex items-center gap-2">
                {selectedIndices.length > 0 && (
                  <button
                    type="button"
                    onClick={handleFillCentroid}
                    className="inline-flex items-center gap-1 rounded border border-sky-300 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-800 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-200 dark:hover:bg-sky-950"
                  >
                    <Crosshair className="h-3 w-3" aria-hidden="true" />
                    Fill Selected Centroid
                  </button>
                )}
                <div className="flex rounded bg-slate-100 p-0.5 dark:bg-slate-950">
                  {(['Direct', 'Cartesian'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      aria-pressed={coordMode === m}
                      onClick={() => handleModeSwitch(m)}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                        coordMode === m
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      {m === 'Direct' ? 'Direct' : 'Cart (Å)'}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {(['x', 'y', 'z'] as const).map((axisLabel, i) => (
                <label key={axisLabel} className="space-y-1">
                  <span className="block font-mono text-[10px] uppercase text-slate-500 dark:text-slate-400">
                    {coordMode === 'Direct' ? ['a', 'b', 'c'][i] : axisLabel}
                  </span>
                  <input
                    type="number"
                    step="any"
                    value={coords[i]}
                    onChange={(e) => {
                      const next: [string, string, string] = [...coords];
                      next[i] = e.target.value;
                      setCoords(next);
                    }}
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </label>
              ))}
            </div>

            {parsedCoord?.overlap.hasOverlap && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 dark:border-amber-800/80 dark:bg-amber-950/60 dark:text-amber-200">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-amber-500"
                  aria-hidden="true"
                />
                <span>
                  Overlap warning: nearest existing atom is{' '}
                  <strong className="font-mono">
                    {parsedCoord.overlap.minFound.toFixed(2)} Å
                  </strong>{' '}
                  away (
                  {parsedCoord.overlap.nearestIndex !== null
                    ? `${structure.atoms[parsedCoord.overlap.nearestIndex]!.element} #${
                        parsedCoord.overlap.nearestIndex + 1
                      }`
                    : 'neighbor'}
                  ). You may still add this atom.
                </span>
              </div>
            )}
          </div>

          {/* Selective Dynamics */}
          <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <label className="flex cursor-pointer items-center justify-between gap-2">
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                Set Selective Dynamics Flags
              </span>
              <input
                type="checkbox"
                checked={enableSd}
                onChange={(e) => setEnableSd(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950"
              />
            </label>

            {enableSd && (
              <div className="grid grid-cols-3 gap-2">
                {(['x', 'y', 'z'] as const).map((axis) => (
                  <label
                    key={axis}
                    className="flex cursor-pointer items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs dark:border-slate-800 dark:bg-slate-950"
                  >
                    <span className="uppercase">{axis}</span>
                    <span className="flex items-center gap-1.5">
                      <span className="font-semibold">{sdFlags[axis] ? 'T' : 'F'}</span>
                      <input
                        type="checkbox"
                        checked={sdFlags[axis]}
                        onChange={(e) =>
                          setSdFlags((prev) => ({ ...prev, [axis]: e.target.checked }))
                        }
                        className="h-3.5 w-3.5 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-900"
                      />
                    </span>
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>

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
            Add Atom
          </button>
        </div>
      </form>
    </div>
  );
}
