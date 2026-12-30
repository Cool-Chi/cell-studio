import {
  forwardRef,
  memo,
  useImperativeHandle,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { useI18n } from '../i18n';
import type { MeasurementOverlayItem } from '../renderer';

export interface MeasurementOverlayLayerHandle {
  readonly syncOverlays: (items: readonly MeasurementOverlayItem[]) => void;
}

export interface MeasurementOverlayLayerProps {
  readonly zenMode?: boolean;
  readonly onRemoveMeasurement?: (id: string) => void;
}

function buildOverlayStructureSignature(items: readonly MeasurementOverlayItem[]): string {
  if (items.length === 0) return '';
  let sig = '';
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i]!;
    if (i > 0) sig += '|';
    sig += `${it.id}:${it.measurementId ?? ''}:${it.kind}:${it.text}`;
  }
  return sig;
}

function formatOverlayTransform(x: number, y: number): string {
  return `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;
}

/**
 * Isolated memoized 2D measurement badge overlay layer (ADR-015, ADR-084).
 *
 * Updates badge positions directly via DOM refs when the structural list of labels
 * is unchanged (60fps camera orbiting triggers zero React setState or parent re-renders).
 * Each persisted measurement badge renders a compact `×` close button that blocks pointer
 * propagation so OrbitControls and WebGL picking are never triggered.
 */
export const MeasurementOverlayLayer = memo(
  forwardRef<MeasurementOverlayLayerHandle, MeasurementOverlayLayerProps>(
    function MeasurementOverlayLayer({ zenMode = false, onRemoveMeasurement }, ref) {
      const { t } = useI18n();
      const [items, setItems] = useState<readonly MeasurementOverlayItem[]>([]);
      const structureSigRef = useRef<string>('');
      const latestItemsRef = useRef<readonly MeasurementOverlayItem[]>([]);
      const nodeMapRef = useRef<Map<string, HTMLDivElement>>(new Map());

      useImperativeHandle(
        ref,
        () => ({
          syncOverlays(nextItems: readonly MeasurementOverlayItem[]) {
            latestItemsRef.current = nextItems;
            const nextSig = buildOverlayStructureSignature(nextItems);
            if (nextSig === structureSigRef.current) {
              const nodes = nodeMapRef.current;
              for (let i = 0; i < nextItems.length; i += 1) {
                const it = nextItems[i]!;
                const el = nodes.get(it.id);
                if (el) {
                  el.style.transform = formatOverlayTransform(it.x, it.y);
                }
              }
              return;
            }
            structureSigRef.current = nextSig;
            setItems(nextItems);
          },
        }),
        [],
      );

      // Prefer latest ref coordinates if React re-renders (e.g. Zen mode toggle) after ref-only motion
      const renderItems =
        latestItemsRef.current.length === items.length ? latestItemsRef.current : items;

      if (renderItems.length === 0) {
        return null;
      }

      const handleClosePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
        event.stopPropagation();
      };

      const handleCloseClick = (event: MouseEvent<HTMLButtonElement>, measurementId: string) => {
        event.stopPropagation();
        onRemoveMeasurement?.(measurementId);
      };

      return (
        <div
          data-testid="measurement-overlay-layer"
          className="pointer-events-none absolute inset-0 overflow-hidden"
        >
          {renderItems.map((item) => {
            if (item.kind === 'point') {
              return (
                <div
                  key={item.id}
                  ref={(el) => {
                    if (el) {
                      nodeMapRef.current.set(item.id, el);
                    } else {
                      nodeMapRef.current.delete(item.id);
                    }
                  }}
                  aria-hidden="true"
                  data-testid={`measurement-point-${item.id}`}
                  style={{ transform: formatOverlayTransform(item.x, item.y) }}
                  className="absolute left-0 top-0 flex h-6 min-w-6 items-center justify-center rounded-full border border-[var(--color-warning)] bg-[var(--color-warning-subtle)] px-1.5 text-[length:var(--text-sm)] font-semibold leading-none tabular-nums text-[var(--color-warning)] shadow-sm"
                >
                  {item.text}
                </div>
              );
            }

            const measurementId = item.measurementId;
            const showClose = !zenMode && Boolean(measurementId) && Boolean(onRemoveMeasurement);
            const removeAria = t('viewport.removeMeasurementAria', { value: item.text });

            return (
              <div
                key={item.id}
                ref={(el) => {
                  if (el) {
                    nodeMapRef.current.set(item.id, el);
                  } else {
                    nodeMapRef.current.delete(item.id);
                  }
                }}
                data-testid={measurementId ? `measurement-label-${measurementId}` : undefined}
                data-measurement-kind={item.kind}
                style={{ transform: formatOverlayTransform(item.x, item.y) }}
                className={`absolute left-0 top-0 inline-flex items-center gap-1 rounded-md border bg-[var(--color-surface)]/95 py-0.5 pl-2 ${
                  showClose ? 'pr-1' : 'pr-2'
                } text-[length:var(--text-sm)] font-medium leading-[1.4] tabular-nums shadow-sm whitespace-nowrap backdrop-blur-xs ${
                  item.kind === 'angle'
                    ? 'border-[var(--color-accent)]/60 text-[var(--color-accent)]'
                    : 'border-[var(--color-warning)]/60 text-[var(--color-warning)]'
                }`}
              >
                <span>{item.text}</span>
                {showClose && measurementId && (
                  <button
                    type="button"
                    data-testid={`measurement-label-close-${measurementId}`}
                    aria-label={removeAria}
                    title={removeAria}
                    onPointerDown={handleClosePointerDown}
                    onClick={(event) => handleCloseClick(event, measurementId)}
                    className="pointer-events-auto inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-[length:var(--text-sm)] font-semibold leading-none text-[var(--color-text-muted)] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-danger-subtle)] hover:text-[var(--color-danger)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                  >
                    <span aria-hidden="true">×</span>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      );
    },
  ),
);
