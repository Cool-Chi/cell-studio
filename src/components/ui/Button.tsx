import type { ButtonHTMLAttributes, Ref } from 'react';
import { useTactilePress } from '../../motion';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly iconOnly?: boolean;
  readonly fullWidth?: boolean;
  readonly disableTactile?: boolean;
  readonly ref?: Ref<HTMLButtonElement>;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'border border-[var(--color-accent)] bg-[var(--color-accent)] text-[var(--color-accent-text)] hover:border-[var(--color-accent-hover)] hover:bg-[var(--color-accent-hover)]',
  secondary:
    'border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-hover)]',
  ghost:
    'border border-transparent bg-transparent text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]',
  danger:
    'border border-[var(--color-danger)]/40 bg-[var(--color-danger-subtle)] text-[var(--color-danger)] hover:border-[var(--color-danger)]',
};

const TEXT_SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'min-h-8 px-3 py-1.5 text-[length:var(--text-sm)] leading-[1.4]',
  md: 'min-h-9 px-4 py-2 text-[length:var(--text-body)] leading-[1.5]',
};

const ICON_SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-8 w-8 p-0 text-[length:var(--text-sm)]',
  md: 'h-9 w-9 p-0 text-[length:var(--text-body)]',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  iconOnly = false,
  fullWidth = false,
  disableTactile = false,
  disabled = false,
  type = 'button',
  className = '',
  ref,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onLostPointerCapture,
  onClick,
  children,
  ...rest
}: ButtonProps) {
  const sizeClass = iconOnly ? ICON_SIZE_CLASSES[size] : TEXT_SIZE_CLASSES[size];
  const widthClass = fullWidth && !iconOnly ? 'w-full' : '';

  const tactile = useTactilePress<HTMLButtonElement>({
    disabled: disabled || disableTactile,
    externalRef: ref,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onLostPointerCapture,
    onClick,
  });

  return (
    <button
      ref={tactile.ref}
      type={type}
      disabled={disabled}
      onPointerDown={tactile.onPointerDown}
      onPointerMove={tactile.onPointerMove}
      onPointerUp={tactile.onPointerUp}
      onPointerCancel={tactile.onPointerCancel}
      onLostPointerCapture={tactile.onLostPointerCapture}
      onClick={tactile.onClick}
      className={`tactile-press-surface inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-[background-color,border-color,color,box-shadow,opacity] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-surface)] disabled:pointer-events-none disabled:opacity-45 ${VARIANT_CLASSES[variant]} ${sizeClass} ${widthClass} ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
}
