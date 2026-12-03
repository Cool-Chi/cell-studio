import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, Check, Lock, Move, Unlock, X } from 'lucide-react';
import {
  cartToFrac,
  fracToCart,
  getElement,
  normalizeElementSymbol,
  type SelectiveDynamicsFlags,
  type StructureState,
  type Vec3,
} from '../core';
import { checkOverlap, idsToIndices } from '../editor';
import { getElementColor, type RenderAtomInstance } from '../viewer';

export interface AtomEditSectionProps {
  readonly structure: StructureState;
  readonly selectedAtomIds: ReadonlySet<string>;
  readonly lastPickedAtom: RenderAtomInstance | null;
  readonly onSubstitute: (indices: readonly number[], newElement: string) => void;
  readonly onSetPosition: (index: number, coord: Vec3, mode: 'Direct' | 'Cartesian') => void;
  readonly onBatchShift: (indices: readonly number[], delta: Vec3, mode: 'Direct' | 'Cartesian') => void;
  readonly onSetSelectiveDynamics: (indices: readonly number[], flags: SelectiveDynamicsFlags) => void;
  readonly onClearSelection: () => void;
}

function formatNum(value: number, digits: number): string {
  const clean = Math.abs(value) < 1e-12 ? 0 : value;
  return clean.toFixed(digits);
}

