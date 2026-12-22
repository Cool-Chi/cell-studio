import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { TabGroupColorToken } from '../hooks/tabGroups';
import { getPrefersReducedMotion } from './reducedMotion';

export const DESKTOP_TAB_DRAG_THRESHOLD_PX = 6;
export const TOUCH_TAB_DRAG_ARM_MS = 250;
export const TOUCH_TAB_MENU_HOLD_MS = 750;
export const TOUCH_TAB_HOLD_TOLERANCE_PX = 8;
export const TAB_DRAG_EDGE_SCROLL_ZONE_PX = 40;
export const TAB_DRAG_EDGE_SCROLL_MAX_PX_PER_FRAME = 10;
export const TAB_DRAG_CLICK_SUPPRESS_MS = 380;

export type TouchHoldClassification =
  | 'pending'
  | 'cancel-scroll'
  | 'armed'
  | 'start-drag'
  | 'open-menu';

/**
 * Pure classification helper for Q1 dual-stage touch long-press:
 * - Movement > tolerance before 250ms cancels and yields to native horizontal scroll.
 * - Staying within tolerance at >= 250ms arms drag mode.
 * - Moving once armed (>= 250ms) initiates drag-to-reorder.
 * - Staying within tolerance until >= 750ms opens the tab grouping menu.
 */
export function classifyTouchHoldProgress(
  elapsedMs: number,
  movedPx: number,
): TouchHoldClassification {
  if (movedPx > TOUCH_TAB_HOLD_TOLERANCE_PX) {
    return elapsedMs < TOUCH_TAB_DRAG_ARM_MS ? 'cancel-scroll' : 'start-drag';
  }
  if (elapsedMs >= TOUCH_TAB_MENU_HOLD_MS) {
    return 'open-menu';
  }
  if (elapsedMs >= TOUCH_TAB_DRAG_ARM_MS) {
    return 'armed';
  }
  return 'pending';
}

export interface TabDragTabSlot {
  readonly kind: 'tab';
  readonly tabId: string;
  readonly tabIndex: number;
  readonly groupId?: string;
  readonly groupColorToken?: TabGroupColorToken;
  readonly left: number;
  readonly width: number;
}

export interface TabDragGroupHeaderSlot {
  readonly kind: 'group-header';
  readonly groupId: string;
  readonly groupColorToken: TabGroupColorToken;
  readonly collapsed: boolean;
  readonly firstTabIndex: number;
  readonly lastTabIndex: number;
  readonly left: number;
  readonly width: number;
}

export type TabDragSlot = TabDragTabSlot | TabDragGroupHeaderSlot;

export interface ResolvedTabDropTarget {
  readonly targetIndex: number;
  readonly targetGroupId: string | undefined;
  readonly indicatorX: number;
  readonly indicatorColorToken?: TabGroupColorToken;
}

/**
 * Pure geometric drop-target resolver for tab drag-to-reorder and drag into/out of groups.
 * Coordinates (`pointerContentX`, `slot.left`, `slot.width`) are in the tab strip's
 * scroll-content coordinate system.
 */
