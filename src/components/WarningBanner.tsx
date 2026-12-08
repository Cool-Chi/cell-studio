import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, ChevronDown, ChevronUp, Info, X } from 'lucide-react';
import type { ParseWarning } from '../core';
import { useI18n, type TranslateFn } from '../i18n';
import type { ImportFormat, IoWarning } from '../io';
import { useExitPresence } from '../motion';
import { Button } from './ui';

export type StructureNotice = ParseWarning | IoWarning;

export interface ParseErrorState {
  readonly message: string;
  readonly lineNumber?: number;
  readonly format?: ImportFormat;
}

export interface WarningBannerProps {
  readonly warnings: readonly StructureNotice[];
  readonly parseError: ParseErrorState | null;
  readonly onDismissError: () => void;
  readonly operationError?: string | null;
  readonly onDismissOperationError?: () => void;
  readonly infoNotice?: string | null;
  readonly infoNoticeKey?: number;
  readonly infoAutoDismissMs?: number;
  readonly onDismissInfoNotice?: () => void;
}

const DEFAULT_INFO_AUTO_DISMISS_MS = 3500;
const INFO_NOTICE_EXIT_DURATION_MS = 150;

const INFO_NOTICE_CODES = new Set<string>([
  'VELOCITY_BLOCK_STRIPPED',
  'XYZ_GENERATED_BBOX',
]);

function formatErrorHeading(parseError: ParseErrorState, t: TranslateFn): string {
  const prefix =
    parseError.format === 'cif'
      ? t('warning.formatCif')
      : parseError.format === 'xyz'
        ? t('warning.formatXyz')
        : parseError.format === 'project'
          ? t('warning.formatProject')
          : t('warning.formatPoscar');
  return parseError.lineNumber !== undefined
    ? t('warning.errorWithLine', { prefix, line: parseError.lineNumber })
    : t('warning.errorNoLine', { prefix });
}

