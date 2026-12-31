import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  useKeyboardShortcuts,
  type UseKeyboardShortcutsParams,
} from '../../src/hooks';
import {
  createTestEvent,
  installTestDomGlobals,
  renderHook,
  uninstallTestDomGlobals,
  type InstalledTestDom,
  type TestEventLike,
} from '../helpers/reactHookHarness';

interface KeyDispatchOptions {
  readonly key: string;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly shiftKey?: boolean;
  readonly altKey?: boolean;
  readonly isComposing?: boolean;
  readonly target?: EventTarget | null;
}

function dispatchKeyDown(dom: InstalledTestDom, opts: KeyDispatchOptions): TestEventLike {
  const base = createTestEvent('keydown');
  const event = Object.assign(base, {
    key: opts.key,
    ctrlKey: opts.ctrlKey ?? false,
    metaKey: opts.metaKey ?? false,
    shiftKey: opts.shiftKey ?? false,
    altKey: opts.altKey ?? false,
    isComposing: opts.isComposing ?? false,
    target: opts.target ?? null,
  });
  dom.window.dispatchEvent(event);
  return event;
}

function createShortcutSpies() {
  return {
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onDeleteSelected: vi.fn(),
    onDismissDisambiguation: vi.fn(),
    onClearPendingMeasurement: vi.fn(),
    onCycleMeasurementMode: vi.fn(),
    onToggleBoxSelectMode: vi.fn(),
    onExitBoxSelectMode: vi.fn(),
    onClearSelection: vi.fn(),
    onExitZenMode: vi.fn(),
    onToggleZenMode: vi.fn(),
    onOpenShortcuts: vi.fn(),
    onOpenSnapshot: vi.fn(),
  };
}