export function resolveTabDropTarget(
  pointerContentX: number,
  slots: readonly TabDragSlot[],
  draggedTabId: string,
): ResolvedTabDropTarget | null {
  if (slots.length === 0) return null;

  const draggedSlot = slots.find(
    (slot): slot is TabDragTabSlot => slot.kind === 'tab' && slot.tabId === draggedTabId,
  );
  const draggedOriginalIndex = draggedSlot?.tabIndex ?? -1;

  const toRemainingIndex = (originalIndex: number): number => {
    if (draggedOriginalIndex === -1) return originalIndex;
    return originalIndex > draggedOriginalIndex ? originalIndex - 1 : originalIndex;
  };

  // Build ordered list of slots excluding the dragged tab itself.
  const otherSlots = slots
    .filter((slot) => !(slot.kind === 'tab' && slot.tabId === draggedTabId))
    .sort((a, b) => a.left - b.left);

  if (otherSlots.length === 0) {
    return {
      targetIndex: 0,
      targetGroupId: draggedSlot?.groupId,
      indicatorX: draggedSlot?.left ?? 0,
      indicatorColorToken: draggedSlot?.groupColorToken,
    };
  }

  // Track last remaining tab index for each expanded group so we know when a tab
  // sits at the trailing boundary of its group (allowing drag-out to ungrouped).
  const lastRemainingTabIdByGroup = new Map<string, string>();
  for (const slot of otherSlots) {
    if (slot.kind === 'tab' && slot.groupId) {
      lastRemainingTabIdByGroup.set(slot.groupId, slot.tabId);
    }
  }

  // Find the slot currently containing or closest to pointerContentX.
  const first = otherSlots[0]!;
  if (pointerContentX <= first.left) {
    if (first.kind === 'group-header') {
      return {
        targetIndex: toRemainingIndex(first.firstTabIndex),
        targetGroupId: undefined,
        indicatorX: first.left,
      };
    }
    return {
      targetIndex: toRemainingIndex(first.tabIndex),
      targetGroupId: undefined,
      indicatorX: first.left,
    };
  }

  const last = otherSlots[otherSlots.length - 1]!;
  if (pointerContentX >= last.left + last.width) {
    if (last.kind === 'group-header') {
      return {
        targetIndex: toRemainingIndex(last.lastTabIndex) + 1,
        targetGroupId: undefined,
        indicatorX: last.left + last.width,
      };
    }
    return {
      targetIndex: toRemainingIndex(last.tabIndex) + 1,
      targetGroupId: undefined,
      indicatorX: last.left + last.width,
    };
  }

  // Pick the slot whose horizontal span contains pointerContentX, or the nearest gap.
  let matchedSlot: TabDragSlot = first;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const slot of otherSlots) {
    if (pointerContentX >= slot.left && pointerContentX <= slot.left + slot.width) {
      matchedSlot = slot;
      bestDist = 0;
      break;
    }
    const center = slot.left + slot.width / 2;
    const dist = Math.abs(pointerContentX - center);
    if (dist < bestDist) {
      bestDist = dist;
      matchedSlot = slot;
    }
  }

  if (matchedSlot.kind === 'group-header') {
    const rel = matchedSlot.width > 0 ? (pointerContentX - matchedSlot.left) / matchedSlot.width : 0.5;
    const remFirst = toRemainingIndex(matchedSlot.firstTabIndex);
    const remLast = toRemainingIndex(matchedSlot.lastTabIndex);
    const hasRemainingMembers =
      draggedSlot?.groupId !== matchedSlot.groupId ||
      otherSlots.some((s) => s.kind === 'tab' && s.groupId === matchedSlot.groupId) ||
      matchedSlot.collapsed;

    if (matchedSlot.collapsed) {
      if (rel < 0.28) {
        return {
          targetIndex: remFirst,
          targetGroupId: undefined,
          indicatorX: matchedSlot.left,
        };
      }
      if (rel > 0.72) {
        return {
          targetIndex: remLast + 1,
          targetGroupId: undefined,
          indicatorX: matchedSlot.left + matchedSlot.width,
        };
      }
      return {
        targetIndex: remLast + 1,
        targetGroupId: matchedSlot.groupId,
        indicatorX: matchedSlot.left + matchedSlot.width,
        indicatorColorToken: matchedSlot.groupColorToken,
      };
    }

    // Expanded group header: left half drops before group (ungrouped), right half enters start of group.
    if (rel < 0.5 || !hasRemainingMembers) {
      return {
        targetIndex: remFirst,
        targetGroupId: undefined,
        indicatorX: matchedSlot.left,
      };
    }
    return {
      targetIndex: remFirst,
      targetGroupId: matchedSlot.groupId,
      indicatorX: matchedSlot.left + matchedSlot.width,
      indicatorColorToken: matchedSlot.groupColorToken,
    };
  }

  // Matched a tab slot
  const remIndex = toRemainingIndex(matchedSlot.tabIndex);
  const rel = matchedSlot.width > 0 ? (pointerContentX - matchedSlot.left) / matchedSlot.width : 0.5;

  if (!matchedSlot.groupId) {
    if (rel < 0.5) {
      return {
        targetIndex: remIndex,
        targetGroupId: undefined,
        indicatorX: matchedSlot.left,
      };
    }
    return {
      targetIndex: remIndex + 1,
      targetGroupId: undefined,
      indicatorX: matchedSlot.left + matchedSlot.width,
    };
  }

  // Matched a tab inside an expanded group
  if (rel < 0.5) {
    return {
      targetIndex: remIndex,
      targetGroupId: matchedSlot.groupId,
      indicatorX: matchedSlot.left,
      indicatorColorToken: matchedSlot.groupColorToken,
    };
  }

  const isLastInGroup = lastRemainingTabIdByGroup.get(matchedSlot.groupId) === matchedSlot.tabId;
  if (isLastInGroup && rel > 0.82) {
    return {
      targetIndex: remIndex + 1,
      targetGroupId: undefined,
      indicatorX: matchedSlot.left + matchedSlot.width,
    };
  }

  return {
    targetIndex: remIndex + 1,
    targetGroupId: matchedSlot.groupId,
    indicatorX: matchedSlot.left + matchedSlot.width,
    indicatorColorToken: matchedSlot.groupColorToken,
  };
}

