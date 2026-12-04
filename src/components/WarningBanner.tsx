import { useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, ChevronDown, ChevronUp, Info, X } from 'lucide-react';
import type { ParseWarning } from '../core';
import { useI18n, type TranslateFn } from '../i18n';
import type { ImportFormat, IoWarning } from '../io';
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
  readonly onDismissInfoNotice?: () => void;
}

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
  onDismissInfoNotice,
}: WarningBannerProps) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [dismissedWarnings, setDismissedWarnings] = useState(false);

  useEffect(() => {
    setDismissedWarnings(false);
    setExpanded(false);
  }, [warnings]);

  const showWarnings = warnings.length > 0 && !dismissedWarnings;
  if (!parseError && !operationError && !infoNotice && !showWarnings) return null;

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

      {infoNotice && (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-lg border border-[var(--color-accent)]/40 bg-[var(--color-accent-subtle)] px-3 py-2 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] shadow-sm"
        >
          <div className="flex min-w-0 items-start gap-2">
            <Info
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-accent)]"
              aria-hidden="true"
            />
            <span className="min-w-0">{infoNotice}</span>
          </div>
          {onDismissInfoNotice && (
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={onDismissInfoNotice}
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
