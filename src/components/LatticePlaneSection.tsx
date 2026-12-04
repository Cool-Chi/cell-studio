import { useMemo, useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { StructureState } from '../core';
import {
  computePlaneDSpacing,
  getPlaneOffsetRange,
  type LatticePlaneRule,
  type ViewerSettings,
} from '../viewer';
import {
  Button,
  SectionHeader,
  SegmentedControl,
  SliderField,
  Switch,
  type SegmentedControlOption,
} from './ui';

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

const HKL_PRESET_OPTIONS: readonly SegmentedControlOption<string>[] = HKL_PRESETS.map((p) => ({
  value: p.label,
  label: p.label,
  ariaLabel: `Miller index preset ${p.label}`,
}));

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

  const activePresetLabel = useMemo(() => {
    if (!isValidHkl) return '';
    const match = HKL_PRESETS.find(
      (p) => p.hkl[0] === parsedH && p.hkl[1] === parsedK && p.hkl[2] === parsedL,
    );
    return match?.label ?? '';
  }, [isValidHkl, parsedH, parsedK, parsedL]);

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
    <section className="space-y-3">
      <SectionHeader
        title="Lattice planes (hkl)"
        action={
          <span className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
            {activeCount} active
          </span>
        }
      />

      <Button
        variant="secondary"
        size="sm"
        fullWidth
        onClick={() => (addOpen ? setAddOpen(false) : openAddForm())}
      >
        <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Add plane</span>
      </Button>

      {addOpen && (
        <form
          onSubmit={handleAddSubmit}
          className="space-y-3 rounded-lg bg-[var(--color-surface-subtle)] p-3"
        >
          <SegmentedControl
            options={HKL_PRESET_OPTIONS}
            value={activePresetLabel}
            onChange={(label) => {
              const found = HKL_PRESETS.find((item) => item.label === label);
              if (found) applyPreset(found.hkl);
            }}
            ariaLabel="Miller index presets"
            size="sm"
            fullWidth
            className="[&>button]:px-1.5!"
          />

          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ['h', hDraft, setHDraft],
                ['k', kDraft, setKDraft],
                ['l', lDraft, setLDraft],
              ] as const
            ).map(([axis, val, setter]) => (
              <label key={axis} className="space-y-1">
                <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                  {axis}
                </span>
                <input
                  type="number"
                  step={1}
                  aria-label={`Miller index ${axis}`}
                  value={val}
                  onChange={(e) => setter(e.target.value)}
                  className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-center text-[length:var(--text-body)] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
                />
              </label>
            ))}
          </div>

          {!isValidHkl ? (
            <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-danger)]">
              Enter non-zero integer Miller indices (h, k, l).
            </p>
          ) : (
            <div className="flex items-center justify-between text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
              <span>
                d(hkl) = {draftDSpacing !== null ? `${draftDSpacing.toFixed(3)} Å` : '-'}
              </span>
              <span>
                offset [{draftRange.min}, {draftRange.max}]
              </span>
            </div>
          )}

          <div className="grid grid-cols-3 gap-2">
            <label className="space-y-1">
              <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                Offset
              </span>
              <input
                type="number"
                step={0.05}
                min={draftRange.min}
                max={draftRange.max}
                value={offsetDraft}
                onChange={(e) => setOffsetDraft(e.target.value)}
                className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-[length:var(--text-sm)] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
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
                className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-[length:var(--text-sm)] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                Color
              </span>
              <input
                type="color"
                value={colorDraft}
                onChange={(e) => setColorDraft(e.target.value)}
                className="h-8 w-full cursor-pointer rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] p-0.5"
              />
            </label>
          </div>

          <div className="flex items-center justify-end gap-1.5 pt-0.5">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setAddOpen(false)}
              className="min-h-7! px-2.5!"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={!isValidHkl}
              className="min-h-7! px-3!"
            >
              Add plane
            </Button>
          </div>
        </form>
      )}

      {planes.length > 0 && (
        <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
          {planes.map((plane) => {
            const range = getPlaneOffsetRange(plane.h, plane.k, plane.l);
            const dSpacing = computePlaneDSpacing(structure.lattice, plane.h, plane.k, plane.l);
            const hklLabel = formatHkl(plane.h, plane.k, plane.l);

            return (
              <div key={plane.id} className="space-y-2.5 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <Switch
                      size="sm"
                      ariaLabel={`Toggle plane ${hklLabel}`}
                      checked={plane.enabled}
                      onChange={(checked) => handlePatchPlane(plane.id, { enabled: checked })}
                    />
                    <input
                      type="color"
                      aria-label={`Color for plane ${hklLabel}`}
                      value={plane.colorHex}
                      onChange={(e) => handlePatchPlane(plane.id, { colorHex: e.target.value })}
                      className="h-5 w-5 shrink-0 cursor-pointer rounded border border-[var(--color-border)] bg-transparent p-0"
                    />
                    <span className="text-[length:var(--text-body)] font-semibold text-[var(--color-text)] tabular-nums">
                      {hklLabel}
                    </span>
                    {dSpacing !== null && (
                      <span className="truncate text-[length:var(--text-sm)] text-[var(--color-text-muted)] tabular-nums">
                        d={dSpacing.toFixed(3)} Å
                      </span>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    iconOnly
                    onClick={() => handleDeletePlane(plane.id)}
                    aria-label={`Remove plane ${hklLabel}`}
                    title={`Remove plane ${hklLabel}`}
                    className="text-[var(--color-text-muted)] hover:bg-[var(--color-danger-subtle)] hover:text-[var(--color-danger)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>

                {/* Offset slider */}
                <SliderField
                  label="Offset"
                  min={range.min}
                  max={range.max}
                  step={0.05}
                  value={Math.max(range.min, Math.min(range.max, plane.offset))}
                  formatValue={(v) => `${v.toFixed(2)} d`}
                  ariaValueText={`Offset ${plane.offset.toFixed(2)} d for plane ${hklLabel}`}
                  onChange={(val) => handlePatchPlane(plane.id, { offset: val })}
                />

                {/* Opacity slider */}
                <SliderField
                  label="Opacity"
                  min={0.05}
                  max={0.9}
                  step={0.02}
                  value={plane.opacity}
                  formatValue={(v) => `${Math.round(v * 100)}%`}
                  ariaValueText={`Opacity ${Math.round(plane.opacity * 100)}% for plane ${hklLabel}`}
                  onChange={(val) => handlePatchPlane(plane.id, { opacity: val })}
                />

                <Switch
                  size="sm"
                  label="Show border"
                  checked={plane.showBorder}
                  onChange={(checked) => handlePatchPlane(plane.id, { showBorder: checked })}
                />
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
