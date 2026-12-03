import { useId, type ReactNode } from 'react';

export type SwitchSize = 'sm' | 'md';

export interface SwitchProps {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly label?: ReactNode;
  readonly description?: string;
  readonly ariaLabel?: string;
  readonly disabled?: boolean;
  readonly size?: SwitchSize;
  readonly id?: string;
  readonly title?: string;
  readonly className?: string;
}

const TRACK_SIZE_CLASSES: Record<SwitchSize, string> = {
  sm: 'h-5 w-9',
  md: 'h-6 w-11',
};

const THUMB_SIZE_CLASSES: Record<SwitchSize, string> = {
  sm: 'h-3.5 w-3.5',
  md: 'h-4 w-4',
};

const THUMB_TRANSLATE_CLASSES: Record<SwitchSize, { readonly on: string; readonly off: string }> = {
  sm: { on: 'translate-x-[17px]', off: 'translate-x-[3px]' },
  md: { on: 'translate-x-[22px]', off: 'translate-x-[4px]' },
};

export function Switch({
  checked,
  onChange,
  label,
  description,
  ariaLabel,
  disabled = false,
  size = 'md',
  id,
  title,
  className = '',
}: SwitchProps) {
  const generatedId = useId();
  const switchId = id ?? generatedId;
  const descriptionId = `${switchId}-desc`;
  const hasLabel = label !== undefined && label !== null;
  const thumbTranslate = checked
    ? THUMB_TRANSLATE_CLASSES[size].on
    : THUMB_TRANSLATE_CLASSES[size].off;

  const switchControl = (
    <button
      id={switchId}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={!hasLabel ? ariaLabel : undefined}
      aria-describedby={description ? descriptionId : undefined}
      disabled={disabled}
      title={title}
      onClick={() => {
        if (!disabled) {
          onChange(!checked);
        }
      }}
      className={`relative inline-flex shrink-0 items-center rounded-full border transition-[background-color,border-color,opacity] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-surface)] disabled:cursor-not-allowed disabled:opacity-45 ${TRACK_SIZE_CLASSES[size]} ${
        checked
          ? 'border-[var(--color-accent)] bg-[var(--color-accent)]'
          : 'border-[var(--color-border)] bg-[var(--color-border-strong)]'
      }`.trim()}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none inline-block rounded-full shadow-xs transition-transform [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] ${THUMB_SIZE_CLASSES[size]} ${thumbTranslate} ${
          checked ? 'bg-[var(--color-accent-text)]' : 'bg-[var(--color-surface)]'
        }`.trim()}
      />
    </button>
  );

  if (!hasLabel) {
    return switchControl;
  }

  return (
    <div className={`flex items-start justify-between gap-3 py-0.5 ${className}`.trim()}>
      <div className="min-w-0 flex-1">
        <label
          htmlFor={switchId}
          title={title}
          className={`block font-medium text-[var(--color-text)] ${
            size === 'sm'
              ? 'text-[length:var(--text-sm)] leading-[1.4]'
              : 'text-[length:var(--text-body)] leading-[1.5]'
          } ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`.trim()}
        >
          {label}
        </label>
        {description && (
          <p
            id={descriptionId}
            className="mt-0.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
          >
            {description}
          </p>
        )}
      </div>
      <div className="pt-0.5">{switchControl}</div>
    </div>
  );
}
