import { useMemo, useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { StructureState } from '../core';
import {
  computePlaneDSpacing,
  getPlaneOffsetRange,
  type LatticePlaneRule,
  type ViewerSettings,
} from '../viewer';

export interface LatticePlaneSectionProps {
  readonly structure: StructureState;
  readonly settings: ViewerSettings;
  readonly onUpdateSettings: (patch: Partial<ViewerSettings>) => void;
}

const HKL_PRESETS: readonly {
  readonly label: string;
  readonly hkl: readonly [number, number, number];
}[] = [
  { label: '(100)', hkl: [1, 0, 0] },
  { label: '(010)', hkl: [0, 1, 0] },
  { label: '(001)', hkl: [0, 0, 1] },
  { label: '(110)', hkl: [1, 1, 0] },
  { label: '(111)', hkl: [1, 1, 1] },
];

const DEFAULT_PLANE_COLORS: readonly string[] = [
  '#38BDF8',
  '#F59E0B',
  '#A855F7',
  '#10B981',
  '#F43F5E',
];

function formatHkl(h: number, k: number, l: number): string {
  const compact = h >= 0 && k >= 0 && l >= 0 && h <= 9 && k <= 9 && l <= 9;
  return compact ? `(${h}${k}${l})` : `(${h}, ${k}, ${l})`;
}

function defaultOffsetFor(h: number, k: number, l: number): number {
  const range = getPlaneOffsetRange(h, k, l);
  if (range.min <= 1 && range.max >= 1) return 1;
  return Number(((range.min + range.max) * 0.5).toFixed(2));
}

export function LatticePlaneSection({
  structure,
  settings,
  onUpdateSettings,
}: LatticePlaneSectionProps) {
  const planes = settings.latticePlanes ?? [];
  const activeCount = planes.filter((p) => p.enabled).length;

  const [addOpen, setAddOpen] = useState(false);
  const [hDraft, setHDraft] = useState('1');
  const [kDraft, setKDraft] = useState('1');
  const [lDraft, setLDraft] = useState('1');
  const [offsetDraft, setOffsetDraft] = useState('1');
  const [colorDraft, setColorDraft] = useState('#38BDF8');
  const [opacityDraft, setOpacityDraft] = useState(0.35);

  const parsedH = Number(hDraft);
  const parsedK = Number(kDraft);
  const parsedL = Number(lDraft);
  const isValidHkl =
    Number.isInteger(parsedH) &&
    Number.isInteger(parsedK) &&
    Number.isInteger(parsedL) &&
    (parsedH !== 0 || parsedK !== 0 || parsedL !== 0);

  const draftRange = useMemo(
    () => (isValidHkl ? getPlaneOffsetRange(parsedH, parsedK, parsedL) : { min: 0, max: 0 }),
    [isValidHkl, parsedH, parsedK, parsedL],
  );

  const draftDSpacing = useMemo(
    () => (isValidHkl ? computePlaneDSpacing(structure.lattice, parsedH, parsedK, parsedL) : null),
    [structure.lattice, isValidHkl, parsedH, parsedK, parsedL],
  );

  const openAddForm = () => {
    const nextColor = DEFAULT_PLANE_COLORS[planes.length % DEFAULT_PLANE_COLORS.length] ?? '#38BDF8';
    setHDraft('1');
    setKDraft('1');
    setLDraft('1');
    setOffsetDraft('1');
    setColorDraft(nextColor);
    setOpacityDraft(0.35);
    setAddOpen(true);
  };

  const applyPreset = (hkl: readonly [number, number, number]) => {
    const [h, k, l] = hkl;
    setHDraft(String(h));
    setKDraft(String(k));
    setLDraft(String(l));
    setOffsetDraft(String(defaultOffsetFor(h, k, l)));
  };

  const handleAddSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!isValidHkl) return;

    const rawOffset = Number(offsetDraft);
    const clampedOffset = Number.isFinite(rawOffset)
      ? Math.max(draftRange.min, Math.min(draftRange.max, rawOffset))
      : defaultOffsetFor(parsedH, parsedK, parsedL);

    const created: LatticePlaneRule = {
      id: `plane-${parsedH}_${parsedK}_${parsedL}-${Date.now()}`,
      h: parsedH,
      k: parsedK,
      l: parsedL,
      offset: Number(clampedOffset.toFixed(3)),
      colorHex: colorDraft,
      opacity: opacityDraft,
      showBorder: true,
      enabled: true,
    };

    onUpdateSettings({ latticePlanes: [...planes, created] });
    setAddOpen(false);
  };

  const handlePatchPlane = (id: string, patch: Partial<LatticePlaneRule>) => {
    onUpdateSettings({
      latticePlanes: planes.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    });
  };

  const handleDeletePlane = (id: string) => {
    onUpdateSettings({
      latticePlanes: planes.filter((p) => p.id !== id),
    });
  };

  return (
    <section className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-slate-700 dark:text-slate-300">
          Lattice Planes (hkl)
        </h3>
        <span className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
          {activeCount} active
        </span>
      </div>

      <button
        type="button"
        onClick={() => (addOpen ? setAddOpen(false) : openAddForm())}
        className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
      >
        <Plus className="h-3 w-3" aria-hidden="true" />
        Add Plane
      </button>

      {addOpen && (
        <form
          onSubmit={handleAddSubmit}
          className="space-y-2.5 rounded-lg border border-sky-200 bg-sky-50/50 p-2.5 dark:border-sky-900/70 dark:bg-sky-950/30"
        >
          <div className="flex flex-wrap gap-1">
            {HKL_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => applyPreset(preset.hkl)}
                className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-700 hover:border-sky-400 hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-sky-500"
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ['h', hDraft, setHDraft],
                ['k', kDraft, setKDraft],
                ['l', lDraft, setLDraft],
              ] as const
            ).map(([axis, val, setter]) => (
              <label key={axis} className="space-y-1">
                <span className="block font-mono text-[10px] font-semibold text-slate-600 dark:text-slate-400">
                  {axis}
                </span>
                <input
                  type="number"
                  step={1}
                  aria-label={`Miller index ${axis}`}
                  value={val}
                  onChange={(e) => setter(e.target.value)}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-center font-mono text-xs tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </label>
            ))}
          </div>

          {!isValidHkl ? (
            <p className="text-[11px] text-rose-600 dark:text-rose-400">
              Enter non-zero integer Miller indices (h, k, l).
            </p>
          ) : (
            <div className="flex items-center justify-between font-mono text-[10px] tabular-nums text-slate-600 dark:text-slate-400">
              <span>
                d<sub>hkl</sub> = {draftDSpacing !== null ? `${draftDSpacing.toFixed(3)} Å` : '—'}
              </span>
              <span>
                offset ∈ [{draftRange.min}, {draftRange.max}]
              </span>
            </div>
          )}

          <div className="grid grid-cols-3 gap-2">
            <label className="space-y-1">
              <span className="block text-[10px] font-medium text-slate-600 dark:text-slate-400">
                Offset
              </span>
              <input
                type="number"
                step={0.05}
                min={draftRange.min}
                max={draftRange.max}
                value={offsetDraft}
                onChange={(e) => setOffsetDraft(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-1.5 py-1 font-mono text-xs tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[10px] font-medium text-slate-600 dark:text-slate-400">
                Opacity
              </span>
              <input
                type="number"
                min={0.05}
                max={0.9}
                step={0.05}
                value={opacityDraft}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    setOpacityDraft(Math.max(0.05, Math.min(0.9, v)));
                  }
                }}
                className="w-full rounded border border-slate-300 bg-white px-1.5 py-1 font-mono text-xs tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[10px] font-medium text-slate-600 dark:text-slate-400">
                Color
              </span>
              <input
                type="color"
                value={colorDraft}
                onChange={(e) => setColorDraft(e.target.value)}
                className="h-[26px] w-full cursor-pointer rounded border border-slate-300 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
          </div>

          <div className="flex items-center justify-end gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              className="rounded px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!isValidHkl}
              className="rounded bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Add Plane
            </button>
          </div>
        </form>
      )}

      {planes.length > 0 && (
        <div className="space-y-2">
          {planes.map((plane) => {
            const range = getPlaneOffsetRange(plane.h, plane.k, plane.l);
            const dSpacing = computePlaneDSpacing(structure.lattice, plane.h, plane.k, plane.l);
            const hklLabel = formatHkl(plane.h, plane.k, plane.l);

            return (
              <div
                key={plane.id}
                className="space-y-2 rounded-md border border-slate-200/80 bg-slate-50/70 p-2 dark:border-slate-800 dark:bg-slate-950/60"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <input
                      type="checkbox"
                      aria-label={`Toggle plane ${hklLabel}`}
                      checked={plane.enabled}
                      onChange={(e) => handlePatchPlane(plane.id, { enabled: e.target.checked })}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-900"
                    />
                    <input
                      type="color"
                      aria-label={`Color for plane ${hklLabel}`}
                      value={plane.colorHex}
                      onChange={(e) => handlePatchPlane(plane.id, { colorHex: e.target.value })}
                      className="h-4 w-4 shrink-0 cursor-pointer rounded border border-black/20 bg-transparent p-0"
                    />
                    <span className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">
                      {hklLabel}
                    </span>
                    {dSpacing !== null && (
                      <span className="truncate font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                        d={dSpacing.toFixed(3)} Å
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeletePlane(plane.id)}
                    aria-label={`Remove plane ${hklLabel}`}
                    className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/60 dark:hover:text-rose-400"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>

                {/* Offset slider */}
                <div className="space-y-1 pl-5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-500 dark:text-slate-400">Offset</span>
                    <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {plane.offset.toFixed(2)} d
                    </span>
                  </div>
                  <input
                    type="range"
                    min={range.min}
                    max={range.max}
                    step={0.05}
                    aria-label={`Offset for plane ${hklLabel}`}
                    value={Math.max(range.min, Math.min(range.max, plane.offset))}
                    onChange={(e) =>
                      handlePatchPlane(plane.id, { offset: Number(e.target.value) })
                    }
                    className="w-full accent-sky-500"
                  />
                </div>

                {/* Opacity + Border */}
                <div className="flex items-center gap-3 pl-5">
                  <div className="flex-1 space-y-0.5">
                    <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
                      <span>Opacity</span>
                      <span className="font-mono tabular-nums">
                        {Math.round(plane.opacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.05}
                      max={0.9}
                      step={0.02}
                      aria-label={`Opacity for plane ${hklLabel}`}
                      value={plane.opacity}
                      onChange={(e) =>
                        handlePatchPlane(plane.id, { opacity: Number(e.target.value) })
                      }
                      className="w-full accent-sky-500"
                    />
                  </div>

                  <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={plane.showBorder}
                      onChange={(e) =>
                        handlePatchPlane(plane.id, { showBorder: e.target.checked })
                      }
                      className="h-3.5 w-3.5 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-900"
                    />
                    <span>Border</span>
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
