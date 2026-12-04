import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { getPrefersReducedMotion } from './reducedMotion';
import {
  IME_EDGE_SWIPE_GUARD_PX,
  isWithinEdgeSwipeGuard,
  useImeAnchor,
} from './useImeAnchor';

export const MODAL_SCRIM_ENTER_MS = 180;
export const MODAL_INPUT_SCRIM_ENTER_MS = 200;
export const MODAL_PANEL_ENTER_MS = 220;
export const MODAL_INPUT_PANEL_ENTER_MS = 250;
export const MODAL_EXIT_DURATION_MS = 150;
export const POPOVER_ENTER_DURATION_MS = 220;
export const POPOVER_EXIT_DURATION_MS = 150;

const MODAL_ENTER_EASING = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

function isTextEditableElement(element: Element | null): element is HTMLElement {
  if (!(element instanceof HTMLElement)) return false;
  if (element.isContentEditable) return true;
  if (element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) {
    return true;
  }
  if (element instanceof HTMLInputElement) {
    return !NON_TEXT_INPUT_TYPES.has(element.type.toLowerCase());
  }
  return false;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const nodes = container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
  const result: HTMLElement[] = [];
  for (let i = 0; i < nodes.length; i += 1) {
    const el = nodes[i]!;
    if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') {
      continue;
    }
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') {
      continue;
    }
    result.push(el);
  }
  return result;
}

function cancelAnimationSafe(anim: Animation | null): void {
  if (!anim) return;
  try {
    anim.cancel();
  } catch {
    // Ignore already finished/cancelled animations
  }
}

/**
 * Keeps a conditionally rendered component mounted while its exit animation plays,
 * then unmounts cleanly so transient internal state resets on the next open.
 */
