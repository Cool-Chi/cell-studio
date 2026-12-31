import { describe, expect, it } from 'vitest';
import {
  deleteAtoms,
  latticeFromParameters,
  type Mat3,
} from '../../src/core';
import {
  applyEdit,
  applySelectionMode,
  createEditorState,
  idsToIndices,
  invertSelection,
  resolveBoxSelectionApplyMode,
  selectAllAtoms,
  selectByElements,
  selectByRadius,
  selectBySlice,
  setSelectedAtomIds,
} from '../../src/editor';
import { makeState } from '../core/helpers';

const CUBIC_10: Mat3 = [
  [10, 0, 0],
  [0, 10, 0],
  [0, 0, 10],
];

describe('editor/selection — ID mapping and batch filters', () => {
  it('idsToIndices returns strictly ascending 0-based indices and ignores unknown IDs', () => {
    const state = makeState(CUBIC_10, [
      ['Cs', [0.0, 0.0, 0.0]], // a1 -> 0
      ['Pb', [0.5, 0.5, 0.5]], // a2 -> 1
      ['Br', [0.5, 0.5, 0.0]], // a3 -> 2
      ['Br', [0.5, 0.0, 0.5]], // a4 -> 3
    ]);

    const indices = idsToIndices(state, new Set(['a4', 'unknown', 'a2', 'a1']));
    expect(indices).toEqual([0, 1, 3]);
    expect(idsToIndices(state, new Set())).toEqual([]);
  });

  it('selectByElements matches normalized element symbols including POTCAR suffixes', () => {
    const state = makeState(CUBIC_10, [
      ['Cs_sv', [0.0, 0.0, 0.0]], // a1 (Cs)
      ['Pb_d', [0.5, 0.5, 0.5]], // a2 (Pb)
      ['Br', [0.5, 0.5, 0.0]], // a3 (Br)
      ['Br', [0.0, 0.5, 0.5]], // a4 (Br)
    ]);

    expect(Array.from(selectByElements(state, ['Pb']))).toEqual(['a2']);
    expect(Array.from(selectByElements(state, ['Cs_sv', 'Br']))).toEqual(['a1', 'a3', 'a4']);
    expect(selectByElements(state, []).size).toBe(0);
  });

  it('selectBySlice handles standard intervals, cross-boundary min > max, and wrapBeforeFilter', () => {
    const state = makeState(CUBIC_10, [
      ['O', [0.02, 0.5, 0.1]], // a1
      ['O', [0.35, 0.5, 0.4]], // a2
      ['O', [0.55, 0.5, 0.6]], // a3
      ['O', [0.95, 0.5, 0.92]], // a4
      ['O', [-0.04, 0.5, 1.03]], // a5 (wraps to x=0.96, z=0.03)
    ]);

    // Standard interval along a: [0.2, 0.6] -> a2, a3
    const standard = selectBySlice(state, {
      axis: 'a',
      min: 0.2,
      max: 0.6,
      wrapBeforeFilter: true,
    });
    expect(Array.from(standard)).toEqual(['a2', 'a3']);

    // Cross-boundary interval along a: [0.9, 0.1] with wrapBeforeFilter: true -> a1 (0.02), a4 (0.95), a5 (0.96)
    const crossWrapped = selectBySlice(state, {
      axis: 'a',
      min: 0.9,
      max: 0.1,
      wrapBeforeFilter: true,
    });
    expect(Array.from(crossWrapped)).toEqual(['a1', 'a4', 'a5']);

    // Cross-boundary interval along c: [0.9, 0.1] with wrapBeforeFilter: false -> a1 (0.1), a4 (0.92), a5 (1.03 >= 0.9)
    const crossRaw = selectBySlice(state, {
      axis: 'c',
      min: 0.9,
      max: 0.1,
      wrapBeforeFilter: false,
    });
    expect(Array.from(crossRaw)).toEqual(['a1', 'a4', 'a5']);

    // Standard interval [0.0, 0.1] along c with wrapBeforeFilter: false excludes a5 (raw z=1.03),
    // while wrapBeforeFilter: true includes a5 (wrapped z=0.03).
    const zNoWrap = selectBySlice(state, {
      axis: 'c',
      min: 0.0,
      max: 0.1,
      wrapBeforeFilter: false,
    });
    expect(Array.from(zNoWrap)).toEqual(['a1']);

    const zWrapped = selectBySlice(state, {
      axis: 'c',
      min: 0.0,
      max: 0.1,
      wrapBeforeFilter: true,
    });
    expect(Array.from(zWrapped)).toEqual(['a1', 'a5']);
  });

  it('selectByRadius finds cross-boundary neighbors in non-orthogonal hexagonal and triclinic cells', () => {
    // Hexagonal cell (a = b = 3 Å, c = 6 Å, gamma = 120°):
    // atom a1 at (0.05, 0.05, 0.5), atom a2 at (0.95, 0.95, 0.5)
    // Shift (-1, -1, 0) puts a2 at (-0.05, -0.05, 0.5), delta_f = (-0.1, -0.1, 0)
    // |delta_r| = | -0.1*(a1 + a2) | = 0.1 * 3.0 = 0.3 Å (since |a1 + a2| = 3.0 for gamma=120°)
    const hexLattice = latticeFromParameters(3.0, 3.0, 6.0, 90, 90, 120);
    const hexState = makeState(hexLattice, [
      ['Mg', [0.05, 0.05, 0.5]], // a1
      ['Mg', [0.95, 0.95, 0.5]], // a2 (0.3 Å via PBC)
      ['Mg', [0.5, 0.5, 0.0]], // a3 (farther: > 3 Å)
    ]);

    const withCenter = selectByRadius(hexState, {
      centerAtomIndex: 0,
      radiusAngstrom: 0.5,
      includeCenter: true,
    });
    expect(Array.from(withCenter)).toEqual(['a1', 'a2']);

    const withoutCenter = selectByRadius(hexState, {
      centerAtomIndex: 0,
      radiusAngstrom: 0.5,
      includeCenter: false,
    });
    expect(Array.from(withoutCenter)).toEqual(['a2']);

    // Triclinic cell cross-boundary neighbor check
    const triclinicLattice = latticeFromParameters(5.0, 5.2, 5.5, 78, 84, 112);
    const triclinicState = makeState(triclinicLattice, [
      ['Ti', [0.02, 0.02, 0.02]], // a1
      ['O', [0.98, 0.98, 0.98]], // a2 (close across corner PBC)
      ['Ca', [0.5, 0.5, 0.5]], // a3 (far)
    ]);
    const triclinicNeighbors = selectByRadius(triclinicState, {
      centerAtomIndex: 0,
      radiusAngstrom: 1.0,
      includeCenter: true,
    });
    expect(Array.from(triclinicNeighbors)).toEqual(['a1', 'a2']);
  });

  it('supports selectAllAtoms, invertSelection, and applySelectionMode (replace/add/remove)', () => {
    const state = makeState(CUBIC_10, [
      ['Cs', [0, 0, 0]], // a1
      ['Pb', [0.5, 0.5, 0.5]], // a2
      ['Br', [0.5, 0.5, 0]], // a3
      ['Br', [0, 0.5, 0.5]], // a4
    ]);

    expect(Array.from(selectAllAtoms(state))).toEqual(['a1', 'a2', 'a3', 'a4']);
    expect(Array.from(invertSelection(state, new Set(['a1', 'a3'])))).toEqual(['a2', 'a4']);

    const current = new Set(['a1', 'a2']);
    const matched = new Set(['a2', 'a3']);

    expect(Array.from(applySelectionMode(current, matched, 'replace'))).toEqual(['a2', 'a3']);
    expect(Array.from(applySelectionMode(current, matched, 'add'))).toEqual(['a1', 'a2', 'a3']);
    expect(Array.from(applySelectionMode(current, matched, 'remove'))).toEqual(['a1']);
  });

  it('prunes deleted atom IDs without index drift on surviving selected atoms', () => {
    const state = makeState(CUBIC_10, [
      ['Cs', [0, 0, 0]], // a1 (index 0)
      ['Pb', [0.5, 0.5, 0.5]], // a2 (index 1)
      ['Br', [0.5, 0.5, 0]], // a3 (index 2)
      ['Br', [0, 0.5, 0.5]], // a4 (index 3)
    ]);

    let editor = createEditorState(state);
    editor = setSelectedAtomIds(editor, ['a2', 'a4']);

    // Delete a1 (index 0) and a2 (index 1); a4 shifts from index 3 -> index 1
    editor = applyEdit(editor, 'Delete first two', (s) => deleteAtoms(s, [0, 1]));

    expect(Array.from(editor.selectedAtomIds)).toEqual(['a4']);
    const resolvedIndices = idsToIndices(editor.current, editor.selectedAtomIds);
    expect(resolvedIndices).toEqual([1]);
    expect(editor.current.atoms[resolvedIndices[0]!]!.id).toBe('a4');
  });

  it('resolveBoxSelectionApplyMode resolves complete Q2 modifier and multiSelectMode truth table', () => {
    // Normal inspect mode (Shift+Drag shortcut, triggeredByExplicitMode = false)
    expect(
      resolveBoxSelectionApplyMode({
        triggeredByExplicitMode: false,
        shiftKey: true,
        altKey: false,
        multiSelectMode: false,
      }),
    ).toBe('add');
    expect(
      resolveBoxSelectionApplyMode({
        triggeredByExplicitMode: false,
        shiftKey: true,
        altKey: true,
        multiSelectMode: false,
      }),
    ).toBe('remove');
    expect(
      resolveBoxSelectionApplyMode({
        triggeredByExplicitMode: false,
        shiftKey: true,
        altKey: true,
        multiSelectMode: true,
      }),
    ).toBe('remove');

    // Explicit boxSelectMode (triggeredByExplicitMode = true)
    expect(
      resolveBoxSelectionApplyMode({
        triggeredByExplicitMode: true,
        shiftKey: false,
        altKey: false,
        multiSelectMode: false,
      }),
    ).toBe('replace');
    expect(
      resolveBoxSelectionApplyMode({
        triggeredByExplicitMode: true,
        shiftKey: false,
        altKey: false,
        multiSelectMode: true,
      }),
    ).toBe('add');
    expect(
      resolveBoxSelectionApplyMode({
        triggeredByExplicitMode: true,
        shiftKey: true,
        altKey: false,
        multiSelectMode: false,
      }),
    ).toBe('add');
    expect(
      resolveBoxSelectionApplyMode({
        triggeredByExplicitMode: true,
        shiftKey: false,
        altKey: true,
        multiSelectMode: false,
      }),
    ).toBe('remove');
    expect(
      resolveBoxSelectionApplyMode({
        triggeredByExplicitMode: true,
        shiftKey: true,
        altKey: true,
        multiSelectMode: true,
      }),
    ).toBe('remove');
  });
});
