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
  return `${sign}${value.toFixed(3)} eV`;
}

/**
 * Fixed-height bottom-edge floating crosshair readout overlay.
 *
 * Mounted inside an absolute-positioned bottom overlay layer (`pointer-events-none`)
 * with strict single-line `whitespace-nowrap` layout so touching or dragging across
 * bands/DOS curves on mobile or desktop produces zero layout shift (0px reflow).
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
        className="pointer-events-none flex h-9 w-full max-w-[1080px] select-none items-center rounded-md border border-transparent bg-transparent px-3 text-[length:var(--text-sm)] leading-[1.35] opacity-0 transition-opacity [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] motion-reduce:transition-none"
      >
        <span>&nbsp;</span>
      </div>
    );
  }

  if (!hit) {
    return (
      <div
        data-testid="plot-crosshair-hud"
        className="pointer-events-none flex h-9 w-full max-w-[1080px] items-center justify-between gap-3 overflow-hidden whitespace-nowrap rounded-md border border-[var(--color-border)] bg-[var(--color-surface)]/95 px-3 text-[length:var(--text-sm)] leading-[1.35] text-[var(--color-text-muted)] shadow-xs backdrop-blur-xs transition-opacity [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] motion-reduce:transition-none"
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
      className="pointer-events-none flex h-9 w-full max-w-[1080px] items-center gap-x-3.5 overflow-hidden whitespace-nowrap rounded-md border border-[var(--color-border)] bg-[var(--color-surface)]/95 px-3 font-mono text-[length:var(--text-sm)] leading-[1.35] text-[var(--color-text)] tabular-nums shadow-xs backdrop-blur-xs transition-opacity [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] motion-reduce:transition-none"
    >
      <span className="shrink-0 font-semibold text-[var(--color-accent)]">
        {t('electronic.crosshairEnergy')}: {formatSignedEv(hit.energyRelEv)}
      </span>

      {hit.kind === 'band' ? (
        <>
          <span className="shrink-0">
            {t('electronic.crosshairBand')} #{hit.bandIndex}
            {isSpinPolarized
              ? ` · ${
                  hit.spin === 'up'
                    ? t('electronic.crosshairSpinUpShort')
                    : t('electronic.crosshairSpinDownShort')
                }`
              : ''}
          </span>

          {hit.kSegmentLabel && (
            <span className="shrink-0 text-[var(--color-text-muted)]">
              {t('electronic.crosshairSegment')}: {hit.kSegmentLabel}
            </span>
          )}

          {hit.topContributions.length > 0 && (
            <span className="inline-flex min-w-0 items-center gap-x-2.5 overflow-hidden">
              <span className="hidden shrink-0 font-sans text-[var(--color-text-muted)] sm:inline">
                {t('electronic.crosshairOrbitals')}:
              </span>
              {hit.topContributions.map((item) => (
                <span key={item.label} className="inline-flex shrink-0 items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="inline-block h-2.5 w-2.5 shrink-0 rounded-[2px]"
                    style={{ backgroundColor: item.color }}
                  />
                  <span>
                    {item.label} {item.percent.toFixed(1)}%
                  </span>
                </span>
              ))}
            </span>
          )}
        </>
      ) : (
        <>
          <span className="shrink-0">
            {t('electronic.crosshairTotalDos')}:{' '}
            {hit.totalDown !== null
              ? `${t('electronic.crosshairSpinUpShort')} ${hit.totalUp.toFixed(2)} / ${t('electronic.crosshairSpinDownShort')} ${hit.totalDown.toFixed(2)}`
              : hit.totalUp.toFixed(2)}
          </span>

          {hit.topContributions.length > 0 && (
            <span className="inline-flex min-w-0 items-center gap-x-2.5 overflow-hidden">
              {hit.topContributions.map((item) => (
                <span key={item.label} className="inline-flex shrink-0 items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="inline-block h-2.5 w-2.5 shrink-0 rounded-[2px]"
                    style={{ backgroundColor: item.color }}
                  />
                  <span>
                    {item.label} {item.value.toFixed(2)}
                  </span>
                </span>
              ))}
            </span>
          )}
        </>
      )}
    </div>
  );
});
