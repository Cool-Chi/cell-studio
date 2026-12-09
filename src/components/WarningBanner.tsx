import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, ChevronDown, ChevronUp, Info, X } from 'lucide-react';
import type { ParseWarning } from '../core';
import { useI18n, type TranslateFn } from '../i18n';
import type { ImportFormat, IoWarning } from '../io';
import { useExitPresence } from '../motion';
import { Button } from './ui';
import {
  DEFAULT_INFO_AUTO_DISMISS_MS,
  INFO_NOTICE_EXIT_DURATION_MS,
  buildNoticeSignature,
  createNoticeAutoDismissController,
  partitionStructureNotices,
  shouldTriggerInfoWarningsBanner,
  type NoticeAutoDismissController,
} from './warningBannerLogic';

export type StructureNotice = ParseWarning | IoWarning;

export interface ParseErrorState {
  readonly message: string;
  readonly lineNumber?: number;
  readonly format?: ImportFormat;
}

export interface WarningBannerProps {
  readonly warnings: readonly StructureNotice[];
  readonly warningsKey?: number;
  readonly infoWarningsKey?: number;
  readonly suppressInfoWarnings?: boolean;
  readonly onDismissInfoWarnings?: () => void;
  readonly parseError: ParseErrorState | null;
  readonly onDismissError: () => void;
  readonly operationError?: string | null;
  readonly onDismissOperationError?: () => void;
  readonly infoNotice?: string | null;
  readonly infoNoticeKey?: number;
  readonly infoAutoDismissMs?: number;
  readonly onDismissInfoNotice?: () => void;
}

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

function formatInfoWarningsSummary(
  notices: readonly StructureNotice[],
  t: TranslateFn,
): string {
  const codes = notices.map((w) => w.code).join(', ');
  if (notices.length === 1 && notices[0]!.code === 'VELOCITY_BLOCK_STRIPPED') {
    return t('warning.contcarVelocityStripped');
  }
  if (notices.length === 1 && notices[0]!.code === 'XYZ_GENERATED_BBOX') {
    return t('warning.xyzGeneratedBbox');
  }
  return t('warning.loadedInfoNotices', { count: notices.length, codes });
}

