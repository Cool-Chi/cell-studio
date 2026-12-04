import { useMemo, useState, type FormEvent } from 'react';
import {
  CheckSquare,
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
import { getElementColor } from '../viewer';
import { Button } from './ui';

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
  readonly isSelectingEquivalent: boolean;
  readonly onSelectEquivalent: () => void;
  readonly onQuickSubstitute: (element: string) => void;
  readonly onInsertMidpoint: () => void;
  readonly onDeleteSelected: () => void;
  readonly onClearSelection: () => void;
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
}: ViewportEditorBarsProps) {
  const [customElement, setCustomElement] = useState('');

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

  const handleCustomSubSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmitCustom) return;
    onQuickSubstitute(trimmedCustom);
    setCustomElement('');
  };

  return (
    <div className="pointer-events-none fixed inset-x-2 bottom-[calc(3.25rem+env(safe-area-inset-bottom))] z-20 flex justify-center md:absolute md:inset-x-0 md:bottom-4 md:pl-28 md:pr-4">
      <div
        role="toolbar"
        aria-label={showSelectionBar ? 'Selection quick actions' : 'Structure editing tools'}
        className="pointer-events-auto flex w-max max-w-full items-center overflow-x-auto rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)]/95 p-1 shadow-lg backdrop-blur-sm"
      >
        {showSelectionBar ? (
          <div className="flex items-center gap-0.5">
            <span className="shrink-0 whitespace-nowrap px-1.5 text-[length:var(--text-sm)] font-semibold leading-[1.4] tabular-nums text-[var(--color-text)]">
              {selectedCount} selected
            </span>

            <Button
              variant="ghost"
              size="sm"
              onClick={onClearSelection}
              aria-label="Clear atom selection"
              className="min-h-7! px-1.5!"
            >
              <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Done</span>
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
                title={`Substitute selected atom(s) with ${el}`}
                className="min-h-7! px-1.5! text-[var(--color-text)]"
              >
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                  style={{ backgroundColor: getElementColor(el) }}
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
                placeholder="Sub..."
                aria-label="Custom substitution element"
                className="h-7 w-13 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-1.5 text-[length:var(--text-sm)] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
              />
              <Button
                type="submit"
                variant="secondary"
                size="sm"
                disabled={!canSubmitCustom}
                className="min-h-7! px-2!"
              >
                Sub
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
              title="Expand selection to all symmetry-equivalent Wyckoff sites"
              className="min-h-7! px-2! text-[var(--color-text)]"
            >
              {isSelectingEquivalent ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span className="hidden 2xl:inline">
                {isSelectingEquivalent ? 'Analyzing...' : 'Select equivalent'}
              </span>
              <span className="2xl:hidden">
                {isSelectingEquivalent ? 'Analyzing...' : 'Equivalent'}
              </span>
            </Button>

            <Button
              variant="ghost"
              size="sm"
              disabled={selectedCount < 2}
              onClick={onInsertMidpoint}
              title={
                selectedCount < 2
                  ? 'Select at least 2 atoms to insert at their midpoint'
                  : 'Insert interstitial atom at periodic midpoint'
              }
              className="min-h-7! px-2! text-[var(--color-text)]"
            >
              <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden 2xl:inline">Insert midpoint</span>
              <span className="2xl:hidden">Midpoint</span>
            </Button>

            <Button
              variant="danger"
              size="sm"
              disabled={cannotDeleteAll}
              onClick={onDeleteSelected}
              title={
                cannotDeleteAll
                  ? 'Cannot delete all atoms in the unit cell'
                  : 'Delete selected atoms (Del)'
              }
              className="min-h-7! px-2!"
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Delete</span>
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
              title={lastUndoLabel ? `Undo: ${lastUndoLabel} (Ctrl+Z)` : 'Undo (Ctrl+Z)'}
              aria-label="Undo last edit"
              className="min-h-7! gap-1! px-1.5! text-[var(--color-text)] 2xl:px-2!"
            >
              <Undo2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Undo</span>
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
              title={lastRedoLabel ? `Redo: ${lastRedoLabel} (Ctrl+Y)` : 'Redo (Ctrl+Y)'}
              aria-label="Redo last undone edit"
              className="min-h-7! gap-1! px-1.5! text-[var(--color-text)] 2xl:px-2!"
            >
              <Redo2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Redo</span>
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
              aria-label="Reset to initially loaded structure"
              title="Reset to initially loaded structure (undoable)"
              className="min-h-7! gap-1! px-1.5! text-[var(--color-text)] 2xl:px-2!"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Reset</span>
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
              title="Toggle multi-select mode without holding Shift"
              className={`min-h-7! gap-1! px-1.5! 2xl:px-2! ${
                multiSelectMode
                  ? 'bg-[var(--color-accent-subtle)] text-[var(--color-text)] ring-1 ring-[var(--color-accent)]/45 hover:bg-[var(--color-accent-subtle)]'
                  : 'text-[var(--color-text)]'
              }`}
            >
              <CheckSquare className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden md:inline">Multi-select</span>
              <span className="md:hidden">Multi</span>
            </Button>

            <Button
              variant="ghost"
              size="sm"
              onClick={onOpenBatchSelect}
              className="min-h-7! gap-1! px-1.5! text-[var(--color-text)] 2xl:px-2!"
            >
              <Filter className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden md:inline">Batch select</span>
              <span className="md:hidden">Select</span>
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
              <span>Supercell</span>
            </Button>

            <Button
              variant="ghost"
              size="sm"
              onClick={onOpenSlab}
              className="min-h-7! gap-1! px-1.5! text-[var(--color-text)] 2xl:px-2!"
            >
              <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Slab</span>
            </Button>

            <Button
              variant="ghost"
              size="sm"
              onClick={onOpenAddAtom}
              className="min-h-7! gap-1! px-1.5! text-[var(--color-text)] 2xl:px-2!"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden md:inline">Add atom</span>
              <span className="md:hidden">Add</span>
            </Button>

            <Button
              variant="ghost"
              size="sm"
              onClick={onWrapCoordinates}
              title="Wrap all fractional coordinates into [0, 1)"
              className="min-h-7! gap-1! px-1.5! text-[var(--color-text)] 2xl:px-2!"
            >
              <WrapText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden md:inline">Wrap [0,1)</span>
              <span className="md:hidden">Wrap</span>
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
