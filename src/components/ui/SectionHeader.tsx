import type { ReactNode } from 'react';

export interface SectionHeaderProps {
  readonly title: string;
  readonly action?: ReactNode;
  readonly description?: string;
  readonly divider?: boolean;
  readonly id?: string;
  readonly className?: string;
}

export function SectionHeader({
  title,
  action,
  description,
  divider = true,
  id,
  className = '',
}: SectionHeaderProps) {
  return (
    <div
      className={`${divider ? 'border-t border-[var(--color-border)] pt-4' : ''} ${className}`.trim()}
    >
      <div className="flex items-center justify-between gap-3">
        <h3
          id={id}
          className="min-w-0 text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]"
        >
          {title}
        </h3>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      {description && (
        <p className="mt-1 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
          {description}
        </p>
      )}
    </div>
  );
}
