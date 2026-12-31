import { memo, useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, ArrowDownToLine, Check, Eye, Lock, Unlock, X } from 'lucide-react';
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
import { useI18n } from '../i18n';
import { getElementColor, type RenderAtomInstance } from '../viewer';
import {
  Button,
  SectionHeader,
  SegmentedControl,
  Switch,
  type SegmentedControlOption,
} from './ui';

export interface AtomEditSectionProps {
  readonly structure: StructureState;
  readonly selectedAtomIds: ReadonlySet<string>;
  readonly hiddenAtomIds?: readonly string[];
  readonly lastPickedAtom: RenderAtomInstance | null;
  readonly onSubstitute: (indices: readonly number[], newElement: string) => void;
  readonly onSetPosition: (index: number, coord: Vec3, mode: 'Direct' | 'Cartesian') => void;
  readonly onBatchShift: (indices: readonly number[], delta: Vec3, mode: 'Direct' | 'Cartesian') => void;
  readonly onSetSelectiveDynamics: (indices: readonly number[], flags: SelectiveDynamicsFlags) => void;
  readonly onClearSelection: () => void;
  readonly onShowAtoms?: (ids: readonly string[]) => void;
  readonly onShowAllAtoms?: () => void;
  readonly resolveElementColor?: (symbol: string) => string;
}

const SHIFT_MODE_OPTIONS: readonly SegmentedControlOption<'Direct' | 'Cartesian'>[] = [
  { value: 'Direct', label: 'Δf' },
  { value: 'Cartesian', label: 'Δr (Å)' },
];

function formatNum(value: number, digits: number): string {
  const clean = Math.abs(value) < 1e-12 ? 0 : value;
  return clean.toFixed(digits);
}

