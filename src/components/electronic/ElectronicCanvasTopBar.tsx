import { memo, useMemo } from 'react';
import { Crosshair, Upload, X } from 'lucide-react';
import type {
  BandGapResult,
  BandProjectionStyle,
  PlotLayoutMode,
  SpinGapInfo,
} from '../../analysis/electronic';
import type { ElectronicParseProgress, HeaderTier } from '../../hooks';
import { useI18n } from '../../i18n';
import { formatLeafGroupName } from '../AppHeader';
import { Button, SegmentedControl, type SegmentedControlOption } from '../ui';

function formatGapSummary(
  info: SpinGapInfo,
  labels: { readonly direct: string; readonly indirect: string; readonly metal: string },
): string {
  if (info.isMetal) return labels.metal;
  const kind = info.isDirect ? labels.direct : labels.indirect;
  return `${info.gapEv.toFixed(3)} eV · ${kind}`;
}

export interface ElectronicCanvasTopBarProps {
  readonly headerTier: HeaderTier;
  readonly hasData: boolean;
  readonly isLoading: boolean;
  readonly zenMode: boolean;
  readonly progress: ElectronicParseProgress;
  readonly groupName: string | null;
  readonly bandGap: BandGapResult | null;
  readonly activeSpinGap: SpinGapInfo | null;
  readonly hasBand: boolean;
  readonly hasDos: boolean;
  readonly hasProjectedBand: boolean;
  readonly resolvedLayout: PlotLayoutMode | null;
  readonly projectionStyle: BandProjectionStyle;
  readonly showGapMarkers: boolean;
  readonly activeGapPairIdx: number;
  readonly totalGapPairs: number;
  readonly onCancelLoad: () => void;
  readonly onChangeLayoutMode: (mode: PlotLayoutMode) => void;
  readonly onChangeProjectionStyle: (style: BandProjectionStyle) => void;
  readonly onCycleGapMarkerPair: () => void;
  readonly onTriggerAddFiles: () => void;
}

/**
 * Fixed-height top instrument bar (h-11 wide / h-10 mobile & compact) with 0px-jump
 * in-place PROCAR streaming progress replacement.
 */
