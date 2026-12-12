import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { FormulaStep, StructureAnalysisReport } from '../../analysis';
import { MathFormulaList } from '../MathFormulaView';

export const INPUT_CLASS =
  'min-h-8 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] tabular-nums transition-[border-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]';

export const SELECT_CLASS =
  'min-h-8 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] transition-[border-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]';

export interface DisclosureButtonProps {
  readonly label: string;
  readonly open: boolean;
  readonly onToggle: () => void;
}

export function DisclosureButton({ label, open, onToggle }: DisclosureButtonProps) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className="flex w-full items-center justify-between gap-2 py-1 text-left text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)] transition-[color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
    >
      <span className="truncate">{label}</span>
      {open ? (
        <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
      ) : (
        <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
      )}
    </button>
  );
}

export interface FormulaStepsDisclosureProps {
  readonly label: string;
  readonly steps: readonly FormulaStep[];
  readonly report: StructureAnalysisReport;
}

export function FormulaStepsDisclosure({
  label,
  steps,
  report,
}: FormulaStepsDisclosureProps) {
  const [open, setOpen] = useState(false);

  if (steps.length === 0) return null;

  return (
    <div className="space-y-1.5">
      <DisclosureButton label={label} open={open} onToggle={() => setOpen((prev) => !prev)} />
      {open && <MathFormulaList steps={steps} report={report} />}
    </div>
  );
}

export interface DecimalDraftInputProps {
  readonly value: number | null;
  readonly ariaLabel: string;
  readonly placeholder?: string;
  readonly min?: number;
  readonly max?: number;
  readonly digits?: number;
  readonly className?: string;
  readonly onCommit: (next: number | undefined) => void;
}

export function DecimalDraftInput({
  value,
  ariaLabel,
  placeholder,
  min = 0.01,
  max,
  digits = 2,
  className = '',
  onCommit,
}: DecimalDraftInputProps) {
  const formatted = value !== null && Number.isFinite(value) ? value.toFixed(digits) : '';
  const [draft, setDraft] = useState(formatted);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(formatted);
    }
  }, [formatted, focused]);

  const commitDraft = () => {
    const trimmed = draft.trim();
    if (trimmed === '') {
      onCommit(undefined);
      return;
    }
    const parsed = Number.parseFloat(trimmed);
    if (!Number.isFinite(parsed) || parsed < min || (max !== undefined && parsed > max)) {
      setDraft(formatted);
      return;
    }
    onCommit(parsed);
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={draft}
      onFocus={() => setFocused(true)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setFocused(false);
        commitDraft();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          setDraft(formatted);
          e.currentTarget.blur();
        }
      }}
      className={`${INPUT_CLASS} ${className}`.trim()}
    />
  );
}
