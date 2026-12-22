import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SCROLL_CANCEL_THRESHOLD_PX,
  SYNTHETIC_CLICK_SUPPRESS_MS,
  hasScrollOffsetExceeded,
  useTactilePress,
  type TactilePressBindings,
} from '../../src/motion';
import {
  installTestDomGlobals,
  renderHook,
  uninstallTestDomGlobals,
  type InstalledTestDom,
} from '../helpers/reactHookHarness';

interface MockButtonElement {
  readonly nodeType: number;
  parentElement: MockScrollContainer | null;
  parentNode: MockScrollContainer | null;
  readonly style: {
    transform: string;
    props: Map<string, string>;
    setProperty: (prop: string, value: string) => void;
    removeProperty: (prop: string) => void;
    getPropertyValue: (prop: string) => string;
  };
  setPointerCapture: ReturnType<typeof vi.fn>;
  releasePointerCapture: ReturnType<typeof vi.fn>;
  hasPointerCapture: ReturnType<typeof vi.fn>;
  getBoundingClientRect: () => DOMRect;
  click: ReturnType<typeof vi.fn>;
}

interface MockScrollContainer {
  readonly nodeType: number;
  parentElement: null;
  parentNode: null;
  scrollTop: number;
  scrollLeft: number;
}

function makeMockClickEvent(): ReactMouseEvent<HTMLButtonElement> & {
  readonly stopPropagationSpy: ReturnType<typeof vi.fn>;
} {
  let prevented = false;
  const stopPropagationSpy = vi.fn();
  return {
    get defaultPrevented() {
      return prevented;
    },
    preventDefault: () => {
      prevented = true;
    },
    stopPropagation: stopPropagationSpy,
    stopPropagationSpy,
  } as unknown as ReactMouseEvent<HTMLButtonElement> & {
    readonly stopPropagationSpy: ReturnType<typeof vi.fn>;
  };
}

function makePointerEvent(
  type: string,
  init: {
    pointerId?: number;
    pointerType?: 'touch' | 'mouse' | 'pen';
    clientX: number;
    clientY: number;
    button?: number;
    currentTarget?: HTMLButtonElement;
  },
): ReactPointerEvent<HTMLButtonElement> & { readonly type: string; readonly defaultPrevented: boolean; returnValue: unknown; preventDefault: () => void } {
  let prevented = false;
  return {
    type,
    pointerId: init.pointerId ?? 1,
    pointerType: init.pointerType ?? 'touch',
    clientX: init.clientX,
    clientY: init.clientY,
    button: init.button ?? 0,
    currentTarget: init.currentTarget as HTMLButtonElement,
    get defaultPrevented() {
      return prevented;
    },
    returnValue: undefined,
    preventDefault: () => {
      prevented = true;
    },
  } as unknown as ReactPointerEvent<HTMLButtonElement> & {
    readonly type: string;
    readonly defaultPrevented: boolean;
    returnValue: unknown;
    preventDefault: () => void;
  };
}

function createMockButton(
  getBindings: () => TactilePressBindings<HTMLButtonElement>,
  rect = { left: 10, top: 20, width: 100, height: 40 },
): {
  readonly button: MockButtonElement;
  readonly scrollParent: MockScrollContainer;
} {
  const scrollParent: MockScrollContainer = {
    nodeType: 1,
    parentElement: null,
    parentNode: null,
    scrollTop: 0,
    scrollLeft: 0,
  };
  const props = new Map<string, string>();
  let capturedId: number | null = null;

  const button: MockButtonElement = {
    nodeType: 1,
    parentElement: scrollParent,
    parentNode: scrollParent,
    style: {
      transform: '',
      props,
      setProperty(prop: string, value: string) {
        props.set(prop, value);
      },
      removeProperty(prop: string) {
        props.delete(prop);
      },
      getPropertyValue(prop: string) {
        return props.get(prop) ?? '';
      },
    },
    setPointerCapture: vi.fn((id: number) => {
      capturedId = id;
    }),
    releasePointerCapture: vi.fn((id: number) => {
      if (capturedId === id) capturedId = null;
    }),
    hasPointerCapture: vi.fn((id: number) => capturedId === id),
    getBoundingClientRect: () =>
      ({
        x: rect.left,
        y: rect.top,
        left: rect.left,
        top: rect.top,
        right: rect.left + rect.width,
        bottom: rect.top + rect.height,
        width: rect.width,
        height: rect.height,
        toJSON: () => ({}),
      }) as DOMRect,
    click: vi.fn(() => {
      getBindings().onClick(makeMockClickEvent());
    }),
  };

  return { button, scrollParent };
}

