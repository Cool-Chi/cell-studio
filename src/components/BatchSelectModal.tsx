import { useMemo, useState } from 'react';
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
import {
  Button,
  ModalShell,
  SectionHeader,
  SegmentedControl,
  Switch,
  type SegmentedControlOption,
} from './ui';

export interface BatchSelectModalProps {
  readonly structure: StructureState;
  readonly currentSelectedIds: ReadonlySet<string>;
  readonly onApplySelection: (nextIds: ReadonlySet<string>) => void;
  readonly onClose: () => void;
}

type SelectTab = 'element' | 'slice' | 'radius';

const FILTER_TAB_OPTIONS: readonly SegmentedControlOption<SelectTab>[] = [
  { value: 'element', label: 'By element' },
  { value: 'slice', label: 'By slice' },
  { value: 'radius', label: 'By radius' },
];

const SLICE_AXIS_OPTIONS: readonly SegmentedControlOption<'a' | 'b' | 'c'>[] = [
  { value: 'a', label: 'Axis a' },
  { value: 'b', label: 'Axis b' },
  { value: 'c', label: 'Axis c' },
];

const APPLY_MODE_OPTIONS: readonly SegmentedControlOption<SelectionApplyMode>[] = [
  { value: 'replace', label: 'Replace' },
  { value: 'add', label: 'Add' },
  { value: 'remove', label: 'Remove' },
];

const INPUT_CLASS =
  'h-9 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 text-[length:var(--text-body)] leading-[1.5] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]';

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
    <ModalShell
      onClose={onClose}
      title="Batch select atoms"
      size="md"
      closeLabel="Close batch select dialog"
      subHeader={
        <SegmentedControl
          options={FILTER_TAB_OPTIONS}
          value={tab}
          onChange={setTab}
          ariaLabel="Selection filter mode"
          size="sm"
          fullWidth
        />
      }
      footerLeading={
        <div className="hidden items-center gap-1 sm:flex">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              onApplySelection(selectAllAtoms(structure));
              onClose();
            }}
            className="min-h-8! px-2!"
          >
            Select all
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              onApplySelection(invertSelection(structure, currentSelectedIds));
              onClose();
            }}
            className="min-h-8! px-2!"
          >
            Invert
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              onApplySelection(new Set());
              onClose();
            }}
            className="min-h-8! px-2!"
          >
            Clear
          </Button>
        </div>
      }
      secondaryActions={
        <Button variant="secondary" size="md" onClick={onClose}>
          Cancel
        </Button>
      }
      primaryAction={
        <Button variant="primary" size="md" onClick={handleApply}>
          Apply ({previewResultIds.size})
        </Button>
      }
      bodyClassName="space-y-4"
    >
      {tab === 'element' && (
        <div className="space-y-3">
          <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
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
                  className={`inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-[length:var(--text-sm)] font-medium leading-[1.4] tabular-nums transition-[background-color,border-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                    active
                      ? 'border-[var(--color-accent)] bg-[var(--color-accent-subtle)] text-[var(--color-text)]'
                      : 'border-[var(--color-border)] bg-[var(--color-surface-subtle)] text-[var(--color-text)] hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-hover)]'
                  }`}
                >
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full border border-[var(--color-border-strong)]"
                    style={{ backgroundColor: getElementColor(el) }}
                    aria-hidden="true"
                  />
                  <span>{el}</span>
                  <span className="text-[var(--color-text-muted)]">({count})</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'slice' && (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
              Fractional axis
            </span>
            <SegmentedControl
              options={SLICE_AXIS_OPTIONS}
              value={sliceAxis}
              onChange={setSliceAxis}
              ariaLabel="Fractional axis"
              size="sm"
              fullWidth
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                Min (fractional)
              </span>
              <input
                type="number"
                step="0.05"
                value={sliceMin}
                onChange={(e) => setSliceMin(e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                Max (fractional)
              </span>
              <input
                type="number"
                step="0.05"
                value={sliceMax}
                onChange={(e) => setSliceMax(e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
          </div>

          <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
            Tip: Enter min &gt; max (e.g. 0.9 to 0.1) to select atoms straddling the 0/1 periodic
            boundary.
          </p>

          <div className="border-t border-[var(--color-border)] pt-2">
            <Switch
              size="sm"
              label="Wrap coordinates into [0, 1) before filtering"
              checked={wrapBeforeFilter}
              onChange={setWrapBeforeFilter}
            />
          </div>
        </div>
      )}

      {tab === 'radius' && (
        <div className="space-y-3">
          <label className="block space-y-1">
            <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
              Center atom
            </span>
            <select
              value={centerAtomIndex}
              onChange={(e) => setCenterAtomIndex(Number(e.target.value))}
              className={INPUT_CLASS}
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
            <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
              Cutoff radius (Å, periodic MIC)
            </span>
            <input
              type="number"
              min={0.1}
              step={0.1}
              value={radiusInput}
              onChange={(e) => setRadiusInput(e.target.value)}
              className={INPUT_CLASS}
            />
          </label>

          <div className="border-t border-[var(--color-border)] pt-2">
            <Switch
              size="sm"
              label="Include center atom"
              checked={includeCenter}
              onChange={setIncludeCenter}
            />
          </div>
        </div>
      )}

      {/* Combine Mode & Live Match Count */}
      <section className="space-y-3">
        <SectionHeader title="Apply mode" />
        <SegmentedControl
          options={APPLY_MODE_OPTIONS}
          value={applyMode}
          onChange={setApplyMode}
          ariaLabel="Selection apply mode"
          size="sm"
          fullWidth
        />

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--color-surface-subtle)] px-3.5 py-2.5 text-[length:var(--text-sm)] leading-[1.4] tabular-nums">
          <span className="text-[var(--color-text-muted)]">
            Matched by filter:{' '}
            <strong className="font-semibold text-[var(--color-text)]">{matchedIds.size}</strong>
          </span>
          <span className="text-[var(--color-text-muted)]">
            Result selection:{' '}
            <strong className="font-semibold text-[var(--color-accent)]">
              {previewResultIds.size}
            </strong>
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 border-t border-[var(--color-border)] pt-3 sm:hidden">
          <Button
            variant="secondary"
            size="sm"
            fullWidth
            onClick={() => {
              onApplySelection(selectAllAtoms(structure));
              onClose();
            }}
          >
            Select all
          </Button>
          <Button
            variant="secondary"
            size="sm"
            fullWidth
            onClick={() => {
              onApplySelection(invertSelection(structure, currentSelectedIds));
              onClose();
            }}
          >
            Invert
          </Button>
          <Button
            variant="secondary"
            size="sm"
            fullWidth
            onClick={() => {
              onApplySelection(new Set());
              onClose();
            }}
          >
            Clear
          </Button>
        </div>
      </section>
    </ModalShell>
  );
}