export function useExitPresence(
  open: boolean,
  exitDurationMs = MODAL_EXIT_DURATION_MS,
): boolean {
  const [isRendered, setIsRendered] = useState<boolean>(open);

  if (open && !isRendered) {
    setIsRendered(true);
  }

  useEffect(() => {
    if (open) {
      setIsRendered(true);
      return;
    }
    if (!isRendered) return;

    if (getPrefersReducedMotion() || exitDurationMs <= 0) {
      setIsRendered(false);
      return;
    }

    const timer = window.setTimeout(() => {
      setIsRendered(false);
    }, exitDurationMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [open, isRendered, exitDurationMs]);

  return isRendered;
}

export interface UseModalMotionOptions {
  readonly open: boolean;
  readonly isTextInput?: boolean;
  readonly closeOnBackdrop?: boolean;
  readonly closeOnEscape?: boolean;
  readonly onClose: () => void;
}

export interface UseModalMotionReturn {
  readonly isRendered: boolean;
  readonly scrimRef: RefObject<HTMLDivElement | null>;
  readonly imeWrapperRef: RefObject<HTMLDivElement | null>;
  readonly panelRef: RefObject<HTMLElement | null>;
  readonly setPanelElement: (node: HTMLElement | null) => void;
  readonly handleBackdropPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  readonly handleBackdropClick: (event: ReactMouseEvent<HTMLDivElement>) => void;
}

/**
 * Scoped modal GPU enter/exit motion, mobile IME first-frame anchor & dismiss guard,
 * edge-swipe protection (< 28px), and full Tab/Shift+Tab focus trap with focus restoration.
 */
export function useModalMotion({
  open,
  isTextInput = false,
  closeOnBackdrop = true,
  closeOnEscape = true,
  onClose,
}: UseModalMotionOptions): UseModalMotionReturn {
  const [isRendered, setIsRendered] = useState<boolean>(open);
  if (open && !isRendered) {
    setIsRendered(true);
  }

  const scrimRef = useRef<HTMLDivElement | null>(null);
  const imeWrapperRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const backdropDownValidRef = useRef<boolean>(false);
  const scrimAnimRef = useRef<Animation | null>(null);
  const panelAnimRef = useRef<Animation | null>(null);
  const exitTimerRef = useRef<number | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const { isTouchMobile, isImeOpenOrGuarded } = useImeAnchor(
    isRendered && open && isTextInput,
    imeWrapperRef,
  );

  const setPanelElement = useCallback((node: HTMLElement | null) => {
    panelRef.current = node;
  }, []);

  const attemptDismiss = useCallback(() => {
    if (!open) return;

    // Q3: Only mobile touch devices prioritize dismissing soft keyboard / input focus first
    if (isTouchMobile) {
      const activeEl = document.activeElement;
      const hasFocusedTextInput =
        panelRef.current !== null &&
        panelRef.current.contains(activeEl) &&
        isTextEditableElement(activeEl);

      if (hasFocusedTextInput || isImeOpenOrGuarded()) {
        if (activeEl instanceof HTMLElement) {
          activeEl.blur();
        }
        return;
      }
    }

    onCloseRef.current();
  }, [open, isTouchMobile, isImeOpenOrGuarded]);

  const handleBackdropPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!open || !closeOnBackdrop || event.target !== event.currentTarget) {
        backdropDownValidRef.current = false;
        return;
      }

      if (
        typeof window !== 'undefined' &&
        isWithinEdgeSwipeGuard(
          event.clientX,
          window.innerWidth,
          IME_EDGE_SWIPE_GUARD_PX,
        )
      ) {
        backdropDownValidRef.current = false;
        return;
      }

      backdropDownValidRef.current = true;
    },
    [open, closeOnBackdrop],
  );

  const handleBackdropClick = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (!open || !closeOnBackdrop || event.target !== event.currentTarget) {
        return;
      }

      const wasValidDown = backdropDownValidRef.current;
      backdropDownValidRef.current = false;

      if (!wasValidDown && event.detail !== 0) {
        return;
      }

      if (
        event.detail !== 0 &&
        typeof window !== 'undefined' &&
        isWithinEdgeSwipeGuard(
          event.clientX,
          window.innerWidth,
          IME_EDGE_SWIPE_GUARD_PX,
        )
      ) {
        return;
      }

      attemptDismiss();
    },
    [open, closeOnBackdrop, attemptDismiss],
  );

  // Focus trap, initial focus, focus restoration, and Escape handling while open
  useEffect(() => {
    if (!open) return;

    previouslyFocusedRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) {
      panel.focus({ preventScroll: true });
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && closeOnEscape) {
        event.preventDefault();
        event.stopPropagation();
        attemptDismiss();
        return;
      }

      if (event.key !== 'Tab') return;
      const container = panelRef.current;
      if (!container) return;

      const focusables = getFocusableElements(container);
      if (focusables.length === 0) {
        event.preventDefault();
        container.focus({ preventScroll: true });
        return;
      }

      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const active = document.activeElement;

      if (event.shiftKey) {
        if (active === first || active === container || !container.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !container.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      const prev = previouslyFocusedRef.current;
      previouslyFocusedRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus({ preventScroll: true });
      }
    };
  }, [open, closeOnEscape, attemptDismiss]);

  // Pure GPU enter / exit animations (opacity + transform only)
  useLayoutEffect(() => {
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }

    cancelAnimationSafe(scrimAnimRef.current);
    cancelAnimationSafe(panelAnimRef.current);
    scrimAnimRef.current = null;
    panelAnimRef.current = null;

    if (!isRendered) return;

    const scrimEl = scrimRef.current;
    const panelEl = panelRef.current;

    if (getPrefersReducedMotion()) {
      if (open) {
        if (scrimEl) scrimEl.style.opacity = '1';
        if (panelEl) {
          panelEl.style.opacity = '1';
          panelEl.style.transform = '';
        }
      } else {
        setIsRendered(false);
      }
      return;
    }

    const hiddenTransform = isTextInput
      ? 'translate3d(0, 20px, 0) scale(0.92)'
      : 'translate3d(0, 8px, 0) scale(0.98)';
    const visibleTransform = 'translate3d(0, 0, 0) scale(1)';

    if (open) {
      const scrimDuration = isTextInput
        ? MODAL_INPUT_SCRIM_ENTER_MS
        : MODAL_SCRIM_ENTER_MS;
      const panelDuration = isTextInput
        ? MODAL_INPUT_PANEL_ENTER_MS
        : MODAL_PANEL_ENTER_MS;

      if (scrimEl && typeof scrimEl.animate === 'function') {
        scrimAnimRef.current = scrimEl.animate(
          [{ opacity: 0 }, { opacity: 1 }],
          { duration: scrimDuration, easing: 'linear', fill: 'both' },
        );
      } else if (scrimEl) {
        scrimEl.style.opacity = '1';
      }

      if (panelEl && typeof panelEl.animate === 'function') {
        panelAnimRef.current = panelEl.animate(
          [
            { opacity: 0, transform: hiddenTransform },
            { opacity: 1, transform: visibleTransform },
          ],
          {
            duration: panelDuration,
            easing: MODAL_ENTER_EASING,
            fill: 'both',
          },
        );
      } else if (panelEl) {
        panelEl.style.opacity = '1';
        panelEl.style.transform = visibleTransform;
      }
      return;
    }

    // Unified 150ms reverse exit
    if (scrimEl && typeof scrimEl.animate === 'function') {
      scrimAnimRef.current = scrimEl.animate(
        [{ opacity: 1 }, { opacity: 0 }],
        { duration: MODAL_EXIT_DURATION_MS, easing: 'linear', fill: 'forwards' },
      );
    }

    if (panelEl && typeof panelEl.animate === 'function') {
      panelAnimRef.current = panelEl.animate(
        [
          { opacity: 1, transform: visibleTransform },
          { opacity: 0, transform: hiddenTransform },
        ],
        {
          duration: MODAL_EXIT_DURATION_MS,
          easing: MODAL_ENTER_EASING,
          fill: 'forwards',
        },
      );
    }

    exitTimerRef.current = window.setTimeout(() => {
      exitTimerRef.current = null;
      setIsRendered(false);
    }, MODAL_EXIT_DURATION_MS);

    return () => {
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
    };
  }, [open, isRendered, isTextInput]);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
      }
      cancelAnimationSafe(scrimAnimRef.current);
      cancelAnimationSafe(panelAnimRef.current);
    };
  }, []);

  return {
    isRendered,
    scrimRef,
    imeWrapperRef,
    panelRef,
    setPanelElement,
    handleBackdropPointerDown,
    handleBackdropClick,
  };
}

