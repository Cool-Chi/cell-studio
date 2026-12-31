import { memo, useMemo } from 'react';
import { Highlighter, Trash2, X } from 'lucide-react';
import type { StructureState } from '../core';
import { useI18n } from '../i18n';
import {
  BOND_HIGHLIGHT_THICKNESS_PRESETS,
  HIGHLIGHT_ANNOTATION_PALETTE,
  countHighlightAnnotations,
  type BondHighlightThickness,
  type HighlightAnnotationState,
} from '../viewer';
import { Button, SectionHeader, SegmentedControl, type SegmentedControlOption } from './ui';

export interface HighlightAnnotationSectionProps {
  readonly structure: StructureState;
  readonly selectedAtomIds: ReadonlySet<string>;
  readonly highlightAnnotations: HighlightAnnotationState;
  readonly activeColorHex: string;
  readonly activeBondThickness: BondHighlightThickness;
  readonly onChangeActiveColorHex: (hex: string) => void;
  readonly onChangeActiveBondThickness: (thickness: BondHighlightThickness) => void;
  readonly onAddAtomHighlights?: (atomIds: readonly string[], colorHex: string) => void;
  readonly onAddBondHighlight?: (
    atomIdA: string,
    atomIdB: string,
    colorHex: string,
    thicknessScale: BondHighlightThickness,
  ) => void;
  readonly onAddAngleHighlight?: (
    atomIdA: string,
    vertexAtomId: string,
    atomIdC: string,
    colorHex: string,
    showSector?: boolean,
  ) => void;
  readonly onToggleAngleSector?: (id: string) => void;
  readonly onRemoveAnnotation?: (kind: 'atom' | 'bond' | 'angle', id: string) => void;
  readonly onClearAll?: () => void;
}

const THICKNESS_OPTIONS: readonly SegmentedControlOption<string>[] =
  BOND_HIGHLIGHT_THICKNESS_PRESETS.map((value) => ({
    value: String(value),
    label: `${value.toFixed(1)}x`,
  }));