describe('hasScrollOffsetExceeded', () => {
  it('checks vertical and horizontal scroll displacement against threshold safely', () => {
    expect(hasScrollOffsetExceeded(0, 0, SCROLL_CANCEL_THRESHOLD_PX, 0)).toBe(false);
    expect(hasScrollOffsetExceeded(0, 0, SCROLL_CANCEL_THRESHOLD_PX + 0.5, 0)).toBe(true);
    expect(hasScrollOffsetExceeded(10, 20, 10, 20 - SCROLL_CANCEL_THRESHOLD_PX - 1)).toBe(true);
    expect(hasScrollOffsetExceeded(Number.NaN, 0, 10, 0)).toBe(false);
  });
});

describe('useTactilePress reversible mobile touch behavior & desktop parity', () => {
  let dom: InstalledTestDom;
  let rafQueue: Map<number, (time: number) => void>;
  let nextRafId: number;
  let nowMs: number;
  let reducedMotion: boolean;

  const flushRafFrames = (frames = 40, stepMs = 16.67) => {
    for (let i = 0; i < frames; i += 1) {
      if (rafQueue.size === 0) break;
      nowMs += stepMs;
      const batch = Array.from(rafQueue.entries());
      rafQueue.clear();
      for (const [, cb] of batch) {
        cb(nowMs);
      }
    }
  };

  beforeEach(() => {
    vi.useFakeTimers();
    dom = installTestDomGlobals();
    rafQueue = new Map();
    nextRafId = 1;
    nowMs = 1000;
    reducedMotion = false;

    dom.window.requestAnimationFrame = (cb: (time: number) => void) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    };
    dom.window.cancelAnimationFrame = (id: number) => {
      rafQueue.delete(id);
    };
    dom.window.matchMedia = (query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? reducedMotion : false,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    uninstallTestDomGlobals();
  });

  it('reverses press visually on touch slide-out, re-presses on slide-back, triggers once without native click, and deduplicates trailing native click', async () => {
    const onClick = vi.fn();
    const mounted = await renderHook(() => useTactilePress<HTMLButtonElement>({ onClick }));
    const { button } = createMockButton(() => mounted.result.current);
    mounted.result.current.ref(button as unknown as HTMLButtonElement);
    const initialRenders = mounted.getRenderCount();

    // 1. Touch pointerdown inside rect [10..110, 20..60]
    mounted.result.current.onPointerDown(
      makePointerEvent('pointerdown', {
        pointerId: 7,
        pointerType: 'touch',
        clientX: 50,
        clientY: 40,
        currentTarget: button as unknown as HTMLButtonElement,
      }),
    );

    // Must NOT call setPointerCapture on touch
    expect(button.setPointerCapture).not.toHaveBeenCalled();
    expect(dom.window.getListenerCount('pointermove')).toBe(1);
    expect(dom.window.getListenerCount('pointerup')).toBe(1);
    expect(dom.window.getListenerCount('pointercancel')).toBe(1);
    expect(dom.window.getListenerCount('scroll')).toBe(1);

    flushRafFrames(30);
    expect(button.style.transform).toContain('scale(');
    expect(button.style.getPropertyValue('--tactile-dim-alpha')).not.toBe('');

    // 2. Slide finger outside button without lifting -> spring returns to unpressed
    dom.window.dispatchEvent(
      makePointerEvent('pointermove', {
        pointerId: 7,
        pointerType: 'touch',
        clientX: 180,
        clientY: 40,
      }),
    );
    flushRafFrames(40);
    expect(button.style.transform).toBe('');
    expect(button.style.getPropertyValue('--tactile-dim-alpha')).toBe('');

    // 3. Slide finger back inside button without lifting -> re-enters pressed state
    dom.window.dispatchEvent(
      makePointerEvent('pointermove', {
        pointerId: 7,
        pointerType: 'touch',
        clientX: 60,
        clientY: 40,
      }),
    );
    flushRafFrames(30);
    expect(button.style.transform).toContain('scale(');
    expect(button.style.getPropertyValue('--tactile-dim-alpha')).not.toBe('');

    // Zero React re-renders during the entire RAF press/slide-out/re-enter lifecycle (ADR-015)
    expect(mounted.getRenderCount()).toBe(initialRenders);

    // 4. Lift finger inside button -> triggers onClick synchronously via el.click() once
    dom.window.dispatchEvent(
      makePointerEvent('pointerup', {
        pointerId: 7,
        pointerType: 'touch',
        clientX: 60,
        clientY: 40,
      }),
    );
    expect(button.click).toHaveBeenCalledTimes(1);
    expect(onClick).toHaveBeenCalledTimes(1);
    // All window listeners cleaned up immediately on pointerup
    expect(dom.window.getListenerCount('pointermove')).toBe(0);
    expect(dom.window.getListenerCount('pointerup')).toBe(0);
    expect(dom.window.getListenerCount('pointercancel')).toBe(0);
    expect(dom.window.getListenerCount('scroll')).toBe(0);

    // 5. Trailing browser native click within suppress window MUST be swallowed (no double fire)
    const trailingClick = makeMockClickEvent();
    mounted.result.current.onClick(trailingClick);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(trailingClick.defaultPrevented).toBe(true);
    expect(trailingClick.stopPropagationSpy).toHaveBeenCalledTimes(1);

    // 6. Fast second normal tap after slide-out-and-back clears suppression immediately
    mounted.result.current.onPointerDown(
      makePointerEvent('pointerdown', {
        pointerId: 8,
        pointerType: 'touch',
        clientX: 55,
        clientY: 40,
        currentTarget: button as unknown as HTMLButtonElement,
      }),
    );
    dom.window.dispatchEvent(
      makePointerEvent('pointerup', {
        pointerId: 8,
        pointerType: 'touch',
        clientX: 55,
        clientY: 40,
      }),
    );
    // Normal short tap relies on native click (no synthetic el.click())
    expect(button.click).toHaveBeenCalledTimes(1);
    const secondTapNativeClick = makeMockClickEvent();
    mounted.result.current.onClick(secondTapNativeClick);
    expect(onClick).toHaveBeenCalledTimes(2);
    expect(secondTapNativeClick.defaultPrevented).toBe(false);

    await mounted.unmount();
  });

  it('does not trigger onClick when touch slides out and releases outside button bounds', async () => {
    const onClick = vi.fn();
    const mounted = await renderHook(() => useTactilePress<HTMLButtonElement>({ onClick }));
    const { button } = createMockButton(() => mounted.result.current);
    mounted.result.current.ref(button as unknown as HTMLButtonElement);

    mounted.result.current.onPointerDown(
      makePointerEvent('pointerdown', {
        pointerId: 3,
        pointerType: 'touch',
        clientX: 40,
        clientY: 35,
        currentTarget: button as unknown as HTMLButtonElement,
      }),
    );
    dom.window.dispatchEvent(
      makePointerEvent('pointermove', {
        pointerId: 3,
        pointerType: 'touch',
        clientX: 220,
        clientY: 35,
      }),
    );
    dom.window.dispatchEvent(
      makePointerEvent('pointerup', {
        pointerId: 3,
        pointerType: 'touch',
        clientX: 220,
        clientY: 35,
      }),
    );

    expect(button.click).not.toHaveBeenCalled();
    expect(onClick).not.toHaveBeenCalled();

    const stragglerClick = makeMockClickEvent();
    mounted.result.current.onClick(stragglerClick);
    expect(onClick).not.toHaveBeenCalled();
    expect(stragglerClick.defaultPrevented).toBe(true);

    vi.advanceTimersByTime(SYNTHETIC_CLICK_SUPPRESS_MS + 10);
    await mounted.unmount();
  });

  it('irreversibly cancels touch press when a scrollable ancestor scrolls past threshold or pointercancel fires', async () => {
    const onClick = vi.fn();
    const mounted = await renderHook(() => useTactilePress<HTMLButtonElement>({ onClick }));
    const { button, scrollParent } = createMockButton(() => mounted.result.current);
    mounted.result.current.ref(button as unknown as HTMLButtonElement);

    // Case A: Real ancestor scroll (> 4px)
    mounted.result.current.onPointerDown(
      makePointerEvent('pointerdown', {
        pointerId: 11,
        pointerType: 'touch',
        clientX: 50,
        clientY: 40,
        currentTarget: button as unknown as HTMLButtonElement,
      }),
    );
    flushRafFrames(20);
    expect(button.style.transform).not.toBe('');

    scrollParent.scrollTop = SCROLL_CANCEL_THRESHOLD_PX + 6;
    dom.window.dispatchEvent({
      type: 'scroll',
      defaultPrevented: false,
      returnValue: undefined,
      preventDefault: () => {},
    });
    flushRafFrames(40);

    expect(button.style.transform).toBe('');
    expect(dom.window.getListenerCount('pointermove')).toBe(0);
    expect(dom.window.getListenerCount('scroll')).toBe(0);

    // Sliding back and releasing inside after real scroll must NOT trigger
    dom.window.dispatchEvent(
      makePointerEvent('pointerup', {
        pointerId: 11,
        pointerType: 'touch',
        clientX: 50,
        clientY: 40,
      }),
    );
    expect(onClick).not.toHaveBeenCalled();

    // Case B: pointercancel from OS/browser gesture takeover
    scrollParent.scrollTop = 0;
    mounted.result.current.onPointerDown(
      makePointerEvent('pointerdown', {
        pointerId: 12,
        pointerType: 'touch',
        clientX: 50,
        clientY: 40,
        currentTarget: button as unknown as HTMLButtonElement,
      }),
    );
    expect(dom.window.getListenerCount('pointercancel')).toBe(1);
    dom.window.dispatchEvent(
      makePointerEvent('pointercancel', {
        pointerId: 12,
        pointerType: 'touch',
        clientX: 50,
        clientY: 40,
      }),
    );
    flushRafFrames(40);
    expect(button.style.transform).toBe('');
    expect(dom.window.getListenerCount('pointercancel')).toBe(0);
    expect(onClick).not.toHaveBeenCalled();

    await mounted.unmount();
  });

  it('preserves desktop mouse pointer capture, continuous cancelRadius fade, and reduced-motion snapping', async () => {
    const onClick = vi.fn();
    const mounted = await renderHook(() => useTactilePress<HTMLButtonElement>({ onClick }));
    const { button } = createMockButton(() => mounted.result.current);
    mounted.result.current.ref(button as unknown as HTMLButtonElement);

    // Desktop mouse retains setPointerCapture and attaches zero touch window listeners
    mounted.result.current.onPointerDown(
      makePointerEvent('pointerdown', {
        pointerId: 1,
        pointerType: 'mouse',
        button: 0,
        clientX: 50,
        clientY: 40,
        currentTarget: button as unknown as HTMLButtonElement,
      }),
    );
    expect(button.setPointerCapture).toHaveBeenCalledWith(1);
    expect(dom.window.getListenerCount('pointermove')).toBe(0);

    // Move outside within cancelRadius -> partial press strength applied directly to style
    mounted.result.current.onPointerMove(
      makePointerEvent('pointermove', {
        pointerId: 1,
        pointerType: 'mouse',
        clientX: 125, // 15px past right edge (110)
        clientY: 40,
        currentTarget: button as unknown as HTMLButtonElement,
      }),
    );
    expect(button.style.transform).toContain('scale(');

    // Move back inside and release -> releases capture and allows native click
    mounted.result.current.onPointerMove(
      makePointerEvent('pointermove', {
        pointerId: 1,
        pointerType: 'mouse',
        clientX: 50,
        clientY: 40,
        currentTarget: button as unknown as HTMLButtonElement,
      }),
    );
    mounted.result.current.onPointerUp(
      makePointerEvent('pointerup', {
        pointerId: 1,
        pointerType: 'mouse',
        clientX: 50,
        clientY: 40,
        currentTarget: button as unknown as HTMLButtonElement,
      }),
    );
    expect(button.releasePointerCapture).toHaveBeenCalledWith(1);
    mounted.result.current.onClick(makeMockClickEvent());
    expect(onClick).toHaveBeenCalledTimes(1);

    // Reduced motion: snaps dim alpha immediately without transform and still triggers reversible touch
    reducedMotion = true;
    mounted.result.current.onPointerDown(
      makePointerEvent('pointerdown', {
        pointerId: 9,
        pointerType: 'touch',
        clientX: 50,
        clientY: 40,
        currentTarget: button as unknown as HTMLButtonElement,
      }),
    );
    expect(button.style.transform).toBe('');
    expect(button.style.getPropertyValue('--tactile-dim-alpha')).not.toBe('');

    dom.window.dispatchEvent(
      makePointerEvent('pointermove', {
        pointerId: 9,
        pointerType: 'touch',
        clientX: 200,
        clientY: 40,
      }),
    );
    expect(button.style.getPropertyValue('--tactile-dim-alpha')).toBe('');

    dom.window.dispatchEvent(
      makePointerEvent('pointermove', {
        pointerId: 9,
        pointerType: 'touch',
        clientX: 50,
        clientY: 40,
      }),
    );
    expect(button.style.getPropertyValue('--tactile-dim-alpha')).not.toBe('');

    dom.window.dispatchEvent(
      makePointerEvent('pointerup', {
        pointerId: 9,
        pointerType: 'touch',
        clientX: 50,
        clientY: 40,
      }),
    );
    expect(onClick).toHaveBeenCalledTimes(2);
    expect(button.style.getPropertyValue('--tactile-dim-alpha')).toBe('');

    // Unmount mid-touch must clean up all window listeners
    mounted.result.current.onPointerDown(
      makePointerEvent('pointerdown', {
        pointerId: 10,
        pointerType: 'touch',
        clientX: 50,
        clientY: 40,
        currentTarget: button as unknown as HTMLButtonElement,
      }),
    );
    expect(dom.window.getListenerCount('pointermove')).toBe(1);
    await mounted.unmount();
    expect(dom.window.getListenerCount('pointermove')).toBe(0);
    expect(dom.window.getListenerCount('pointerup')).toBe(0);
    expect(dom.window.getListenerCount('pointercancel')).toBe(0);
    expect(dom.window.getListenerCount('scroll')).toBe(0);
  });
});