export function AtomEditSection({
  structure,
  selectedAtomIds,
  lastPickedAtom,
  onSubstitute,
  onSetPosition,
  onBatchShift,
  onSetSelectiveDynamics,
  onClearSelection,
}: AtomEditSectionProps) {
  const selectedIndices = useMemo(
    () => idsToIndices(structure, selectedAtomIds),
    [structure, selectedAtomIds],
  );
  const selectedIndicesKey = selectedIndices.join(',');

  const singleIndex = selectedIndices.length === 1 ? selectedIndices[0]! : null;
  const singleAtom = singleIndex !== null ? structure.atoms[singleIndex] ?? null : null;

  // Single-atom form drafts
  const [elementDraft, setElementDraft] = useState('');
  const [coordMode, setCoordMode] = useState<'Direct' | 'Cartesian'>('Direct');
  const [coordDraft, setCoordDraft] = useState<[string, string, string]>(['0', '0', '0']);

  // Multi-atom form drafts
  const [batchElementDraft, setBatchElementDraft] = useState('');
  const [shiftMode, setShiftMode] = useState<'Direct' | 'Cartesian'>('Direct');
  const [shiftDraft, setShiftDraft] = useState<[string, string, string]>(['0', '0', '0']);

  // Synchronize single-atom & batch drafts whenever selection, structure (including Undo/Redo), or coordMode changes
  useEffect(() => {
    if (singleAtom) {
      setElementDraft(singleAtom.rawLabel);
      const liveVec =
        coordMode === 'Cartesian'
          ? fracToCart(singleAtom.frac, structure.lattice)
          : singleAtom.frac;
      const digits = coordMode === 'Cartesian' ? 4 : 6;
      setCoordDraft([
        formatNum(liveVec[0], digits),
        formatNum(liveVec[1], digits),
        formatNum(liveVec[2], digits),
      ]);
    } else {
      setElementDraft('');
    }
  }, [singleAtom, structure, selectedIndicesKey, coordMode]);

  useEffect(() => {
    setBatchElementDraft('');
    setShiftDraft(['0', '0', '0']);
  }, [selectedIndicesKey, structure]);

  // Live single-atom element validation
  const singleElemNorm = useMemo(() => {
    const trimmed = elementDraft.trim();
    if (!trimmed) return null;
    const norm = normalizeElementSymbol(trimmed);
    const info = norm.isKnown ? getElement(norm.element) : undefined;
    return { trimmed, norm, info };
  }, [elementDraft]);

  // Live batch element validation
  const batchElemNorm = useMemo(() => {
    const trimmed = batchElementDraft.trim();
    if (!trimmed) return null;
    const norm = normalizeElementSymbol(trimmed);
    const info = norm.isKnown ? getElement(norm.element) : undefined;
    return { trimmed, norm, info };
  }, [batchElementDraft]);

  // Live single-atom coordinate parse & overlap check
  const singleCoordCheck = useMemo(() => {
    if (singleIndex === null || !singleAtom) return null;
    const v0 = Number(coordDraft[0]);
    const v1 = Number(coordDraft[1]);
    const v2 = Number(coordDraft[2]);
    if (!Number.isFinite(v0) || !Number.isFinite(v1) || !Number.isFinite(v2)) {
      return { valid: false as const };
    }
    const parsed: Vec3 = [v0, v1, v2];
    let candidateFrac: Vec3;
    try {
      candidateFrac =
        coordMode === 'Cartesian' ? cartToFrac(parsed, structure.lattice) : parsed;
    } catch {
      return { valid: false as const };
    }
    const overlap = checkOverlap(structure, candidateFrac, 0.8, new Set([singleIndex]));
    const unchanged =
      Math.abs(candidateFrac[0] - singleAtom.frac[0]) < 1e-10 &&
      Math.abs(candidateFrac[1] - singleAtom.frac[1]) < 1e-10 &&
      Math.abs(candidateFrac[2] - singleAtom.frac[2]) < 1e-10;
    return { valid: true as const, parsed, overlap, unchanged };
  }, [singleIndex, singleAtom, coordDraft, coordMode, structure]);

  // Composition summary for multi-selection
  const multiComposition = useMemo(() => {
    if (selectedIndices.length <= 1) return [];
    const counts = new Map<string, number>();
    for (const idx of selectedIndices) {
      const atom = structure.atoms[idx];
      if (!atom) continue;
      counts.set(atom.element, (counts.get(atom.element) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [selectedIndices, structure.atoms]);

  // Empty selection
  if (selectedIndices.length === 0) {
    return (
      <section className="space-y-2 border-t border-slate-200 pt-4 dark:border-slate-800">
        <h3 className="font-semibold text-slate-800 dark:text-slate-200">Atom Editor</h3>
        <p className="leading-relaxed text-slate-500 dark:text-slate-400">
          Click or tap an atom in the 3D viewport to inspect and edit its element, position, or
          Selective dynamics. Hold Shift or toggle Multi-Select for batch edits.
        </p>
      </section>
    );
  }

  // Single selection
  if (singleIndex !== null && singleAtom) {
    const atomCart = fracToCart(singleAtom.frac, structure.lattice);
    const matchingImageShift =
      lastPickedAtom && lastPickedAtom.atomId === singleAtom.id
        ? lastPickedAtom.imageShift
        : null;
    const sdFlags: SelectiveDynamicsFlags = singleAtom.selectiveDynamics ?? {
      x: true,
      y: true,
      z: true,
    };

    const canSubmitSingleElem =
      singleElemNorm !== null &&
      singleElemNorm.norm.isKnown &&
      singleElemNorm.trimmed !== singleAtom.rawLabel;

    const handleSingleSubSubmit = (e: FormEvent) => {
      e.preventDefault();
      if (!canSubmitSingleElem || !singleElemNorm) return;
      onSubstitute([singleIndex], singleElemNorm.trimmed);
    };

    const handleSingleCoordSubmit = (e: FormEvent) => {
      e.preventDefault();
      if (!singleCoordCheck || !singleCoordCheck.valid || singleCoordCheck.unchanged) return;
      onSetPosition(singleIndex, singleCoordCheck.parsed, coordMode);
    };

    const toggleSdAxis = (axis: 'x' | 'y' | 'z') => {
      onSetSelectiveDynamics([singleIndex], {
        ...sdFlags,
        [axis]: !sdFlags[axis],
      });
    };

    return (
      <section className="space-y-4 border-t border-slate-200 pt-4 dark:border-slate-800">
        {/* Identity Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="h-3.5 w-3.5 shrink-0 rounded-full border border-black/20"
              style={{ backgroundColor: getElementColor(singleAtom.element) }}
              aria-hidden="true"
            />
            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {singleAtom.element}
            </span>
            <span className="font-mono text-slate-500 dark:text-slate-400">
              #{singleIndex + 1}
            </span>
            <span className="truncate rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              {singleAtom.rawLabel}
            </span>
          </div>
          <button
            type="button"
            onClick={onClearSelection}
            aria-label="Clear selected atom"
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Live Readout (physical AtomSite truth; imageShift shown only if directly picked) */}
        <dl className="space-y-1 font-mono text-[11px] tabular-nums">
          <div className="flex items-baseline justify-between gap-2">
            <dt className="font-sans text-slate-500 dark:text-slate-400">Fractional</dt>
            <dd className="text-slate-900 dark:text-slate-100">
              ({formatNum(singleAtom.frac[0], 4)}, {formatNum(singleAtom.frac[1], 4)},{' '}
              {formatNum(singleAtom.frac[2], 4)})
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="font-sans text-slate-500 dark:text-slate-400">Cartesian (Å)</dt>
            <dd className="text-slate-900 dark:text-slate-100">
              ({formatNum(atomCart[0], 3)}, {formatNum(atomCart[1], 3)},{' '}
              {formatNum(atomCart[2], 3)})
            </dd>
          </div>
          {matchingImageShift && (
            <div className="flex items-baseline justify-between gap-2">
              <dt className="font-sans text-slate-500 dark:text-slate-400">Picked Image</dt>
              <dd className="text-slate-600 dark:text-slate-300">
                [{matchingImageShift.join(', ')}]
              </dd>
            </div>
          )}
        </dl>

        {/* Substitute Element */}
        <form onSubmit={handleSingleSubSubmit} className="space-y-1.5">
          <label
            htmlFor="single-atom-element-input"
            className="block font-semibold text-slate-700 dark:text-slate-300"
          >
            Substitute Element
          </label>
          <div className="flex gap-1.5">
            <input
              id="single-atom-element-input"
              type="text"
              value={elementDraft}
              onChange={(e) => setElementDraft(e.target.value)}
              placeholder="e.g. Sn, Pb_d"
              className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={!canSubmitSingleElem}
              className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              Apply
            </button>
          </div>
          {singleElemNorm && (
            <div className="flex items-center gap-1.5 text-[11px]">
              {singleElemNorm.norm.isKnown ? (
                <>
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                    style={{ backgroundColor: getElementColor(singleElemNorm.norm.element) }}
                    aria-hidden="true"
                  />
                  <span className="text-slate-600 dark:text-slate-400">
                    {singleElemNorm.norm.element}
                    {singleElemNorm.info
                      ? ` · Z=${singleElemNorm.info.z}, r=${singleElemNorm.info.covalentRadius.toFixed(2)} Å`
                      : ''}
                  </span>
                </>
              ) : (
                <span className="text-rose-600 dark:text-rose-400">
                  Unknown element symbol &ldquo;{singleElemNorm.trimmed}&rdquo;
                </span>
              )}
            </div>
          )}
        </form>

        {/* Coordinates Editor */}
        <form onSubmit={handleSingleCoordSubmit} className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Position</span>
            <div
              role="group"
              aria-label="Coordinate mode"
              className="flex rounded bg-slate-100 p-0.5 dark:bg-slate-950"
            >
              {(['Direct', 'Cartesian'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={coordMode === m}
                  onClick={() => setCoordMode(m)}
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

          <div className="grid grid-cols-3 gap-1.5">
            {(['x', 'y', 'z'] as const).map((axisLabel, i) => (
              <label key={axisLabel} className="space-y-0.5">
                <span className="block text-[10px] font-mono uppercase text-slate-500 dark:text-slate-400">
                  {coordMode === 'Direct' ? ['a', 'b', 'c'][i] : axisLabel}
                </span>
                <input
                  type="number"
                  step="any"
                  aria-label={`Atom ${coordMode} ${axisLabel} coordinate`}
                  value={coordDraft[i]}
                  onChange={(e) => {
                    const next: [string, string, string] = [...coordDraft];
                    next[i] = e.target.value;
                    setCoordDraft(next);
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-1.5 py-1 font-mono text-xs tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </label>
            ))}
          </div>

          {singleCoordCheck?.valid && singleCoordCheck.overlap.hasOverlap && (
            <div className="flex items-start gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900 dark:border-amber-800/80 dark:bg-amber-950/60 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" aria-hidden="true" />
              <span>
                Close contact: {singleCoordCheck.overlap.minFound.toFixed(2)} Å to{' '}
                {singleCoordCheck.overlap.nearestIndex !== null
                  ? `${structure.atoms[singleCoordCheck.overlap.nearestIndex]!.element} #${
                      singleCoordCheck.overlap.nearestIndex + 1
                    }`
                  : 'neighbor'}
              </span>
            </div>
          )}

          <button
            type="submit"
            disabled={!singleCoordCheck?.valid || singleCoordCheck.unchanged}
            className="w-full rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            Apply Position
          </button>
        </form>

        {/* Selective Dynamics */}
        <div className="space-y-2 border-t border-slate-200/80 pt-3 dark:border-slate-800/80">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-700 dark:text-slate-300">
              Selective Dynamics
            </span>
            <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
              {singleAtom.selectiveDynamics ? 'Active' : 'Default (T T T)'}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {(['x', 'y', 'z'] as const).map((axis) => {
              const relaxed = sdFlags[axis];
              return (
                <label
                  key={axis}
                  className={`flex cursor-pointer items-center justify-between rounded-md border px-2 py-1.5 font-mono text-xs transition-colors ${
                    relaxed
                      ? 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300'
                      : 'border-orange-400/70 bg-orange-50 text-orange-900 dark:border-orange-500/60 dark:bg-orange-950/50 dark:text-orange-200'
                  }`}
                >
                  <span className="uppercase">{axis}</span>
                  <span className="flex items-center gap-1">
                    <span className="font-semibold">{relaxed ? 'T' : 'F'}</span>
                    <input
                      type="checkbox"
                      checked={relaxed}
                      onChange={() => toggleSdAxis(axis)}
                      aria-label={`Relax ${axis.toUpperCase()} axis`}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-900"
                    />
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      </section>
    );
  }

  // Multi-selection (> 1 atoms)
  const parsedShift0 = Number(shiftDraft[0]);
  const parsedShift1 = Number(shiftDraft[1]);
  const parsedShift2 = Number(shiftDraft[2]);
  const shiftValid =
    Number.isFinite(parsedShift0) &&
    Number.isFinite(parsedShift1) &&
    Number.isFinite(parsedShift2);
  const shiftNonZero =
    shiftValid && (parsedShift0 !== 0 || parsedShift1 !== 0 || parsedShift2 !== 0);

  const canSubmitBatchElem = batchElemNorm !== null && batchElemNorm.norm.isKnown;

  const handleBatchSubSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmitBatchElem || !batchElemNorm) return;
    onSubstitute(selectedIndices, batchElemNorm.trimmed);
    setBatchElementDraft('');
  };

  const handleBatchShiftSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!shiftNonZero) return;
    onBatchShift(selectedIndices, [parsedShift0, parsedShift1, parsedShift2], shiftMode);
    setShiftDraft(['0', '0', '0']);
  };

  return (
    <section className="space-y-4 border-t border-slate-200 pt-4 dark:border-slate-800">
      {/* Multi-selection Summary */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold text-slate-900 dark:text-slate-100">
            {selectedIndices.length} Atoms Selected
          </h3>
          <button
            type="button"
            onClick={onClearSelection}
            className="text-[11px] font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
          >
            Clear
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {multiComposition.map(([el, count]) => (
            <span
              key={el}
              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300"
            >
              <span
                className="h-2 w-2 rounded-full border border-black/20"
                style={{ backgroundColor: getElementColor(el) }}
                aria-hidden="true"
              />
              {count} {el}
            </span>
          ))}
        </div>
      </div>

      {/* Batch Element Substitution */}
      <form onSubmit={handleBatchSubSubmit} className="space-y-1.5">
        <label
          htmlFor="batch-element-input"
          className="block font-semibold text-slate-700 dark:text-slate-300"
        >
          Batch Substitute Element
        </label>
        <div className="flex gap-1.5">
          <input
            id="batch-element-input"
            type="text"
            value={batchElementDraft}
            onChange={(e) => setBatchElementDraft(e.target.value)}
            placeholder="e.g. I, Sn, Pb_d"
            className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
          <button
            type="submit"
            disabled={!canSubmitBatchElem}
            className="rounded-md bg-sky-600 px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
          >
            Apply to {selectedIndices.length}
          </button>
        </div>
        {batchElemNorm && (
          <div className="flex items-center gap-1.5 text-[11px]">
            {batchElemNorm.norm.isKnown ? (
              <>
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                  style={{ backgroundColor: getElementColor(batchElemNorm.norm.element) }}
                  aria-hidden="true"
                />
                <span className="text-slate-600 dark:text-slate-400">
                  {batchElemNorm.norm.element}
                  {batchElemNorm.info
                    ? ` · Z=${batchElemNorm.info.z}, r=${batchElemNorm.info.covalentRadius.toFixed(2)} Å`
                    : ''}
                </span>
              </>
            ) : (
              <span className="text-rose-600 dark:text-rose-400">
                Unknown element symbol &ldquo;{batchElemNorm.trimmed}&rdquo;
              </span>
            )}
          </div>
        )}
      </form>

      {/* Batch Relative Shift */}
      <form onSubmit={handleBatchShiftSubmit} className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-300">
            <Move className="h-3.5 w-3.5 text-sky-500" aria-hidden="true" />
            Relative Shift
          </span>
          <div
            role="group"
            aria-label="Shift coordinate mode"
            className="flex rounded bg-slate-100 p-0.5 dark:bg-slate-950"
          >
            {(['Direct', 'Cartesian'] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={shiftMode === m}
                onClick={() => setShiftMode(m)}
                className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  shiftMode === m
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {m === 'Direct' ? 'Δf' : 'Δr (Å)'}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {(['x', 'y', 'z'] as const).map((axisLabel, i) => (
            <label key={axisLabel} className="space-y-0.5">
              <span className="block text-[10px] font-mono text-slate-500 dark:text-slate-400">
                {shiftMode === 'Direct' ? `Δ${['a', 'b', 'c'][i]}` : `Δ${axisLabel}`}
              </span>
              <input
                type="number"
                step="any"
                aria-label={`Batch shift ${axisLabel}`}
                value={shiftDraft[i]}
                onChange={(e) => {
                  const next: [string, string, string] = [...shiftDraft];
                  next[i] = e.target.value;
                  setShiftDraft(next);
                }}
                className="w-full rounded border border-slate-300 bg-white px-1.5 py-1 font-mono text-xs tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </label>
          ))}
        </div>

        <button
          type="submit"
          disabled={!shiftNonZero}
          className="w-full rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
        >
          Apply Shift
        </button>
      </form>

      {/* Batch Selective Dynamics Presets */}
      <div className="space-y-2 border-t border-slate-200/80 pt-3 dark:border-slate-800/80">
        <span className="block font-semibold text-slate-700 dark:text-slate-300">
          Batch Selective Dynamics
        </span>
        <div className="grid grid-cols-1 gap-1.5">
          <button
            type="button"
            onClick={() =>
              onSetSelectiveDynamics(selectedIndices, { x: false, y: false, z: false })
            }
            className="inline-flex items-center justify-between rounded-md border border-orange-300/80 bg-orange-50 px-2.5 py-1.5 text-xs font-medium text-orange-900 transition-colors hover:bg-orange-100 dark:border-orange-800/80 dark:bg-orange-950/50 dark:text-orange-200 dark:hover:bg-orange-950"
          >
            <span className="inline-flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              Fix All
            </span>
            <span className="font-mono text-[11px]">[F F F]</span>
          </button>
          <button
            type="button"
            onClick={() =>
              onSetSelectiveDynamics(selectedIndices, { x: true, y: true, z: true })
            }
            className="inline-flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <span className="inline-flex items-center gap-1.5">
              <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
              Relax All
            </span>
            <span className="font-mono text-[11px]">[T T T]</span>
          </button>
          <button
            type="button"
            onClick={() =>
              onSetSelectiveDynamics(selectedIndices, { x: true, y: true, z: false })
            }
            className="inline-flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <span className="inline-flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              Fix Z
            </span>
            <span className="font-mono text-[11px]">[T T F]</span>
          </button>
        </div>
      </div>
    </section>
  );
}
