import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import { createPortal } from 'react-dom';
import { Check } from 'lucide-react';
import { UNIVERSAL_ELECTRONIC_PALETTE } from '../../../hooks';
import { useI18n } from '../../../i18n';

export interface ColorPopoverAnchorRect {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const FALLBACK_HEX_COLOR = '#2563eb';

export function normalizeHexColor(raw: string): string {
  const trimmed = raw.trim();
  if (HEX_COLOR_RE.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
    const r = trimmed[1]!;
    const g = trimmed[2]!;
    const b = trimmed[3]!;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return FALLBACK_HEX_COLOR;
}

/**
 * Compute four-edge viewport-clamped coordinates for the body-portal color popover,
 * preferring placement below the trigger and flipping above when near the bottom edge.
 */
export function computeColorPopoverCoords(
  anchor: ColorPopoverAnchorRect,
  popoverWidth: number,
  popoverHeight: number,
  viewportWidth = typeof window !== 'undefined' &&
  Number.isFinite(window.innerWidth) &&
  window.innerWidth > 0
    ? window.innerWidth
    : 1024,
  viewportHeight = typeof window !== 'undefined' &&
  Number.isFinite(window.innerHeight) &&
  window.innerHeight > 0
    ? window.innerHeight
    : 768,
): { readonly left: number; readonly top: number } {
  const margin = 8;
  const preferredLeft = anchor.right - popoverWidth;
  const maxLeft = Math.max(margin, viewportWidth - popoverWidth - margin);
  const left = Math.max(margin, Math.min(preferredLeft, maxLeft));

  const belowTop = anchor.bottom + 4;
  const maxTop = Math.max(margin, viewportHeight - popoverHeight - margin);
  const preferredTop =
    belowTop + popoverHeight <= viewportHeight - margin
      ? belowTop
      : anchor.top - popoverHeight - 4;
  const top = Math.max(margin, Math.min(preferredTop, maxTop));

  return { left, top };
}

function renderInBodyPortal(node: ReactElement): ReactElement {
  if (typeof document !== 'undefined' && document.body) {
    return createPortal(node, document.body);
  }
  return node;
}

export interface ElectronicColorPopoverProps {
  readonly channelId: string;
  readonly channelLabel: string;
  readonly currentColor: string;
  readonly anchor: ColorPopoverAnchorRect;
  readonly triggerEl?: HTMLElement | null;
  readonly useTouchTargetSizing: boolean;
  readonly onSelectColor: (channelId: string, hex: string) => void;
  readonly onClose: () => void;
}

export function ElectronicColorPopover({
  channelId,
  channelLabel,
  currentColor,
  anchor,
  triggerEl = null,
  useTouchTargetSizing,
  onSelectColor,
  onClose,
}: ElectronicColorPopoverProps) {
  const { t } = useI18n();
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const colorInputRef = useRef<HTMLInputElement | null>(null);
  const nativePickerActiveRef = useRef(false);
  const nativePickerGuardUntilRef = useRef(0);

  const estimatedWidth = useTouchTargetSizing ? 204 : 176;
  const estimatedHeight = useTouchTargetSizing ? 216 : 188;
  const [coords, setCoords] = useState(() =>
    computeColorPopoverCoords(anchor, estimatedWidth, estimatedHeight),
  );

  const normalizedColor = normalizeHexColor(currentColor);

  useLayoutEffect(() => {
    const el = popoverRef.current;
    const rect =
      el && typeof el.getBoundingClientRect === 'function'
        ? el.getBoundingClientRect()
        : null;
    const width = rect && rect.width > 0 ? rect.width : estimatedWidth;
    const height = rect && rect.height > 0 ? rect.height : estimatedHeight;
    setCoords(computeColorPopoverCoords(anchor, width, height));
  }, [anchor, estimatedHeight, estimatedWidth]);

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (nativePickerActiveRef.current || Date.now() < nativePickerGuardUntilRef.current) {
        return;
      }
      const target = event.target as Node | null;
      if (popoverRef.current && target && popoverRef.current.contains(target)) {
        return;
      }
      if (triggerEl && target && triggerEl.contains(target)) {
        return;
      }
      onClose();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        nativePickerActiveRef.current = false;
        nativePickerGuardUntilRef.current = 0;
        onClose();
        if (triggerEl && typeof triggerEl.focus === 'function') {
          triggerEl.focus();
        }
      }
    };

    const handleWindowBlur = () => {
      if (
        typeof document !== 'undefined' &&
        colorInputRef.current &&
        document.activeElement === colorInputRef.current
      ) {
        nativePickerActiveRef.current = true;
      }
    };

