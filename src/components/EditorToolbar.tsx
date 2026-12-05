import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Filter,
  Grid3x3,
  Layers,
  Loader2,
  Plus,
  Redo2,
  RotateCcw,
  Sparkles,
  Trash2,
  Undo2,
  WrapText,
  X,
} from 'lucide-react';
import { normalizeElementSymbol, type StructureState } from '../core';
import type { InteractionMode } from '../editor';
import { useI18n } from '../i18n';
import {
  buildScrollMaskImage,
  computeScrollMaskState,
  getPrefersReducedMotion,
  type ScrollMaskState,
} from '../motion';
import { getElementColor } from '../viewer';
import type { MobileSheetSnap } from './InspectorPanel';
import { Button } from './ui';

const TOOLBAR_MASK_FADE_PX = 28;
const FINE_POINTER_MEDIA_QUERY = '(hover: hover) and (pointer: fine)';

/**
 * Converts a WheelEvent delta value to pixels across DOM_DELTA_PIXEL (0),
 * DOM_DELTA_LINE (1), and DOM_DELTA_PAGE (2) modes.
 */
export function normalizeWheelDeltaToPx(
  delta: number,
  deltaMode: number,
  pageSize = 240,
): number {
  if (!Number.isFinite(delta) || delta === 0) return 0;
  if (deltaMode === 1) return delta * 16;
  if (deltaMode === 2) {
    const safePage = Number.isFinite(pageSize) && pageSize > 0 ? pageSize : 240;
    return delta * safePage;
  }
  return delta;
}

/**
 * Computes comfortable single-click horizontal scroll distance for desktop
 * fine-pointer chevron controls.
 */
export function computeToolbarScrollStep(clientWidth: number): number {
  const safeWidth = Number.isFinite(clientWidth) && clientWidth > 0 ? clientWidth : 240;
  return Math.max(140, Math.round(safeWidth * 0.6));
}

export interface EditorToolbarProps {
  readonly structure: StructureState;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly canResetToBase: boolean;
  readonly pastCount: number;
  readonly futureCount: number;
  readonly lastUndoLabel: string | null;
  readonly lastRedoLabel: string | null;
  readonly multiSelectMode: boolean;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onResetToBase: () => void;
  readonly onToggleMultiSelect: () => void;
  readonly onOpenBatchSelect: () => void;
  readonly onOpenSupercell: () => void;
  readonly onOpenSlab: () => void;
  readonly onOpenAddAtom: () => void;
  readonly onWrapCoordinates: () => void;
}

export interface ViewportEditorBarsProps extends EditorToolbarProps {
  readonly interactionMode: InteractionMode;
  readonly selectedAtomIds: ReadonlySet<string>;
  readonly mobileSheetSnap?: MobileSheetSnap;
  readonly isCompactLandscape?: boolean;
  readonly isPortraitMobileSheet?: boolean;
  readonly isSelectingEquivalent: boolean;
  readonly onSelectEquivalent: () => void;
  readonly onQuickSubstitute: (element: string) => void;
  readonly onInsertMidpoint: () => void;
  readonly onDeleteSelected: () => void;
  readonly onClearSelection: () => void;
  readonly resolveElementColor?: (symbol: string) => string;
}

/**
 * Legacy export kept as null stub so imports do not break; desktop editing tools
 * now live inside the unified floating ViewportEditorBars dock.
 */
export function EditorToolbar(_props: EditorToolbarProps) {
  return null;
}

/**
 * Unified floating bottom instrument dock across desktop (>= md) and mobile (< md).
 * Context-switches cleanly between general editing tools and the Selection Action Bar
 * when >= 1 atom is selected in inspect mode (never stacking two floating bars).
 */
