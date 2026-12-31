import { useEffect, useRef, useState } from 'react';
import { Axis3d, Box, ChevronDown, Eye, RotateCcw, Trash2 } from 'lucide-react';
import type { InteractionMode } from '../editor';
import type { BaseAxis } from '../hooks';
import { useI18n } from '../i18n';
import {
  buildScrollMaskImage,
  computeScrollMaskState,
  useTactilePress,
} from '../motion';
import type { AxisPreset, MeasurementMode, ProjectionMode } from '../viewer';
import { normalizeWheelDeltaToPx } from './EditorToolbar';
import type { MobileSheetSnap } from './InspectorPanel';
import { Button, SegmentedControl, type SegmentedControlOption } from './ui';

const CAMERA_BAR_MASK_FADE_PX = 24;

export interface CameraControlBarProps {
  readonly projection: ProjectionMode;
  readonly activeAxisPreset: AxisPreset | null;
  readonly mobileSheetSnap?: MobileSheetSnap;
  readonly isCompactAxisBar?: boolean;
  readonly useTouchTargetSizing?: boolean;
  readonly interactionMode?: InteractionMode;
  readonly measurementMode?: MeasurementMode;
  readonly measurementCount?: number;
  readonly pendingMeasurementCount?: number;
  readonly onChangeProjection: (projection: ProjectionMode) => void;
  readonly onAxisClick: (axis: BaseAxis) => void;
  readonly onResetView: () => void;
  readonly onChangeMeasurementMode?: (mode: MeasurementMode) => void;
  readonly onClearAllMeasurements?: () => void;
}

const AXIS_BUTTONS: readonly BaseAxis[] = ['a', 'b', 'c', 'a*', 'b*', 'c*'];

interface TactileAxisButtonProps {
  readonly axis: BaseAxis;
  readonly isActive: boolean;
  readonly label: string;
  readonly ariaLabel: string;
  readonly title: string;
  readonly tabIndex?: number;
  readonly useTouchTargetSizing: boolean;
  readonly onClick: () => void;
}

function TactileAxisButton({
  isActive,
  label,
  ariaLabel,
  title,
  tabIndex,
  useTouchTargetSizing,
  onClick,
}: TactileAxisButtonProps) {
  const tactile = useTactilePress<HTMLButtonElement>({ onClick });

  return (
    <button
      ref={tactile.ref}
      type="button"
      tabIndex={tabIndex}
      aria-pressed={isActive}
      onPointerDown={tactile.onPointerDown}
      onPointerMove={tactile.onPointerMove}
      onPointerUp={tactile.onPointerUp}
      onPointerCancel={tactile.onPointerCancel}
      onLostPointerCapture={tactile.onLostPointerCapture}
      onClick={tactile.onClick}
      aria-label={ariaLabel}
      title={title}
      className={`tactile-press-surface ${
        useTouchTargetSizing ? 'min-h-9 min-w-9 px-2' : 'min-h-7 min-w-7 px-1.5'
      } shrink-0 rounded-md text-[length:var(--text-sm)] font-medium leading-[1.4] whitespace-nowrap tabular-nums transition-[background-color,color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--color-surface)] ${
        isActive
          ? 'bg-[var(--color-accent-subtle)] text-[var(--color-text)] ring-1 ring-[var(--color-accent)]/45'
          : 'text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]'
      }`.trim()}
    >
      {label}
    </button>
  );
}