describe('useKeyboardShortcuts dual-view isolation and input guards', () => {
  let dom: InstalledTestDom;

  beforeEach(() => {
    dom = installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });

  it('blocks 3D editing shortcuts in electronic view while allowing Escape (exit Zen), f, and ?', async () => {
    const spies = createShortcutSpies();
    const initialProps: UseKeyboardShortcutsParams = {
      mainView: 'electronic',
      zenMode: true,
      anyModalOpen: false,
      interactionMode: 'inspect',
      selectedCount: 3,
      hasDisambiguation: true,
      ...spies,
    };

    const mounted = await renderHook(
      (props: UseKeyboardShortcutsParams) => useKeyboardShortcuts(props),
      { initialProps },
    );

    // 3D editing shortcuts MUST be strictly blocked in electronic view
    const ctrlZ = dispatchKeyDown(dom, { key: 'z', ctrlKey: true });
    const metaZ = dispatchKeyDown(dom, { key: 'z', metaKey: true });
    const ctrlY = dispatchKeyDown(dom, { key: 'y', ctrlKey: true });
    const ctrlShiftZ = dispatchKeyDown(dom, { key: 'z', ctrlKey: true, shiftKey: true });
    const del = dispatchKeyDown(dom, { key: 'Delete' });
    const backspace = dispatchKeyDown(dom, { key: 'Backspace' });
    const shiftS = dispatchKeyDown(dom, { key: 'S', shiftKey: true });
    const mKey = dispatchKeyDown(dom, { key: 'm' });
    const bKey = dispatchKeyDown(dom, { key: 'b' });

    expect(spies.onUndo).not.toHaveBeenCalled();
    expect(spies.onRedo).not.toHaveBeenCalled();
    expect(spies.onDeleteSelected).not.toHaveBeenCalled();
    expect(spies.onOpenSnapshot).not.toHaveBeenCalled();
    expect(spies.onCycleMeasurementMode).not.toHaveBeenCalled();
    expect(spies.onToggleBoxSelectMode).not.toHaveBeenCalled();
    expect(ctrlZ.defaultPrevented).toBe(false);
    expect(metaZ.defaultPrevented).toBe(false);
    expect(ctrlY.defaultPrevented).toBe(false);
    expect(ctrlShiftZ.defaultPrevented).toBe(false);
    expect(del.defaultPrevented).toBe(false);
    expect(backspace.defaultPrevented).toBe(false);
    expect(shiftS.defaultPrevented).toBe(false);
    expect(mKey.defaultPrevented).toBe(false);
    expect(bKey.defaultPrevented).toBe(false);

    // Cross-view safe shortcuts remain active in electronic view: Escape (exit Zen), f, ?
    const escZen = dispatchKeyDown(dom, { key: 'Escape' });
    expect(spies.onExitZenMode).toHaveBeenCalledTimes(1);
    expect(escZen.defaultPrevented).toBe(true);

    const fKey = dispatchKeyDown(dom, { key: 'f' });
    expect(spies.onToggleZenMode).toHaveBeenCalledTimes(1);
    expect(fKey.defaultPrevented).toBe(true);

    const helpKey = dispatchKeyDown(dom, { key: '?' });
    expect(spies.onOpenShortcuts).toHaveBeenCalledTimes(1);
    expect(helpKey.defaultPrevented).toBe(true);

    // Escape in electronic view with zenMode=false must NOT clear 3D disambiguation, pending picks, or selection
    await mounted.rerender({
      ...initialProps,
      zenMode: false,
      interactionMode: 'measure',
      hasPendingMeasurement: true,
    });
    const escNoZen = dispatchKeyDown(dom, { key: 'Escape' });
    expect(spies.onExitZenMode).toHaveBeenCalledTimes(1);
    expect(spies.onDismissDisambiguation).not.toHaveBeenCalled();
    expect(spies.onClearPendingMeasurement).not.toHaveBeenCalled();
    expect(spies.onClearSelection).not.toHaveBeenCalled();
    expect(escNoZen.defaultPrevented).toBe(false);

    await mounted.unmount();
    expect(dom.window.getListenerCount('keydown')).toBe(0);
  });

  it('dispatches 3D editing shortcuts in 3d view and respects selection and interactionMode guards', async () => {
    const spies = createShortcutSpies();
    const baseProps: UseKeyboardShortcutsParams = {
      mainView: '3d',
      zenMode: false,
      anyModalOpen: false,
      interactionMode: 'inspect',
      selectedCount: 2,
      hasDisambiguation: true,
      ...spies,
    };

    const mounted = await renderHook(
      (props: UseKeyboardShortcutsParams) => useKeyboardShortcuts(props),
      { initialProps: baseProps },
    );

    expect(dispatchKeyDown(dom, { key: 'z', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(spies.onUndo).toHaveBeenCalledTimes(1);

    expect(dispatchKeyDown(dom, { key: 'y', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(dispatchKeyDown(dom, { key: 'Z', ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(
      true,
    );
    expect(spies.onRedo).toHaveBeenCalledTimes(2);

    expect(dispatchKeyDown(dom, { key: 'Delete' }).defaultPrevented).toBe(true);
    expect(dispatchKeyDown(dom, { key: 'Backspace' }).defaultPrevented).toBe(true);
    expect(spies.onDeleteSelected).toHaveBeenCalledTimes(2);

    // 3D viewport snapshot shortcut: Shift+S only (rejects bare s or Ctrl/Meta/Alt combos)
    expect(dispatchKeyDown(dom, { key: 'S', shiftKey: true }).defaultPrevented).toBe(true);
    expect(dispatchKeyDown(dom, { key: 's', shiftKey: true }).defaultPrevented).toBe(true);
    expect(spies.onOpenSnapshot).toHaveBeenCalledTimes(2);

    expect(dispatchKeyDown(dom, { key: 's' }).defaultPrevented).toBe(false);
    expect(dispatchKeyDown(dom, { key: 'S', shiftKey: true, ctrlKey: true }).defaultPrevented).toBe(
      false,
    );
    expect(dispatchKeyDown(dom, { key: 'S', shiftKey: true, metaKey: true }).defaultPrevented).toBe(
      false,
    );
    expect(dispatchKeyDown(dom, { key: 'S', shiftKey: true, altKey: true }).defaultPrevented).toBe(
      false,
    );
    expect(spies.onOpenSnapshot).toHaveBeenCalledTimes(2);

    // Escape dismisses disambiguation before clearing selection
    dispatchKeyDown(dom, { key: 'Escape' });
    expect(spies.onDismissDisambiguation).toHaveBeenCalledTimes(1);
    expect(spies.onClearSelection).not.toHaveBeenCalled();

    await mounted.rerender({ ...baseProps, hasDisambiguation: false });
    dispatchKeyDown(dom, { key: 'Escape' });
    expect(spies.onClearSelection).toHaveBeenCalledTimes(1);

    // Delete/Backspace suppressed when no atoms are selected or when not in inspect mode
    await mounted.rerender({ ...baseProps, selectedCount: 0 });
    dispatchKeyDown(dom, { key: 'Delete' });
    expect(spies.onDeleteSelected).toHaveBeenCalledTimes(2);

    await mounted.rerender({ ...baseProps, interactionMode: 'measure', selectedCount: 2 });
    dispatchKeyDown(dom, { key: 'Backspace' });
    expect(spies.onDeleteSelected).toHaveBeenCalledTimes(2);

    // M cycles measurement mode only without modifiers in 3D view
    expect(dispatchKeyDown(dom, { key: 'm' }).defaultPrevented).toBe(true);
    expect(dispatchKeyDown(dom, { key: 'M' }).defaultPrevented).toBe(true);
    expect(spies.onCycleMeasurementMode).toHaveBeenCalledTimes(2);

    expect(dispatchKeyDown(dom, { key: 'm', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(dispatchKeyDown(dom, { key: 'm', metaKey: true }).defaultPrevented).toBe(false);
    expect(dispatchKeyDown(dom, { key: 'm', altKey: true }).defaultPrevented).toBe(false);
    expect(dispatchKeyDown(dom, { key: 'M', shiftKey: true }).defaultPrevented).toBe(false);
    expect(spies.onCycleMeasurementMode).toHaveBeenCalledTimes(2);

    // Escape in measure mode: disambiguation takes priority, then clears pending picks without clearing selection
    await mounted.rerender({
      ...baseProps,
      interactionMode: 'measure',
      hasDisambiguation: true,
      hasPendingMeasurement: true,
      selectedCount: 2,
    });
    dispatchKeyDown(dom, { key: 'Escape' });
    expect(spies.onDismissDisambiguation).toHaveBeenCalledTimes(2);
    expect(spies.onClearPendingMeasurement).not.toHaveBeenCalled();

    await mounted.rerender({
      ...baseProps,
      interactionMode: 'measure',
      hasDisambiguation: false,
      hasPendingMeasurement: true,
      selectedCount: 2,
    });
    expect(dispatchKeyDown(dom, { key: 'Escape' }).defaultPrevented).toBe(true);
    expect(spies.onClearPendingMeasurement).toHaveBeenCalledTimes(1);
    expect(spies.onClearSelection).toHaveBeenCalledTimes(1);

    // Escape in measure mode with no pending picks does nothing (does not clear selection)
    await mounted.rerender({
      ...baseProps,
      interactionMode: 'measure',
      hasDisambiguation: false,
      hasPendingMeasurement: false,
      selectedCount: 2,
    });
    expect(dispatchKeyDown(dom, { key: 'Escape' }).defaultPrevented).toBe(false);
    expect(spies.onClearPendingMeasurement).toHaveBeenCalledTimes(1);
    expect(spies.onClearSelection).toHaveBeenCalledTimes(1);

    // B toggles box-select mode only without modifiers in 3D view
    expect(dispatchKeyDown(dom, { key: 'b' }).defaultPrevented).toBe(true);
    expect(dispatchKeyDown(dom, { key: 'B' }).defaultPrevented).toBe(true);
    expect(spies.onToggleBoxSelectMode).toHaveBeenCalledTimes(2);

    expect(dispatchKeyDown(dom, { key: 'b', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(dispatchKeyDown(dom, { key: 'b', metaKey: true }).defaultPrevented).toBe(false);
    expect(dispatchKeyDown(dom, { key: 'b', altKey: true }).defaultPrevented).toBe(false);
    expect(dispatchKeyDown(dom, { key: 'B', shiftKey: true }).defaultPrevented).toBe(false);
    expect(spies.onToggleBoxSelectMode).toHaveBeenCalledTimes(2);

    // 2-step Escape priority in inspect mode: exits boxSelectMode first, then clears selection on second Escape
    await mounted.rerender({
      ...baseProps,
      interactionMode: 'inspect',
      boxSelectMode: true,
      hasDisambiguation: false,
      selectedCount: 3,
    });
    expect(dispatchKeyDown(dom, { key: 'Escape' }).defaultPrevented).toBe(true);
    expect(spies.onExitBoxSelectMode).toHaveBeenCalledTimes(1);
    expect(spies.onClearSelection).toHaveBeenCalledTimes(1); // unchanged from earlier

    await mounted.rerender({
      ...baseProps,
      interactionMode: 'inspect',
      boxSelectMode: false,
      hasDisambiguation: false,
      selectedCount: 3,
    });
    dispatchKeyDown(dom, { key: 'Escape' });
    expect(spies.onClearSelection).toHaveBeenCalledTimes(2);

    await mounted.unmount();
  });

  it('blocks all shortcuts when anyModalOpen is true, when typing in editable elements, or during IME composition', async () => {
    const spies = createShortcutSpies();
    const baseProps: UseKeyboardShortcutsParams = {
      mainView: '3d',
      zenMode: true,
      anyModalOpen: true,
      interactionMode: 'inspect',
      selectedCount: 2,
      hasDisambiguation: false,
      ...spies,
    };

    const mounted = await renderHook(
      (props: UseKeyboardShortcutsParams) => useKeyboardShortcuts(props),
      { initialProps: baseProps },
    );

    // 1. anyModalOpen === true blocks everything
    dispatchKeyDown(dom, { key: 'Escape' });
    dispatchKeyDown(dom, { key: 'f' });
    dispatchKeyDown(dom, { key: 'm' });
    dispatchKeyDown(dom, { key: 'z', ctrlKey: true });
    dispatchKeyDown(dom, { key: 'Delete' });
    dispatchKeyDown(dom, { key: 'S', shiftKey: true });
    expect(spies.onExitZenMode).not.toHaveBeenCalled();
    expect(spies.onToggleZenMode).not.toHaveBeenCalled();
    expect(spies.onCycleMeasurementMode).not.toHaveBeenCalled();
    expect(spies.onUndo).not.toHaveBeenCalled();
    expect(spies.onDeleteSelected).not.toHaveBeenCalled();
    expect(spies.onOpenSnapshot).not.toHaveBeenCalled();

    // 2. Editable targets (INPUT, TEXTAREA, SELECT, contentEditable) block everything
    await mounted.rerender({ ...baseProps, anyModalOpen: false });
    const inputEl = dom.document.createElement('input') as unknown as EventTarget;
    const textareaEl = dom.document.createElement('textarea') as unknown as EventTarget;
    const selectEl = dom.document.createElement('select') as unknown as EventTarget;
    const editableDiv = dom.document.createElement('div') as unknown as EventTarget & {
      isContentEditable?: boolean;
    };
    editableDiv.isContentEditable = true;

    for (const target of [inputEl, textareaEl, selectEl, editableDiv]) {
      dispatchKeyDown(dom, { key: 'Escape', target });
      dispatchKeyDown(dom, { key: 'f', target });
      dispatchKeyDown(dom, { key: 'm', target });
      dispatchKeyDown(dom, { key: 'z', ctrlKey: true, target });
      dispatchKeyDown(dom, { key: 'y', ctrlKey: true, target });
      dispatchKeyDown(dom, { key: 'Delete', target });
      dispatchKeyDown(dom, { key: 'Backspace', target });
      dispatchKeyDown(dom, { key: 'S', shiftKey: true, target });
    }
    expect(spies.onExitZenMode).not.toHaveBeenCalled();
    expect(spies.onToggleZenMode).not.toHaveBeenCalled();
    expect(spies.onCycleMeasurementMode).not.toHaveBeenCalled();
    expect(spies.onUndo).not.toHaveBeenCalled();
    expect(spies.onRedo).not.toHaveBeenCalled();
    expect(spies.onDeleteSelected).not.toHaveBeenCalled();
    expect(spies.onOpenSnapshot).not.toHaveBeenCalled();

    // 3. IME isComposing === true blocks everything
    dispatchKeyDown(dom, { key: 'Escape', isComposing: true });
    dispatchKeyDown(dom, { key: 'f', isComposing: true });
    dispatchKeyDown(dom, { key: 'm', isComposing: true });
    dispatchKeyDown(dom, { key: 'z', ctrlKey: true, isComposing: true });
    dispatchKeyDown(dom, { key: 'Delete', isComposing: true });
    dispatchKeyDown(dom, { key: 'S', shiftKey: true, isComposing: true });
    expect(spies.onExitZenMode).not.toHaveBeenCalled();
    expect(spies.onToggleZenMode).not.toHaveBeenCalled();
    expect(spies.onCycleMeasurementMode).not.toHaveBeenCalled();
    expect(spies.onUndo).not.toHaveBeenCalled();
    expect(spies.onDeleteSelected).not.toHaveBeenCalled();
    expect(spies.onOpenSnapshot).not.toHaveBeenCalled();

    await mounted.unmount();
  });
});
