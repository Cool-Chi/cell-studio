import { useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, ChevronDown, ChevronUp, Info, X } from 'lucide-react';
import type { ParseWarning } from '../core';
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

function formatErrorHeading(parseError: ParseErrorState): string {
  const prefix =
    parseError.format === 'cif'
      ? 'CIF parse error'
      : parseError.format === 'xyz'
        ? 'XYZ parse error'
        : parseError.format === 'project'
          ? 'Project archive error'
          : 'POSCAR parse error';
  return parseError.lineNumber !== undefined
    ? `${prefix} (line ${parseError.lineNumber}): `
    : `${prefix}: `;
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

  const infoSummary =
    warnings.length === 1 && warnings[0]!.code === 'VELOCITY_BLOCK_STRIPPED'
      ? 'Loaded CONTCAR (velocity tail stripped)'
      : warnings.length === 1 && warnings[0]!.code === 'XYZ_GENERATED_BBOX'
        ? 'Loaded non-periodic XYZ (automatic bounding box generated)'
        : `Loaded with ${warnings.length} info notices (${warnings.map((w) => w.code).join(', ')})`;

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
                {formatErrorHeading(parseError)}
              </span>
              <span>{parseError.message}</span>
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            onClick={onDismissError}
            aria-label="Dismiss parse error"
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
              <span className="font-semibold text-[var(--color-danger)]">Operation error: </span>
              <span>{operationError}</span>
            </div>
          </div>
          {onDismissOperationError && (
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={onDismissOperationError}
              aria-label="Dismiss operation error"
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
              aria-label="Dismiss notice"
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
                      ? `Loaded with 1 notice: ${warnings[0]!.code}`
                      : `Loaded with ${warnings.length} notices (${warnings.map((w) => w.code).join(', ')})`}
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
              aria-label="Dismiss parser notices"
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
