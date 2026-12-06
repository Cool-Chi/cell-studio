import type { PlotCrosshairHit } from '../../analysis/electronic';
import { useI18n } from '../../i18n';

export interface PlotCrosshairHudProps {
  readonly hit: PlotCrosshairHit | null;
  readonly isSpinPolarized: boolean;
}

function formatSignedEv(value: number): string {
  const sign = value > 0.0005 ? '+' : '';
  return `${sign}${value.toFixed(3)} eV`;
}

/**
 * Compact hairline-anchored crosshair readout strip displayed below the plot
 * frame so it never obscures band curves or DOS peaks on desktop or mobile.
 */
export function PlotCrosshairHud({
  hit,
  isSpinPolarized,
}: PlotCrosshairHudProps) {
  const { t } = useI18n();

  if (!hit) {
    return (
      <div
        data-testid="plot-crosshair-hud"
        className="flex min-h-10 items-center border-t border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 py-2 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
      >
        <span className="truncate">{t('electronic.crosshairHint')}</span>
      </div>
    );
  }

  return (
    <div
      data-testid="plot-crosshair-hud"
      aria-live="polite"
      className="flex min-h-10 flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 py-2 font-mono text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] tabular-nums"
    >
      <span className="font-semibold text-[var(--color-accent)]">
        {t('electronic.crosshairEnergy')}: {formatSignedEv(hit.energyRelEv)}
      </span>

      {hit.kind === 'band' ? (
        <>
          <span>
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
            <span className="text-[var(--color-text-muted)]">
              {t('electronic.crosshairSegment')}: {hit.kSegmentLabel}
            </span>
          )}

          {hit.topContributions.length > 0 && (
            <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span className="font-sans text-[var(--color-text-muted)]">
                {t('electronic.crosshairOrbitals')}:
              </span>
              {hit.topContributions.map((item) => (
                <span key={item.label} className="inline-flex items-center gap-1.5">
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
          <span>
            {t('electronic.crosshairTotalDos')}:{' '}
            {hit.totalDown !== null
              ? `${t('electronic.crosshairSpinUpShort')} ${hit.totalUp.toFixed(2)} / ${t('electronic.crosshairSpinDownShort')} ${hit.totalDown.toFixed(2)}`
              : hit.totalUp.toFixed(2)}
          </span>

          {hit.topContributions.length > 0 && (
            <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              {hit.topContributions.map((item) => (
                <span key={item.label} className="inline-flex items-center gap-1.5">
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
}