    const handleWindowFocus = () => {
      if (nativePickerActiveRef.current) {
        nativePickerActiveRef.current = false;
        nativePickerGuardUntilRef.current = Date.now() + 180;
      }
    };

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
    };
  }, [onClose, triggerEl]);

  const swatchSizeClass = useTouchTargetSizing ? 'h-9 w-9' : 'h-7 w-7';
  const customRowHeightClass = useTouchTargetSizing ? 'min-h-9' : 'min-h-8';
  const touchTargetAttr = useTouchTargetSizing ? 'true' : undefined;

  return renderInBodyPortal(
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={t('electronic.colorPopoverAria', { label: channelLabel })}
      data-testid="electronic-color-popover"
      data-channel-id={channelId}
      style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
      className="fixed z-[60] rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] p-2.5 text-[length:var(--text-sm)] text-[var(--color-text)] shadow-lg"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="truncate text-[length:var(--text-sm)] font-medium text-[var(--color-text-muted)]">
          {t('electronic.colorPaletteTitle')}
        </span>
        <span className="shrink-0 font-mono text-[length:var(--text-sm)] text-[var(--color-text)]">
          {channelLabel}
        </span>
      </div>

      <div className="grid grid-cols-4 gap-1.5" data-testid="electronic-color-palette-grid">
        {UNIVERSAL_ELECTRONIC_PALETTE.map((hex) => {
          const isSelected = normalizedColor === hex.toLowerCase();
          return (
            <button
              key={hex}
              type="button"
              aria-pressed={isSelected}
              aria-label={t('electronic.colorSwatchAria', {
                label: channelLabel,
                hex: hex.toUpperCase(),
              })}
              data-testid={`electronic-color-swatch-${hex.slice(1).toLowerCase()}`}
              data-swatch-hex={hex.toUpperCase()}
              data-touch-target={touchTargetAttr}
              onClick={() => onSelectColor(channelId, hex)}
              className={`inline-flex ${swatchSizeClass} items-center justify-center rounded-sm border transition-[border-color,transform] [transition-duration:var(--duration-ui)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                isSelected
                  ? 'border-[var(--color-text)]'
                  : 'border-transparent hover:border-[var(--color-border-strong)]'
              }`}
            >
              <span
                className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[var(--color-accent-text)]"
                style={{ backgroundColor: hex }}
              >
                {isSelected && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
              </span>
            </button>
          );
        })}
      </div>

      <div className="mt-2 border-t border-[var(--color-border)] pt-2">
        <label
          data-testid="electronic-color-custom-row"
          data-touch-target={touchTargetAttr}
          onPointerDown={() => {
            nativePickerActiveRef.current = true;
            nativePickerGuardUntilRef.current = Date.now() + 400;
          }}
          className={`relative flex w-full ${customRowHeightClass} cursor-pointer items-center justify-between gap-2 rounded-sm px-1.5 transition-[background-color] [transition-duration:var(--duration-ui)] hover:bg-[var(--color-surface-hover)] focus-within:ring-2 focus-within:ring-[var(--color-accent)]`}
        >
          <span className="flex min-w-0 items-center gap-2">
            <span
              className="h-4 w-4 shrink-0 rounded-full border border-[var(--color-border-strong)]"
              style={{ backgroundColor: normalizedColor }}
              aria-hidden="true"
            />
            <span className="truncate text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
              {t('electronic.customColorLabel')}
            </span>
          </span>
          <span
            data-testid="electronic-color-hex-readout"
            className="shrink-0 font-mono text-[length:var(--text-sm)] text-[var(--color-text-muted)] tabular-nums"
          >
            {normalizedColor.toUpperCase()}
          </span>
          <input
            ref={colorInputRef}
            type="color"
            value={normalizedColor}
            aria-label={t('electronic.customColorAria', { label: channelLabel })}
            data-testid="electronic-color-custom-input"
            onClick={() => {
              nativePickerActiveRef.current = true;
              nativePickerGuardUntilRef.current = Date.now() + 400;
            }}
            onFocus={() => {
              nativePickerActiveRef.current = true;
              nativePickerGuardUntilRef.current = Date.now() + 400;
            }}
            onBlur={() => {
              if (
                typeof document !== 'undefined' &&
                typeof document.hasFocus === 'function' &&
                document.hasFocus()
              ) {
                nativePickerActiveRef.current = false;
              }
            }}
            onChange={(event) => {
              onSelectColor(channelId, event.target.value);
            }}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </label>
      </div>
    </div>,
  );
}
