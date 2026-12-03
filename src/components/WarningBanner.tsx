import { useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, ChevronDown, ChevronUp, Info, X } from 'lucide-react';
import type { ParseWarning } from '../core';
import type { ImportFormat, IoWarning } from '../io';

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
      ? 'CIF Parse Error'
      : parseError.format === 'xyz'
        ? 'XYZ Parse Error'
        : parseError.format === 'project'
          ? 'Project Archive Error'
          : 'POSCAR Parse Error';
  return parseError.lineNumber !== undefined
    ? `${prefix} (Line ${parseError.lineNumber}): `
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
    <div className="pointer-events-auto flex flex-col gap-1.5 px-3 pt-2">
      {parseError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-900 shadow-sm dark:border-rose-800 dark:bg-rose-950/95 dark:text-rose-100"
        >
          <div className="flex items-start gap-2">
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400"
              aria-hidden="true"
            />
            <div>
              <span className="font-semibold">{formatErrorHeading(parseError)}</span>
              <span>{parseError.message}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismissError}
            aria-label="Dismiss parse error"
            className="rounded p-0.5 text-rose-700 hover:bg-rose-200/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 dark:text-rose-300 dark:hover:bg-rose-900"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {operationError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-900 shadow-sm dark:border-rose-800 dark:bg-rose-950/95 dark:text-rose-100"
        >
          <div className="flex items-start gap-2">
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400"
              aria-hidden="true"
            />
            <div>
              <span className="font-semibold">Operation Error: </span>
              <span>{operationError}</span>
            </div>
          </div>
          {onDismissOperationError && (
            <button
              type="button"
              onClick={onDismissOperationError}
              aria-label="Dismiss operation error"
              className="rounded p-0.5 text-rose-700 hover:bg-rose-200/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 dark:text-rose-300 dark:hover:bg-rose-900"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {infoNotice && (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-lg border border-sky-300 bg-sky-50 px-3 py-2 text-xs text-sky-950 shadow-sm dark:border-sky-800/90 dark:bg-sky-950/95 dark:text-sky-100"
        >
          <div className="flex items-start gap-2">
            <Info
              className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400"
              aria-hidden="true"
            />
            <span>{infoNotice}</span>
          </div>
          {onDismissInfoNotice && (
            <button
              type="button"
              onClick={onDismissInfoNotice}
              aria-label="Dismiss notice"
              className="rounded p-0.5 text-sky-700 hover:bg-sky-200/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:text-sky-300 dark:hover:bg-sky-900"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {showWarnings && (
        <div
          role="status"
          className={`rounded-lg border text-xs shadow-sm ${
            isInfoOnly
              ? 'border-sky-300 bg-sky-50 text-sky-950 dark:border-sky-800/90 dark:bg-sky-950/95 dark:text-sky-100'
              : 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800/90 dark:bg-amber-950/95 dark:text-amber-100'
          }`}
        >
          <div className="flex items-center justify-between gap-1 px-3 py-2">
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              aria-expanded={expanded}
              className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
            >
              <span className="flex min-w-0 items-center gap-2 font-medium">
                {isInfoOnly ? (
                  <Info
                    className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400"
                    aria-hidden="true"
                  />
                ) : (
                  <AlertTriangle
                    className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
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
            <button
              type="button"
              onClick={() => setDismissedWarnings(true)}
              aria-label="Dismiss parser notices"
              className={`rounded p-0.5 focus-visible:outline-none focus-visible:ring-2 ${
                isInfoOnly
                  ? 'text-sky-700 hover:bg-sky-200/70 focus-visible:ring-sky-500 dark:text-sky-300 dark:hover:bg-sky-900'
                  : 'text-amber-700 hover:bg-amber-200/70 focus-visible:ring-amber-500 dark:text-amber-300 dark:hover:bg-amber-900'
              }`}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {expanded && (
            <ul
              className={`space-y-1 border-t px-3 py-2 ${
                isInfoOnly
                  ? 'border-sky-200 dark:border-sky-800/70'
                  : 'border-amber-200 dark:border-amber-800/70'
              }`}
            >
              {warnings.map((warning, idx) => (
                <li key={`${warning.code}-${idx}`} className="flex flex-wrap gap-x-2">
                  <span
                    className={`font-mono font-semibold ${
                      isInfoOnly
                        ? 'text-sky-800 dark:text-sky-300'
                        : 'text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    {warning.code}
                  </span>
                  <span
                    className={
                      isInfoOnly
                        ? 'text-sky-900 dark:text-sky-100/90'
                        : 'text-amber-900 dark:text-amber-100/90'
                    }
                  >
                    {warning.message}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