export interface UsePopoverMotionReturn<T extends HTMLElement = HTMLDivElement> {
  readonly isRendered: boolean;
  readonly popoverRef: RefObject<T | null>;
}

/**
 * Asymmetric GPU composite transition for floating popovers (220ms enter / 150ms exit).
 */
export function usePopoverMotion<T extends HTMLElement = HTMLDivElement>(
  open: boolean,
): UsePopoverMotionReturn<T> {
  const [isRendered, setIsRendered] = useState<boolean>(open);
  if (open && !isRendered) {
    setIsRendered(true);
  }

  const popoverRef = useRef<T | null>(null);
  const animRef = useRef<Animation | null>(null);
  const exitTimerRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
    cancelAnimationSafe(animRef.current);
    animRef.current = null;

    if (!isRendered) return;

    const el = popoverRef.current;

    if (getPrefersReducedMotion()) {
      if (open) {
        if (el) {
          el.style.opacity = '1';
          el.style.transform = '';
        }
      } else {
        setIsRendered(false);
      }
      return;
    }

    const hiddenTransform = 'translate3d(0, 8px, 0) scale(0.98)';
    const visibleTransform = 'translate3d(0, 0, 0) scale(1)';

    if (open) {
      if (el) {
        el.style.visibility = '';
      }
      if (el && typeof el.animate === 'function') {
        animRef.current = el.animate(
          [
            { opacity: 0, transform: hiddenTransform },
            { opacity: 1, transform: visibleTransform },
          ],
          {
            duration: POPOVER_ENTER_DURATION_MS,
            easing: MODAL_ENTER_EASING,
            fill: 'both',
          },
        );
      } else if (el) {
        el.style.opacity = '1';
        el.style.transform = visibleTransform;
      }
      return;
    }

    if (el && typeof el.animate === 'function') {
      animRef.current = el.animate(
        [
          { opacity: 1, transform: visibleTransform },
          { opacity: 0, transform: hiddenTransform },
        ],
        {
          duration: POPOVER_EXIT_DURATION_MS,
          easing: MODAL_ENTER_EASING,
          fill: 'forwards',
        },
      );
    }

    exitTimerRef.current = window.setTimeout(() => {
      exitTimerRef.current = null;
      setIsRendered(false);
    }, POPOVER_EXIT_DURATION_MS);

    return () => {
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
    };
  }, [open, isRendered]);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
      }
      cancelAnimationSafe(animRef.current);
    };
  }, []);

  return {
    isRendered,
    popoverRef,
  };
}