export function WarningBanner({
  warnings,
  parseError,
  onDismissError,
  operationError = null,
  onDismissOperationError,
  infoNotice = null,
  infoNoticeKey = 0,
  infoAutoDismissMs = DEFAULT_INFO_AUTO_DISMISS_MS,
  onDismissInfoNotice,
}: WarningBannerProps) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [dismissedWarnings, setDismissedWarnings] = useState(false);

  const infoVisible = Boolean(infoNotice);
  const infoPresent = useExitPresence(infoVisible, INFO_NOTICE_EXIT_DURATION_MS);
  const [infoEntered, setInfoEntered] = useState<boolean>(infoVisible);
  const lastInfoNoticeRef = useRef<string | null>(infoNotice);
  if (infoNotice) {
    lastInfoNoticeRef.current = infoNotice;
  }
  const displayedInfoNotice = infoNotice ?? lastInfoNoticeRef.current;

  const timerIdRef = useRef<number | null>(null);
  const timerStartedAtRef = useRef<number | null>(null);
  const remainingMsRef = useRef<number>(infoAutoDismissMs);
  const hoveredRef = useRef<boolean>(false);
  const focusedRef = useRef<boolean>(false);
  const onDismissInfoRef = useRef(onDismissInfoNotice);
  onDismissInfoRef.current = onDismissInfoNotice;

  const clearAutoDismissTimer = useCallback(() => {
    if (timerIdRef.current !== null) {
      window.clearTimeout(timerIdRef.current);
      timerIdRef.current = null;
    }
    timerStartedAtRef.current = null;
  }, []);

  const scheduleAutoDismiss = useCallback(
    (delayMs: number) => {
      clearAutoDismissTimer();
      if (!onDismissInfoRef.current || delayMs <= 0) return;
      timerStartedAtRef.current = Date.now();
      timerIdRef.current = window.setTimeout(() => {
        timerIdRef.current = null;
        timerStartedAtRef.current = null;
        remainingMsRef.current = 0;
        onDismissInfoRef.current?.();
      }, delayMs);
    },
    [clearAutoDismissTimer],
  );

  const pauseAutoDismiss = useCallback(() => {
    if (timerStartedAtRef.current !== null) {
      const elapsed = Math.max(0, Date.now() - timerStartedAtRef.current);
      remainingMsRef.current = Math.max(0, remainingMsRef.current - elapsed);
    }
    clearAutoDismissTimer();
  }, [clearAutoDismissTimer]);

  const resumeAutoDismissIfIdle = useCallback(() => {
    if (!infoVisible || hoveredRef.current || focusedRef.current) return;
    if (infoAutoDismissMs <= 0 || !onDismissInfoRef.current) return;
    scheduleAutoDismiss(Math.max(150, remainingMsRef.current));
  }, [infoVisible, infoAutoDismissMs, scheduleAutoDismiss]);

  useEffect(() => {
    clearAutoDismissTimer();
    if (!infoNotice || !onDismissInfoNotice || infoAutoDismissMs <= 0) {
      remainingMsRef.current = infoAutoDismissMs;
      return;
    }

    remainingMsRef.current = infoAutoDismissMs;
    if (!hoveredRef.current && !focusedRef.current) {
      scheduleAutoDismiss(infoAutoDismissMs);
    }

    return () => {
      clearAutoDismissTimer();
    };
  }, [
    infoNotice,
    infoNoticeKey,
    infoAutoDismissMs,
    onDismissInfoNotice,
    scheduleAutoDismiss,
    clearAutoDismissTimer,
  ]);

  // Smooth compositor enter transition on mount/appear
  useEffect(() => {
    if (!infoVisible) {
      setInfoEntered(false);
      return;
    }
    let rafId = 0;
    rafId = window.requestAnimationFrame(() => {
      setInfoEntered(true);
    });
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [infoVisible, infoNoticeKey]);

  useEffect(() => {
    setDismissedWarnings(false);
    setExpanded(false);
  }, [warnings]);

  const showWarnings = warnings.length > 0 && !dismissedWarnings;
  if (!parseError && !operationError && !infoPresent && !showWarnings) return null;

  const isInfoOnly =
    warnings.length > 0 && warnings.every((w) => INFO_NOTICE_CODES.has(w.code));

  const codes = warnings.map((w) => w.code).join(', ');
  const infoSummary =
    warnings.length === 1 && warnings[0]!.code === 'VELOCITY_BLOCK_STRIPPED'
      ? t('warning.contcarVelocityStripped')
      : warnings.length === 1 && warnings[0]!.code === 'XYZ_GENERATED_BBOX'
        ? t('warning.xyzGeneratedBbox')
        : t('warning.loadedInfoNotices', { count: warnings.length, codes });

  return (
    <div className="pointer-events-auto flex flex-col gap-1.5 px-3 pt-2 md:px-4">
      {parseError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-lg border border-[var(--color-danger)]/45 bg-[var(--color-danger-subtle)] px-3 py-2 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] shadow-sm"
        >
          <div className="flex min-w-0 items-start gap-2">
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-danger)]"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <span className="font-semibold text-[var(--color-danger)]">
                {formatErrorHeading(parseError, t)}
              </span>
              <span>{parseError.message}</span>
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            onClick={onDismissError}
            aria-label={t('warning.dismissParseErrorAria')}
            className="-mr-1 -mt-0.5 h-7 w-7 text-[var(--color-text)]"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      )}

      {operationError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-lg border border-[var(--color-danger)]/45 bg-[var(--color-danger-subtle)] px-3 py-2 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] shadow-sm"
        >
          <div className="flex min-w-0 items-start gap-2">
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-danger)]"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <span className="font-semibold text-[var(--color-danger)]">
                {t('warning.operationError')}
              </span>
              <span>{operationError}</span>
            </div>
          </div>
          {onDismissOperationError && (
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={onDismissOperationError}
              aria-label={t('warning.dismissOperationErrorAria')}
              className="-mr-1 -mt-0.5 h-7 w-7 text-[var(--color-text)]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          )}
        </div>
      )}

      {infoPresent && displayedInfoNotice && (
        <div
          role="status"
          aria-live="polite"
          data-testid="info-notice-banner"
          onMouseEnter={() => {
            hoveredRef.current = true;
            pauseAutoDismiss();
          }}
          onMouseLeave={() => {
            hoveredRef.current = false;
            resumeAutoDismissIfIdle();
          }}
          onFocusCapture={() => {
            focusedRef.current = true;
            pauseAutoDismiss();
          }}
          onBlurCapture={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              focusedRef.current = false;
              resumeAutoDismissIfIdle();
            }
          }}
          className={`flex items-start justify-between gap-3 rounded-lg border border-[var(--color-accent)]/40 bg-[var(--color-accent-subtle)] px-3 py-2 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] shadow-sm transition-[opacity,transform] duration-150 [transition-timing-function:var(--ease-instrument)] motion-reduce:transition-none ${
            infoVisible && infoEntered
              ? 'translate-y-0 opacity-100'
              : 'pointer-events-none -translate-y-1 opacity-0'
          }`}
        >
          <div className="flex min-w-0 items-start gap-2">
            <Info
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-accent)]"
              aria-hidden="true"
            />
            <span className="min-w-0">{displayedInfoNotice}</span>
          </div>
          {onDismissInfoNotice && (
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={() => {
                hoveredRef.current = false;
                focusedRef.current = false;
                clearAutoDismissTimer();
                onDismissInfoNotice();
              }}
              aria-label={t('warning.dismissInfoNoticeAria')}
              className="-mr-1 -mt-0.5 h-7 w-7 text-[var(--color-text)]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          )}
        </div>
      )}

      {showWarnings && (
        <div
          role="status"
          className={`rounded-lg border text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] shadow-sm ${
            isInfoOnly
              ? 'border-[var(--color-accent)]/40 bg-[var(--color-accent-subtle)]'
              : 'border-[var(--color-warning)]/45 bg-[var(--color-warning-subtle)]'
          }`}
        >
          <div className="flex items-center justify-between gap-1 px-3 py-2">
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              aria-expanded={expanded}
              className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded text-left transition-[color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
            >
              <span className="flex min-w-0 items-center gap-2 font-medium">
                {isInfoOnly ? (
                  <Info
                    className="h-4 w-4 shrink-0 text-[var(--color-accent)]"
                    aria-hidden="true"
                  />
                ) : (
                  <AlertTriangle
                    className="h-4 w-4 shrink-0 text-[var(--color-warning)]"
                    aria-hidden="true"
                  />
                )}
                <span className="truncate">
                  {isInfoOnly
                    ? infoSummary
                    : warnings.length === 1
                      ? t('warning.loadedSingleNotice', { code: warnings[0]!.code })
                      : t('warning.loadedMultiNotices', { count: warnings.length, codes })}
                </span>
              </span>
              {expanded ? (
                <ChevronUp className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
            </button>
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={() => setDismissedWarnings(true)}
              aria-label={t('warning.dismissParserNoticesAria')}
              className="-mr-1 h-7 w-7 text-[var(--color-text)]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>

          {expanded && (
            <ul
              className={`space-y-1 border-t px-3 py-2 ${
                isInfoOnly
                  ? 'border-[var(--color-accent)]/25'
                  : 'border-[var(--color-warning)]/25'
              }`}
            >
              {warnings.map((warning, idx) => (
                <li key={`${warning.code}-${idx}`} className="flex flex-wrap gap-x-2">
                  <span
                    className={`font-semibold ${
                      isInfoOnly
                        ? 'text-[var(--color-accent)]'
                        : 'text-[var(--color-warning)]'
                    }`}
                  >
                    {warning.code}
                  </span>
                  <span>{warning.message}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
