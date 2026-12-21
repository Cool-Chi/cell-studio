import { memo } from 'react';
import type { PlotCrosshairHit } from '../../analysis/electronic';
import { useI18n } from '../../i18n';

export interface PlotCrosshairHudProps {
  readonly hit: PlotCrosshairHit | null;
  readonly isSpinPolarized: boolean;
  /** Temporarily hides readout while the circular vector magnifier loupe is active without shifting plot layout. */
  readonly hidden?: boolean;
}

function formatSignedEv(value: number, compact = false): string {
  const sign = value > 0.0005 ? '+' : '';
  return compact ? `${sign}${value.toFixed(2)}eV` : `${sign}${value.toFixed(2)} eV`;
}

/**
 * Compact bottom-edge floating crosshair readout overlay.
 *
 * Mounted inside an absolute-positioned bottom overlay layer (`pointer-events-none`)
 * using a strict single-line layout (`h-9 flex-nowrap whitespace-nowrap overflow-hidden`)
 * across all viewports. On mobile (`< sm`), omits the k-path segment label, hides `#N`
 * when PROCAR orbital contributions are present, and condenses total DOS to a single
 * summed value (`-0.42eV · 12.4`) so the top 3 orbital contributions fit on one line.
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
        className="pointer-events-none flex h-9 w-full max-w-[1080px] select-none flex-nowrap items-center overflow-hidden whitespace-nowrap rounded-md border border-transparent bg-transparent px-2.5 text-[length:var(--text-sm)] leading-[1.3] opacity-0 transition-opacity [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] motion-reduce:transition-none sm:px-3"
      >
        <span>&nbsp;</span>
      </div>
    );
  }

  if (!hit) {
    return (
      <div
        data-testid="plot-crosshair-hud"
        className="pointer-events-none flex h-9 w-full max-w-[1080px] flex-nowrap items-center justify-between gap-3 overflow-hidden whitespace-nowrap rounded-md border border-[var(--color-border)] bg-[var(--color-surface)]/95 px-2.5 text-[length:var(--text-sm)] leading-[1.3] text-[var(--color-text-muted)] shadow-xs backdrop-blur-xs transition-opacity [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] motion-reduce:transition-none sm:px-3"
      >
        <span className="min-w-0 truncate">{t('electronic.crosshairHint')}</span>
        <span className="hidden shrink-0 text-[var(--color-text-muted)] sm:inline">
          {t('electronic.loupeHint')}
        </span>
      </div>
    );
  }

  const hasContributions = hit.topContributions.length > 0;

  return (
    <div
      data-testid="plot-crosshair-hud"
      aria-live="polite"
      className="pointer-events-none flex h-9 w-full max-w-[1080px] flex-nowrap items-center justify-between gap-1.5 overflow-hidden whitespace-nowrap rounded-md border border-[var(--color-border)] bg-[var(--color-surface)]/95 px-2.5 font-mono text-[length:var(--text-sm)] leading-[1.3] text-[var(--color-text)] tabular-nums shadow-xs backdrop-blur-xs transition-opacity [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] motion-reduce:transition-none sm:gap-3 sm:px-3"
    >
      {/* Left Segment: Energy, Band index (desktop or unprojected mobile), k-path (desktop only), or Total DOS */}
      <div className="flex shrink-0 items-center gap-1.5 overflow-hidden whitespace-nowrap">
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
            <span className="shrink-0 font-semibold text-[var(--color-accent)] sm:hidden">
              {formatSignedEv(hit.energyRelEv, true)}
            </span>
            <span className="hidden shrink-0 font-semibold text-[var(--color-accent)] sm:inline">
              {formatSignedEv(hit.energyRelEv, false)}
            </span>
            <span
              aria-hidden="true"
              className={`shrink-0 text-[var(--color-text-muted)] ${
                hasContributions ? 'hidden sm:inline' : ''
              }`}
            >
              ·
            </span>
            <span
              className={`shrink-0 font-medium text-[var(--color-text)] ${
                hasContributions ? 'hidden sm:inline' : ''
              }`}
            >
              #{hit.bandIndex}
            </span>
            {hit.spectralWeight !== undefined && (
              <>
                <span
                  aria-hidden="true"
                  className="shrink-0 text-[var(--color-text-muted)]"
                >
                  ·
                </span>
                <span
                  data-testid="plot-crosshair-weight-compact"
                  aria-label={t('electronic.crosshairSpectralWeightAria', {
                    value: hit.spectralWeight.toFixed(2),
                  })}
                  title={t('electronic.crosshairSpectralWeightAria', {
                    value: hit.spectralWeight.toFixed(2),
                  })}
                  className="shrink-0 font-medium text-[var(--color-text)] sm:hidden"
                >
                  {`P${hit.spectralWeight.toFixed(2)}`}
                </span>
                <span
                  data-testid="plot-crosshair-weight"
                  aria-label={t('electronic.crosshairSpectralWeightAria', {
                    value: hit.spectralWeight.toFixed(2),
                  })}
                  title={t('electronic.crosshairSpectralWeightAria', {
                    value: hit.spectralWeight.toFixed(2),
                  })}
                  className="hidden shrink-0 font-medium text-[var(--color-text)] sm:inline"
                >
                  {`P ${hit.spectralWeight.toFixed(2)}`}
                </span>
              </>
            )}
            {hit.kSegmentLabel && (
              <>
                <span
                  aria-hidden="true"
                  className="hidden shrink-0 text-[var(--color-text-muted)] sm:inline"
                >
                  ·
                </span>
                <span className="hidden truncate text-[var(--color-text-muted)] sm:inline">
                  {hit.kSegmentLabel}
                </span>
              </>
            )}
          </>
        ) : (
          <>
            <span className="shrink-0 font-semibold text-[var(--color-accent)] sm:hidden">
              {formatSignedEv(hit.energyRelEv, true)}
            </span>
            <span className="hidden shrink-0 font-semibold text-[var(--color-accent)] sm:inline">
              {formatSignedEv(hit.energyRelEv, false)}
            </span>
            <span aria-hidden="true" className="shrink-0 text-[var(--color-text-muted)]">
              ·
            </span>
            <span className="shrink-0 font-medium text-[var(--color-text)] sm:hidden">
              {(hit.totalUp + (hit.totalDown ?? 0)).toFixed(1)}
            </span>
            <span className="hidden shrink-0 font-medium text-[var(--color-text)] sm:inline">
              {hit.totalDown !== null
                ? `DOS ↑${hit.totalUp.toFixed(2)} ↓${hit.totalDown.toFixed(2)}`
                : `DOS ${hit.totalUp.toFixed(2)}`}
            </span>
          </>
        )}
      </div>

      {/* Right / Inline Segment: Top 3 Orbital Contributions on the same single row */}
      {hasContributions && (
        <div
          data-testid="plot-crosshair-contributions"
          className="flex min-w-0 items-center gap-x-1.5 overflow-hidden whitespace-nowrap sm:gap-x-2"
        >
          <span
            aria-hidden="true"
            className="shrink-0 text-[var(--color-text-muted)] sm:hidden"
          >
            ·
          </span>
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
