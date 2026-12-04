import { RotateCcw } from 'lucide-react';
import type { BaseAxis } from '../hooks';
import { useI18n } from '../i18n';
import type { AxisPreset, ProjectionMode } from '../viewer';
import { Button, SegmentedControl, type SegmentedControlOption } from './ui';

export interface CameraControlBarProps {
  readonly projection: ProjectionMode;
  readonly activeAxisPreset: AxisPreset | null;
  readonly onChangeProjection: (projection: ProjectionMode) => void;
  readonly onAxisClick: (axis: BaseAxis) => void;
  readonly onResetView: () => void;
}

const AXIS_BUTTONS: readonly BaseAxis[] = ['a', 'b', 'c', 'a*', 'b*', 'c*'];

export function CameraControlBar({
  projection,
  activeAxisPreset,
  onChangeProjection,
  onAxisClick,
  onResetView,
}: CameraControlBarProps) {
  const { t } = useI18n();

  const projectionOptions: readonly SegmentedControlOption<ProjectionMode>[] = [
    { value: 'orthographic', label: t('camera.ortho'), ariaLabel: t('camera.orthoAria') },
    { value: 'perspective', label: t('camera.persp'), ariaLabel: t('camera.perspAria') },
  ];

  return (
    <div
      aria-label={t('camera.barAria')}
      className="pointer-events-auto absolute left-3 top-3 z-10 flex max-w-[calc(100%-1.5rem)] items-center gap-1 overflow-x-auto rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)]/92 p-1 shadow-sm backdrop-blur-sm md:left-4 md:top-4"
    >
      <SegmentedControl
        options={projectionOptions}
        value={projection}
        onChange={onChangeProjection}
        ariaLabel={t('camera.projectionAria')}
        size="sm"
        className="shrink-0"
      />

      <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-[var(--color-border)]" />

      <div
        role="group"
        aria-label={t('camera.axisViewsAria')}
        className="flex shrink-0 items-center gap-0.5"
      >
        {AXIS_BUTTONS.map((axis) => {
          const isPos = activeAxisPreset === `+${axis}`;
          const isNeg = activeAxisPreset === `-${axis}`;
          const isActive = isPos || isNeg;
          const label = isNeg ? `-${axis}` : axis;

          return (
            <button
              key={axis}
              type="button"
              aria-pressed={isActive}
              onClick={() => onAxisClick(axis)}
              aria-label={t('camera.alignAxisAria', { axis })}
              title={t('camera.alignAxisTitle', { axis })}
              className={`min-h-7 min-w-7 shrink-0 rounded-md px-1.5 text-[length:var(--text-sm)] font-medium leading-[1.4] whitespace-nowrap tabular-nums transition-[background-color,color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--color-surface)] ${
                isActive
                  ? 'bg-[var(--color-accent-subtle)] text-[var(--color-text)] ring-1 ring-[var(--color-accent)]/45'
                  : 'text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]'
              }`.trim()}
            >
              {label}
            </button>
          );
        })}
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
  );
}
