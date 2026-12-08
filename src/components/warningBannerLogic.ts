export const DEFAULT_INFO_AUTO_DISMISS_MS = 3500;
export const INFO_NOTICE_EXIT_DURATION_MS = 150;
export const MIN_RESUME_AUTO_DISMISS_MS = 150;

export const INFO_NOTICE_CODES: ReadonlySet<string> = new Set([
  'VELOCITY_BLOCK_STRIPPED',
  'XYZ_GENERATED_BBOX',
]);

export interface NoticeCodeLike {
  readonly code: string;
  readonly message: string;
}

export interface PartitionedStructureNotices<T extends NoticeCodeLike> {
  readonly infoOnlyWarnings: readonly T[];
  readonly persistentWarnings: readonly T[];
}

export function partitionStructureNotices<T extends NoticeCodeLike>(
  warnings: readonly T[],
): PartitionedStructureNotices<T> {
  if (warnings.length === 0) {
    return { infoOnlyWarnings: [], persistentWarnings: [] };
  }

  const infoOnlyWarnings: T[] = [];
  const persistentWarnings: T[] = [];

  for (const warning of warnings) {
    if (INFO_NOTICE_CODES.has(warning.code)) {
      infoOnlyWarnings.push(warning);
    } else {
      persistentWarnings.push(warning);
    }
  }

  return { infoOnlyWarnings, persistentWarnings };
}

export function buildNoticeSignature(notices: readonly NoticeCodeLike[]): string {
  if (notices.length === 0) return '';
  return notices.map((notice) => `${notice.code}:${notice.message}`).join('\n');
}

export interface NoticeTimerDeps {
  readonly setTimeout: (callback: () => void, ms: number) => ReturnType<typeof globalThis.setTimeout>;
  readonly clearTimeout: (id: ReturnType<typeof globalThis.setTimeout>) => void;
  readonly now: () => number;
}

export interface NoticeAutoDismissController {
  resetAndStart: (durationMs: number, onExpire: () => void) => void;
  clear: () => void;
  handlePointerEnter: (pointerType: string) => void;
  handlePointerLeave: (pointerType: string) => void;
  handlePointerCancel: () => void;
  setFocused: (focused: boolean) => void;
  setExpanded: (expanded: boolean) => void;
  isPaused: () => boolean;
  getRemainingMs: () => number;
}

const DEFAULT_TIMER_DEPS: NoticeTimerDeps = {
  setTimeout: (cb, ms) => globalThis.setTimeout(cb, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id),
  now: () => Date.now(),
};

export function createNoticeAutoDismissController(
  deps?: Partial<NoticeTimerDeps>,
): NoticeAutoDismissController {
  const timerDeps: NoticeTimerDeps = {
    ...DEFAULT_TIMER_DEPS,
    ...deps,
  };

  let timerId: ReturnType<typeof globalThis.setTimeout> | null = null;
  let timerStartedAt: number | null = null;
  let remainingMs = 0;
  let active = false;
  let hovered = false;
  let focused = false;
  let expanded = false;
  let expireCallback: (() => void) | null = null;

  const clearTimerOnly = () => {
    if (timerId !== null) {
      timerDeps.clearTimeout(timerId);
      timerId = null;
    }
    timerStartedAt = null;
  };

  const isPaused = () => hovered || focused || expanded;

  const schedule = (delayMs: number) => {
    clearTimerOnly();
    if (!active || !expireCallback || delayMs <= 0) return;
    timerStartedAt = timerDeps.now();
    timerId = timerDeps.setTimeout(() => {
      timerId = null;
      timerStartedAt = null;
      remainingMs = 0;
      active = false;
      const cb = expireCallback;
      expireCallback = null;
      cb?.();
    }, delayMs);
  };

  const pause = () => {
    if (timerStartedAt !== null) {
      const elapsed = Math.max(0, timerDeps.now() - timerStartedAt);
      remainingMs = Math.max(0, remainingMs - elapsed);
    }
    clearTimerOnly();
  };

  const resumeIfIdle = () => {
    if (!active || isPaused() || !expireCallback) return;
    if (timerId !== null) return;
    schedule(Math.max(MIN_RESUME_AUTO_DISMISS_MS, remainingMs));
  };

  return {
    resetAndStart: (durationMs: number, onExpire: () => void) => {
      clearTimerOnly();
      hovered = false;
      focused = false;
      expanded = false;
      remainingMs = Math.max(0, durationMs);
      expireCallback = onExpire;
      if (durationMs <= 0) {
        active = false;
        return;
      }
      active = true;
      schedule(durationMs);
    },
    clear: () => {
      clearTimerOnly();
      active = false;
      hovered = false;
      focused = false;
      expanded = false;
      remainingMs = 0;
      expireCallback = null;
    },
    handlePointerEnter: (pointerType: string) => {
      if (pointerType !== 'mouse') return;
      hovered = true;
      pause();
    },
    handlePointerLeave: (pointerType: string) => {
      if (pointerType !== 'mouse') return;
      hovered = false;
      resumeIfIdle();
    },
    handlePointerCancel: () => {
      if (!hovered) return;
      hovered = false;
      resumeIfIdle();
    },
    setFocused: (nextFocused: boolean) => {
      if (focused === nextFocused) return;
      focused = nextFocused;
      if (nextFocused) {
        pause();
      } else {
        resumeIfIdle();
      }
    },
    setExpanded: (nextExpanded: boolean) => {
      if (expanded === nextExpanded) return;
      expanded = nextExpanded;
      if (nextExpanded) {
        pause();
      } else {
        resumeIfIdle();
      }
    },
    isPaused,
    getRemainingMs: () => {
      if (timerStartedAt !== null) {
        const elapsed = Math.max(0, timerDeps.now() - timerStartedAt);
        return Math.max(0, remainingMs - elapsed);
      }
      return remainingMs;
    },
  };
}