export function WarningBanner({
  warnings,
  warningsKey = 0,
  infoWarningsKey,
  suppressInfoWarnings = false,
  onDismissInfoWarnings,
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

  const { infoOnlyWarnings, persistentWarnings } = useMemo(
    () => partitionStructureNotices(warnings),
    [warnings],
  );
  const infoWarningsSignature = useMemo(
    () => buildNoticeSignature(infoOnlyWarnings),
    [infoOnlyWarnings],
  );
  const persistentWarningsSignature = useMemo(
    () => buildNoticeSignature(persistentWarnings),
    [persistentWarnings],
  );

  // --- Channel 1: Transient system infoNotice (3.5s auto-dismiss + 150ms fade-out) ---
  const infoVisible = Boolean(infoNotice);
  const infoPresent = useExitPresence(infoVisible, INFO_NOTICE_EXIT_DURATION_MS);
  const [infoEntered, setInfoEntered] = useState<boolean>(infoVisible);
  const lastInfoNoticeRef = useRef<string | null>(infoNotice);
  if (infoNotice) {
    lastInfoNoticeRef.current = infoNotice;
  }
  const displayedInfoNotice = infoNotice ?? lastInfoNoticeRef.current;

  const onDismissInfoRef = useRef(onDismissInfoNotice);
  onDismissInfoRef.current = onDismissInfoNotice;

  const infoControllerRef = useRef<NoticeAutoDismissController | null>(null);
  if (infoControllerRef.current === null) {
    infoControllerRef.current = createNoticeAutoDismissController();
  }

  useEffect(() => {
    const controller = infoControllerRef.current;
    if (!controller) return;
    if (!infoNotice || infoAutoDismissMs <= 0) {
      controller.clear();
      return;
    }

    controller.resetAndStart(infoAutoDismissMs, () => {
      onDismissInfoRef.current?.();
    });

    return () => {
      controller.clear();
    };
  }, [infoNotice, infoNoticeKey, infoAutoDismissMs]);

  useEffect(() => {
    if (!infoVisible) {
      setInfoEntered(false);
      return;
    }
    const rafId = window.requestAnimationFrame(() => {
      setInfoEntered(true);
    });
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [infoVisible, infoNoticeKey]);

  // --- Channel 2: Info-only parser notices (CONTCAR velocity stripped, XYZ bbox; 3.5s auto-dismiss + 150ms fade-out) ---
  const resolvedInfoWarningsKey = infoWarningsKey ?? warningsKey;
  const onDismissInfoWarningsRef = useRef(onDismissInfoWarnings);
  onDismissInfoWarningsRef.current = onDismissInfoWarnings;

  const [infoWarningsDismissed, setInfoWarningsDismissed] = useState<boolean>(false);
  const [infoWarningsExpanded, setInfoWarningsExpanded] = useState<boolean>(false);
  const lastInfoWarningsRef = useRef<readonly StructureNotice[]>(infoOnlyWarnings);
  if (infoOnlyWarnings.length > 0) {
    lastInfoWarningsRef.current = infoOnlyWarnings;
  }
  const displayedInfoWarnings =
    infoOnlyWarnings.length > 0 ? infoOnlyWarnings : lastInfoWarningsRef.current;

  const infoWarningsVisible =
    !suppressInfoWarnings && infoOnlyWarnings.length > 0 && !infoWarningsDismissed;
  const infoWarningsPresent = useExitPresence(
    infoWarningsVisible,
    INFO_NOTICE_EXIT_DURATION_MS,
  );
  const [infoWarningsEntered, setInfoWarningsEntered] = useState<boolean>(infoWarningsVisible);

  const infoWarningsControllerRef = useRef<NoticeAutoDismissController | null>(null);
  if (infoWarningsControllerRef.current === null) {
    infoWarningsControllerRef.current = createNoticeAutoDismissController();
  }

  useEffect(() => {
    const controller = infoWarningsControllerRef.current;
    if (!controller) return;

    if (
      !shouldTriggerInfoWarningsBanner({
        signature: infoWarningsSignature,
        suppressed: suppressInfoWarnings,
      })
    ) {
      controller.clear();
      setInfoWarningsExpanded(false);
      return;
    }

    setInfoWarningsDismissed(false);
    setInfoWarningsExpanded(false);

    if (infoAutoDismissMs > 0) {
      controller.resetAndStart(infoAutoDismissMs, () => {
        setInfoWarningsDismissed(true);
        onDismissInfoWarningsRef.current?.();
      });
    } else {
      controller.clear();
    }

    return () => {
      controller.clear();
    };
  }, [resolvedInfoWarningsKey, infoWarningsSignature, suppressInfoWarnings, infoAutoDismissMs]);

  useEffect(() => {
    if (!infoWarningsVisible) {
      setInfoWarningsEntered(false);
      return;
    }
    const rafId = window.requestAnimationFrame(() => {
      setInfoWarningsEntered(true);
    });
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [infoWarningsVisible, resolvedInfoWarningsKey, infoWarningsSignature]);

  // --- Channel 3: Persistent parser warnings (never auto-dismiss) ---
  const [persistentDismissed, setPersistentDismissed] = useState<boolean>(false);
  const [persistentExpanded, setPersistentExpanded] = useState<boolean>(false);

  useEffect(() => {
    setPersistentDismissed(false);
    setPersistentExpanded(false);
  }, [warningsKey, persistentWarningsSignature]);

  const showPersistentWarnings = persistentWarnings.length > 0 && !persistentDismissed;
  const showInfoWarnings = infoWarningsPresent && displayedInfoWarnings.length > 0;

  if (!parseError && !operationError && !infoPresent && !showInfoWarnings && !showPersistentWarnings) {
    return null;
  }

  const persistentCodes = persistentWarnings.map((w) => w.code).join(', ');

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
          onPointerEnter={(event) => {
            infoControllerRef.current?.handlePointerEnter(event.pointerType);
          }}
          onPointerLeave={(event) => {
            infoControllerRef.current?.handlePointerLeave(event.pointerType);
          }}
          onPointerCancel={() => {
            infoControllerRef.current?.handlePointerCancel();
          }}
          onFocusCapture={() => {
            infoControllerRef.current?.setFocused(true);
          }}
          onBlurCapture={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              infoControllerRef.current?.setFocused(false);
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
                infoControllerRef.current?.clear();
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

      {showInfoWarnings && (
        <div
          role="status"
          aria-live="polite"
          data-testid="parser-info-notice-banner"
          onPointerEnter={(event) => {
            infoWarningsControllerRef.current?.handlePointerEnter(event.pointerType);
          }}
          onPointerLeave={(event) => {
            infoWarningsControllerRef.current?.handlePointerLeave(event.pointerType);
          }}
          onPointerCancel={() => {
            infoWarningsControllerRef.current?.handlePointerCancel();
          }}
          onFocusCapture={() => {
            infoWarningsControllerRef.current?.setFocused(true);
          }}
          onBlurCapture={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              infoWarningsControllerRef.current?.setFocused(false);
            }
          }}
          className={`rounded-lg border border-[var(--color-accent)]/40 bg-[var(--color-accent-subtle)] text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] shadow-sm transition-[opacity,transform] duration-150 [transition-timing-function:var(--ease-instrument)] motion-reduce:transition-none ${
            infoWarningsVisible && infoWarningsEntered
              ? 'translate-y-0 opacity-100'
              : 'pointer-events-none -translate-y-1 opacity-0'
          }`}
        >
          <div className="flex items-center justify-between gap-1 px-3 py-2">
            <button
              type="button"
              onClick={() => {
                setInfoWarningsExpanded((prev) => {
                  const next = !prev;
                  infoWarningsControllerRef.current?.setExpanded(next);
                  return next;
                });
              }}
              aria-expanded={infoWarningsExpanded}
              className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded text-left transition-[color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
            >
              <span className="flex min-w-0 items-center gap-2 font-medium">
                <Info
                  className="h-4 w-4 shrink-0 text-[var(--color-accent)]"
                  aria-hidden="true"
                />
                <span className="truncate">
                  {formatInfoWarningsSummary(displayedInfoWarnings, t)}
                </span>
              </span>
              {infoWarningsExpanded ? (
                <ChevronUp className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
            </button>
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={() => {
                infoWarningsControllerRef.current?.clear();
                setInfoWarningsDismissed(true);
                onDismissInfoWarningsRef.current?.();
              }}
              aria-label={t('warning.dismissParserNoticesAria')}
              className="-mr-1 h-7 w-7 text-[var(--color-text)]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>

          {infoWarningsExpanded && (
            <ul className="space-y-1 border-t border-[var(--color-accent)]/25 px-3 py-2">
              {displayedInfoWarnings.map((warning, idx) => (
                <li key={`${warning.code}-${idx}`} className="flex flex-wrap gap-x-2">
                  <span className="font-semibold text-[var(--color-accent)]">
                    {warning.code}
                  </span>
                  <span>{warning.message}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {showPersistentWarnings && (
        <div
          role="status"
          data-testid="parser-warning-banner"
          className="rounded-lg border border-[var(--color-warning)]/45 bg-[var(--color-warning-subtle)] text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] shadow-sm"
        >
          <div className="flex items-center justify-between gap-1 px-3 py-2">
            <button
              type="button"
              onClick={() => setPersistentExpanded((prev) => !prev)}
              aria-expanded={persistentExpanded}
              className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded text-left transition-[color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
            >
              <span className="flex min-w-0 items-center gap-2 font-medium">
                <AlertTriangle
                  className="h-4 w-4 shrink-0 text-[var(--color-warning)]"
                  aria-hidden="true"
                />
                <span className="truncate">
                  {persistentWarnings.length === 1
                    ? t('warning.loadedSingleNotice', { code: persistentWarnings[0]!.code })
                    : t('warning.loadedMultiNotices', {
                        count: persistentWarnings.length,
                        codes: persistentCodes,
                      })}
                </span>
              </span>
              {persistentExpanded ? (
                <ChevronUp className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
            </button>
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={() => setPersistentDismissed(true)}
              aria-label={t('warning.dismissParserNoticesAria')}
              className="-mr-1 h-7 w-7 text-[var(--color-text)]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>

          {persistentExpanded && (
            <ul className="space-y-1 border-t border-[var(--color-warning)]/25 px-3 py-2">
              {persistentWarnings.map((warning, idx) => (
                <li key={`${warning.code}-${idx}`} className="flex flex-wrap gap-x-2">
                  <span className="font-semibold text-[var(--color-warning)]">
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
