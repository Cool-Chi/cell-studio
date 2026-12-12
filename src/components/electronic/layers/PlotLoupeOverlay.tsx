import { memo, type ReactNode } from 'react';
import type { usePlotPointerLoupe } from '../usePlotPointerLoupe';

export type PlotLoupeMetrics = NonNullable<
  ReturnType<typeof usePlotPointerLoupe>['loupeMetrics']
>;

export interface PlotLoupeOverlayProps {
  readonly loupeMetrics: PlotLoupeMetrics;
  readonly loupeAriaLabel: string;
  readonly children: ReactNode;
}

/**
 * Circular 2.5x lossless vector magnifier loupe overlay (Desktop Shift-hold /
 * Pen -36px / Touch -104px, viewport-fixed z-40) with centered precision reticle.
 */
export const PlotLoupeOverlay = memo(function PlotLoupeOverlay({
  loupeMetrics,
  loupeAriaLabel,
  children,
}: PlotLoupeOverlayProps) {
  return (
    <div
      role="img"
      aria-label={loupeAriaLabel}
      data-testid="electronic-plot-loupe"
      className="pointer-events-none fixed top-0 left-0 z-40 overflow-hidden rounded-full border-[1.5px] border-[var(--color-border-strong)] bg-[var(--color-canvas)] shadow-2xl ring-1 ring-[var(--color-accent)]/35"
      style={{
        width: loupeMetrics.diameter,
        height: loupeMetrics.diameter,
        transform: `translate3d(${loupeMetrics.screenPos.left}px, ${loupeMetrics.screenPos.top}px, 0)`,
      }}
    >
      <svg
        viewBox={loupeMetrics.magVb.viewBoxAttr}
        width={loupeMetrics.diameter}
        height={loupeMetrics.diameter}
        aria-hidden="true"
        className="block h-full w-full"
      >
        {children}
      </svg>

      {/* Subtle Center Precision Crosshair */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex items-center justify-center"
      >
        <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-[var(--color-accent)]/35" />
        <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-[var(--color-accent)]/35" />
        <div className="h-1.5 w-1.5 rounded-full border border-[var(--color-accent)]/80 bg-[var(--color-surface)]/80" />
      </div>
    </div>
  );
});
