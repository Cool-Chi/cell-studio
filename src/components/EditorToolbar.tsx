import { useMemo, useState, type FormEvent } from 'react';
import {
  Camera,
  CheckSquare,
  Crosshair,
  Download,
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

export interface EditorToolbarProps {
  readonly structure: StructureState;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly canResetToBase: boolean;
  readonly pastCount: number;
  readonly futureCount: number;
  readonly lastUndoLabel: string | null;
  readonly lastRedoLabel: string | null;
  readonly isDirty: boolean;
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
  readonly onOpenSnapshot: () => void;
  readonly onOpenExport: () => void;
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
 * Desktop Editor Toolbar (independent second row below top Header on >= md viewports).
 */
export function EditorToolbar({
  canUndo,
  canRedo,
  canResetToBase,
  pastCount,
  futureCount,
  lastUndoLabel,
  lastRedoLabel,
  isDirty,
  multiSelectMode,
  onUndo,
  onRedo,
  onResetToBase,
  onToggleMultiSelect,
  onOpenBatchSelect,
  onOpenSupercell,
  onOpenSlab,
  onOpenAddAtom,
  onWrapCoordinates,
  onOpenSnapshot,
  onOpenExport,
}: EditorToolbarProps) {
  return (
    <div
      role="toolbar"
      aria-label="Structure editing tools"
      className="z-10 hidden h-10 shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 md:flex dark:border-slate-800 dark:bg-slate-900/95"
    >
      <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
        {/* History controls */}
        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          title={lastUndoLabel ? `Undo: ${lastUndoLabel} (Ctrl+Z)` : 'Undo (Ctrl+Z)'}
          aria-label="Undo last edit"
          className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-200/80 disabled:cursor-not-allowed disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Undo</span>
          {pastCount > 0 && (
            <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
              ({pastCount})
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          title={lastRedoLabel ? `Redo: ${lastRedoLabel} (Ctrl+Y)` : 'Redo (Ctrl+Y)'}
          aria-label="Redo last undone edit"
          className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-200/80 disabled:cursor-not-allowed disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          <Redo2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Redo</span>
          {futureCount > 0 && (
            <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
              ({futureCount})
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={onResetToBase}
          disabled={!canResetToBase}
          title="Reset to initially loaded structure (undoable)"
          className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-200/80 disabled:cursor-not-allowed disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Reset</span>
        </button>

        <span aria-hidden="true" className="mx-1 h-4 w-px bg-slate-300 dark:bg-slate-700" />

        {/* Selection tools */}
        <button
          type="button"
          aria-pressed={multiSelectMode}
          onClick={onToggleMultiSelect}
          title="Toggle multi-select mode without holding Shift"
          className={`inline-flex h-7 items-center gap-1.5 rounded px-2 text-xs font-medium transition-colors whitespace-nowrap ${
            multiSelectMode
              ? 'bg-sky-600 text-white shadow-xs'
              : 'text-slate-700 hover:bg-slate-200/80 dark:text-slate-200 dark:hover:bg-slate-800'
          }`}
        >
          <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Multi-Select</span>
        </button>

        <button
          type="button"
          onClick={onOpenBatchSelect}
          className="inline-flex h-7 items-center gap-1.5 rounded px-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-200/80 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          <Filter className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Select...</span>
        </button>

        <span aria-hidden="true" className="mx-1 h-4 w-px bg-slate-300 dark:bg-slate-700" />

        {/* Structure operations */}
        <button
          type="button"
          onClick={onOpenSupercell}
          className="inline-flex h-7 items-center gap-1.5 rounded px-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-200/80 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          <Grid3x3 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Supercell</span>
        </button>

        <button
          type="button"
          onClick={onOpenSlab}
          className="inline-flex h-7 items-center gap-1.5 rounded px-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-200/80 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          <Layers className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Slab</span>
        </button>

        <button
          type="button"
          onClick={onOpenAddAtom}
          className="inline-flex h-7 items-center gap-1.5 rounded px-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-200/80 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Add Atom</span>
        </button>

        <button
          type="button"
          onClick={onWrapCoordinates}
          title="Wrap all fractional coordinates into [0, 1)"
          className="inline-flex h-7 items-center gap-1.5 rounded px-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-200/80 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          <WrapText className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Wrap [0,1)</span>
        </button>
      </div>

      {/* Right: Snapshot PNG + Export POSCAR */}
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={onOpenSnapshot}
          title="Export high-resolution PNG snapshot"
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
        >
          <Camera className="h-3.5 w-3.5 text-sky-500" aria-hidden="true" />
          <span>Snapshot</span>
        </button>

        <button
          type="button"
          onClick={onOpenExport}
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-emerald-600 px-2.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 whitespace-nowrap"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Export POSCAR</span>
          {isDirty && (
            <span
              aria-label="Unsaved modifications"
              className="h-1.5 w-1.5 rounded-full bg-amber-300"
            />
          )}
        </button>
      </div>
    </div>
  );
}

/**
 * Viewport-anchored editor bars:
 * - Desktop (>= md): Floating selection action bar when >= 1 atom is selected in inspect mode.
 * - Mobile (< md): Bottom floating bar at `bottom-12` that context-switches between the
 *   general EditorToolbar and the Selection Action Bar (never stacking with AxisGizmo).
 */
export function ViewportEditorBars({
  structure,
  canUndo,
  canRedo,
  canResetToBase,
  isDirty,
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
  onOpenSnapshot,
  onOpenExport,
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

  const selectionBarInner = (isMobile: boolean) => (
    <div className="flex items-center gap-1.5">
      <span className="shrink-0 rounded bg-sky-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-sky-900 dark:bg-sky-950 dark:text-sky-200 whitespace-nowrap">
        {selectedCount} selected
      </span>

      <button
        type="button"
        onClick={onClearSelection}
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
      >
        <X className="h-3 w-3" aria-hidden="true" />
        <span>{isMobile ? 'Done' : 'Clear'}</span>
      </button>

      <span aria-hidden="true" className="h-4 w-px shrink-0 bg-slate-300 dark:bg-slate-700" />

      {/* Quick element substitution buttons */}
      {uniqueElements.slice(0, 6).map((el) => (
        <button
          key={el}
          type="button"
          onClick={() => onQuickSubstitute(el)}
          title={`Substitute selected atom(s) with ${el}`}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 font-mono text-xs font-medium text-slate-800 transition-colors hover:border-sky-400 hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:border-sky-500 dark:hover:bg-slate-700 whitespace-nowrap"
        >
          <span
            className="h-2.5 w-2.5 rounded-full border border-black/20"
            style={{ backgroundColor: getElementColor(el) }}
            aria-hidden="true"
          />
          {el}
        </button>
      ))}

      {/* Custom element quick input */}
      <form onSubmit={handleCustomSubSubmit} className="flex shrink-0 items-center gap-1">
        <input
          type="text"
          value={customElement}
          onChange={(e) => setCustomElement(e.target.value)}
          placeholder="Sub..."
          aria-label="Custom substitution element"
          className="h-7 w-16 rounded border border-slate-300 bg-white px-1.5 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
        />
        <button
          type="submit"
          disabled={!canSubmitCustom}
          className="h-7 rounded bg-sky-600 px-2 text-xs font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
        >
          Sub
        </button>
      </form>

      <span aria-hidden="true" className="h-4 w-px shrink-0 bg-slate-300 dark:bg-slate-700" />

      {/* Select Symmetry-Equivalent Sites */}
      <button
        type="button"
        disabled={isSelectingEquivalent}
        onClick={onSelectEquivalent}
        title="Expand selection to all symmetry-equivalent Wyckoff sites"
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:cursor-wait disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
      >
        {isSelectingEquivalent ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-500" aria-hidden="true" />
        ) : (
          <Sparkles className="h-3.5 w-3.5 text-sky-500" aria-hidden="true" />
        )}
        <span>{isSelectingEquivalent ? 'Analyzing...' : 'Select Equivalent'}</span>
      </button>

      {/* Insert Midpoint (>= 2 selected) */}
      <button
        type="button"
        disabled={selectedCount < 2}
        onClick={onInsertMidpoint}
        title={
          selectedCount < 2
            ? 'Select at least 2 atoms to insert at their midpoint'
            : 'Insert interstitial atom at periodic midpoint'
        }
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
      >
        <Crosshair className="h-3.5 w-3.5 text-sky-500" aria-hidden="true" />
        <span>Insert Midpoint</span>
      </button>

      {/* Delete */}
      <button
        type="button"
        disabled={cannotDeleteAll}
        onClick={onDeleteSelected}
        title={
          cannotDeleteAll
            ? 'Cannot delete all atoms in the unit cell'
            : 'Delete selected atoms (Del)'
        }
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-rose-300 bg-rose-50 px-2 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-rose-800 dark:bg-rose-950/70 dark:text-rose-300 dark:hover:bg-rose-950 whitespace-nowrap"
      >
        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Delete</span>
      </button>
    </div>
  );

  return (
    <>
      {/* Desktop (>= md): Floating selection action bar anchored at bottom center of viewport */}
      {showSelectionBar && (
        <div
          role="region"
          aria-label="Selection quick actions"
          className="pointer-events-auto absolute bottom-4 left-1/2 z-20 hidden max-w-[calc(100%-10rem)] -translate-x-1/2 overflow-x-auto rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 shadow-lg md:flex dark:border-slate-700 dark:bg-slate-900"
        >
          {selectionBarInner(false)}
        </div>
      )}

      {/* Mobile (< md): Floating bar at bottom-12 (context-switches when atoms are selected) */}
      <div
        role="toolbar"
        aria-label={showSelectionBar ? 'Selection quick actions' : 'Mobile editing toolbar'}
        className="pointer-events-auto fixed inset-x-0 bottom-12 z-20 flex h-12 items-center overflow-x-auto border-t border-slate-200 bg-slate-50 px-2.5 shadow-md md:hidden dark:border-slate-800 dark:bg-slate-900"
      >
        {showSelectionBar ? (
          selectionBarInner(true)
        ) : (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo}
              aria-label="Undo"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Undo2 className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onRedo}
              disabled={!canRedo}
              aria-label="Redo"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Redo2 className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onResetToBase}
              disabled={!canResetToBase}
              aria-label="Reset structure"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-pressed={multiSelectMode}
              onClick={onToggleMultiSelect}
              className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium whitespace-nowrap ${
                multiSelectMode
                  ? 'bg-sky-600 text-white'
                  : 'border border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
              }`}
            >
              <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Multi</span>
            </button>
            <button
              type="button"
              onClick={onOpenBatchSelect}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
            >
              <Filter className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Select</span>
            </button>
            <button
              type="button"
              onClick={onOpenSupercell}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
            >
              <Grid3x3 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Supercell</span>
            </button>
            <button
              type="button"
              onClick={onOpenSlab}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Slab</span>
            </button>
            <button
              type="button"
              onClick={onOpenAddAtom}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Add</span>
            </button>
            <button
              type="button"
              onClick={onWrapCoordinates}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
            >
              <WrapText className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Wrap</span>
            </button>
            <button
              type="button"
              onClick={onOpenSnapshot}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
            >
              <Camera className="h-3.5 w-3.5 text-sky-500" aria-hidden="true" />
              <span>Snapshot</span>
            </button>
            <button
              type="button"
              onClick={onOpenExport}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md bg-emerald-600 px-2.5 text-xs font-semibold text-white whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export</span>
              {isDirty && <span className="h-1.5 w-1.5 rounded-full bg-amber-300" />}
            </button>
          </div>
        )}
      </div>
    </>
  );
}