export const AtomEditSection = memo(function AtomEditSection({
  structure,
  selectedAtomIds,
  hiddenAtomIds,
  lastPickedAtom,
  onSubstitute,
  onSetPosition,
  onBatchShift,
  onSetSelectiveDynamics,
  onClearSelection,
  onShowAtoms,
  onShowAllAtoms,
  resolveElementColor = getElementColor,
}: AtomEditSectionProps) {
  const { t } = useI18n();

  const coordModeOptions: readonly SegmentedControlOption<'Direct' | 'Cartesian'>[] = [
    { value: 'Direct', label: t('atomEdit.coordDirect') },
    { value: 'Cartesian', label: t('atomEdit.coordCart') },
  ];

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

  const hiddenAtomEntries = useMemo(() => {
    if (!hiddenAtomIds || hiddenAtomIds.length === 0) return [];
    const hiddenSet = new Set(hiddenAtomIds);
    const list: { readonly id: string; readonly index: number; readonly element: string }[] = [];
    for (let i = 0; i < structure.atoms.length; i += 1) {
      const atom = structure.atoms[i]!;
      if (hiddenSet.has(atom.id)) {
        list.push({ id: atom.id, index: i, element: atom.element });
      }
    }
    return list;
  }, [hiddenAtomIds, structure.atoms]);

  const hiddenAtomsBlock =
    hiddenAtomEntries.length > 0 ? (
      <div
        data-testid="atom-edit-hidden-section"
        className="space-y-2 border-t border-[var(--color-border)] pt-3"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)] tabular-nums">
            {t('visibility.hiddenCountTitle', { count: hiddenAtomEntries.length })}
          </span>
          {onShowAllAtoms && (
            <Button
              variant="ghost"
              size="sm"
              onClick={onShowAllAtoms}
              data-testid="atom-edit-show-all-btn"
              className="min-h-7! px-2! text-[var(--color-accent)]"
            >
              <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('visibility.showAll')}</span>
            </Button>
          )}
        </div>
        <ul className="max-h-40 divide-y divide-[var(--color-border)]/60 overflow-y-auto border-y border-[var(--color-border)]">
          {hiddenAtomEntries.map((item) => (
            <li
              key={item.id}
              data-testid={`atom-edit-hidden-item-${item.id}`}
              className="flex items-center justify-between gap-2 py-1.5 text-[length:var(--text-sm)] leading-[1.4] tabular-nums"
            >
              <span className="flex min-w-0 items-center gap-2">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                  style={{ backgroundColor: resolveElementColor(item.element) }}
                  aria-hidden="true"
                />
                <span className="font-medium text-[var(--color-text)]">{item.element}</span>
                <span className="text-[var(--color-text-muted)]">#{item.index + 1}</span>
              </span>
              {onShowAtoms && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onShowAtoms([item.id])}
                  aria-label={t('visibility.showOneAria', {
                    element: item.element,
                    index: item.index + 1,
                  })}
                  data-testid={`atom-edit-show-atom-${item.id}`}
                  className="min-h-7! shrink-0 px-2! text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                >
                  <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('visibility.showOne')}</span>
                </Button>
              )}
            </li>
          ))}
        </ul>
      </div>
    ) : null;

  // Empty selection
  if (selectedIndices.length === 0) {
    return (
      <section className="space-y-3">
        <div className="space-y-2">
          <SectionHeader title={t('atomEdit.title')} />
          <p className="text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text-muted)]">
            {t('atomEdit.emptyHint')}
          </p>
        </div>
        {hiddenAtomsBlock}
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
      <section className="space-y-4 border-t border-[var(--color-border)] pt-4">
        {/* Identity Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2 tabular-nums">
            <span
              className="h-3.5 w-3.5 shrink-0 rounded-full border border-black/20"
              style={{ backgroundColor: resolveElementColor(singleAtom.element) }}
              aria-hidden="true"
            />
            <span className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
              {singleAtom.element}
            </span>
            <span className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
              #{singleIndex + 1}
            </span>
            {singleAtom.rawLabel !== singleAtom.element && (
              <span className="truncate text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                ({singleAtom.rawLabel})
              </span>
            )}
          </div>
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            onClick={onClearSelection}
            aria-label={t('atomEdit.clearAtomAria')}
            title={t('atomEdit.clearAtomAria')}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>

        {/* Live Readout (physical AtomSite truth; imageShift shown only if directly picked) */}
        <dl className="space-y-1.5 text-[length:var(--text-sm)] leading-[1.4] tabular-nums">
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[var(--color-text-muted)]">{t('atomEdit.fractional')}</dt>
            <dd className="font-medium text-[var(--color-text)]">
              ({formatNum(singleAtom.frac[0], 4)}, {formatNum(singleAtom.frac[1], 4)},{' '}
              {formatNum(singleAtom.frac[2], 4)})
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[var(--color-text-muted)]">{t('atomEdit.cartesian')}</dt>
            <dd className="font-medium text-[var(--color-text)]">
              ({formatNum(atomCart[0], 3)}, {formatNum(atomCart[1], 3)},{' '}
              {formatNum(atomCart[2], 3)})
            </dd>
          </div>
          {matchingImageShift && (
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-[var(--color-text-muted)]">{t('atomEdit.pickedImage')}</dt>
              <dd className="font-medium text-[var(--color-text-muted)]">
                [{matchingImageShift.join(', ')}]
              </dd>
            </div>
          )}
        </dl>

        {/* Substitute Element */}
        <form
          onSubmit={handleSingleSubSubmit}
          className="space-y-2 border-t border-[var(--color-border)] pt-3"
        >
          <label
            htmlFor="single-atom-element-input"
            className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)]"
          >
            {t('atomEdit.substituteElement')}
          </label>
          <div className="flex gap-1.5">
            <input
              id="single-atom-element-input"
              type="text"
              value={elementDraft}
              onChange={(e) => setElementDraft(e.target.value)}
              placeholder={t('atomEdit.substitutePlaceholder')}
              className="h-8 min-w-0 flex-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 text-[length:var(--text-body)] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
            />
            <Button type="submit" variant="primary" size="sm" disabled={!canSubmitSingleElem}>
              <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('atomEdit.apply')}</span>
            </Button>
          </div>
          {singleElemNorm && (
            <div className="flex items-center gap-1.5 text-[length:var(--text-sm)] leading-[1.4] tabular-nums">
              {singleElemNorm.norm.isKnown ? (
                <>
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                    style={{ backgroundColor: resolveElementColor(singleElemNorm.norm.element) }}
                    aria-hidden="true"
                  />
                  <span className="text-[var(--color-text-muted)]">
                    {singleElemNorm.norm.element}
                    {singleElemNorm.info
                      ? ` · Z=${singleElemNorm.info.z}, r=${singleElemNorm.info.covalentRadius.toFixed(2)} Å`
                      : ''}
                  </span>
                </>
              ) : (
                <span className="text-[var(--color-danger)]">
                  {t('atomEdit.unknownElement', { symbol: singleElemNorm.trimmed })}
                </span>
              )}
            </div>
          )}
        </form>

        {/* Coordinates Editor */}
        <form
          onSubmit={handleSingleCoordSubmit}
          className="space-y-2.5 border-t border-[var(--color-border)] pt-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)]">
              {t('atomEdit.position')}
            </span>
            <SegmentedControl
              options={coordModeOptions}
              value={coordMode}
              onChange={setCoordMode}
              ariaLabel={t('atomEdit.coordModeAria')}
              size="sm"
            />
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {(['x', 'y', 'z'] as const).map((axisLabel, i) => (
              <label key={axisLabel} className="space-y-1">
                <span className="block text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                  {coordMode === 'Direct' ? ['a', 'b', 'c'][i] : axisLabel}
                </span>
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  aria-label={t('atomEdit.coordInputAria', {
                    mode: coordMode === 'Direct' ? t('atomEdit.coordDirect') : t('atomEdit.coordCart'),
                    axis: coordMode === 'Direct' ? ['a', 'b', 'c'][i]! : axisLabel,
                  })}
                  value={coordDraft[i]}
                  onChange={(e) => {
                    const next: [string, string, string] = [...coordDraft];
                    next[i] = e.target.value;
                    setCoordDraft(next);
                  }}
                  className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 text-[length:var(--text-sm)] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
                />
              </label>
            ))}
          </div>

          {singleCoordCheck?.valid && singleCoordCheck.overlap.hasOverlap && (
            <div className="flex items-start gap-2 rounded-md bg-[var(--color-warning-subtle)] px-2.5 py-2 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-warning)] tabular-nums">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {t('atomEdit.closeContact', {
                  distance: singleCoordCheck.overlap.minFound.toFixed(2),
                  target:
                    singleCoordCheck.overlap.nearestIndex !== null
                      ? `${structure.atoms[singleCoordCheck.overlap.nearestIndex]!.element} #${
                          singleCoordCheck.overlap.nearestIndex + 1
                        }`
                      : t('atomEdit.neighborFallback'),
                })}
              </span>
            </div>
          )}

          <Button
            type="submit"
            variant="secondary"
            size="sm"
            fullWidth
            disabled={!singleCoordCheck?.valid || singleCoordCheck.unchanged}
          >
            <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t('atomEdit.applyPosition')}</span>
          </Button>
        </form>

        {/* Selective Dynamics */}
        <div className="space-y-2 border-t border-[var(--color-border)] pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)]">
              {t('atomEdit.selectiveDynamics')}
            </span>
            <span className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
              {singleAtom.selectiveDynamics ? t('atomEdit.sdCustom') : t('atomEdit.sdDefault')}
            </span>
          </div>
          <div className="divide-y divide-[var(--color-border)]">
            {(['x', 'y', 'z'] as const).map((axis) => {
              const relaxed = sdFlags[axis];
              const upperAxis = axis.toUpperCase();
              return (
                <div key={axis} className="py-1.5 first:pt-0 last:pb-0">
                  <Switch
                    size="sm"
                    checked={relaxed}
                    onChange={() => toggleSdAxis(axis)}
                    ariaLabel={t('atomEdit.relaxAxisAria', { axis: upperAxis })}
                    label={
                      <span className="flex items-center justify-between gap-2 tabular-nums">
                        <span>{t('atomEdit.axisLabel', { axis: upperAxis })}</span>
                        <span
                          className={
                            relaxed
                              ? 'text-[var(--color-text-muted)]'
                              : 'font-semibold text-[var(--color-warning)]'
                          }
                        >
                          {relaxed ? t('atomEdit.relaxedT') : t('atomEdit.fixedF')}
                        </span>
                      </span>
                    }
                  />
                </div>
              );
            })}
          </div>
        </div>

        {hiddenAtomsBlock}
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
    <section className="space-y-4 border-t border-[var(--color-border)] pt-4">
      {/* Multi-selection Summary */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)] tabular-nums">
            {t('atomEdit.multiTitle', { count: selectedIndices.length })}
          </h3>
          <Button
            variant="ghost"
            size="sm"
            onClick={onClearSelection}
            className="min-h-7! px-2!"
          >
            <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t('atomEdit.clear')}</span>
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] tabular-nums">
          {multiComposition.map(([el, count], idx) => (
            <span key={el} className="inline-flex items-center gap-1.5">
              {idx > 0 && (
                <span aria-hidden="true" className="text-[var(--color-text-muted)]">
                  ·
                </span>
              )}
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                style={{ backgroundColor: resolveElementColor(el) }}
                aria-hidden="true"
              />
              <span>
                {count} {el}
              </span>
            </span>
          ))}
        </div>
      </div>

      {/* Batch Element Substitution */}
      <form
        onSubmit={handleBatchSubSubmit}
        className="space-y-2 border-t border-[var(--color-border)] pt-3"
      >
        <label
          htmlFor="batch-element-input"
          className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)]"
        >
          {t('atomEdit.batchSubstitute')}
        </label>
        <div className="flex gap-1.5">
          <input
            id="batch-element-input"
            type="text"
            value={batchElementDraft}
            onChange={(e) => setBatchElementDraft(e.target.value)}
            placeholder={t('atomEdit.batchPlaceholder')}
            className="h-8 min-w-0 flex-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 text-[length:var(--text-body)] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
          />
          <Button type="submit" variant="primary" size="sm" disabled={!canSubmitBatchElem}>
            <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t('atomEdit.applyToCount', { count: selectedIndices.length })}</span>
          </Button>
        </div>
        {batchElemNorm && (
          <div className="flex items-center gap-1.5 text-[length:var(--text-sm)] leading-[1.4] tabular-nums">
            {batchElemNorm.norm.isKnown ? (
              <>
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                  style={{ backgroundColor: resolveElementColor(batchElemNorm.norm.element) }}
                  aria-hidden="true"
                />
                <span className="text-[var(--color-text-muted)]">
                  {batchElemNorm.norm.element}
                  {batchElemNorm.info
                    ? ` · Z=${batchElemNorm.info.z}, r=${batchElemNorm.info.covalentRadius.toFixed(2)} Å`
                    : ''}
                </span>
              </>
            ) : (
              <span className="text-[var(--color-danger)]">
                {t('atomEdit.unknownElement', { symbol: batchElemNorm.trimmed })}
              </span>
            )}
          </div>
        )}
      </form>

      {/* Batch Relative Shift */}
      <form
        onSubmit={handleBatchShiftSubmit}
        className="space-y-2.5 border-t border-[var(--color-border)] pt-3"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)]">
            {t('atomEdit.relativeShift')}
          </span>
          <SegmentedControl
            options={SHIFT_MODE_OPTIONS}
            value={shiftMode}
            onChange={setShiftMode}
            ariaLabel={t('atomEdit.shiftModeAria')}
            size="sm"
          />
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {(['x', 'y', 'z'] as const).map((axisLabel, i) => (
            <label key={axisLabel} className="space-y-1">
              <span className="block text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                {shiftMode === 'Direct' ? `Δ${['a', 'b', 'c'][i]}` : `Δ${axisLabel}`}
              </span>
              <input
                type="number"
                inputMode="decimal"
                step="any"
                aria-label={t('atomEdit.batchShiftAria', { axis: axisLabel })}
                value={shiftDraft[i]}
                onChange={(e) => {
                  const next: [string, string, string] = [...shiftDraft];
                  next[i] = e.target.value;
                  setShiftDraft(next);
                }}
                className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 text-[length:var(--text-sm)] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
              />
            </label>
          ))}
        </div>

        <Button type="submit" variant="secondary" size="sm" fullWidth disabled={!shiftNonZero}>
          <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{t('atomEdit.applyShift')}</span>
        </Button>
      </form>

      {/* Batch Selective Dynamics Presets */}
      <div className="@container space-y-2 border-t border-[var(--color-border)] pt-3">
        <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)]">
          {t('atomEdit.batchSdTitle')}
        </span>
        <div className="grid grid-cols-1 gap-1.5 @[240px]:grid-cols-3">
          <Button
            variant="secondary"
            size="sm"
            fullWidth
            onClick={() =>
              onSetSelectiveDynamics(selectedIndices, { x: false, y: false, z: false })
            }
            title={t('atomEdit.fixAllTitle')}
            className="min-w-0 overflow-hidden px-1.5!"
          >
            <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{t('atomEdit.fixAll')}</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            fullWidth
            onClick={() =>
              onSetSelectiveDynamics(selectedIndices, { x: true, y: true, z: true })
            }
            title={t('atomEdit.relaxAllTitle')}
            className="min-w-0 overflow-hidden px-1.5!"
          >
            <Unlock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{t('atomEdit.relaxAll')}</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            fullWidth
            onClick={() =>
              onSetSelectiveDynamics(selectedIndices, { x: true, y: true, z: false })
            }
            title={t('atomEdit.fixZTitle')}
            className="min-w-0 overflow-hidden px-1.5!"
          >
            <ArrowDownToLine className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{t('atomEdit.fixZ')}</span>
          </Button>
        </div>
        <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
          {t('atomEdit.batchSdHint')}
        </p>
      </div>

      {hiddenAtomsBlock}
    </section>
  );
});
