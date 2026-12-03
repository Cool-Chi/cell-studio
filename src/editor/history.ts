/**
 * Pure immutable Undo / Redo and selection state machine for CellStudio M3.
 *
 * Architecture invariant: zero Three.js, React, DOM, or Node.js dependencies;
 * never mutates inputs.
 */
import type { StructureState } from '../core';
import { MAX_HISTORY_DEPTH, type EditorState, type HistoryEntry } from './types';

/**
 * Filter `selectedAtomIds` so that only IDs present in `state.atoms` remain.
 */
export function pruneSelection(
  state: StructureState,
  selectedAtomIds: ReadonlySet<string>,
): ReadonlySet<string> {
  if (selectedAtomIds.size === 0) {
    return new Set<string>();
  }
  const validIds = new Set<string>();
  for (const atom of state.atoms) {
    validIds.add(atom.id);
  }
  const pruned = new Set<string>();
  for (const id of selectedAtomIds) {
    if (validIds.has(id)) {
      pruned.add(id);
    }
  }
  return pruned;
}

/**
 * Initialize a clean `EditorState` from a loaded `StructureState`.
 */
export function createEditorState(initial: StructureState): EditorState {
  return {
    baseState: initial,
    cleanState: initial,
    current: initial,
    past: [],
    future: [],
    isDirty: false,
    selectedAtomIds: new Set<string>(),
    multiSelectMode: false,
  };
}

/**
 * Apply an immutable transformation to `editor.current` and record it in `past`.
 *
 * If `transform` returns the exact same `StructureState` reference, returns the
 * original `editor` unchanged so no-op edits never pollute history.
 */
export function applyEdit(
  editor: EditorState,
  actionLabel: string,
  transform: (s: StructureState) => StructureState,
): EditorState {
  const next = transform(editor.current);
  if (next === editor.current) {
    return editor;
  }

  const nextEntry: HistoryEntry = {
    state: editor.current,
    actionLabel,
  };
  const appendedPast = [...editor.past, nextEntry];
  const past =
    appendedPast.length > MAX_HISTORY_DEPTH
      ? appendedPast.slice(-MAX_HISTORY_DEPTH)
      : appendedPast;

  return {
    ...editor,
    current: next,
    past,
    future: [],
    isDirty: next !== editor.cleanState,
    selectedAtomIds: pruneSelection(next, editor.selectedAtomIds),
  };
}

/**
 * Revert to the most recent history entry in `past`.
 */
export function undo(editor: EditorState): EditorState {
  if (editor.past.length === 0) {
    return editor;
  }

  const entry = editor.past[editor.past.length - 1]!;
  const past = editor.past.slice(0, -1);
  const future: readonly HistoryEntry[] = [
    ...editor.future,
    { state: editor.current, actionLabel: entry.actionLabel },
  ];

  return {
    ...editor,
    current: entry.state,
    past,
    future,
    isDirty: entry.state !== editor.cleanState,
    selectedAtomIds: pruneSelection(entry.state, editor.selectedAtomIds),
  };
}

/**
 * Re-apply the most recently undone history entry in `future`.
 */
export function redo(editor: EditorState): EditorState {
  if (editor.future.length === 0) {
    return editor;
  }

  const entry = editor.future[editor.future.length - 1]!;
  const future = editor.future.slice(0, -1);
  const appendedPast: readonly HistoryEntry[] = [
    ...editor.past,
    { state: editor.current, actionLabel: entry.actionLabel },
  ];
  const past =
    appendedPast.length > MAX_HISTORY_DEPTH
      ? appendedPast.slice(-MAX_HISTORY_DEPTH)
      : appendedPast;

  return {
    ...editor,
    current: entry.state,
    past,
    future,
    isDirty: entry.state !== editor.cleanState,
    selectedAtomIds: pruneSelection(entry.state, editor.selectedAtomIds),
  };
}

/**
 * Restore `current` back to `baseState` as an undoable edit step.
 */
export function resetToBase(editor: EditorState): EditorState {
  if (editor.current === editor.baseState) {
    return editor;
  }
  return applyEdit(editor, 'Reset to initial structure', () => editor.baseState);
}

/**
 * Mark `editor.current` as the latest exported/clean baseline (`isDirty = false`).
 */
export function markClean(editor: EditorState): EditorState {
  if (editor.cleanState === editor.current && !editor.isDirty) {
    return editor;
  }
  return {
    ...editor,
    cleanState: editor.current,
    isDirty: false,
  };
}

/**
 * Replace the current atom selection with valid IDs existing in `editor.current`.
 */
export function setSelectedAtomIds(
  editor: EditorState,
  ids: Iterable<string>,
): EditorState {
  const candidateSet = new Set<string>(ids);
  return {
    ...editor,
    selectedAtomIds: pruneSelection(editor.current, candidateSet),
  };
}

/**
 * Toggle a single physical atom ID in `editor.selectedAtomIds`.
 * Ignores unknown IDs not present in `editor.current.atoms`.
 */
export function toggleAtomSelection(editor: EditorState, atomId: string): EditorState {
  const next = new Set<string>(editor.selectedAtomIds);
  if (next.has(atomId)) {
    next.delete(atomId);
    return { ...editor, selectedAtomIds: next };
  }

  const exists = editor.current.atoms.some((atom) => atom.id === atomId);
  if (!exists) {
    return editor;
  }

  next.add(atomId);
  return { ...editor, selectedAtomIds: next };
}

/**
 * Clear all selected atoms.
 */
export function clearSelection(editor: EditorState): EditorState {
  if (editor.selectedAtomIds.size === 0) {
    return editor;
  }
  return {
    ...editor,
    selectedAtomIds: new Set<string>(),
  };
}

/**
 * Toggle touch-friendly multi-select mode.
 */
export function setMultiSelectMode(editor: EditorState, enabled: boolean): EditorState {
  if (editor.multiSelectMode === enabled) {
    return editor;
  }
  return {
    ...editor,
    multiSelectMode: enabled,
  };
}