export const HighlightAnnotationSection = memo(function HighlightAnnotationSection({
  structure,
  selectedAtomIds,
  highlightAnnotations,
  activeColorHex,
  activeBondThickness,
  onChangeActiveColorHex,
  onChangeActiveBondThickness,
  onAddAtomHighlights,
  onAddBondHighlight,
  onAddAngleHighlight,
  onToggleAngleSector,
  onRemoveAnnotation,
  onClearAll,
}: HighlightAnnotationSectionProps) {
  const { t } = useI18n();

  const atomLabelById = useMemo(() => {
    const map = new Map<string, string>();
    for (let i = 0; i < structure.atoms.length; i++) {
      const atom = structure.atoms[i];
      if (!atom) continue;
      map.set(atom.id, `${atom.element} #${i + 1}`);
    }
    return map;
  }, [structure.atoms]);

  const orderedSelectedIds = useMemo(() => {
    const out: string[] = [];
    for (const id of selectedAtomIds) {
      if (atomLabelById.has(id)) {
        out.push(id);
      }
    }
    return out;
  }, [atomLabelById, selectedAtomIds]);

  const totalCount = countHighlightAnnotations(highlightAnnotations);
  const selectedCount = orderedSelectedIds.length;
  const canHighlightAtoms = selectedCount >= 1 && Boolean(onAddAtomHighlights);
  const canHighlightBond = selectedCount === 2 && Boolean(onAddBondHighlight);
  const canHighlightAngle = selectedCount === 3 && Boolean(onAddAngleHighlight);

  const handleThicknessChange = (raw: string) => {
    const parsed = Number.parseFloat(raw);
    const matched = BOND_HIGHLIGHT_THICKNESS_PRESETS.find((preset) => preset === parsed);
    if (matched !== undefined) {
      onChangeActiveBondThickness(matched);
    }
  };

  return (
    <section data-testid="inspector-highlight-section" className="space-y-3">
      <SectionHeader
        title={
          totalCount > 0
            ? `${t('highlights.title')} (${totalCount})`
            : t('highlights.title')
        }
        action={
          totalCount > 0 && onClearAll ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={onClearAll}
              data-testid="highlight-clear-all-btn"
              className="min-h-7! px-2! text-[var(--color-danger)] hover:bg-[var(--color-danger-subtle)] hover:text-[var(--color-danger)]"
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('highlights.clearAll')}</span>
            </Button>
          ) : undefined
        }
      />

      {/* Curated Annotation Color Swatches */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
            {t('highlights.colorLabel')}
          </span>
          <span className="font-mono text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] uppercase">
            {activeColorHex}
          </span>
        </div>
        <div
          role="group"
          aria-label={t('highlights.paletteAria')}
          className="flex flex-wrap items-center gap-2"
        >
          {HIGHLIGHT_ANNOTATION_PALETTE.map((hex) => {
            const isSelected = hex.toLowerCase() === activeColorHex.toLowerCase();
            return (
              <button
                key={hex}
                type="button"
                aria-pressed={isSelected}
                aria-label={t('highlights.swatchAria', { color: hex })}
                data-testid={`highlight-swatch-${hex.slice(1)}`}
                onClick={() => onChangeActiveColorHex(hex)}
                className={`h-6 w-6 shrink-0 rounded-full border border-black/25 transition-[transform,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-surface)] ${
                  isSelected
                    ? 'scale-105 ring-2 ring-[var(--color-text)] ring-offset-2 ring-offset-[var(--color-surface)]'
                    : 'hover:scale-105'
                }`}
                style={{ backgroundColor: hex }}
              />
            );
          })}
        </div>
      </div>

      {/* Bond Highlight Thickness Presets */}
      <div className="flex items-center justify-between gap-3">
        <span className="shrink-0 text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
          {t('highlights.bondThicknessLabel')}
        </span>
        <div className="w-[168px] shrink-0">
          <SegmentedControl
            options={THICKNESS_OPTIONS}
            value={String(activeBondThickness)}
            onChange={handleThicknessChange}
            ariaLabel={t('highlights.bondThicknessAria')}
            size="sm"
            fullWidth
          />
        </div>
      </div>

      {/* Quick Promote From Current Selection */}
      {selectedCount > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            disabled={!canHighlightAtoms}
            data-testid="highlight-add-atoms-btn"
            onClick={() => onAddAtomHighlights?.(orderedSelectedIds, activeColorHex)}
          >
            <Highlighter className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t('highlights.addAtoms', { count: selectedCount })}</span>
          </Button>

          {selectedCount === 2 && (
            <Button
              variant="secondary"
              size="sm"
              disabled={!canHighlightBond}
              data-testid="highlight-add-bond-btn"
              onClick={() => {
                const [idA, idB] = orderedSelectedIds;
                if (idA && idB) {
                  onAddBondHighlight?.(idA, idB, activeColorHex, activeBondThickness);
                }
              }}
            >
              <span>{t('highlights.addBond')}</span>
            </Button>
          )}

          {selectedCount === 3 && (
            <Button
              variant="secondary"
              size="sm"
              disabled={!canHighlightAngle}
              data-testid="highlight-add-angle-btn"
              onClick={() => {
                const [idA, idV, idC] = orderedSelectedIds;
                if (idA && idV && idC) {
                  onAddAngleHighlight?.(idA, idV, idC, activeColorHex, true);
                }
              }}
            >
              <span>{t('highlights.addAngle')}</span>
            </Button>
          )}
        </div>
      ) : (
        totalCount === 0 && (
          <p className="text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text-muted)]">
            {t('highlights.emptyHint')}
          </p>
        )
      )}

      {/* Active Highlight Annotations List */}
      {totalCount > 0 && (
        <ul
          data-testid="highlight-annotation-list"
          className="divide-y divide-[var(--color-border)] rounded-lg bg-[var(--color-surface-subtle)] tabular-nums"
        >
          {highlightAnnotations.atoms.map((item) => {
            const label = atomLabelById.get(item.atomId) ?? item.atomId;
            return (
              <li
                key={`atom:${item.id}`}
                data-testid={`highlight-item-atom-${item.atomId}`}
                className="flex items-center justify-between gap-2 px-3 py-2"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span
                    className="h-3 w-3 shrink-0 rounded-full border border-black/25"
                    style={{ backgroundColor: item.colorHex }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)]">
                      {label}
                    </div>
                    <div className="text-[length:var(--text-sm)] leading-[1.35] text-[var(--color-text-muted)]">
                      {t('highlights.kindAtom')}
                    </div>
                  </div>
                </div>
                {onRemoveAnnotation && (
                  <button
                    type="button"
                    onClick={() => onRemoveAnnotation('atom', item.id)}
                    aria-label={t('highlights.removeAria', { label })}
                    data-testid={`highlight-remove-atom-${item.atomId}`}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[length:var(--text-sm)] text-[var(--color-text-muted)] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-danger-subtle)] hover:text-[var(--color-danger)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </li>
            );
          })}

          {highlightAnnotations.bonds.map((item) => {
            const labelA = atomLabelById.get(item.atomIdA) ?? item.atomIdA;
            const labelB = atomLabelById.get(item.atomIdB) ?? item.atomIdB;
            const label = `${labelA} - ${labelB}`;
            return (
              <li
                key={`bond:${item.id}`}
                data-testid={`highlight-item-bond-${item.id}`}
                className="flex items-center justify-between gap-2 px-3 py-2"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span
                    className="h-3 w-3 shrink-0 rounded-full border border-black/25"
                    style={{ backgroundColor: item.colorHex }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)]">
                      {label}
                    </div>
                    <div className="text-[length:var(--text-sm)] leading-[1.35] text-[var(--color-text-muted)]">
                      {t('highlights.kindBond', {
                        thickness: item.thicknessMultiplier.toFixed(1),
                      })}
                    </div>
                  </div>
                </div>
                {onRemoveAnnotation && (
                  <button
                    type="button"
                    onClick={() => onRemoveAnnotation('bond', item.id)}
                    aria-label={t('highlights.removeAria', { label })}
                    data-testid={`highlight-remove-bond-${item.id}`}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[length:var(--text-sm)] text-[var(--color-text-muted)] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-danger-subtle)] hover:text-[var(--color-danger)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </li>
            );
          })}

          {highlightAnnotations.angles.map((item) => {
            const labelA = atomLabelById.get(item.atomIdA) ?? item.atomIdA;
            const labelV = atomLabelById.get(item.vertexAtomId) ?? item.vertexAtomId;
            const labelC = atomLabelById.get(item.atomIdC) ?? item.atomIdC;
            const label = `∠${labelA} - ${labelV} - ${labelC}`;
            return (
              <li
                key={`angle:${item.id}`}
                data-testid={`highlight-item-angle-${item.id}`}
                className="flex items-center justify-between gap-2 px-3 py-2"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span
                    className="h-3 w-3 shrink-0 rounded-full border border-black/25"
                    style={{ backgroundColor: item.colorHex }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)]">
                      {label}
                    </div>
                    <div className="text-[length:var(--text-sm)] leading-[1.35] text-[var(--color-text-muted)]">
                      {t('highlights.kindAngle')}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {onToggleAngleSector && (
                    <button
                      type="button"
                      aria-pressed={item.showSector}
                      aria-label={t('highlights.toggleSectorAria', { label })}
                      data-testid={`highlight-toggle-sector-${item.id}`}
                      onClick={() => onToggleAngleSector(item.id)}
                      className={`inline-flex h-7 items-center rounded-md border px-2 text-[length:var(--text-sm)] font-medium leading-[1.4] transition-[background-color,color,border-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                        item.showSector
                          ? 'border-[var(--color-accent)]/40 bg-[var(--color-accent-subtle)] text-[var(--color-accent)]'
                          : 'border-[var(--color-border)] bg-transparent text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                      }`}
                    >
                      {t('highlights.sectorLabel')}
                    </button>
                  )}
                  {onRemoveAnnotation && (
                    <button
                      type="button"
                      onClick={() => onRemoveAnnotation('angle', item.id)}
                      aria-label={t('highlights.removeAria', { label })}
                      data-testid={`highlight-remove-angle-${item.id}`}
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[length:var(--text-sm)] text-[var(--color-text-muted)] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-danger-subtle)] hover:text-[var(--color-danger)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
});
