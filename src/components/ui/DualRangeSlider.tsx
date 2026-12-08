import {
  useCallback,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { clampDualRange } from '../../analysis/electronic';

export interface DualRangeSliderProps {
  readonly label: string;
  readonly value: readonly [number, number];
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly minGap?: number;
  readonly onChange: (next: readonly [number, number]) => void;
  readonly formatRange?: (value: readonly [number, number]) => string;
  readonly formatBound?: (value: number) => string;
  readonly minThumbAriaLabel: string;
  readonly maxThumbAriaLabel: string;
  readonly resetAction?: ReactNode;
  readonly disabled?: boolean;
  readonly className?: string;
}

function snapToStep(raw: number, min: number, step: number): number {
  if (!Number.isFinite(step) || step <= 0) return raw;
  const snapped = min + Math.round((raw - min) / step) * step;
  const decimals = step < 1 ? Math.min(4, Math.ceil(-Math.log10(step))) : 0;
  const factor = Math.pow(10, decimals);
  return Math.round(snapped * factor) / factor;
}

/**
 * Reusable dual-thumb range slider matching `.instrument-slider` styling.
 * Supports pointer capture drag, click-to-jump nearest thumb, keyboard stepping,
 * touch-action locking, and non-crossover gap clamping via `clampDualRange`.
 */
export function DualRangeSlider({
  label,
  value,
  min,
  max,
  step = 0.1,
  minGap = 0.5,
  onChange,
  formatRange,
  formatBound,
  minThumbAriaLabel,
  maxThumbAriaLabel,
  resetAction,
  disabled = false,
  className = '',
}: DualRangeSliderProps) {
  const labelId = useId();
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [draggingThumb, setDraggingThumb] = useState<'min' | 'max' | null>(null);
  const draggingThumbRef = useRef<'min' | 'max' | null>(null);
  const activePointerIdRef = useRef<number | null>(null);

  const safeMax = max > min ? max : min + Math.max(minGap, 1);
  const clamped = clampDualRange(value[0], value[1], min, safeMax, minGap);
  const span = safeMax - min;
  const lowPct = Math.max(0, Math.min(100, ((clamped[0] - min) / span) * 100));
  const highPct = Math.max(0, Math.min(100, ((clamped[1] - min) / span) * 100));

  const clientXToValue = useCallback(
    (clientX: number): number => {
      const track = trackRef.current;
      if (!track) return clamped[0];
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return clamped[0];
      const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      return snapToStep(min + frac * span, min, step);
    },
    [clamped, min, span, step],
  );

  const commitThumbValue = useCallback(
    (thumb: 'min' | 'max', rawVal: number) => {
      const snapped = snapToStep(rawVal, min, step);
      const next =
        thumb === 'min'
          ? clampDualRange(snapped, clamped[1], min, safeMax, minGap, 'min')
          : clampDualRange(clamped[0], snapped, min, safeMax, minGap, 'max');
      if (next[0] !== clamped[0] || next[1] !== clamped[1]) {
        onChange(next);
      }
    },
    [clamped, min, minGap, onChange, safeMax, step],
  );

  const startDrag = useCallback(
    (thumb: 'min' | 'max', event: PointerEvent<HTMLElement>) => {
      if (disabled) return;
      event.preventDefault();
      event.stopPropagation();
      draggingThumbRef.current = thumb;
      activePointerIdRef.current = event.pointerId;
      setDraggingThumb(thumb);
      try {
        trackRef.current?.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic or detached pointer events may not support capture
      }
      const nextVal = clientXToValue(event.clientX);
      commitThumbValue(thumb, nextVal);
    },
    [clientXToValue, commitThumbValue, disabled],
  );

  const handleTrackPointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (disabled) return;
      const pointerVal = clientXToValue(event.clientX);
      const distLow = Math.abs(pointerVal - clamped[0]);
      const distHigh = Math.abs(pointerVal - clamped[1]);
      const nearest: 'min' | 'max' =
        distLow < distHigh || (distLow === distHigh && pointerVal <= clamped[0]) ? 'min' : 'max';
      startDrag(nearest, event);
    },
    [clamped, clientXToValue, disabled, startDrag],
  );

  const handleTrackPointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const thumb = draggingThumbRef.current;
      if (!thumb || activePointerIdRef.current !== event.pointerId) return;
      event.preventDefault();
      const nextVal = clientXToValue(event.clientX);
      commitThumbValue(thumb, nextVal);
    },
    [clientXToValue, commitThumbValue],
  );

  const endDrag = useCallback((event: PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    draggingThumbRef.current = null;
    activePointerIdRef.current = null;
    setDraggingThumb(null);
    try {
      if (trackRef.current?.hasPointerCapture(event.pointerId)) {
        trackRef.current.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore release failures
    }
  }, []);

  const handleThumbKeyDown = useCallback(
    (thumb: 'min' | 'max', event: KeyboardEvent<HTMLButtonElement>) => {
      if (disabled) return;
      const current = thumb === 'min' ? clamped[0] : clamped[1];
      let delta = 0;
      if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
        delta = step;
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
        delta = -step;
      } else if (event.key === 'PageUp') {
        delta = step * 10;
      } else if (event.key === 'PageDown') {
        delta = -step * 10;
      } else if (event.key === 'Home') {
        event.preventDefault();
        commitThumbValue(thumb, min);
        return;
      } else if (event.key === 'End') {
        event.preventDefault();
        commitThumbValue(thumb, safeMax);
        return;
      } else {
        return;
      }
      event.preventDefault();
      commitThumbValue(thumb, current + delta);
    },
    [clamped, commitThumbValue, disabled, min, safeMax, step],
  );

  const rangeDisplay = formatRange
    ? formatRange(clamped)
    : `${clamped[0].toFixed(1)} to ${clamped[1].toFixed(1)}`;
  const boundMinText = formatBound ? formatBound(min) : `${min.toFixed(1)}`;
  const boundMaxText = formatBound ? formatBound(safeMax) : `${safeMax.toFixed(1)}`;

  return (
    <div className={`space-y-1.5 ${className}`.trim()}>
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span
          id={labelId}
          className={`min-w-0 text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)] ${
            disabled ? 'opacity-60' : ''
          }`.trim()}
        >
          {label}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          <span
            className={`font-mono text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-text)] tabular-nums ${
              disabled ? 'opacity-60' : ''
            }`.trim()}
          >
            {rangeDisplay}
          </span>
          {resetAction}
        </div>
      </div>

      {/* Interactive Dual-Thumb Track */}
      <div
        ref={trackRef}
        role="group"
        aria-labelledby={labelId}
        onPointerDown={handleTrackPointerDown}
        onPointerMove={handleTrackPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className={`relative flex h-9 touch-none select-none items-center ${
          disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'
        }`}
      >
        {/* Rail Background */}
        <div className="pointer-events-none relative h-1 w-full rounded-full bg-[var(--color-border-strong)]">
          {/* Active Selected Span */}
          <div
            className="absolute top-0 bottom-0 rounded-full bg-[var(--color-accent)]"
            style={{
              left: `${lowPct}%`,
              width: `${Math.max(0, highPct - lowPct)}%`,
            }}
          />
        </div>

        {/* Lower Bound Thumb */}
        <button
          type="button"
          role="slider"
          tabIndex={disabled ? -1 : 0}
          disabled={disabled}
          aria-label={minThumbAriaLabel}
          aria-valuemin={min}
          aria-valuemax={Number((clamped[1] - minGap).toFixed(3))}
          aria-valuenow={clamped[0]}
          aria-valuetext={formatBound ? formatBound(clamped[0]) : `${clamped[0].toFixed(1)}`}
          onPointerDown={(e) => startDrag('min', e)}
          onKeyDown={(e) => handleThumbKeyDown('min', e)}
          style={{ left: `${lowPct}%` }}
          className={`group absolute top-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center rounded-full focus-visible:outline-none ${
            draggingThumb === 'min' ? 'z-20' : 'z-10'
          }`}
        >
          <span
            className={`block h-3.5 w-3.5 rounded-full border-2 border-[var(--color-surface)] bg-[var(--color-accent)] shadow-sm transition-transform [transition-duration:var(--duration-ui)] group-hover:scale-[1.12] group-focus-visible:ring-2 group-focus-visible:ring-[var(--color-accent)] group-focus-visible:ring-offset-1 ${
              draggingThumb === 'min' ? 'scale-[1.16]' : ''
            }`}
          />
        </button>

        {/* Upper Bound Thumb */}
        <button
          type="button"
          role="slider"
          tabIndex={disabled ? -1 : 0}
          disabled={disabled}
          aria-label={maxThumbAriaLabel}
          aria-valuemin={Number((clamped[0] + minGap).toFixed(3))}
          aria-valuemax={safeMax}
          aria-valuenow={clamped[1]}
          aria-valuetext={formatBound ? formatBound(clamped[1]) : `${clamped[1].toFixed(1)}`}
          onPointerDown={(e) => startDrag('max', e)}
          onKeyDown={(e) => handleThumbKeyDown('max', e)}
          style={{ left: `${highPct}%` }}
          className={`group absolute top-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center rounded-full focus-visible:outline-none ${
            draggingThumb === 'max' ? 'z-20' : 'z-10'
          }`}
        >
          <span
            className={`block h-3.5 w-3.5 rounded-full border-2 border-[var(--color-surface)] bg-[var(--color-accent)] shadow-sm transition-transform [transition-duration:var(--duration-ui)] group-hover:scale-[1.12] group-focus-visible:ring-2 group-focus-visible:ring-[var(--color-accent)] group-focus-visible:ring-offset-1 ${
              draggingThumb === 'max' ? 'scale-[1.16]' : ''
            }`}
          />
        </button>
      </div>

      {/* Dataset Bound Footers */}
      <div
        aria-hidden="true"
        className="flex items-center justify-between font-mono text-[length:var(--text-sm)] leading-[1.3] text-[var(--color-text-muted)] tabular-nums"
      >
        <span>{boundMinText}</span>
        <span>{boundMaxText}</span>
      </div>
    </div>
  );
}
