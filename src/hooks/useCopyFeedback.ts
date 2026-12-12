/**
 * Shared clipboard copy feedback hook for CellStudio UI panels and modals.
 *
 * Encapsulates `copyTextToClipboard` via `src/platform/` with automatic 1800ms
 * state reset, unmount safety (`mountedRef`), monotonic sequence guarding (`seqRef`)
 * against out-of-order async resolutions, and clean timer disposal on consecutive
 * triggers or unmount. Supports both single-button boolean state and multi-key state.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { copyTextToClipboard } from '../platform';

export const DEFAULT_COPY_FEEDBACK_RESET_MS = 1800;
const DEFAULT_COPY_KEY = 'default';

export interface UseCopyFeedbackReturn {
  /** `true` when any copy key is currently in its active feedback window. */
  readonly copied: boolean;
  /** Currently highlighted copy key, or `null` when idle. */
  readonly copiedKey: string | null;
  /** Convenience check for multi-button panels (`isCopied('markdown')`). */
  readonly isCopied: (key?: string) => boolean;
  /** Copy text to clipboard via `src/platform/` and trigger auto-reset feedback on success. */
  readonly copy: (text: string, key?: string) => Promise<boolean>;
  /** Immediately clear active feedback state, cancel pending timers, and invalidate in-flight copies. */
  readonly reset: () => void;
}

export function useCopyFeedback(
  resetDelayMs: number = DEFAULT_COPY_FEEDBACK_RESET_MS,
): UseCopyFeedbackReturn {
  const safeDelayMs =
    typeof resetDelayMs === 'number' && Number.isFinite(resetDelayMs) && resetDelayMs >= 0
      ? resetDelayMs
      : DEFAULT_COPY_FEEDBACK_RESET_MS;

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const mountedRef = useRef<boolean>(true);
  const seqRef = useRef<number>(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearPendingTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      seqRef.current += 1;
      clearPendingTimer();
    };
  }, [clearPendingTimer]);

  const reset = useCallback(() => {
    seqRef.current += 1;
    clearPendingTimer();
    if (mountedRef.current) {
      setCopiedKey(null);
    }
  }, [clearPendingTimer]);

  const copy = useCallback(
    async (text: string, key: string = DEFAULT_COPY_KEY): Promise<boolean> => {
      const seq = ++seqRef.current;
      const ok = await copyTextToClipboard(text);
      if (!mountedRef.current || seq !== seqRef.current) {
        return ok;
      }
      if (ok) {
        setCopiedKey(key);
        clearPendingTimer();
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          if (mountedRef.current && seq === seqRef.current) {
            setCopiedKey(null);
          }
        }, safeDelayMs);
      }
      return ok;
    },
    [clearPendingTimer, safeDelayMs],
  );

  const isCopied = useCallback(
    (key: string = DEFAULT_COPY_KEY): boolean => copiedKey === key,
    [copiedKey],
  );

  return useMemo(
    () => ({
      copied: copiedKey !== null,
      copiedKey,
      isCopied,
      copy,
      reset,
    }),
    [copiedKey, isCopied, copy, reset],
  );
}
