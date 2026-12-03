import { useState } from 'react';
import { AlertCircle, AlertTriangle, ChevronDown, ChevronUp, X } from 'lucide-react';
import type { ParseWarning } from '../core';

export interface ParseErrorState {
  readonly message: string;
  readonly lineNumber?: number;
}

export interface WarningBannerProps {
  readonly warnings: readonly ParseWarning[];
  readonly parseError: ParseErrorState | null;
  readonly onDismissError: () => void;
}

export function WarningBanner({
  warnings,
  parseError,
  onDismissError,
}: WarningBannerProps) {
  const [expanded, setExpanded] = useState(false);

  if (!parseError && warnings.length === 0) return null;

  return (
    <div className="pointer-events-auto flex flex-col gap-1.5 px-3 pt-2">
      {parseError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-900 shadow-sm dark:border-rose-800 dark:bg-rose-950/95 dark:text-rose-100"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
            <div>
              <span className="font-semibold">
                {parseError.lineNumber !== undefined
                  ? `POSCAR Parse Error (Line ${parseError.lineNumber}): `
                  : 'POSCAR Parse Error: '}
              </span>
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

      {warnings.length > 0 && (
        <div
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 text-xs text-amber-950 shadow-sm dark:border-amber-800/90 dark:bg-amber-950/95 dark:text-amber-100"
        >
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
          >
            <span className="flex items-center gap-2 font-medium">
              <AlertTriangle
                className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                aria-hidden="true"
              />
              <span>
                {warnings.length === 1
                  ? `1 parser notice: ${warnings[0]!.code}`
                  : `${warnings.length} parser notices (${warnings.map((w) => w.code).join(', ')})`}
              </span>
            </span>
            {expanded ? (
              <ChevronUp className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
          </button>

          {expanded && (
            <ul className="space-y-1 border-t border-amber-200 px-3 py-2 dark:border-amber-800/70">
              {warnings.map((warning, idx) => (
                <li key={`${warning.code}-${idx}`} className="flex flex-wrap gap-x-2">
                  <span className="font-mono font-semibold text-amber-800 dark:text-amber-300">
                    {warning.code}
                  </span>
                  <span className="text-amber-900 dark:text-amber-100/90">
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
