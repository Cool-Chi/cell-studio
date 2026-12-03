import { describe, expect, it } from 'vitest';
import {
  addAtom,
  deleteAtoms,
  makeSupercell,
  substituteAtoms,
  type Mat3,
} from '../../src/core';
import {
  MAX_HISTORY_DEPTH,
  applyEdit,
  clearSelection,
  createEditorState,
  markClean,
  pruneSelection,
  redo,
  resetToBase,
  setMultiSelectMode,
  setSelectedAtomIds,
  toggleAtomSelection,
  undo,
} from '../../src/editor';
import { deepFreeze, makeState } from '../core/helpers';

const CUBIC_6: Mat3 = [
  [6, 0, 0],
  [0, 6, 0],
  [0, 0, 6],
];

function makeBaseStructure() {
  return makeState(CUBIC_6, [
    ['Cs', [0.0, 0.0, 0.0]],
    ['Pb', [0.5, 0.5, 0.5]],
    ['Br', [0.5, 0.5, 0.0]],
    ['Br', [0.5, 0.0, 0.5]],
    ['Br', [0.0, 0.5, 0.5]],
  ]);
}

describe('editor/history — Undo, Redo, dirty tracking & history bounds', () => {
  it('initializes clean EditorState from base structure', () => {
    const base = makeBaseStructure();
    const editor = createEditorState(base);

    expect(editor.baseState).toBe(base);
    expect(editor.cleanState).toBe(base);
    expect(editor.current).toBe(base);
    expect(editor.past).toHaveLength(0);
    expect(editor.future).toHaveLength(0);
    expect(editor.isDirty).toBe(false);
    expect(editor.selectedAtomIds.size).toBe(0);
    expect(editor.multiSelectMode).toBe(false);
  });

  it('supports sequential substitute -> supercell -> delete with full Undo and Redo fidelity', () => {
    const base = deepFreeze(makeBaseStructure());
    let editor = createEditorState(base);

    editor = applyEdit(editor, 'Substitute Pb -> Sn', (s) => substituteAtoms(s, [1], 'Sn'));
    const afterSub = editor.current;
    expect(afterSub.atoms[1]!.element).toBe('Sn');
    expect(editor.isDirty).toBe(true);
    expect(editor.past).toHaveLength(1);
    expect(editor.past[0]!.actionLabel).toBe('Substitute Pb -> Sn');

    editor = applyEdit(editor, 'Supercell 2x1x1', (s) =>
      makeSupercell(s, [
        [2, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ]),
    );
    const afterSupercell = editor.current;
    expect(afterSupercell.atoms).toHaveLength(10);
    expect(editor.past).toHaveLength(2);

    editor = applyEdit(editor, 'Delete vacancy', (s) => deleteAtoms(s, [0]));
    const afterDelete = editor.current;
    expect(afterDelete.atoms).toHaveLength(9);
    expect(editor.past).toHaveLength(3);
    expect(editor.future).toHaveLength(0);

    // Undo all 3 steps back to base
    editor = undo(editor);
    expect(editor.current).toBe(afterSupercell);
    expect(editor.future).toHaveLength(1);
    expect(editor.future[0]!.actionLabel).toBe('Delete vacancy');

    editor = undo(editor);
    expect(editor.current).toBe(afterSub);
    expect(editor.future).toHaveLength(2);

    editor = undo(editor);
    expect(editor.current).toBe(base);
    expect(editor.past).toHaveLength(0);
    expect(editor.future).toHaveLength(3);
    expect(editor.isDirty).toBe(false);

    // Extra undo on empty stack is a reference-preserving no-op
    expect(undo(editor)).toBe(editor);

    // Redo all 3 steps forward
    editor = redo(editor);
    expect(editor.current).toBe(afterSub);
    expect(editor.isDirty).toBe(true);

    editor = redo(editor);
    expect(editor.current).toBe(afterSupercell);

    editor = redo(editor);
    expect(editor.current).toBe(afterDelete);
    expect(editor.future).toHaveLength(0);
    expect(editor.past).toHaveLength(3);

    // Extra redo on empty stack is a reference-preserving no-op
    expect(redo(editor)).toBe(editor);

    // New edit after undo clears future stack
    editor = undo(editor);
    expect(editor.future).toHaveLength(1);
    editor = applyEdit(editor, 'Add I interstitial', (s) =>
      addAtom(s, { element: 'I', frac: [0.25, 0.25, 0.25] }),
    );
    expect(editor.future).toHaveLength(0);
    expect(editor.current.atoms).toHaveLength(11);
  });

  it('tracks cleanState and derived isDirty across markClean, edit, undo, and redo', () => {
    const base = makeBaseStructure();
    let editor = createEditorState(base);

    // Edit #1 -> dirty
    editor = applyEdit(editor, 'Sub 1', (s) => substituteAtoms(s, [1], 'Sn'));
    expect(editor.isDirty).toBe(true);

    // Export succeeds -> markClean clears isDirty
    editor = markClean(editor);
    const exportedState = editor.current;
    expect(editor.cleanState).toBe(exportedState);
    expect(editor.isDirty).toBe(false);
    // Repeated markClean is no-op
    expect(markClean(editor)).toBe(editor);

    // Edit #2 -> dirty again
    editor = applyEdit(editor, 'Sub 2', (s) => substituteAtoms(s, [2], 'I'));
    expect(editor.isDirty).toBe(true);

    // Undo back to exportedState -> isDirty automatically becomes false
    editor = undo(editor);
    expect(editor.current).toBe(exportedState);
    expect(editor.isDirty).toBe(false);

    // Undo further back to baseState (differs from cleanState) -> isDirty becomes true
    editor = undo(editor);
    expect(editor.current).toBe(base);
    expect(editor.isDirty).toBe(true);

    // Redo back to exportedState -> isDirty becomes false again
    editor = redo(editor);
    expect(editor.current).toBe(exportedState);
    expect(editor.isDirty).toBe(false);
  });

  it('caps history depth at MAX_HISTORY_DEPTH (50) and drops oldest entries', () => {
    let editor = createEditorState(makeBaseStructure());
    const totalEdits = MAX_HISTORY_DEPTH + 15;

    for (let i = 1; i <= totalEdits; i++) {
      editor = applyEdit(editor, `Edit #${i}`, (s) =>
        substituteAtoms(s, [0], i % 2 === 0 ? 'Rb' : 'K'),
      );
    }

    expect(MAX_HISTORY_DEPTH).toBe(50);
    expect(editor.past).toHaveLength(MAX_HISTORY_DEPTH);
    expect(editor.past[0]!.actionLabel).toBe('Edit #16');
    expect(editor.past[editor.past.length - 1]!.actionLabel).toBe(`Edit #${totalEdits}`);
  });

  it('ignores no-op transforms returning the same reference without polluting history or clearing future', () => {
    let editor = createEditorState(makeBaseStructure());
    editor = applyEdit(editor, 'Sub Pb -> Sn', (s) => substituteAtoms(s, [1], 'Sn'));
    editor = undo(editor);
    expect(editor.future).toHaveLength(1);

    const same = applyEdit(editor, 'No-op', (s) => s);
    expect(same).toBe(editor);
    expect(same.past).toHaveLength(0);
    expect(same.future).toHaveLength(1);
  });

  it('resetToBase restores baseState as an undoable edit and updates isDirty accurately', () => {
    const base = makeBaseStructure();
    let editor = createEditorState(base);

    // No-op when already at baseState
    expect(resetToBase(editor)).toBe(editor);

    editor = applyEdit(editor, 'Sub Pb -> Sn', (s) => substituteAtoms(s, [1], 'Sn'));
    const edited = editor.current;

    // Reset before markClean -> returns to baseState === cleanState -> isDirty = false
    editor = resetToBase(editor);
    expect(editor.current).toBe(base);
    expect(editor.isDirty).toBe(false);
    expect(editor.past).toHaveLength(2);
    expect(editor.past[1]!.actionLabel).toBe('Reset to initial structure');

    // Can Undo the reset to return to edited state
    editor = undo(editor);
    expect(editor.current).toBe(edited);
    expect(editor.isDirty).toBe(true);

    // If cleanState was updated to edited, resetToBase makes isDirty true
    editor = markClean(editor);
    expect(editor.isDirty).toBe(false);
    editor = resetToBase(editor);
    expect(editor.current).toBe(base);
    expect(editor.isDirty).toBe(true);
  });

  it('prunes invalid AtomSite IDs across edits, undo/redo, and selection helpers', () => {
    const base = makeBaseStructure();
    let editor = createEditorState(base);

    editor = setSelectedAtomIds(editor, ['a1', 'a2', 'nonexistent']);
    expect(Array.from(editor.selectedAtomIds)).toEqual(['a1', 'a2']);

    editor = toggleAtomSelection(editor, 'a3');
    expect(editor.selectedAtomIds.has('a3')).toBe(true);

    // Unknown ID toggle is a no-op
    expect(toggleAtomSelection(editor, 'ghost')).toBe(editor);

    // Removing an existing ID works
    editor = toggleAtomSelection(editor, 'a2');
    expect(editor.selectedAtomIds.has('a2')).toBe(false);

    // Deleting a1 prunes a1 from selection while retaining a3
    editor = applyEdit(editor, 'Delete a1', (s) => deleteAtoms(s, [0]));
    expect(Array.from(editor.selectedAtomIds)).toEqual(['a3']);

    // Adding an atom, selecting it, then undoing prunes the newly added ID
    editor = applyEdit(editor, 'Add I', (s) =>
      addAtom(s, { element: 'I', frac: [0.2, 0.2, 0.2] }),
    );
    const addedId = editor.current.atoms[editor.current.atoms.length - 1]!.id;
    editor = setSelectedAtomIds(editor, [addedId, 'a3']);
    expect(editor.selectedAtomIds.has(addedId)).toBe(true);

    editor = undo(editor);
    expect(editor.selectedAtomIds.has(addedId)).toBe(false);
    expect(editor.selectedAtomIds.has('a3')).toBe(true);

    // Multi-select mode & clearSelection helpers
    editor = setMultiSelectMode(editor, true);
    expect(editor.multiSelectMode).toBe(true);
    expect(setMultiSelectMode(editor, true)).toBe(editor);

    editor = clearSelection(editor);
    expect(editor.selectedAtomIds.size).toBe(0);
    expect(clearSelection(editor)).toBe(editor);

    // Direct pruneSelection check
    const pruned = pruneSelection(base, new Set(['a1', 'a5', 'a999']));
    expect(Array.from(pruned)).toEqual(['a1', 'a5']);
  });
});
