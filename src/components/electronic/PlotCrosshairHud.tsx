import { memo } from 'react';
import type { PlotCrosshairHit } from '../../analysis/electronic';
import { useI18n } from '../../i18n';

export interface PlotCrosshairHudProps {
  readonly hit: PlotCrosshairHit | null;
  readonly isSpinPolarized: boolean;
  /** Temporarily hides readout while the circular vector magnifier loupe is active without shifting plot layout. */
  readonly hidden?: boolean;
}

function formatSignedEv(value: number): string {
  const sign = value > 0.0005 ? '+' : '';
  return `${sign}${value.toFixed(2)} eV`;
}

/**
 * Compact bottom-edge floating crosshair readout overlay.
 *
 * Mounted inside an absolute-positioned bottom overlay layer (`pointer-events-none`)
 * using high-density scientific notation (omitting verbose labels) and a mobile `< sm`
 * 2-line adaptive stack so 390px viewports display all top 3 orbital contribution
 * percentages without horizontal clipping, while desktop `>= sm` stays single-line.
 */
export const PlotCrosshairHud = memo(function PlotCrosshairHud({
  hit,
  isSpinPolarized,
  hidden = false,
}: PlotCrosshairHudProps) {
  const { t } = useI18n();

  if (hidden) {
    return (
      <div
        data-testid="plot-crosshair-hud"
        data-hidden="true"
        aria-hidden="true"
        className="pointer-events-none flex min-h-9 w-full max-w-[1080px] select-none items-center rounded-md border border-transparent bg-transparent px-2.5 text-[length:var(--text-sm)] leading-[1.3] opacity-0 transition-opacity [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] motion-reduce:transition-none sm:h-9 sm:px-3"
      >
        <span>&nbsp;</span>
      </div>
    );
  }

  if (!hit) {
    return (
      <div
        data-testid="plot-crosshair-hud"
        className="pointer-events-none flex h-9 w-full max-w-[1080px] items-center justify-between gap-3 overflow-hidden whitespace-nowrap rounded-md border border-[var(--color-border)] bg-[var(--color-surface)]/95 px-2.5 text-[length:var(--text-sm)] leading-[1.3] text-[var(--color-text-muted)] shadow-xs backdrop-blur-xs transition-opacity [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] motion-reduce:transition-none sm:px-3"
      >
        <span className="min-w-0 truncate">{t('electronic.crosshairHint')}</span>
        <span className="hidden shrink-0 text-[var(--color-text-muted)] sm:inline">
          {t('electronic.loupeHint')}
        </span>
      </div>
    );
  }

  return (
    <div
      data-testid="plot-crosshair-hud"
      aria-live="polite"
      className="pointer-events-none flex min-h-9 w-full max-w-[1080px] flex-col justify-center gap-0.5 overflow-hidden rounded-md border border-[var(--color-border)] bg-[var(--color-surface)]/95 px-2.5 py-1 font-mono text-[length:var(--text-sm)] leading-[1.3] text-[var(--color-text)] tabular-nums shadow-xs backdrop-blur-xs transition-opacity [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] motion-reduce:transition-none sm:h-9 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-3 sm:py-0"
    >
      {/* Line 1 (Mobile) / Left Segment (Desktop): Energy, Band / k-path segment or Total DOS */}
      <div className="flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap">
        {hit.kind === 'band' ? (
          <>
            {isSpinPolarized && (
              <span
                aria-label={
                  hit.spin === 'up'
                    ? t('electronic.gapSpinUp')
                    : t('electronic.gapSpinDown')
                }
                className="shrink-0 font-semibold text-[var(--color-accent)]"
              >
                {hit.spin === 'up' ? '↑' : '↓'}
              </span>
            )}
            <span className="shrink-0 font-semibold text-[var(--color-accent)]">
              {formatSignedEv(hit.energyRelEv)}
            </span>
            <span aria-hidden="true" className="shrink-0 text-[var(--color-text-muted)]">
              ·
            </span>
            <span className="shrink-0 font-medium text-[var(--color-text)]">
              #{hit.bandIndex}
            </span>
            {hit.kSegmentLabel && (
              <>
                <span
                  aria-hidden="true"
                  className="shrink-0 text-[var(--color-text-muted)]"
                >
                  ·
                </span>
                <span className="truncate text-[var(--color-text-muted)]">
                  {hit.kSegmentLabel}
                </span>
              </>
            )}
          </>
        ) : (
          <>
            <span className="shrink-0 font-semibold text-[var(--color-accent)]">
              {formatSignedEv(hit.energyRelEv)}
            </span>
            <span aria-hidden="true" className="shrink-0 text-[var(--color-text-muted)]">
              ·
            </span>
            <span className="shrink-0 font-medium text-[var(--color-text)]">
              {hit.totalDown !== null
                ? `DOS ↑${hit.totalUp.toFixed(2)} ↓${hit.totalDown.toFixed(2)}`
                : `DOS ${hit.totalUp.toFixed(2)}`}
            </span>
          </>
        )}
      </div>

      {/* Line 2 (Mobile) / Right Segment (Desktop): Top 3 Orbital Contributions */}
      {hit.topContributions.length > 0 && (
        <div
          data-testid="plot-crosshair-contributions"
          className="flex min-w-0 items-center gap-x-2 overflow-hidden whitespace-nowrap"
        >
          {hit.topContributions.map((item, idx) => (
            <span key={item.label} className="inline-flex shrink-0 items-center gap-1">
              {idx > 0 && (
                <span
                  aria-hidden="true"
                  className="mr-0.5 text-[var(--color-text-muted)]"
                >
                  ·
                </span>
              )}
              <span
                aria-hidden="true"
                className="inline-block h-2 w-2 shrink-0 rounded-[2px]"
                style={{ backgroundColor: item.color }}
              />
              <span>
                {item.label}{' '}
                {hit.kind === 'band'
                  ? `${Math.round(item.percent)}%`
                  : item.value.toFixed(2)}
              </span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
});
