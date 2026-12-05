import { useId, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

export interface SectionHeaderProps {
  readonly title: string;
  readonly description?: string;
  readonly action?: ReactNode;
  readonly divider?: boolean;
  readonly className?: string;
}

/**
 * Clean sentence-case section header with optional top hairline divider and right action.
 * Never uses uppercase+tracking eyebrow styling or decorative badges.
 */
export function SectionHeader({
  title,
  description,
  action,
  divider = true,
  className = '',
}: SectionHeaderProps) {
  return (
    <div
      className={`flex items-start justify-between gap-2 ${
        divider ? 'border-t border-[var(--color-border)] pt-4' : ''
      } ${className}`.trim()}
    >
      <div className="min-w-0">
        <h3 className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
          {title}
        </h3>
        {description && (
          <p className="mt-0.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
            {description}
          </p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export interface CollapsibleSectionProps {
  readonly title: string;
  /** Optional plain-text status summary displayed right-aligned in the header row. */
  readonly summary?: string;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly children: ReactNode;
  readonly className?: string;
  readonly testId?: string;
}

/**
 * Hairline-separated collapsible inspector section using smooth CSS grid-row
 * height interpolation (explicit property transitions only, zero external animation deps)
 * with automatic `prefers-reduced-motion: reduce` degradation.
 */
export function CollapsibleSection({
  title,
  summary,
  expanded,
  onToggle,
  children,
  className = '',
  testId,
}: CollapsibleSectionProps) {
  const panelId = useId();

  return (
    <section
      data-testid={testId}
      className={`border-b border-[var(--color-border)] last:border-b-0 ${className}`.trim()}
    >
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={onToggle}
        className="flex min-h-10 w-full items-center justify-between gap-2 py-2.5 text-left transition-[color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:text-[var(--color-accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)]"
      >
        <span className="flex min-w-0 items-center gap-2">
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-[var(--color-text-muted)] transition-transform [transition-duration:180ms] [transition-timing-function:var(--ease-instrument)] motion-reduce:transition-none ${
              expanded ? 'rotate-0' : '-rotate-90'
            }`}
            aria-hidden="true"
          />
          <span className="truncate text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
            {title}
          </span>
        </span>
        {summary && (
          <span className="shrink-0 text-[length:var(--text-sm)] font-medium leading-[1.4] tabular-nums text-[var(--color-text-muted)]">
            {summary}
          </span>
        )}
      </button>

      <div
        id={panelId}
        aria-hidden={!expanded}
        className={`grid transition-[grid-template-rows,opacity,visibility] [transition-duration:200ms] [transition-timing-function:var(--ease-instrument)] motion-reduce:transition-none ${
          expanded
            ? 'visible grid-rows-[1fr] opacity-100'
            : 'invisible grid-rows-[0fr] opacity-0'
        }`}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="space-y-3.5 pb-4 pt-1">{children}</div>
        </div>
      </div>
    </section>
  );
}
