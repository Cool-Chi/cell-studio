import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart2,
  Columns2,
  Crosshair,
  Minus,
  Palette,
  Spline,
  Upload,
  X,
} from 'lucide-react';
import type {
  BandGapResult,
  BandProjectionStyle,
  PlotLayoutMode,
  SpinGapInfo,
} from '../../analysis/electronic';
import type { ElectronicParseProgress, HeaderTier } from '../../hooks';
import { useI18n } from '../../i18n';
import { buildScrollMaskImage, computeScrollMaskState } from '../../motion';
import { formatLeafGroupName } from '../AppHeader';
import { normalizeWheelDeltaToPx } from '../EditorToolbar';
import { Button, SegmentedControl, type SegmentedControlOption } from '../ui';

export const ELECTRONIC_TOPBAR_FULL_WIDTH_PX = 920;
const TOPBAR_MASK_FADE_PX = 28;

export function resolveElectronicTopBarFullLabelMode(
  barWidth: number | null,
  headerTier: HeaderTier,
): boolean {
  if (barWidth !== null && Number.isFinite(barWidth) && barWidth > 0) {
    return barWidth >= ELECTRONIC_TOPBAR_FULL_WIDTH_PX;
  }
  return headerTier === 'wide';
}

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
 * Fixed-height top instrument bar driven by actual container width (`ResizeObserver`,
 * >= 920px full labels / < 920px icon-only + compact gap toggle) with 0px-jump
 * in-place PROCAR streaming progress replacement and wheel horizontal scroll fallback.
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
  const barRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [barWidth, setBarWidth] = useState<number | null>(null);

  const shouldRenderBar = (!hasData && isLoading) || (hasData && (!zenMode || isLoading));
  const isFullLabelMode = resolveElectronicTopBarFullLabelMode(barWidth, headerTier);

  // Measure actual canvas top-bar container width via ResizeObserver
  useEffect(() => {
    if (!shouldRenderBar) return;
    const el = barRef.current;
    if (!el) return;

    const updateWidth = (rawWidth: number) => {
      if (!Number.isFinite(rawWidth) || rawWidth <= 0) return;
      const rounded = Math.round(rawWidth);
      setBarWidth((prev) => (prev === rounded ? prev : rounded));
    };

    const initialWidth = typeof el.clientWidth === 'number' ? el.clientWidth : 0;
    updateWidth(initialWidth);

    if (typeof ResizeObserver === 'undefined') {
      return;
    }

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      const measured =
        entry && entry.contentRect && entry.contentRect.width > 0
          ? entry.contentRect.width
          : typeof el.clientWidth === 'number'
            ? el.clientWidth
            : 0;
      updateWidth(measured);
    });

    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [shouldRenderBar]);

  // Wheel-to-horizontal-scroll and dynamic left/right edge fade masks for ultra-narrow safety
  useEffect(() => {
    if (!shouldRenderBar || isLoading) return;
    const el = scrollContainerRef.current;
    if (!el) return;

    const syncScrollMask = () => {
      const state = computeScrollMaskState(el.scrollLeft, el.clientWidth, el.scrollWidth);
      const mask = buildScrollMaskImage(state.fadeLeft, state.fadeRight, TOPBAR_MASK_FADE_PX);
      el.style.maskImage = mask;
      el.style.webkitMaskImage = mask;
    };

    const handleWheel = (event: WheelEvent) => {
      const overflowX = el.scrollWidth - el.clientWidth;
      if (overflowX <= 2) return;

      const absY = Math.abs(event.deltaY);
      const absX = Math.abs(event.deltaX);

      if (absY > absX && event.deltaY !== 0) {
        const deltaPx = normalizeWheelDeltaToPx(event.deltaY, event.deltaMode, el.clientWidth);
        if (deltaPx !== 0) {
          event.preventDefault();
          event.stopPropagation();
          el.scrollLeft += deltaPx;
        }
        return;
      }

      if (absX > 0) {
        event.stopPropagation();
      }
    };

    syncScrollMask();
    el.addEventListener('scroll', syncScrollMask, { passive: true });
    el.addEventListener('wheel', handleWheel, { passive: false });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(syncScrollMask);
      resizeObserver.observe(el);
    }

    return () => {
      el.removeEventListener('scroll', syncScrollMask);
      el.removeEventListener('wheel', handleWheel);
      resizeObserver?.disconnect();
    };
  }, [
    shouldRenderBar,
    isLoading,
    isFullLabelMode,
    hasBand,
    hasDos,
    hasProjectedBand,
    showGapMarkers,
    groupName,
    bandGap,
  ]);

  const layoutOptions = useMemo<readonly SegmentedControlOption<PlotLayoutMode>[]>(
    () => [
      {
        value: 'linked',
        label: t('electronic.layoutLinked'),
        icon: <Columns2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
      {
        value: 'band',
        label: t('electronic.layoutBand'),
        icon: <Activity className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
      {
        value: 'dos',
        label: t('electronic.layoutDos'),
        icon: <BarChart2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
    ],
    [t],
  );

  const projectionOptions = useMemo<readonly SegmentedControlOption<BandProjectionStyle>[]>(
    () => [
      {
        value: 'plain',
        label: t('electronic.projPlain'),
        icon: <Minus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
      {
        value: 'colorline',
        label: t('electronic.projColorline'),
        icon: <Palette className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
      {
        value: 'fatband',
        label: t('electronic.projFatband'),
        icon: <Spline className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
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

  const renderInPlaceLoadingBar = (fullMode: boolean) => (
    <div
      aria-live="polite"
      data-testid="electronic-inline-progress"
      className="flex min-w-0 flex-1 items-center gap-3"
    >
      <span
        title={loadingStatusLabel}
        className={`min-w-0 shrink truncate text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)] tabular-nums ${
          fullMode ? 'max-w-[300px]' : 'max-w-[168px]'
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
        iconOnly={!fullMode}
        onClick={onCancelLoad}
        aria-label={t('electronic.cancelParse')}
        title={t('electronic.cancelParse')}
        data-testid="electronic-inline-cancel-btn"
        data-icon-only={!fullMode ? 'true' : 'false'}
        className={fullMode ? 'h-7! shrink-0 px-2.5!' : 'h-7! w-7! shrink-0'}
      >
        <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {fullMode && <span>{t('electronic.cancelParse')}</span>}
      </Button>
    </div>
  );

  if (!shouldRenderBar) {
    return null;
  }

  const barTestId =
    headerTier === 'wide' ? 'electronic-desktop-top-bar' : 'electronic-mobile-top-bar';
  const titleTestId =
    headerTier === 'wide' ? 'electronic-desktop-group-title' : 'electronic-mobile-group-title';

  // Empty-state initial load bar
  if (!hasData) {
    return (
      <div
        ref={barRef}
        data-testid={barTestId}
        data-loading="true"
        data-bar-density={isFullLabelMode ? 'full' : 'compact'}
        className={`flex shrink-0 flex-nowrap items-center border-b border-[var(--color-border)] bg-[var(--color-surface)] ${
          isFullLabelMode ? 'h-11 gap-2.5 px-5' : 'h-10 gap-2 px-3'
        }`}
      >
        {renderInPlaceLoadingBar(isFullLabelMode)}
      </div>
    );
  }

  const gapMarkerStatusText = showGapMarkers
    ? `${activeGapPairIdx + 1}/${totalGapPairs}`
    : t('electronic.gapMarkersOff');
  const gapMarkerTooltip = `${t('electronic.gapMarkersToggle')} (${gapMarkerStatusText})`;

  return (
    <div
      ref={barRef}
      data-testid={barTestId}
      data-loading={isLoading ? 'true' : 'false'}
      data-bar-density={isFullLabelMode ? 'full' : 'compact'}
      className={`flex shrink-0 flex-nowrap items-center border-b border-[var(--color-border)] bg-[var(--color-surface)] ${
        isFullLabelMode ? 'h-11 px-5' : 'h-10 px-3'
      }`}
    >
      {isLoading ? (
        renderInPlaceLoadingBar(isFullLabelMode)
      ) : (
        <div
          ref={scrollContainerRef}
          data-testid="electronic-top-bar-scroll"
          className={`flex min-w-0 flex-1 touch-pan-x flex-nowrap items-center justify-between overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${
            isFullLabelMode ? 'gap-2.5' : 'gap-2'
          }`}
        >
          <div className="flex min-w-0 shrink items-baseline gap-2">
            {headerTier === 'wide' ? (
              <h1
                title={fullGroupTitle}
                data-testid={titleTestId}
                className={`truncate font-semibold leading-[1.4] text-[var(--color-text)] ${
                  isFullLabelMode
                    ? 'text-[length:var(--text-body)]'
                    : 'max-w-[168px] text-[length:var(--text-sm)]'
                }`}
              >
                {displayGroupTitle}
              </h1>
            ) : (
              <span
                title={fullGroupTitle}
                data-testid={titleTestId}
                className={`truncate font-semibold leading-[1.4] text-[var(--color-text)] ${
                  isFullLabelMode
                    ? 'text-[length:var(--text-body)]'
                    : 'max-w-[168px] text-[length:var(--text-sm)]'
                }`}
              >
                {displayGroupTitle}
              </span>
            )}
            {bandGap && (
              <span className="shrink-0 whitespace-nowrap font-mono text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-accent)] tabular-nums">
                {isFullLabelMode
                  ? formatGapSummary(bandGap.overall, gapLabels)
                  : bandGap.overall.isMetal
                    ? compactGapLabels.metal
                    : `${bandGap.overall.gapEv.toFixed(2)} eV · ${
                        bandGap.overall.isDirect
                          ? compactGapLabels.direct
                          : compactGapLabels.indirect
                      }`}
              </span>
            )}
          </div>

          <div
            className={`flex shrink-0 flex-nowrap items-center ${
              isFullLabelMode ? 'gap-2' : 'gap-1.5'
            }`}
          >
            {hasBand && hasDos && resolvedLayout && (
              <SegmentedControl
                options={layoutOptions}
                value={resolvedLayout}
                onChange={onChangeLayoutMode}
                ariaLabel={t('electronic.plotLayoutAria')}
                size="sm"
                iconOnly={!isFullLabelMode}
              />
            )}

            {hasBand && hasProjectedBand && (
              <SegmentedControl
                options={projectionOptions}
                value={projectionStyle}
                onChange={onChangeProjectionStyle}
                ariaLabel={t('electronic.projectionStyleAria')}
                size="sm"
                iconOnly={!isFullLabelMode}
              />
            )}

            {activeSpinGap && !activeSpinGap.isMetal && (
              <Button
                variant={showGapMarkers ? 'secondary' : 'ghost'}
                size="sm"
                aria-pressed={showGapMarkers}
                aria-label={gapMarkerTooltip}
                title={gapMarkerTooltip}
                data-testid={
                  isFullLabelMode
                    ? 'electronic-gap-markers-btn'
                    : 'electronic-compact-gap-markers-btn'
                }
                data-gap-markers-mode={isFullLabelMode ? 'full' : 'compact'}
                onClick={onCycleGapMarkerPair}
                className={isFullLabelMode ? 'shrink-0' : 'h-7! shrink-0 gap-1! px-2!'}
              >
                <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {isFullLabelMode && <span>{t('electronic.gapMarkersToggle')}</span>}
                <span className="font-mono text-[length:var(--text-sm)] text-[var(--color-text-muted)] tabular-nums">
                  {gapMarkerStatusText}
                </span>
              </Button>
            )}

            <Button
              variant="secondary"
              size="sm"
              iconOnly={!isFullLabelMode}
              onClick={onTriggerAddFiles}
              aria-label={t('electronic.addFiles')}
              title={t('electronic.addFiles')}
              data-testid="electronic-add-files-btn"
              data-icon-only={!isFullLabelMode ? 'true' : 'false'}
              className={isFullLabelMode ? 'shrink-0' : 'h-7! w-7! shrink-0'}
            >
              <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {isFullLabelMode && <span>{t('electronic.addFiles')}</span>}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
});