export function ViewportEditorBars({
  structure,
  canUndo,
  canRedo,
  canResetToBase,
  pastCount,
  futureCount,
  lastUndoLabel,
  lastRedoLabel,
  multiSelectMode,
  interactionMode,
  selectedAtomIds,
  mobileSheetSnap = 'collapsed',
  isCompactLandscape = false,
  isPortraitMobileSheet = false,
  onUndo,
  onRedo,
  onResetToBase,
  onToggleMultiSelect,
  onOpenBatchSelect,
  onOpenSupercell,
  onOpenSlab,
  onOpenAddAtom,
  onWrapCoordinates,
  isSelectingEquivalent,
  onSelectEquivalent,
  onQuickSubstitute,
  onInsertMidpoint,
  onDeleteSelected,
  onClearSelection,
  resolveElementColor = getElementColor,
}: ViewportEditorBarsProps) {
  const { t } = useI18n();
  const [customElement, setCustomElement] = useState('');
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [scrollMask, setScrollMask] = useState<ScrollMaskState>({
    fadeLeft: false,
    fadeRight: false,
  });
  const [isFinePointer, setIsFinePointer] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia(FINE_POINTER_MEDIA_QUERY).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(FINE_POINTER_MEDIA_QUERY);
    const update = () => setIsFinePointer(mql.matches);
    update();
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', update);
      return () => mql.removeEventListener('change', update);
    }
    mql.addListener(update);
    return () => mql.removeListener(update);
  }, []);

  const uniqueElements = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const atom of structure.atoms) {
      if (!seen.has(atom.element)) {
        seen.add(atom.element);
        list.push(atom.element);
      }
    }
    return list;
  }, [structure.atoms]);

  const trimmedCustom = customElement.trim();
  const customNorm = trimmedCustom ? normalizeElementSymbol(trimmedCustom) : null;
  const canSubmitCustom = customNorm !== null && customNorm.isKnown;

  const selectedCount = selectedAtomIds.size;
  const showSelectionBar = selectedCount > 0 && interactionMode === 'inspect';
  const cannotDeleteAll = selectedCount >= structure.atoms.length;

  const isMobileExpanded = mobileSheetSnap !== 'collapsed';
  const hideCompactLandscape = isCompactLandscape && isMobileExpanded && !showSelectionBar;
  const isPortraitSettledHidden =
    isPortraitMobileSheet &&
    (mobileSheetSnap === 'full' || (mobileSheetSnap === 'half' && !showSelectionBar));

  // Map vertical mouse wheel to horizontal scroll when overflowing & sync dynamic 28px edge fade masks
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const syncScrollMask = () => {
      const state = computeScrollMaskState(el.scrollLeft, el.clientWidth, el.scrollWidth);
      const mask = buildScrollMaskImage(state.fadeLeft, state.fadeRight, TOOLBAR_MASK_FADE_PX);
      el.style.maskImage = mask;
      el.style.webkitMaskImage = mask;
      setScrollMask((prev) =>
        prev.fadeLeft === state.fadeLeft && prev.fadeRight === state.fadeRight ? prev : state,
      );
    };

    const handleWheel = (event: WheelEvent) => {
      const overflowX = el.scrollWidth - el.clientWidth;
      if (overflowX <= 2) return;

      const absY = Math.abs(event.deltaY);
      const absX = Math.abs(event.deltaX);

      if (absY > absX && event.deltaY !== 0) {
        const deltaPx = normalizeWheelDeltaToPx(event.deltaY, event.deltaMode, el.clientWidth);
        if (deltaPx !== 0) {
          event.preventDefault();
          event.stopPropagation();
          el.scrollLeft += deltaPx;
        }
        return;
      }

      if (absX > 0) {
        event.stopPropagation();
      }
    };

    syncScrollMask();
    el.addEventListener('scroll', syncScrollMask, { passive: true });
    el.addEventListener('wheel', handleWheel, { passive: false });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(syncScrollMask);
      resizeObserver.observe(el);
    }

    return () => {
      el.removeEventListener('scroll', syncScrollMask);
      el.removeEventListener('wheel', handleWheel);
      resizeObserver?.disconnect();
    };
  }, [showSelectionBar, uniqueElements.length, hideCompactLandscape]);

  const handleStepScroll = useCallback((direction: -1 | 1) => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const delta = direction * computeToolbarScrollStep(el.clientWidth);
    if (typeof el.scrollBy === 'function') {
      el.scrollBy({
        left: delta,
        behavior: getPrefersReducedMotion() ? 'auto' : 'smooth',
      });
    } else {
      el.scrollLeft += delta;
    }
  }, []);

  const mobilePositionClass = isCompactLandscape
    ? isMobileExpanded
      ? 'absolute inset-x-2 bottom-2'
      : 'absolute inset-x-2 bottom-2 pr-28'
    : 'absolute inset-x-2 bottom-2 [opacity:var(--mobile-toolbar-opacity,1)] [transform:translate3d(0,calc(-1*var(--mobile-sheet-inset,0px)+var(--mobile-toolbar-shift,0px)),0)] md:opacity-100 md:[transform:none]';

  const handleCustomSubSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmitCustom) return;
    onQuickSubstitute(trimmedCustom);
    setCustomElement('');
  };

  const showLeftChevron = isFinePointer && scrollMask.fadeLeft;
  const showRightChevron = isFinePointer && scrollMask.fadeRight;

  return (
    <div
      aria-hidden={isPortraitSettledHidden || undefined}
      className={`pointer-events-none z-20 justify-center ${
        hideCompactLandscape ? 'hidden md:flex' : 'flex'
      } ${mobilePositionClass} md:absolute md:inset-x-0 md:bottom-4 md:pl-28 md:pr-4`}
    >
      <div
        role="toolbar"
        aria-label={showSelectionBar ? t('toolbar.selectionAria') : t('toolbar.toolsAria')}
        className={`${
          isCompactLandscape
            ? 'pointer-events-auto'
            : '[pointer-events:var(--mobile-toolbar-pointer-events,auto)] md:pointer-events-auto'
        } flex max-w-full items-center gap-0.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)]/95 p-1 shadow-lg backdrop-blur-sm`}
      >
        {showLeftChevron && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => handleStepScroll(-1)}
            aria-label={t('toolbar.scrollLeftAria')}
            className="min-h-7! w-6! shrink-0 px-0! text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
          >
            <ChevronLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
          </Button>
        )}
        <div
          ref={scrollContainerRef}
          className="flex min-w-0 w-max max-w-full touch-pan-x items-center overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
        {showSelectionBar ? (
          <div className="flex items-center gap-0.5">
            <span className="shrink-0 whitespace-nowrap px-1.5 text-[length:var(--text-sm)] font-semibold leading-[1.4] tabular-nums text-[var(--color-text)]">
              {t('selection.count', { count: selectedCount })}
            </span>

            <Button
              variant="ghost"
              size="sm"
              onClick={onClearSelection}
              aria-label={t('selection.clearAria')}
              className="min-h-7! px-1.5!"
            >
              <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('selection.done')}</span>
            </Button>

            <span
              aria-hidden="true"
              className="mx-0.5 h-5 w-px shrink-0 bg-[var(--color-border)]"
            />

            {/* Quick element substitution */}
            {uniqueElements.slice(0, 6).map((el) => (
              <Button
                key={el}
                variant="ghost"
                size="sm"
                onClick={() => onQuickSubstitute(el)}
                title={t('selection.substituteTitle', { element: el })}
                className="min-h-7! px-1.5! text-[var(--color-text)]"
              >
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                  style={{ backgroundColor: resolveElementColor(el) }}
                  aria-hidden="true"
                />
                <span>{el}</span>
              </Button>
            ))}

            {/* Custom element quick input */}
            <form onSubmit={handleCustomSubSubmit} className="flex shrink-0 items-center gap-1 pl-0.5">
              <input
                type="text"
                value={customElement}
                onChange={(e) => setCustomElement(e.target.value)}
                placeholder={t('selection.customPlaceholder')}
                aria-label={t('selection.customAria')}
                className="h-7 w-13 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-1.5 text-[length:var(--text-sm)] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
              />
              <Button
                type="submit"
                variant="secondary"
                size="sm"
                disabled={!canSubmitCustom}
                className="min-h-7! px-2!"
              >
                {t('selection.subBtn')}
              </Button>
            </form>

            <span
              aria-hidden="true"
              className="mx-0.5 h-5 w-px shrink-0 bg-[var(--color-border)]"
            />

            <Button
              variant="ghost"
              size="sm"
              disabled={isSelectingEquivalent}
              onClick={onSelectEquivalent}
              title={t('selection.equivalentTitle')}
              className="min-h-7! px-2! text-[var(--color-text)]"
            >
              {isSelectingEquivalent ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span className="hidden 2xl:inline">
                {isSelectingEquivalent
                  ? t('selection.analyzing')
                  : t('selection.selectEquivalent')}
              </span>
              <span className="2xl:hidden">
                {isSelectingEquivalent
                  ? t('selection.analyzing')
                  : t('selection.equivalentShort')}
              </span>
            </Button>

            <Button
              variant="ghost"
              size="sm"
              disabled={selectedCount < 2}
              onClick={onInsertMidpoint}
              title={
                selectedCount < 2
                  ? t('selection.midpointDisabledTitle')
                  : t('selection.midpointTitle')
              }
              className="min-h-7! px-2! text-[var(--color-text)]"
            >
              <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden 2xl:inline">{t('selection.insertMidpoint')}</span>
              <span className="2xl:hidden">{t('selection.midpointShort')}</span>
            </Button>

            <Button
              variant="danger"
              size="sm"
              disabled={cannotDeleteAll}
              onClick={onDeleteSelected}
              title={
                cannotDeleteAll
                  ? t('selection.deleteDisabledTitle')
                  : t('selection.deleteTitle')
              }
              className="min-h-7! px-2!"
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('selection.delete')}</span>
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-0.5">
            {/* Group 1: History */}
            <Button
              variant="ghost"
              size="sm"
              onClick={onUndo}
              disabled={!canUndo}
              title={
                lastUndoLabel
                  ? t('toolbar.undoTitleWithLabel', { label: lastUndoLabel })
                  : t('toolbar.undoTitle')
              }
              aria-label={t('toolbar.undoAria')}
              className="min-h-7! gap-1! px-1.5! text-[var(--color-text)] 2xl:px-2!"
            >
              <Undo2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">{t('toolbar.undo')}</span>
              {pastCount > 0 && (
                <span className="hidden tabular-nums text-[var(--color-text-muted)] lg:inline">
                  ({pastCount})
                </span>
              )}
            </Button>

            <Button
              variant="ghost"
              size="sm"
              onClick={onRedo}
              disabled={!canRedo}
              title={
                lastRedoLabel
                  ? t('toolbar.redoTitleWithLabel', { label: lastRedoLabel })
                  : t('toolbar.redoTitle')
              }
              aria-label={t('toolbar.redoAria')}
              className="min-h-7! gap-1! px-1.5! text-[var(--color-text)] 2xl:px-2!"
            >
              <Redo2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">{t('toolbar.redo')}</span>
              {futureCount > 0 && (
                <span className="hidden tabular-nums text-[var(--color-text-muted)] lg:inline">
                  ({futureCount})
                </span>
              )}
            </Button>

            <Button
              variant="ghost"
              size="sm"
              onClick={onResetToBase}
              disabled={!canResetToBase}
              aria-label={t('toolbar.resetAria')}
              title={t('toolbar.resetTitle')}
              className="min-h-7! gap-1! px-1.5! text-[var(--color-text)] 2xl:px-2!"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">{t('toolbar.reset')}</span>
            </Button>

            <span
              aria-hidden="true"
              className="mx-0.5 h-5 w-px shrink-0 bg-[var(--color-border)]"
            />

            {/* Group 2: Selection */}
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={multiSelectMode}
              onClick={onToggleMultiSelect}
              title={t('toolbar.multiSelectTitle')}
              className={`min-h-7! gap-1! px-1.5! 2xl:px-2! ${
                multiSelectMode
                  ? 'bg-[var(--color-accent-subtle)] text-[var(--color-text)] ring-1 ring-[var(--color-accent)]/45 hover:bg-[var(--color-accent-subtle)]'
                  : 'text-[var(--color-text)]'
              }`}
            >
              <CheckSquare className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden md:inline">{t('toolbar.multiSelect')}</span>
              <span className="md:hidden">{t('toolbar.multiSelectShort')}</span>
            </Button>

            <Button
              variant="ghost"
              size="sm"
              onClick={onOpenBatchSelect}
              className="min-h-7! gap-1! px-1.5! text-[var(--color-text)] 2xl:px-2!"
            >
              <Filter className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden md:inline">{t('toolbar.batchSelect')}</span>
              <span className="md:hidden">{t('toolbar.batchSelectShort')}</span>
            </Button>

            <span
              aria-hidden="true"
              className="mx-0.5 h-5 w-px shrink-0 bg-[var(--color-border)]"
            />

            {/* Group 3: Modeling */}
            <Button
              variant="ghost"
              size="sm"
              onClick={onOpenSupercell}
              className="min-h-7! gap-1! px-1.5! text-[var(--color-text)] 2xl:px-2!"
            >
              <Grid3x3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('toolbar.supercell')}</span>
            </Button>

            <Button
              variant="ghost"
              size="sm"
              onClick={onOpenSlab}
              className="min-h-7! gap-1! px-1.5! text-[var(--color-text)] 2xl:px-2!"
            >
              <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('toolbar.slab')}</span>
            </Button>

            <Button
              variant="ghost"
              size="sm"
              onClick={onOpenAddAtom}
              className="min-h-7! gap-1! px-1.5! text-[var(--color-text)] 2xl:px-2!"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden md:inline">{t('toolbar.addAtom')}</span>
              <span className="md:hidden">{t('toolbar.addAtomShort')}</span>
            </Button>

            <Button
              variant="ghost"
              size="sm"
              onClick={onWrapCoordinates}
              title={t('toolbar.wrapTitle')}
              className="min-h-7! gap-1! px-1.5! text-[var(--color-text)] 2xl:px-2!"
            >
              <WrapText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden md:inline">{t('toolbar.wrap')}</span>
              <span className="md:hidden">{t('toolbar.wrapShort')}</span>
            </Button>
          </div>
        )}
        </div>
        {showRightChevron && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => handleStepScroll(1)}
            aria-label={t('toolbar.scrollRightAria')}
            className="min-h-7! w-6! shrink-0 px-0! text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
          >
            <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          </Button>
        )}
      </div>
    </div>
  );
}
