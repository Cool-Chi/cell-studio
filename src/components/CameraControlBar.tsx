import { useEffect, useState } from 'react';
import { ChevronDown, RotateCcw } from 'lucide-react';
import type { BaseAxis } from '../hooks';
import { useI18n } from '../i18n';
import { useTactilePress } from '../motion';
import type { AxisPreset, ProjectionMode } from '../viewer';
import type { MobileSheetSnap } from './InspectorPanel';
import { Button, SegmentedControl, type SegmentedControlOption } from './ui';

export interface CameraControlBarProps {
  readonly projection: ProjectionMode;
  readonly activeAxisPreset: AxisPreset | null;
  readonly mobileSheetSnap?: MobileSheetSnap;
  readonly onChangeProjection: (projection: ProjectionMode) => void;
  readonly onAxisClick: (axis: BaseAxis) => void;
  readonly onResetView: () => void;
}

const AXIS_BUTTONS: readonly BaseAxis[] = ['a', 'b', 'c', 'a*', 'b*', 'c*'];

interface TactileAxisButtonProps {
  readonly axis: BaseAxis;
  readonly isActive: boolean;
  readonly label: string;
  readonly ariaLabel: string;
  readonly title: string;
  readonly tabIndex?: number;
  readonly onClick: () => void;
}

function TactileAxisButton({
  isActive,
  label,
  ariaLabel,
  title,
  tabIndex,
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
      className={`tactile-press-surface min-h-7 min-w-7 shrink-0 rounded-md px-1.5 text-[length:var(--text-sm)] font-medium leading-[1.4] whitespace-nowrap tabular-nums transition-[background-color,color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--color-surface)] ${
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
  onChangeProjection,
  onAxisClick,
  onResetView,
}: CameraControlBarProps) {
  const { t } = useI18n();
  const [mobileAxesOpen, setMobileAxesOpen] = useState(false);

  // Auto-collapse mobile axis row when entering half-sheet mode to maximize upper 3D viewport
  useEffect(() => {
    if (mobileSheetSnap === 'half') {
      setMobileAxesOpen(false);
    }
  }, [mobileSheetSnap]);

  const axesToggleTactile = useTactilePress<HTMLButtonElement>({
    onClick: () => setMobileAxesOpen((prev) => !prev),
  });

  const projectionOptions: readonly SegmentedControlOption<ProjectionMode>[] = [
    { value: 'orthographic', label: t('camera.ortho'), ariaLabel: t('camera.orthoAria') },
    { value: 'perspective', label: t('camera.persp'), ariaLabel: t('camera.perspAria') },
  ];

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
          onClick={() => onAxisClick(axis)}
        />
      );
    });

  return (
    <div
      aria-label={t('camera.barAria')}
      className="pointer-events-auto absolute left-3 top-3 z-10 flex max-w-[calc(100%-1.5rem)] flex-col rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)]/92 p-1 shadow-sm backdrop-blur-sm md:left-4 md:top-4 md:flex-row md:items-center md:gap-1 md:overflow-x-auto"
    >
      <div className="flex touch-pan-x items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:overflow-visible">
        <SegmentedControl
          options={projectionOptions}
          value={projection}
          onChange={onChangeProjection}
          ariaLabel={t('camera.projectionAria')}
          size="sm"
          className="shrink-0"
        />

        <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-[var(--color-border)]" />

        {/* Mobile (< md): Compact collapsible Axes toggle with 180deg chevron rotation */}
        <button
          ref={axesToggleTactile.ref}
          type="button"
          onPointerDown={axesToggleTactile.onPointerDown}
          onPointerMove={axesToggleTactile.onPointerMove}
          onPointerUp={axesToggleTactile.onPointerUp}
          onPointerCancel={axesToggleTactile.onPointerCancel}
          onLostPointerCapture={axesToggleTactile.onLostPointerCapture}
          onClick={axesToggleTactile.onClick}
          aria-expanded={mobileAxesOpen}
          aria-label={t('camera.axesToggleAria')}
          className={`tactile-press-surface inline-flex min-h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[length:var(--text-sm)] font-medium leading-[1.4] whitespace-nowrap transition-[background-color,color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] md:hidden ${
            mobileAxesOpen || activeAxisPreset !== null
              ? 'bg-[var(--color-accent-subtle)] text-[var(--color-text)] ring-1 ring-[var(--color-accent)]/45'
              : 'text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]'
          }`}
        >
          <span>{t('camera.axesToggle')}</span>
          {activeAxisPreset && (
            <span className="tabular-nums text-[var(--color-accent)]">{activeAxisPreset}</span>
          )}
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 transition-transform [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] ${
              mobileAxesOpen ? 'rotate-180' : 'rotate-0'
            }`}
            aria-hidden="true"
          />
        </button>

        {/* Desktop (>= md): Always-expanded crystallographic axis views */}
        <div
          role="group"
          aria-label={t('camera.axisViewsAria')}
          className="hidden shrink-0 items-center gap-0.5 md:flex"
        >
          {renderAxisButtons()}
        </div>

        <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-[var(--color-border)]" />

        <Button
          variant="ghost"
          size="sm"
          onClick={onResetView}
          aria-label={t('camera.resetAria')}
          title={t('camera.resetTitle')}
          className="min-h-7! px-2!"
        >
          <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="hidden lg:inline">{t('camera.reset')}</span>
        </Button>
      </div>

      {/* Mobile (< md): Smoothly animated collapsible second row for axis presets */}
      <div
        aria-hidden={!mobileAxesOpen || undefined}
        className={`grid transition-[grid-template-rows,opacity] [transition-duration:200ms] [transition-timing-function:var(--ease-instrument)] md:hidden ${
          mobileAxesOpen
            ? 'grid-rows-[1fr] opacity-100'
            : 'pointer-events-none grid-rows-[0fr] opacity-0'
        }`}
      >
        <div className="min-h-0 overflow-hidden">
          <div
            role="group"
            aria-label={t('camera.axisViewsAria')}
            className={`mt-1 flex touch-pan-x items-center gap-0.5 overflow-x-auto border-t border-[var(--color-border)] pt-1 transition-transform [transition-duration:200ms] [transition-timing-function:var(--ease-instrument)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${
              mobileAxesOpen ? 'translate-y-0' : '-translate-y-1.5'
            }`}
          >
            {renderAxisButtons(mobileAxesOpen ? undefined : -1)}
          </div>
        </div>
      </div>
    </div>
  );
}