export interface TabDragAnchorRect {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

export interface TabDragDescriptor {
  readonly tabId: string;
  readonly tabIndex: number;
  readonly groupId?: string;
  readonly groupColorToken?: TabGroupColorToken;
}

export interface TabGroupHeaderDescriptor {
  readonly groupId: string;
  readonly groupColorToken: TabGroupColorToken;
  readonly collapsed: boolean;
  readonly firstTabIndex: number;
  readonly lastTabIndex: number;
}

export interface UseTabDragReorderOptions {
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly enabled: boolean;
  readonly tabs: readonly TabDragDescriptor[];
  readonly groupHeaders: readonly TabGroupHeaderDescriptor[];
  readonly onCommitReorder: (
    draggedTabId: string,
    targetIndex: number,
    targetGroupId?: string,
  ) => void;
  readonly onTouchLongPressMenu?: (tabId: string, anchorRect: TabDragAnchorRect) => void;
  readonly onSeedFlipOffset?: (tabId: string, visualDxPx: number) => void;
}

export interface UseTabDragReorderReturn {
  readonly indicatorRef: RefObject<HTMLDivElement | null>;
  readonly registerTabDragElement: (tabId: string, node: HTMLElement | null) => void;
  readonly registerGroupHeaderElement: (groupId: string, node: HTMLElement | null) => void;
  readonly handleTabPointerDown: (tabId: string, event: ReactPointerEvent<HTMLElement>) => void;
  readonly shouldSuppressClick: () => boolean;
}

interface ActiveDragSession {
  readonly tabId: string;
  readonly pointerId: number;
  readonly pointerType: string;
  readonly element: HTMLElement;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly startScrollLeft: number;
  readonly startedAt: number;
  phase: 'desktop-pending' | 'touch-pending' | 'touch-armed' | 'dragging';
  lastClientX: number;
  lastVisualDx: number;
  lastDropTarget: ResolvedTabDropTarget | null;
  slots: readonly TabDragSlot[];
  armTimerId: ReturnType<typeof globalThis.setTimeout> | null;
  menuTimerId: ReturnType<typeof globalThis.setTimeout> | null;
  edgeRafId: number | null;
}

function toGroupCssColor(token: TabGroupColorToken | undefined): string {
  if (!token) return 'var(--color-accent)';
  const num = token.replace('group-', '');
  return `var(--tab-group-${num})`;
}

/**
 * ADR-015 zero-rerender drag-to-reorder and Q1 dual-stage touch long-press hook.
 * Mutates only GPU-composited properties (`transform`, `opacity`) via DOM refs
 * during pointermove and requestAnimationFrame (strictly 0 React setState calls).
 */
export function useTabDragReorder({
  scrollRef,
  enabled,
  tabs,
  groupHeaders,
  onCommitReorder,
  onTouchLongPressMenu,
  onSeedFlipOffset,
}: UseTabDragReorderOptions): UseTabDragReorderReturn {
  const indicatorRef = useRef<HTMLDivElement | null>(null);
  const tabElMapRef = useRef<Map<string, HTMLElement>>(new Map());
  const groupHeaderElMapRef = useRef<Map<string, HTMLElement>>(new Map());
  const sessionRef = useRef<ActiveDragSession | null>(null);
  const suppressClickUntilRef = useRef<number>(0);

  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const groupHeadersRef = useRef(groupHeaders);
  groupHeadersRef.current = groupHeaders;
  const onCommitReorderRef = useRef(onCommitReorder);
  onCommitReorderRef.current = onCommitReorder;
  const onTouchLongPressMenuRef = useRef(onTouchLongPressMenu);
  onTouchLongPressMenuRef.current = onTouchLongPressMenu;
  const onSeedFlipOffsetRef = useRef(onSeedFlipOffset);
  onSeedFlipOffsetRef.current = onSeedFlipOffset;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const measureSlots = useCallback((): readonly TabDragSlot[] => {
    const scrollEl = scrollRef.current;
    if (!scrollEl) return [];
    const scrollRect = scrollEl.getBoundingClientRect();
    const scrollLeft = scrollEl.scrollLeft;

    const slots: TabDragSlot[] = [];

    for (const header of groupHeadersRef.current) {
      const el = groupHeaderElMapRef.current.get(header.groupId);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      slots.push({
        kind: 'group-header',
        groupId: header.groupId,
        groupColorToken: header.groupColorToken,
        collapsed: header.collapsed,
        firstTabIndex: header.firstTabIndex,
        lastTabIndex: header.lastTabIndex,
        left: rect.left - scrollRect.left + scrollLeft,
        width: rect.width,
      });
    }

    for (const tab of tabsRef.current) {
      const el = tabElMapRef.current.get(tab.tabId);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      slots.push({
        kind: 'tab',
        tabId: tab.tabId,
        tabIndex: tab.tabIndex,
        groupId: tab.groupId,
        groupColorToken: tab.groupColorToken,
        left: rect.left - scrollRect.left + scrollLeft,
        width: rect.width,
      });
    }

    return slots;
  }, [scrollRef]);

  const hideIndicator = useCallback(() => {
    const ind = indicatorRef.current;
    if (!ind) return;
    ind.style.opacity = '0';
  }, []);

  const updateIndicatorDom = useCallback((target: ResolvedTabDropTarget | null) => {
    const ind = indicatorRef.current;
    if (!ind) return;
    if (!target) {
      ind.style.opacity = '0';
      return;
    }
    ind.style.opacity = '1';
    ind.style.backgroundColor = toGroupCssColor(target.indicatorColorToken);
    ind.style.transform = `translate3d(${Math.max(0, target.indicatorX - 1).toFixed(1)}px, 0, 0)`;
  }, []);

  const clearTimersAndRaf = useCallback((session: ActiveDragSession) => {
    if (session.armTimerId !== null) {
      globalThis.clearTimeout(session.armTimerId);
      session.armTimerId = null;
    }
    if (session.menuTimerId !== null) {
      globalThis.clearTimeout(session.menuTimerId);
      session.menuTimerId = null;
    }
    if (session.edgeRafId !== null) {
      window.cancelAnimationFrame(session.edgeRafId);
      session.edgeRafId = null;
    }
  }, []);

  const cleanupSessionDom = useCallback(
    (session: ActiveDragSession) => {
      clearTimersAndRaf(session);
      session.element.removeAttribute('data-tab-dragging');
      session.element.removeAttribute('data-tab-armed');
      session.element.style.transform = '';
      hideIndicator();
    },
    [clearTimersAndRaf, hideIndicator],
  );

  const applyDragFrame = useCallback(
    (session: ActiveDragSession, clientX: number) => {
      const scrollEl = scrollRef.current;
      if (!scrollEl) return;

      const scrollDelta = scrollEl.scrollLeft - session.startScrollLeft;
      const visualDx = clientX - session.startClientX + scrollDelta;
      session.lastVisualDx = visualDx;
      session.element.style.transform = `translate3d(${visualDx.toFixed(1)}px, 0, 0)`;

      const scrollRect = scrollEl.getBoundingClientRect();
      const pointerContentX = clientX - scrollRect.left + scrollEl.scrollLeft;
      const resolved = resolveTabDropTarget(pointerContentX, session.slots, session.tabId);
      session.lastDropTarget = resolved;
      updateIndicatorDom(resolved);
    },
    [scrollRef, updateIndicatorDom],
  );

  const ensureEdgeAutoScrollLoop = useCallback(
    (session: ActiveDragSession) => {
      if (session.edgeRafId !== null) return;

      const step = () => {
        const active = sessionRef.current;
        if (!active || active !== session || active.phase !== 'dragging') {
          session.edgeRafId = null;
          return;
        }
        const scrollEl = scrollRef.current;
        if (!scrollEl) {
          session.edgeRafId = null;
          return;
        }
        const rect = scrollEl.getBoundingClientRect();
        const maxScroll = Math.max(0, scrollEl.scrollWidth - scrollEl.clientWidth);
        let delta = 0;

        if (maxScroll > 0) {
          const leftDist = active.lastClientX - rect.left;
          const rightDist = rect.right - active.lastClientX;
          if (leftDist < TAB_DRAG_EDGE_SCROLL_ZONE_PX) {
            const ratio = Math.max(0, Math.min(1, 1 - leftDist / TAB_DRAG_EDGE_SCROLL_ZONE_PX));
            delta = -ratio * TAB_DRAG_EDGE_SCROLL_MAX_PX_PER_FRAME;
          } else if (rightDist < TAB_DRAG_EDGE_SCROLL_ZONE_PX) {
            const ratio = Math.max(0, Math.min(1, 1 - rightDist / TAB_DRAG_EDGE_SCROLL_ZONE_PX));
            delta = ratio * TAB_DRAG_EDGE_SCROLL_MAX_PX_PER_FRAME;
          }
        }

        if (Math.abs(delta) >= 0.5) {
          const prevScroll = scrollEl.scrollLeft;
          const nextScroll = Math.max(0, Math.min(maxScroll, prevScroll + delta));
          if (Math.abs(nextScroll - prevScroll) >= 0.5) {
            scrollEl.scrollLeft = nextScroll;
            applyDragFrame(active, active.lastClientX);
          }
        }

        session.edgeRafId = window.requestAnimationFrame(step);
      };

      session.edgeRafId = window.requestAnimationFrame(step);
    },
    [applyDragFrame, scrollRef],
  );

  const enterDraggingPhase = useCallback(
    (session: ActiveDragSession, clientX: number) => {
      if (session.phase === 'dragging') return;
      clearTimersAndRaf(session);
      session.phase = 'dragging';
      session.slots = measureSlots();
      session.element.removeAttribute('data-tab-armed');
      session.element.setAttribute('data-tab-dragging', 'true');
      session.lastClientX = clientX;
      applyDragFrame(session, clientX);
      ensureEdgeAutoScrollLoop(session);
    },
    [applyDragFrame, clearTimersAndRaf, ensureEdgeAutoScrollLoop, measureSlots],
  );

  const teardownWindowListenersRef = useRef<(() => void) | null>(null);

  const cancelActiveSession = useCallback(() => {
    const active = sessionRef.current;
    if (!active) return;
    sessionRef.current = null;
    cleanupSessionDom(active);
    teardownWindowListenersRef.current?.();
    teardownWindowListenersRef.current = null;
  }, [cleanupSessionDom]);

  useEffect(() => {
    return () => {
      cancelActiveSession();
    };
  }, [cancelActiveSession]);

  const handleTabPointerDown = useCallback(
    (tabId: string, event: ReactPointerEvent<HTMLElement>) => {
      if (!enabledRef.current) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      const targetEl = event.target as HTMLElement | null;
      if (targetEl?.closest('[data-tab-no-drag="true"]')) return;

      const tabEl = tabElMapRef.current.get(tabId);
      const scrollEl = scrollRef.current;
      if (!tabEl || !scrollEl) return;

      cancelActiveSession();

      const isTouch = event.pointerType === 'touch';
      const session: ActiveDragSession = {
        tabId,
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        element: tabEl,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startScrollLeft: scrollEl.scrollLeft,
        startedAt: performance.now(),
        phase: isTouch ? 'touch-pending' : 'desktop-pending',
        lastClientX: event.clientX,
        lastVisualDx: 0,
        lastDropTarget: null,
        slots: [],
        armTimerId: null,
        menuTimerId: null,
        edgeRafId: null,
      };
      sessionRef.current = session;

      const onWindowPointerMove = (moveEvent: PointerEvent) => {
        const active = sessionRef.current;
        if (!active || active !== session || moveEvent.pointerId !== active.pointerId) return;

        const dx = moveEvent.clientX - active.startClientX;
        const dy = moveEvent.clientY - active.startClientY;
        const dist = Math.hypot(dx, dy);
        active.lastClientX = moveEvent.clientX;

        if (active.phase === 'desktop-pending') {
          if (Math.abs(dx) >= DESKTOP_TAB_DRAG_THRESHOLD_PX) {
            enterDraggingPhase(active, moveEvent.clientX);
          }
          return;
        }

        if (active.phase === 'touch-pending') {
          const verdict = classifyTouchHoldProgress(performance.now() - active.startedAt, dist);
          if (verdict === 'cancel-scroll') {
            cancelActiveSession();
          } else if (verdict === 'start-drag') {
            enterDraggingPhase(active, moveEvent.clientX);
          }
          return;
        }

        if (active.phase === 'touch-armed') {
          if (dist > TOUCH_TAB_HOLD_TOLERANCE_PX || Math.abs(dx) >= DESKTOP_TAB_DRAG_THRESHOLD_PX) {
            enterDraggingPhase(active, moveEvent.clientX);
          }
          return;
        }

        if (active.phase === 'dragging') {
          applyDragFrame(active, moveEvent.clientX);
        }
      };

      const onWindowTouchMove = (touchEvent: TouchEvent) => {
        const active = sessionRef.current;
        if (!active || active !== session) return;
        if (active.phase === 'touch-armed' || active.phase === 'dragging') {
          if (touchEvent.cancelable) {
            touchEvent.preventDefault();
          }
        }
      };

      const finishPointer = (endEvent: PointerEvent, cancelled: boolean) => {
        const active = sessionRef.current;
        if (!active || active !== session || endEvent.pointerId !== active.pointerId) return;

        const wasDragging = active.phase === 'dragging';
        const dropTarget = active.lastDropTarget;
        const visualDx = active.lastVisualDx;
        const draggedId = active.tabId;

        sessionRef.current = null;
        cleanupSessionDom(active);
        teardownWindowListenersRef.current?.();
        teardownWindowListenersRef.current = null;

        if (wasDragging) {
          suppressClickUntilRef.current = performance.now() + TAB_DRAG_CLICK_SUPPRESS_MS;
          if (!cancelled && dropTarget) {
            onSeedFlipOffsetRef.current?.(draggedId, visualDx);
            onCommitReorderRef.current(
              draggedId,
              dropTarget.targetIndex,
              dropTarget.targetGroupId,
            );
          }
        }
      };

      const onWindowPointerUp = (upEvent: PointerEvent) => finishPointer(upEvent, false);
      const onWindowPointerCancel = (cancelEvent: PointerEvent) => finishPointer(cancelEvent, true);

      window.addEventListener('pointermove', onWindowPointerMove, { passive: true });
      window.addEventListener('pointerup', onWindowPointerUp, { passive: true });
      window.addEventListener('pointercancel', onWindowPointerCancel, { passive: true });
      if (isTouch) {
        window.addEventListener('touchmove', onWindowTouchMove, { passive: false });
      }

      teardownWindowListenersRef.current = () => {
        window.removeEventListener('pointermove', onWindowPointerMove);
        window.removeEventListener('pointerup', onWindowPointerUp);
        window.removeEventListener('pointercancel', onWindowPointerCancel);
        if (isTouch) {
          window.removeEventListener('touchmove', onWindowTouchMove);
        }
      };

      if (isTouch) {
        session.armTimerId = globalThis.setTimeout(() => {
          const active = sessionRef.current;
          if (!active || active !== session || active.phase !== 'touch-pending') return;
          active.armTimerId = null;
          active.phase = 'touch-armed';
          active.element.setAttribute('data-tab-armed', 'true');
          if (!getPrefersReducedMotion()) {
            active.element.style.transform = 'scale(1.03)';
          }
        }, TOUCH_TAB_DRAG_ARM_MS);

        session.menuTimerId = globalThis.setTimeout(() => {
          const active = sessionRef.current;
          if (!active || active !== session || active.phase !== 'touch-armed') return;
          const rect = active.element.getBoundingClientRect();
          const targetTabId = active.tabId;
          suppressClickUntilRef.current = performance.now() + TAB_DRAG_CLICK_SUPPRESS_MS;
          cancelActiveSession();
          onTouchLongPressMenuRef.current?.(targetTabId, {
            left: rect.left,
            right: rect.right,
            top: rect.top,
            bottom: rect.bottom,
            width: rect.width,
            height: rect.height,
          });
        }, TOUCH_TAB_MENU_HOLD_MS);
      }
    },
    [
      applyDragFrame,
      cancelActiveSession,
      cleanupSessionDom,
      enterDraggingPhase,
      scrollRef,
    ],
  );

  const registerTabDragElement = useCallback((tabId: string, node: HTMLElement | null) => {
    if (node) {
      tabElMapRef.current.set(tabId, node);
    } else {
      tabElMapRef.current.delete(tabId);
    }
  }, []);

  const registerGroupHeaderElement = useCallback((groupId: string, node: HTMLElement | null) => {
    if (node) {
      groupHeaderElMapRef.current.set(groupId, node);
    } else {
      groupHeaderElMapRef.current.delete(groupId);
    }
  }, []);

  const shouldSuppressClick = useCallback(() => {
    return performance.now() < suppressClickUntilRef.current;
  }, []);

  return {
    indicatorRef,
    registerTabDragElement,
    registerGroupHeaderElement,
    handleTabPointerDown,
    shouldSuppressClick,
  };
}
