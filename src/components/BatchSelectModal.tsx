import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import type { StructureState } from '../core';
import {
  applySelectionMode,
  idsToIndices,
  invertSelection,
  selectAllAtoms,
  selectByElements,
  selectByRadius,
  selectBySlice,
  type SelectionApplyMode,
} from '../editor';
import { getElementColor } from '../viewer';

export interface BatchSelectModalProps {
  readonly structure: StructureState;
  readonly currentSelectedIds: ReadonlySet<string>;
  readonly onApplySelection: (nextIds: ReadonlySet<string>) => void;
  readonly onClose: () => void;
}

type SelectTab = 'element' | 'slice' | 'radius';

export function BatchSelectModal({
  structure,
  currentSelectedIds,
  onApplySelection,
  onClose,
}: BatchSelectModalProps) {
  const initialCenterIndex = useMemo(() => {
    const indices = idsToIndices(structure, currentSelectedIds);
    return indices.length > 0 ? indices[0]! : 0;
  }, [structure, currentSelectedIds]);

  const [tab, setTab] = useState<SelectTab>('element');
  const [applyMode, setApplyMode] = useState<SelectionApplyMode>('replace');

  // By Element state
  const [pickedElements, setPickedElements] = useState<readonly string[]>([]);

  // By Slice state
  const [sliceAxis, setSliceAxis] = useState<'a' | 'b' | 'c'>('c');
  const [sliceMin, setSliceMin] = useState('0.0');
  const [sliceMax, setSliceMax] = useState('0.5');
  const [wrapBeforeFilter, setWrapBeforeFilter] = useState(true);

  // By Radius state
  const [centerAtomIndex, setCenterAtomIndex] = useState<number>(initialCenterIndex);
  const [radiusInput, setRadiusInput] = useState('3.2');
  const [includeCenter, setIncludeCenter] = useState(true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const elementCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const atom of structure.atoms) {
      counts.set(atom.element, (counts.get(atom.element) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [structure.atoms]);

  const matchedIds = useMemo(() => {
    if (structure.atoms.length === 0) return new Set<string>();
    if (tab === 'element') {
      return selectByElements(structure, pickedElements);
    }
    if (tab === 'slice') {
      const min = Number(sliceMin);
      const max = Number(sliceMax);
      if (!Number.isFinite(min) || !Number.isFinite(max)) return new Set<string>();
      return selectBySlice(structure, {
        axis: sliceAxis,
        min,
        max,
        wrapBeforeFilter,
      });
    }
    const radius = Number(radiusInput);
    if (
      !Number.isFinite(radius) ||
      radius <= 0 ||
      centerAtomIndex < 0 ||
      centerAtomIndex >= structure.atoms.length
    ) {
      return new Set<string>();
    }
    try {
      return selectByRadius(structure, {
        centerAtomIndex,
        radiusAngstrom: radius,
        includeCenter,
      });
    } catch {
      return new Set<string>();
    }
  }, [
    structure,
    tab,
    pickedElements,
    sliceAxis,
    sliceMin,
    sliceMax,
    wrapBeforeFilter,
    centerAtomIndex,
    radiusInput,
    includeCenter,
  ]);

  const previewResultIds = useMemo(
    () => applySelectionMode(currentSelectedIds, matchedIds, applyMode),
    [currentSelectedIds, matchedIds, applyMode],
  );

  const toggleElement = (el: string) => {
    setPickedElements((prev) =>
      prev.includes(el) ? prev.filter((item) => item !== el) : [...prev, el],
    );
  };

  const handleApply = () => {
    onApplySelection(previewResultIds);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="batch-select-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h2 id="batch-select-title" className="text-base font-semibold tracking-tight">
            Batch Select Atoms
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close batch select modal"
            className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Filter Mode Tabs */}
        <div className="flex border-b border-slate-200 px-5 pt-2 dark:border-slate-800">
          {(
            [
              { id: 'element', label: 'By Element' },
              { id: 'slice', label: 'By Slice' },
              { id: 'radius', label: 'By Radius' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`border-b-2 px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === item.id
                  ? 'border-sky-500 text-sky-700 dark:text-sky-400'
                  : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {tab === 'element' && (
            <div className="space-y-2.5">
              <p className="text-slate-600 dark:text-slate-400">
                Choose one or more elements to select all matching sites:
              </p>
              <div className="flex flex-wrap gap-2">
                {elementCounts.map(([el, count]) => {
                  const active = pickedElements.includes(el);
                  return (
                    <button
                      key={el}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleElement(el)}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-mono text-xs font-medium transition-colors ${
                        active
                          ? 'border-sky-500 bg-sky-50 text-sky-900 dark:border-sky-400 dark:bg-sky-950/60 dark:text-sky-100'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-full border border-black/20"
                        style={{ backgroundColor: getElementColor(el) }}
                        aria-hidden="true"
                      />
                      <span>{el}</span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        ({count})
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'slice' && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <span className="block font-semibold text-slate-700 dark:text-slate-300">
                  Fractional Axis
                </span>
                <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-slate-100 p-1 dark:bg-slate-950">
                  {(['a', 'b', 'c'] as const).map((ax) => (
                    <button
                      key={ax}
                      type="button"
                      aria-pressed={sliceAxis === ax}
                      onClick={() => setSliceAxis(ax)}
                      className={`rounded-md py-1.5 font-mono text-xs font-semibold transition-colors ${
                        sliceAxis === ax
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      Axis {ax}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="block font-medium text-slate-700 dark:text-slate-300">
                    Min (fractional)
                  </span>
                  <input
                    type="number"
                    step="0.05"
                    value={sliceMin}
                    onChange={(e) => setSliceMin(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block font-medium text-slate-700 dark:text-slate-300">
                    Max (fractional)
                  </span>
                  <input
                    type="number"
                    step="0.05"
                    value={sliceMax}
                    onChange={(e) => setSliceMax(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </label>
              </div>

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Tip: Enter <span className="font-mono">min &gt; max</span> (e.g.{' '}
                <span className="font-mono">0.9</span> to <span className="font-mono">0.1</span>)
                to select atoms straddling the 0/1 periodic boundary.
              </p>

              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={wrapBeforeFilter}
                  onChange={(e) => setWrapBeforeFilter(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950"
                />
                <span className="text-slate-700 dark:text-slate-300">
                  Wrap coordinates into [0, 1) before filtering
                </span>
              </label>
            </div>
          )}

          {tab === 'radius' && (
            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="block font-semibold text-slate-700 dark:text-slate-300">
                  Center Atom
                </span>
                <select
                  value={centerAtomIndex}
                  onChange={(e) => setCenterAtomIndex(Number(e.target.value))}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {structure.atoms.map((atom, idx) => (
                    <option key={atom.id} value={idx}>
                      #{idx + 1} {atom.element} ({atom.frac[0].toFixed(3)}, {atom.frac[1].toFixed(3)},{' '}
                      {atom.frac[2].toFixed(3)})
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="block font-semibold text-slate-700 dark:text-slate-300">
                  Cutoff Radius (Å, periodic MIC)
                </span>
                <input
                  type="number"
                  min={0.1}
                  step={0.1}
                  value={radiusInput}
                  onChange={(e) => setRadiusInput(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </label>

              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={includeCenter}
                  onChange={(e) => setIncludeCenter(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950"
                />
                <span className="text-slate-700 dark:text-slate-300">Include center atom</span>
              </label>
            </div>
          )}

          {/* Combine Mode & Live Match Count */}
          <div className="space-y-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Apply Mode</span>
              <div className="flex rounded-md bg-slate-100 p-0.5 dark:bg-slate-950">
                {(['replace', 'add', 'remove'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={applyMode === mode}
                    onClick={() => setApplyMode(mode)}
                    className={`rounded px-2.5 py-1 text-xs font-medium capitalize transition-colors ${
                      applyMode === mode
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-800 dark:bg-slate-950">
              <span className="font-sans text-slate-600 dark:text-slate-400">
                Matched by filter: <strong className="font-mono text-slate-900 dark:text-slate-100">{matchedIds.size}</strong>
              </span>
              <span className="font-sans text-slate-600 dark:text-slate-400">
                Result selection:{' '}
                <strong className="font-mono text-sky-700 dark:text-sky-400">
                  {previewResultIds.size}
                </strong>
              </span>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                onApplySelection(selectAllAtoms(structure));
                onClose();
              }}
              className="rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Select All
            </button>
            <button
              type="button"
              onClick={() => {
                onApplySelection(invertSelection(structure, currentSelectedIds));
                onClose();
              }}
              className="rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Invert
            </button>
            <button
              type="button"
              onClick={() => {
                onApplySelection(new Set());
                onClose();
              }}
              className="rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Clear
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleApply}
              className="rounded-md bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
            >
              Apply ({previewResultIds.size})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