export function CameraControlBar({
  projection,
  activeAxisPreset,
  mobileSheetSnap,
  isCompactAxisBar = false,
  useTouchTargetSizing = false,
  interactionMode = 'inspect',
  measurementMode = 'distance',
  measurementCount = 0,
  pendingMeasurementCount = 0,
  onChangeProjection,
  onAxisClick,
  onResetView,
  onChangeMeasurementMode,
  onClearAllMeasurements,
}: CameraControlBarProps) {
  const { t } = useI18n();
  const [compactAxesOpen, setCompactAxesOpen] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  // Auto-collapse compact axis row when entering half-sheet mode or expanding to wide bar
  useEffect(() => {
    if (mobileSheetSnap === 'half' || !isCompactAxisBar) {
      setCompactAxesOpen(false);
    }
  }, [mobileSheetSnap, isCompactAxisBar]);

  // Wheel-to-horizontal-scroll and dynamic edge fade mask for mid-width horizontal bar (900~1023px)
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const syncScrollMask = () => {
      const state = computeScrollMaskState(el.scrollLeft, el.clientWidth, el.scrollWidth);
      const mask = buildScrollMaskImage(state.fadeLeft, state.fadeRight, CAMERA_BAR_MASK_FADE_PX);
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
  }, [isCompactAxisBar, useTouchTargetSizing, activeAxisPreset]);

  const axesToggleTactile = useTactilePress<HTMLButtonElement>({
    onClick: () => setCompactAxesOpen((prev) => !prev),
  });

  const projectionOptions: readonly SegmentedControlOption<ProjectionMode>[] = [
    {
      value: 'orthographic',
      label: t('camera.ortho'),
      icon: <Box aria-hidden="true" />,
      ariaLabel: t('camera.orthoAria'),
      title: t('camera.orthoAria'),
    },
    {
      value: 'perspective',
      label: t('camera.persp'),
      icon: <Eye aria-hidden="true" />,
      ariaLabel: t('camera.perspAria'),
      title: t('camera.perspAria'),
    },
  ];

  const measurementModeOptions: readonly SegmentedControlOption<MeasurementMode>[] = [
    {
      value: 'distance',
      label: isCompactAxisBar ? t('camera.measureDistanceShort') : t('camera.measureDistance'),
      ariaLabel: t('camera.measureDistance'),
      title: t('camera.measureDistance'),
    },
    {
      value: 'angle',
      label: isCompactAxisBar ? t('camera.measureAngleShort') : t('camera.measureAngle'),
      ariaLabel: t('camera.measureAngle'),
      title: t('camera.measureAngle'),
    },
  ];

  const hasAnyMeasurement = measurementCount > 0 || pendingMeasurementCount > 0;
  const targetPointCount = measurementMode === 'angle' ? 3 : 2;
  const fullProgressLabel = t('camera.measureProgress', {
    count: pendingMeasurementCount,
    target: targetPointCount,
  });
  const displayProgressLabel = isCompactAxisBar
    ? `${pendingMeasurementCount}/${targetPointCount}`
    : fullProgressLabel;
  const clearButtonLabel =
    measurementCount > 0
      ? t('camera.clearMeasurementsCount', { count: measurementCount })
      : t('camera.clearMeasurements');

  const renderAxisButtons = (tabIndex?: number) =>
    AXIS_BUTTONS.map((axis) => {
      const isPos = activeAxisPreset === `+${axis}`;
      const isNeg = activeAxisPreset === `-${axis}`;
      const isActive = isPos || isNeg;
      const label = isNeg ? `-${axis}` : axis;

      return (
        <TactileAxisButton
          key={axis}
          axis={axis}
          isActive={isActive}
          label={label}
          ariaLabel={t('camera.alignAxisAria', { axis })}
          title={t('camera.alignAxisTitle', { axis })}
          tabIndex={tabIndex}
          useTouchTargetSizing={useTouchTargetSizing}
          onClick={() => onAxisClick(axis)}
        />
      );
    });

  return (
    <div
      data-compact-axis-bar={isCompactAxisBar ? 'true' : 'false'}
      className={`pointer-events-none absolute z-10 flex max-w-[calc(100%-1.5rem)] flex-col items-start gap-1.5 ${
        isCompactAxisBar ? 'left-3 top-3' : 'left-4 top-4'
      }`}
    >
      <div
        aria-label={t('camera.barAria')}
        className={`pointer-events-auto flex max-w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)]/92 p-1 shadow-sm backdrop-blur-sm ${
          isCompactAxisBar ? 'flex-col' : 'flex-row items-center overflow-hidden'
        }`}
      >
        <div
          ref={scrollContainerRef}
          data-testid="camera-bar-scroll"
          className="flex min-w-0 flex-1 touch-pan-x items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          <SegmentedControl
            options={projectionOptions}
            value={projection}
            onChange={onChangeProjection}
            ariaLabel={t('camera.projectionAria')}
            size={useTouchTargetSizing ? 'md' : 'sm'}
            iconOnly={isCompactAxisBar}
            className={
              isCompactAxisBar && useTouchTargetSizing
                ? 'shrink-0 [&>button]:min-h-9! [&>button]:min-w-9! [&>button]:px-2!'
                : 'shrink-0'
            }
          />

          <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-[var(--color-border)]" />

          {isCompactAxisBar ? (
            <button
              ref={axesToggleTactile.ref}
              type="button"
              onPointerDown={axesToggleTactile.onPointerDown}
              onPointerMove={axesToggleTactile.onPointerMove}
              onPointerUp={axesToggleTactile.onPointerUp}
              onPointerCancel={axesToggleTactile.onPointerCancel}
              onLostPointerCapture={axesToggleTactile.onLostPointerCapture}
              onClick={axesToggleTactile.onClick}
              aria-expanded={compactAxesOpen}
              aria-label={t('camera.axesToggleAria')}
              title={t('camera.axesToggleAria')}
              data-testid="camera-axes-toggle-btn"
              className={`tactile-press-surface inline-flex ${
                useTouchTargetSizing ? 'min-h-9 min-w-9 px-2.5' : 'min-h-7 px-2'
              } shrink-0 items-center gap-1 rounded-md text-[length:var(--text-sm)] font-medium leading-[1.4] whitespace-nowrap transition-[background-color,color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                compactAxesOpen || activeAxisPreset !== null
                  ? 'bg-[var(--color-accent-subtle)] text-[var(--color-text)] ring-1 ring-[var(--color-accent)]/45'
                  : 'text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]'
              }`}
            >
              <Axis3d className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('camera.axesToggle')}</span>
              {activeAxisPreset && (
                <span className="tabular-nums text-[var(--color-accent)]">{activeAxisPreset}</span>
              )}
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 transition-transform [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] ${
                  compactAxesOpen ? 'rotate-180' : 'rotate-0'
                }`}
                aria-hidden="true"
              />
            </button>
          ) : (
            <div
              role="group"
              aria-label={t('camera.axisViewsAria')}
              className="flex shrink-0 items-center gap-0.5"
            >
              {renderAxisButtons()}
            </div>
          )}

          <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-[var(--color-border)]" />

          <Button
            variant="ghost"
            size="sm"
            onClick={onResetView}
            aria-label={t('camera.resetAria')}
            title={t('camera.resetTitle')}
            data-testid="camera-reset-btn"
            className={
              useTouchTargetSizing ? 'min-h-9! min-w-9! px-2.5!' : 'min-h-7! px-2!'
            }
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden xl:inline">{t('camera.reset')}</span>
          </Button>
        </div>

        {isCompactAxisBar && (
          <div
            aria-hidden={!compactAxesOpen || undefined}
            className={`grid transition-[grid-template-rows,opacity] [transition-duration:200ms] [transition-timing-function:var(--ease-instrument)] ${
              compactAxesOpen
                ? 'grid-rows-[1fr] opacity-100'
                : 'pointer-events-none grid-rows-[0fr] opacity-0'
            }`}
          >
            <div className="min-h-0 overflow-hidden">
              <div
                role="group"
                aria-label={t('camera.axisViewsAria')}
                className={`mt-1 flex touch-pan-x items-center gap-0.5 overflow-x-auto border-t border-[var(--color-border)] pt-1 transition-transform [transition-duration:200ms] [transition-timing-function:var(--ease-instrument)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${
                  compactAxesOpen ? 'translate-y-0' : '-translate-y-1.5'
                }`}
              >
                {renderAxisButtons(compactAxesOpen ? undefined : -1)}
              </div>
            </div>
          </div>
        )}
      </div>

      {interactionMode === 'measure' ? (
        <div
          role="region"
          aria-label={t('camera.measureBarAria')}
          data-testid="measure-subbar"
          data-single-line="true"
          className="pointer-events-auto flex max-w-full touch-pan-x flex-nowrap items-center gap-1.5 overflow-x-auto rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)]/92 p-1 shadow-sm backdrop-blur-sm [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          <div data-testid="measure-submode-control" className="shrink-0">
            <SegmentedControl
              options={measurementModeOptions}
              value={measurementMode}
              onChange={(next) => onChangeMeasurementMode?.(next)}
              ariaLabel={t('camera.measureModeAria')}
              size={useTouchTargetSizing ? 'md' : 'sm'}
              className={
                isCompactAxisBar && useTouchTargetSizing
                  ? '[&>button]:min-h-9! [&>button]:px-2.5!'
                  : undefined
              }
            />
          </div>

          <span
            data-testid="measure-pending-progress"
            title={fullProgressLabel}
            aria-label={fullProgressLabel}
            className="shrink-0 px-1.5 text-[length:var(--text-sm)] font-medium leading-[1.4] whitespace-nowrap text-[var(--color-text-muted)] tabular-nums"
          >
            {displayProgressLabel}
          </span>

          {hasAnyMeasurement && onClearAllMeasurements && (
            <>
              <span aria-hidden="true" className="h-5 w-px shrink-0 bg-[var(--color-border)]" />
              <Button
                variant="ghost"
                size="sm"
                iconOnly={isCompactAxisBar && measurementCount === 0}
                onClick={onClearAllMeasurements}
                aria-label={t('camera.clearMeasurementsAria')}
                title={t('camera.clearMeasurementsAria')}
                data-testid="clear-measurements-btn"
                data-touch-target={useTouchTargetSizing ? 'true' : undefined}
                className={`${
                  useTouchTargetSizing
                    ? isCompactAxisBar
                      ? 'min-h-9! min-w-9! px-2!'
                      : 'min-h-9! px-2.5!'
                    : isCompactAxisBar
                      ? 'min-h-7! min-w-7! px-2!'
                      : 'min-h-7! px-2!'
                } shrink-0 text-[var(--color-danger)] hover:bg-[var(--color-danger-subtle)] hover:text-[var(--color-danger)]`}
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {isCompactAxisBar ? (
                  measurementCount > 0 ? (
                    <span className="tabular-nums">{measurementCount}</span>
                  ) : null
                ) : (
                  <span>{clearButtonLabel}</span>
                )}
              </Button>
            </>
          )}
        </div>
      ) : (
        hasAnyMeasurement &&
        onClearAllMeasurements && (
          <div
            role="region"
            aria-label={t('camera.measureBarAria')}
            data-testid="measure-clear-bar"
            className="pointer-events-auto flex max-w-full items-center rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)]/92 p-1 shadow-sm backdrop-blur-sm"
          >
            <Button
              variant="ghost"
              size="sm"
              onClick={onClearAllMeasurements}
              aria-label={t('camera.clearMeasurementsAria')}
              title={t('camera.clearMeasurementsAria')}
              data-testid="clear-measurements-btn"
              className={`${
                useTouchTargetSizing ? 'min-h-9! px-2.5!' : 'min-h-7! px-2!'
              } text-[var(--color-danger)] hover:bg-[var(--color-danger-subtle)] hover:text-[var(--color-danger)]`}
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{clearButtonLabel}</span>
            </Button>
          </div>
        )
      )}
    </div>
  );
}
