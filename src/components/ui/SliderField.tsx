import { useId, type ReactNode } from 'react';

export interface SliderFieldProps {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly onChange: (value: number) => void;
  readonly formatValue?: (value: number) => string;
  readonly resetAction?: ReactNode;
  readonly ticks?: readonly string[];
  readonly disabled?: boolean;
  readonly disabledReason?: string;
  readonly hint?: string;
  readonly ariaValueText?: string;
  readonly id?: string;
  readonly className?: string;
}

export function SliderField({
  label,
  value,
  min,
  max,
  step,
  onChange,
  formatValue,
  resetAction,
  ticks,
  disabled = false,
  disabledReason,
  hint,
  ariaValueText,
  id,
  className = '',
}: SliderFieldProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const noteId = `${inputId}-note`;

  const displayValue = formatValue ? formatValue(value) : String(value);
  const noteText = disabled && disabledReason ? disabledReason : hint;

  return (
    <div className={`space-y-2 ${className}`.trim()}>
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={inputId}
          className={`min-w-0 text-[length:var(--text-body)] font-medium leading-[1.5] text-[var(--color-text)] ${
            disabled ? 'opacity-60' : ''
          }`.trim()}
        >
          {label}
        </label>
        <div className="flex shrink-0 items-center gap-1.5">
          <span
            className={`shrink-0 tabular-nums text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-text)] ${
              disabled ? 'opacity-60' : ''
            }`.trim()}
          >
            {displayValue}
          </span>
          {resetAction}
        </div>
      </div>

      <input
        id={inputId}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-valuetext={ariaValueText ?? displayValue}
        aria-describedby={noteText ? noteId : undefined}
        onChange={(event) => onChange(Number(event.target.value))}
        className="instrument-slider disabled:cursor-not-allowed disabled:opacity-45"
      />

      {ticks && ticks.length > 0 && (
        <div
          aria-hidden="true"
          className="flex items-center justify-between tabular-nums text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
        >
          {ticks.map((tick, index) => (
            <span key={`${index}-${tick}`}>{tick}</span>
          ))}
        </div>
      )}

      {noteText && (
        <p
          id={noteId}
          className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
        >
          {noteText}
        </p>
      )}
    </div>
  );
}
