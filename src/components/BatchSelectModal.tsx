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
import { useI18n } from '../i18n';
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
  readonly open?: boolean;
  readonly structure: StructureState;
  readonly currentSelectedIds: ReadonlySet<string>;
  readonly hiddenAtomIds?: ReadonlySet<string>;
  readonly onApplySelection: (nextIds: ReadonlySet<string>) => void;
  readonly onClose: () => void;
  readonly resolveElementColor?: (symbol: string) => string;
}

type SelectTab = 'element' | 'slice' | 'radius';

const INPUT_CLASS =
  'h-9 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 text-[length:var(--text-body)] leading-[1.5] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]';

export function BatchSelectModal({
  open = true,
  structure,
  currentSelectedIds,
  hiddenAtomIds,
  onApplySelection,
  onClose,
  resolveElementColor = getElementColor,
}: BatchSelectModalProps) {
  const { t } = useI18n();

  const filterTabOptions = useMemo<readonly SegmentedControlOption<SelectTab>[]>(
    () => [
      { value: 'element', label: t('batchSelectModal.tabElement') },
      { value: 'slice', label: t('batchSelectModal.tabSlice') },
      { value: 'radius', label: t('batchSelectModal.tabRadius') },
    ],
    [t],
  );

  const sliceAxisOptions = useMemo<readonly SegmentedControlOption<'a' | 'b' | 'c'>[]>(
    () => [
      { value: 'a', label: t('batchSelectModal.axisA') },
      { value: 'b', label: t('batchSelectModal.axisB') },
      { value: 'c', label: t('batchSelectModal.axisC') },
    ],
    [t],
  );

  const applyModeOptions = useMemo<readonly SegmentedControlOption<SelectionApplyMode>[]>(
    () => [
      { value: 'replace', label: t('batchSelectModal.modeReplace') },
      { value: 'add', label: t('batchSelectModal.modeAdd') },
      { value: 'remove', label: t('batchSelectModal.modeRemove') },
    ],
    [t],
  );

  const initialCenterIndex = useMemo(() => {
    const indices = idsToIndices(structure, currentSelectedIds);
    const firstSelectedVisible = indices.find(
      (idx) => !hiddenAtomIds?.has(structure.atoms[idx]?.id ?? ''),
    );
    if (firstSelectedVisible !== undefined) return firstSelectedVisible;
    if (hiddenAtomIds && hiddenAtomIds.size > 0) {
      const firstVisible = structure.atoms.findIndex((atom) => !hiddenAtomIds.has(atom.id));
      if (firstVisible >= 0) return firstVisible;
    }
    return 0;
  }, [structure, currentSelectedIds, hiddenAtomIds]);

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

  const effectiveCenterAtomIndex = useMemo(() => {
    const candidate = structure.atoms[centerAtomIndex];
    if (candidate && !hiddenAtomIds?.has(candidate.id)) {
      return centerAtomIndex;
    }
    return initialCenterIndex;
  }, [structure.atoms, centerAtomIndex, hiddenAtomIds, initialCenterIndex]);

  const filterVisibleIds = useMemo(() => {
    return (ids: ReadonlySet<string>): Set<string> => {
      if (!hiddenAtomIds || hiddenAtomIds.size === 0) return new Set(ids);
      const next = new Set<string>();
      for (const id of ids) {
        if (!hiddenAtomIds.has(id)) next.add(id);
      }
      return next;
    };
  }, [hiddenAtomIds]);

  const elementCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const atom of structure.atoms) {
      if (hiddenAtomIds?.has(atom.id)) continue;
      counts.set(atom.element, (counts.get(atom.element) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [structure.atoms, hiddenAtomIds]);

  const matchedIds = useMemo(() => {
    if (structure.atoms.length === 0) return new Set<string>();
    let raw: ReadonlySet<string>;
    if (tab === 'element') {
      raw = selectByElements(structure, pickedElements);
    } else if (tab === 'slice') {
      const min = Number(sliceMin);
      const max = Number(sliceMax);
      if (!Number.isFinite(min) || !Number.isFinite(max)) return new Set<string>();
      raw = selectBySlice(structure, {
        axis: sliceAxis,
        min,
        max,
        wrapBeforeFilter,
      });
    } else {
      const radius = Number(radiusInput);
      const centerAtom = structure.atoms[effectiveCenterAtomIndex];
      if (
        !Number.isFinite(radius) ||
        radius <= 0 ||
        !centerAtom ||
        hiddenAtomIds?.has(centerAtom.id)
      ) {
        return new Set<string>();
      }
      try {
        raw = selectByRadius(structure, {
          centerAtomIndex: effectiveCenterAtomIndex,
          radiusAngstrom: radius,
          includeCenter,
        });
      } catch {
        return new Set<string>();
      }
    }
    return filterVisibleIds(raw);
  }, [
    structure,
    tab,
    pickedElements,
    sliceAxis,
    sliceMin,
    sliceMax,
    wrapBeforeFilter,
    effectiveCenterAtomIndex,
    radiusInput,
    includeCenter,
    hiddenAtomIds,
    filterVisibleIds,
  ]);

  const previewResultIds = useMemo(
    () => filterVisibleIds(applySelectionMode(currentSelectedIds, matchedIds, applyMode)),
    [currentSelectedIds, matchedIds, applyMode, filterVisibleIds],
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
      open={open}
      onClose={onClose}
      title={t('batchSelectModal.title')}
      size="md"
      isTextInput
      closeLabel={t('batchSelectModal.closeLabel')}
      subHeader={
        <SegmentedControl
          options={filterTabOptions}
          value={tab}
          onChange={setTab}
          ariaLabel={t('batchSelectModal.filterModeAria')}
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
              onApplySelection(filterVisibleIds(selectAllAtoms(structure)));
              onClose();
            }}
            className="min-h-8! px-2!"
          >
            {t('batchSelectModal.selectAll')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              onApplySelection(filterVisibleIds(invertSelection(structure, currentSelectedIds)));
              onClose();
            }}
            className="min-h-8! px-2!"
          >
            {t('batchSelectModal.invert')}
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
            {t('common.clear')}
          </Button>
        </div>
      }
      secondaryActions={
        <Button variant="secondary" size="md" onClick={onClose}>
          {t('common.cancel')}
        </Button>
      }
      primaryAction={
        <Button variant="primary" size="md" onClick={handleApply}>
          {t('batchSelectModal.applyCount', { count: previewResultIds.size })}
        </Button>
      }
      bodyClassName="space-y-4"
    >
      {tab === 'element' && (
        <div className="space-y-3">
          <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
            {t('batchSelectModal.elementHint')}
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
                    style={{ backgroundColor: resolveElementColor(el) }}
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
              {t('batchSelectModal.fractionalAxis')}
            </span>
            <SegmentedControl
              options={sliceAxisOptions}
              value={sliceAxis}
              onChange={setSliceAxis}
              ariaLabel={t('batchSelectModal.fractionalAxis')}
              size="sm"
              fullWidth
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                {t('batchSelectModal.minFrac')}
              </span>
              <input
                type="number"
                inputMode="decimal"
                step="0.05"
                value={sliceMin}
                onChange={(e) => setSliceMin(e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                {t('batchSelectModal.maxFrac')}
              </span>
              <input
                type="number"
                inputMode="decimal"
                step="0.05"
                value={sliceMax}
                onChange={(e) => setSliceMax(e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
          </div>

          <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
            {t('batchSelectModal.sliceTip')}
          </p>

          <div className="border-t border-[var(--color-border)] pt-2">
            <Switch
              size="sm"
              label={t('batchSelectModal.wrapBeforeFilter')}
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
              {t('batchSelectModal.centerAtom')}
            </span>
            <select
              value={effectiveCenterAtomIndex}
              onChange={(e) => setCenterAtomIndex(Number(e.target.value))}
              className={INPUT_CLASS}
            >
              {structure.atoms.map((atom, idx) =>
                hiddenAtomIds?.has(atom.id) ? null : (
                  <option key={atom.id} value={idx}>
                    #{idx + 1} {atom.element} ({atom.frac[0].toFixed(3)}, {atom.frac[1].toFixed(3)},{' '}
                    {atom.frac[2].toFixed(3)})
                  </option>
                ),
              )}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
              {t('batchSelectModal.cutoffRadius')}
            </span>
            <input
              type="number"
              inputMode="decimal"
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
              label={t('batchSelectModal.includeCenter')}
              checked={includeCenter}
              onChange={setIncludeCenter}
            />
          </div>
        </div>
      )}

      {/* Combine Mode & Live Match Count */}
      <section className="space-y-3">
        <SectionHeader title={t('batchSelectModal.applyModeTitle')} />
        <SegmentedControl
          options={applyModeOptions}
          value={applyMode}
          onChange={setApplyMode}
          ariaLabel={t('batchSelectModal.applyModeAria')}
          size="sm"
          fullWidth
        />

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--color-surface-subtle)] px-3.5 py-2.5 text-[length:var(--text-sm)] leading-[1.4] tabular-nums">
          <span className="text-[var(--color-text-muted)]">
            {t('batchSelectModal.matchedByFilter')}{' '}
            <strong className="font-semibold text-[var(--color-text)]">{matchedIds.size}</strong>
          </span>
          <span className="text-[var(--color-text-muted)]">
            {t('batchSelectModal.resultSelection')}{' '}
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
              onApplySelection(filterVisibleIds(selectAllAtoms(structure)));
              onClose();
            }}
          >
            {t('batchSelectModal.selectAll')}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            fullWidth
            onClick={() => {
              onApplySelection(filterVisibleIds(invertSelection(structure, currentSelectedIds)));
              onClose();
            }}
          >
            {t('batchSelectModal.invert')}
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
            {t('common.clear')}
          </Button>
        </div>
      </section>
    </ModalShell>
  );
}