export const ElectronicCanvasTopBar = memo(function ElectronicCanvasTopBar({
  headerTier,
  hasData,
  isLoading,
  zenMode,
  progress,
  groupName,
  bandGap,
  activeSpinGap,
  hasBand,
  hasDos,
  hasProjectedBand,
  resolvedLayout,
  projectionStyle,
  showGapMarkers,
  activeGapPairIdx,
  totalGapPairs,
  onCancelLoad,
  onChangeLayoutMode,
  onChangeProjectionStyle,
  onCycleGapMarkerPair,
  onTriggerAddFiles,
}: ElectronicCanvasTopBarProps) {
  const { t } = useI18n();

  const layoutOptions = useMemo<readonly SegmentedControlOption<PlotLayoutMode>[]>(
    () => [
      { value: 'linked', label: t('electronic.layoutLinked') },
      { value: 'band', label: t('electronic.layoutBand') },
      { value: 'dos', label: t('electronic.layoutDos') },
    ],
    [t],
  );

  const projectionOptions = useMemo<readonly SegmentedControlOption<BandProjectionStyle>[]>(
    () => [
      { value: 'plain', label: t('electronic.projPlain') },
      { value: 'colorline', label: t('electronic.projColorline') },
      { value: 'fatband', label: t('electronic.projFatband') },
    ],
    [t],
  );

  const gapLabels = useMemo(
    () => ({
      direct: t('electronic.gapDirect'),
      indirect: t('electronic.gapIndirect'),
      metal: t('electronic.gapMetal'),
    }),
    [t],
  );

  const compactGapLabels = useMemo(
    () => ({
      direct: t('header.gapDirectShort'),
      indirect: t('header.gapIndirectShort'),
      metal: t('header.gapMetalShort'),
    }),
    [t],
  );

  const fullGroupTitle = groupName ?? t('electronic.panelTitle');
  const displayGroupTitle = formatLeafGroupName(groupName) ?? t('electronic.panelTitle');

  const loadingStatusLabel =
    progress.phase === 'unfolding'
      ? progress.percent !== null
        ? t('electronic.unfoldingProgress', {
            name: progress.fileName ?? 'WAVECAR',
            percent: progress.percent,
          })
        : t('electronic.unfoldingComputing', {
            name: progress.fileName ?? 'WAVECAR',
          })
      : progress.phase === 'reading'
        ? progress.percent !== null
          ? t('electronic.readingProgress', {
              name: progress.fileName ?? 'VASP',
              percent: progress.percent,
            })
          : t('electronic.readingFile', {
              name: progress.fileName ?? 'VASP',
            })
        : progress.percent !== null
          ? t('electronic.parsingProgress', {
              name: progress.fileName ?? 'VASP',
              percent: progress.percent,
            })
          : t('electronic.parsingFile', {
              name: progress.fileName ?? 'VASP',
            });

  const renderInPlaceLoadingBar = (isWideBar: boolean) => (
    <div
      aria-live="polite"
      data-testid="electronic-inline-progress"
      className="flex min-w-0 flex-1 items-center gap-3"
    >
      <span
        title={loadingStatusLabel}
        className={`min-w-0 shrink truncate text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)] tabular-nums ${
          isWideBar ? 'max-w-[300px]' : 'max-w-[168px]'
        }`}
      >
        {loadingStatusLabel}
      </span>
      <div className="h-1.5 min-w-[64px] flex-1 overflow-hidden rounded-sm bg-[var(--color-border)]">
        {progress.percent !== null ? (
          <div
            className="h-full origin-left bg-[var(--color-accent)] transition-[transform] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)]"
            style={{
              transform: `scaleX(${Math.max(0.02, Math.min(1, progress.percent / 100))})`,
            }}
          />
        ) : (
          <div className="progress-indeterminate-bar h-full bg-[var(--color-accent)]" />
        )}
      </div>
      <Button
        variant="secondary"
        size="sm"
        onClick={onCancelLoad}
        data-testid="electronic-inline-cancel-btn"
        className="h-7! shrink-0 px-2.5!"
      >
        <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{t('electronic.cancelParse')}</span>
      </Button>
    </div>
  );

  // Empty-state initial load bar
  if (!hasData) {
    if (!isLoading) return null;
    return (
      <div
        data-testid={
          headerTier === 'wide' ? 'electronic-desktop-top-bar' : 'electronic-mobile-top-bar'
        }
        data-loading="true"
        className={`flex shrink-0 flex-nowrap items-center border-b border-[var(--color-border)] bg-[var(--color-surface)] ${
          headerTier === 'wide' ? 'h-11 gap-2.5 px-5' : 'h-10 gap-2 px-3'
        }`}
      >
        {renderInPlaceLoadingBar(headerTier === 'wide')}
      </div>
    );
  }

  if (zenMode && !isLoading) {
    return null;
  }

  if (headerTier === 'wide') {
    return (
      <div
        data-testid="electronic-desktop-top-bar"
        data-loading={isLoading ? 'true' : 'false'}
        className="flex h-11 shrink-0 flex-nowrap items-center justify-between gap-2.5 overflow-x-auto border-b border-[var(--color-border)] bg-[var(--color-surface)] px-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {isLoading ? (
          renderInPlaceLoadingBar(true)
        ) : (
          <>
            <div className="flex min-w-0 flex-nowrap items-baseline gap-2.5">
              <h1
                title={fullGroupTitle}
                data-testid="electronic-desktop-group-title"
                className="truncate text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]"
              >
                {displayGroupTitle}
              </h1>
              {bandGap && (
                <span className="shrink-0 whitespace-nowrap font-mono text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-accent)] tabular-nums">
                  {formatGapSummary(bandGap.overall, gapLabels)}
                </span>
              )}
            </div>

            <div className="flex shrink-0 flex-nowrap items-center gap-2">
              {hasBand && hasDos && resolvedLayout && (
                <SegmentedControl
                  options={layoutOptions}
                  value={resolvedLayout}
                  onChange={onChangeLayoutMode}
                  ariaLabel={t('electronic.plotLayoutAria')}
                  size="sm"
                />
              )}

              {hasBand && hasProjectedBand && (
                <SegmentedControl
                  options={projectionOptions}
                  value={projectionStyle}
                  onChange={onChangeProjectionStyle}
                  ariaLabel={t('electronic.projectionStyleAria')}
                  size="sm"
                />
              )}

              {activeSpinGap && !activeSpinGap.isMetal && (
                <Button
                  variant={showGapMarkers ? 'secondary' : 'ghost'}
                  size="sm"
                  aria-pressed={showGapMarkers}
                  onClick={onCycleGapMarkerPair}
                  className="shrink-0"
                >
                  <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('electronic.gapMarkersToggle')}</span>
                  <span className="font-mono text-[var(--color-text-muted)] tabular-nums">
                    {showGapMarkers
                      ? `${activeGapPairIdx + 1}/${totalGapPairs}`
                      : t('electronic.gapMarkersOff')}
                  </span>
                </Button>
              )}

              <Button
                variant="secondary"
                size="sm"
                onClick={onTriggerAddFiles}
                className="shrink-0"
              >
                <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('electronic.addFiles')}</span>
              </Button>
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <div
      data-testid="electronic-mobile-top-bar"
      data-loading={isLoading ? 'true' : 'false'}
      className="flex h-10 shrink-0 flex-nowrap items-center gap-2 overflow-x-auto border-b border-[var(--color-border)] bg-[var(--color-surface)] px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {isLoading ? (
        renderInPlaceLoadingBar(false)
      ) : (
        <>
          <span
            title={fullGroupTitle}
            data-testid="electronic-mobile-group-title"
            className="max-w-[168px] shrink-0 truncate text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-text)]"
          >
            {displayGroupTitle}
          </span>
          {bandGap && (
            <span className="shrink-0 whitespace-nowrap font-mono text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-accent)] tabular-nums">
              {bandGap.overall.isMetal
                ? compactGapLabels.metal
                : `${bandGap.overall.gapEv.toFixed(2)} eV · ${
                    bandGap.overall.isDirect
                      ? compactGapLabels.direct
                      : compactGapLabels.indirect
                  }`}
            </span>
          )}
          {hasBand && hasDos && resolvedLayout && (
            <div className="shrink-0">
              <SegmentedControl
                options={layoutOptions}
                value={resolvedLayout}
                onChange={onChangeLayoutMode}
                ariaLabel={t('electronic.plotLayoutAria')}
                size="sm"
              />
            </div>
          )}
          {hasBand && hasProjectedBand && (
            <div className="shrink-0">
              <SegmentedControl
                options={projectionOptions}
                value={projectionStyle}
                onChange={onChangeProjectionStyle}
                ariaLabel={t('electronic.projectionStyleAria')}
                size="sm"
              />
            </div>
          )}
          {activeSpinGap && !activeSpinGap.isMetal && (
            <Button
              variant={showGapMarkers ? 'secondary' : 'ghost'}
              size="sm"
              aria-pressed={showGapMarkers}
              aria-label={t('electronic.gapMarkersToggle')}
              title={t('electronic.gapMarkersToggle')}
              data-testid="electronic-compact-gap-markers-btn"
              onClick={onCycleGapMarkerPair}
              className="h-7! shrink-0 gap-1! px-2!"
            >
              <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="font-mono text-[length:var(--text-sm)] tabular-nums">
                {showGapMarkers
                  ? `${activeGapPairIdx + 1}/${totalGapPairs}`
                  : t('electronic.gapMarkersOff')}
              </span>
            </Button>
          )}
        </>
      )}
    </div>
  );
});
