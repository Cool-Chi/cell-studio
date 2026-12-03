import { useRef, type KeyboardEvent, type ReactNode } from 'react';

export type SegmentedControlSize = 'sm' | 'md';

export interface SegmentedControlOption<T extends string> {
  readonly value: T;
  readonly label: ReactNode;
  readonly disabled?: boolean;
  readonly ariaLabel?: string;
  readonly title?: string;
}

export interface SegmentedControlProps<T extends string> {
  readonly options: readonly SegmentedControlOption<T>[];
  readonly value: T;
  readonly onChange: (value: T) => void;
  readonly ariaLabel?: string;
  readonly ariaLabelledBy?: string;
  readonly size?: SegmentedControlSize;
  readonly fullWidth?: boolean;
  readonly disabled?: boolean;
  readonly className?: string;
}

const SIZE_CLASSES: Record<SegmentedControlSize, string> = {
  sm: 'min-h-7 px-2.5 py-1 text-[length:var(--text-sm)] leading-[1.4]',
  md: 'min-h-8 px-3 py-1.5 text-[length:var(--text-body)] leading-[1.5]',
};

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  ariaLabelledBy,
  size = 'sm',
  fullWidth = false,
  disabled = false,
  className = '',
}: SegmentedControlProps<T>) {
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const selectedEnabledIndex = options.findIndex(
    (opt) => opt.value === value && !disabled && !opt.disabled,
  );
  const firstEnabledIndex = options.findIndex((opt) => !disabled && !opt.disabled);
  const rovingIndex = selectedEnabledIndex >= 0 ? selectedEnabledIndex : firstEnabledIndex;

  const moveFocusAndSelect = (targetIndex: number) => {
    const opt = options[targetIndex];
    if (!opt || disabled || opt.disabled) return;
    onChange(opt.value);
    buttonRefs.current[targetIndex]?.focus();
  };

  const findNextEnabledIndex = (startIndex: number, step: 1 | -1): number => {
    const count = options.length;
    if (count === 0) return -1;
    for (let offset = 1; offset <= count; offset += 1) {
      const idx = (startIndex + step * offset + count) % count;
      const opt = options[idx];
      if (opt && !disabled && !opt.disabled) {
        return idx;
      }
    }
    return -1;
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    if (disabled || options.length === 0) return;

    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      const nextIdx = findNextEnabledIndex(currentIndex, 1);
      if (nextIdx >= 0) moveFocusAndSelect(nextIdx);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      const prevIdx = findNextEnabledIndex(currentIndex, -1);
      if (prevIdx >= 0) moveFocusAndSelect(prevIdx);
    } else if (event.key === 'Home') {
      event.preventDefault();
      const firstIdx = options.findIndex((opt) => !opt.disabled);
      if (firstIdx >= 0) moveFocusAndSelect(firstIdx);
    } else if (event.key === 'End') {
      event.preventDefault();
      let lastIdx = -1;
      for (let i = options.length - 1; i >= 0; i -= 1) {
        if (!options[i]?.disabled) {
          lastIdx = i;
          break;
        }
      }
      if (lastIdx >= 0) moveFocusAndSelect(lastIdx);
    }
  };

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-disabled={disabled || undefined}
      className={`${fullWidth ? 'flex w-full' : 'inline-flex'} items-center gap-0.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-0.5 ${className}`.trim()}
    >
      {options.map((opt, index) => {
        const isSelected = opt.value === value;
        const isDisabled = disabled || Boolean(opt.disabled);
        const tabIndex = isDisabled ? -1 : index === rovingIndex ? 0 : -1;

        return (
          <button
            key={opt.value}
            ref={(el) => {
              buttonRefs.current[index] = el;
            }}
            type="button"
            role="radio"
            aria-checked={isSelected}
            aria-label={opt.ariaLabel}
            title={opt.title}
            disabled={isDisabled}
            tabIndex={tabIndex}
            onClick={() => {
              if (!isDisabled && opt.value !== value) {
                onChange(opt.value);
              }
            }}
            onKeyDown={(e) => handleKeyDown(e, index)}
            className={`${fullWidth ? 'min-w-0 flex-1' : 'shrink-0'} inline-flex items-center justify-center rounded-md font-medium whitespace-nowrap tabular-nums transition-[background-color,color,box-shadow,border-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--color-surface-subtle)] disabled:pointer-events-none disabled:opacity-45 ${SIZE_CLASSES[size]} ${
              isSelected
                ? 'bg-[var(--color-surface)] text-[var(--color-text)] shadow-xs'
                : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
            }`.trim()}
          >
            <span className="truncate">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
