import {
  useCallback,
  useRef,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import {
  useLiquidIndicator,
  useTactilePress,
  type MeasuredItemRect,
} from '../../motion';

export type SegmentedControlSize = 'sm' | 'md';

export interface SegmentedControlOption<T extends string> {
  readonly value: T;
  readonly label: ReactNode;
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
  readonly ariaLabel?: string;
  readonly title?: string;
  readonly testId?: string;
}

export interface SegmentedControlProps<T extends string> {
  readonly options: readonly SegmentedControlOption<T>[];
  readonly value: T;
  readonly onChange: (value: T, event?: ReactMouseEvent<HTMLButtonElement>) => void;
  readonly ariaLabel?: string;
  readonly ariaLabelledBy?: string;
  readonly size?: SegmentedControlSize;
  readonly fullWidth?: boolean;
  readonly iconOnly?: boolean;
  readonly disabled?: boolean;
  readonly className?: string;
}

const SIZE_CLASSES: Record<SegmentedControlSize, string> = {
  sm: 'min-h-7 px-2.5 py-1 text-[length:var(--text-sm)] leading-[1.4]',
  md: 'min-h-8 px-3 py-1.5 text-[length:var(--text-body)] leading-[1.5]',
};

const ICON_ONLY_SIZE_CLASSES: Record<SegmentedControlSize, string> = {
  sm: 'min-h-7 min-w-7 px-2 py-1 text-[length:var(--text-sm)] leading-[1.4]',
  md: 'min-h-8 min-w-8 px-2.5 py-1.5 text-[length:var(--text-body)] leading-[1.5]',
};

const OVERLAY_TEXT_SIZE_CLASSES: Record<SegmentedControlSize, string> = {
  sm: 'text-[length:var(--text-sm)] leading-[1.4]',
  md: 'text-[length:var(--text-body)] leading-[1.5]',
};

function getStringLabel(label: ReactNode): string | undefined {
  return typeof label === 'string' && label.trim().length > 0 ? label : undefined;
}

function renderSegmentOptionContent<T extends string>(
  option: SegmentedControlOption<T>,
  isOptionIconOnly: boolean,
): ReactNode {
  const hasIcon = option.icon !== undefined && option.icon !== null;
  if (isOptionIconOnly && hasIcon) {
    return (
      <span
        className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5"
        aria-hidden="true"
      >
        {option.icon}
      </span>
    );
  }
  if (hasIcon) {
    return (
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <span
          className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5"
          aria-hidden="true"
        >
          {option.icon}
        </span>
        <span className="min-w-0 truncate">{option.label}</span>
      </span>
    );
  }
  return <span className="truncate">{option.label}</span>;
}

interface SegmentButtonProps<T extends string> {
  readonly option: SegmentedControlOption<T>;
  readonly isSelected: boolean;
  readonly isDisabled: boolean;
  readonly isIconOnly: boolean;
  readonly tabIndex: number;
  readonly fullWidth: boolean;
  readonly sizeClass: string;
  readonly onRegisterRef: (el: HTMLButtonElement | null) => void;
  readonly onSelect: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}

function SegmentButton<T extends string>({
  option,
  isSelected,
  isDisabled,
  isIconOnly,
  tabIndex,
  fullWidth,
  sizeClass,
  onRegisterRef,
  onSelect,
  onKeyDown,
}: SegmentButtonProps<T>) {
  const tactile = useTactilePress<HTMLButtonElement>({
    disabled: isDisabled,
    sinkScale: 1,
    sinkTranslateY: 0,
    maxDeepenAlpha: 0.08,
    externalRef: onRegisterRef,
    onClick: onSelect,
  });

  const fallbackLabel = getStringLabel(option.label);
  const resolvedTitle =
    option.title ?? (isIconOnly ? (fallbackLabel ?? option.ariaLabel) : undefined);
  const resolvedAriaLabel =
    option.ariaLabel ?? (isIconOnly ? (option.title ?? fallbackLabel) : undefined);

  return (
    <button
      ref={tactile.ref}
      type="button"
      role="radio"
      aria-checked={isSelected}
      aria-label={resolvedAriaLabel}
      title={resolvedTitle}
      data-testid={option.testId}
      data-icon-only={isIconOnly ? 'true' : 'false'}
      disabled={isDisabled}
      tabIndex={tabIndex}
      onPointerDown={tactile.onPointerDown}
      onPointerMove={tactile.onPointerMove}
      onPointerUp={tactile.onPointerUp}
      onPointerCancel={tactile.onPointerCancel}
      onLostPointerCapture={tactile.onLostPointerCapture}
      onClick={tactile.onClick}
      onKeyDown={onKeyDown}
      className={`tactile-press-surface relative z-10 ${fullWidth ? 'min-w-0 flex-1' : 'shrink-0'} inline-flex items-center justify-center rounded-md bg-transparent font-medium whitespace-nowrap tabular-nums transition-[color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--color-surface-subtle)] disabled:pointer-events-none disabled:opacity-45 ${sizeClass} ${
        isSelected
          ? 'text-[var(--color-text)]'
          : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
      }`.trim()}
    >
      {renderSegmentOptionContent(option, isIconOnly)}
    </button>
  );
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  ariaLabelledBy,
  size = 'sm',
  fullWidth = false,
  iconOnly = false,
  disabled = false,
  className = '',
}: SegmentedControlProps<T>) {
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const overlaySlotRefs = useRef<(HTMLSpanElement | null)[]>([]);

  const selectedIndex = options.findIndex((opt) => opt.value === value);
  const selectedEnabledIndex = options.findIndex(
    (opt) => opt.value === value && !disabled && !opt.disabled,
  );
  const firstEnabledIndex = options.findIndex((opt) => !disabled && !opt.disabled);
  const rovingIndex = selectedEnabledIndex >= 0 ? selectedEnabledIndex : firstEnabledIndex;

  const syncOverlaySlots = useCallback(
    (_containerWidth: number, itemRects: readonly MeasuredItemRect[]) => {
      for (let i = 0; i < itemRects.length; i += 1) {
        const slotEl = overlaySlotRefs.current[i];
        const btnEl = buttonRefs.current[i];
        const rect = itemRects[i];
        if (!slotEl || !rect) continue;

        slotEl.style.left = `${rect.left.toFixed(2)}px`;
        slotEl.style.width = `${rect.width.toFixed(2)}px`;

        if (btnEl && typeof window !== 'undefined') {
          const computed = window.getComputedStyle(btnEl);
          slotEl.style.paddingLeft = computed.paddingLeft;
          slotEl.style.paddingRight = computed.paddingRight;
        }
      }
    },
    [],
  );

  const { containerRef, indicatorRef, clipOverlayRef, registerItem } =
    useLiquidIndicator<HTMLDivElement, HTMLDivElement, HTMLDivElement>({
      activeIndex: selectedIndex,
      itemCount: options.length,
      clipRadiusPx: 6,
      onLayoutSync: syncOverlaySlots,
    });

  const moveFocusAndSelect = (targetIndex: number) => {
    const opt = options[targetIndex];
    if (!opt || disabled || opt.disabled) return;
    onChange(opt.value);
    buttonRefs.current[targetIndex]?.focus();
  };

  const findNextEnabledIndex = (startIndex: number, step: 1 | -1): number => {
    const count = options.length;
    if (count === 0) return -1;
    for (let offset = 1; offset <= count; offset += 1) {
      const idx = (startIndex + step * offset + count) % count;
      const opt = options[idx];
      if (opt && !disabled && !opt.disabled) {
        return idx;
      }
    }
    return -1;
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    if (disabled || options.length === 0) return;

    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      const nextIdx = findNextEnabledIndex(currentIndex, 1);
      if (nextIdx >= 0) moveFocusAndSelect(nextIdx);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      const prevIdx = findNextEnabledIndex(currentIndex, -1);
      if (prevIdx >= 0) moveFocusAndSelect(prevIdx);
    } else if (event.key === 'Home') {
      event.preventDefault();
      const firstIdx = options.findIndex((opt) => !opt.disabled);
      if (firstIdx >= 0) moveFocusAndSelect(firstIdx);
    } else if (event.key === 'End') {
      event.preventDefault();
      let lastIdx = -1;
      for (let i = options.length - 1; i >= 0; i -= 1) {
        if (!options[i]?.disabled) {
          lastIdx = i;
          break;
        }
      }
      if (lastIdx >= 0) moveFocusAndSelect(lastIdx);
    }
  };

  return (
    <div
      ref={containerRef}
      role="radiogroup"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-disabled={disabled || undefined}
      data-icon-only={iconOnly ? 'true' : 'false'}
      className={`relative ${fullWidth ? 'flex w-full' : 'inline-flex'} items-center gap-0.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-0.5 ${className}`.trim()}
    >
      {/* Interactive buttons stay as the first N direct children to preserve [&>button] / [&>button:nth-child(n)] selectors */}
      {options.map((opt, index) => {
        const isSelected = opt.value === value;
        const isDisabled = disabled || Boolean(opt.disabled);
        const isOptionIconOnly = iconOnly && opt.icon !== undefined && opt.icon !== null;
        const tabIndex = isDisabled ? -1 : index === rovingIndex ? 0 : -1;

        return (
          <SegmentButton
            key={opt.value}
            option={opt}
            isSelected={isSelected}
            isDisabled={isDisabled}
            isIconOnly={isOptionIconOnly}
            tabIndex={tabIndex}
            fullWidth={fullWidth}
            sizeClass={isOptionIconOnly ? ICON_ONLY_SIZE_CLASSES[size] : SIZE_CLASSES[size]}
            onRegisterRef={(el) => {
              buttonRefs.current[index] = el;
              registerItem(index, el);
            }}
            onSelect={(event) => {
              if (!isDisabled && opt.value !== value) {
                onChange(opt.value, event);
              }
            }}
            onKeyDown={(e) => handleKeyDown(e, index)}
          />
        );
      })}

      {/* Elevated surface liquid capsule providing shadow behind buttons */}
      <div
        ref={indicatorRef}
        aria-hidden="true"
        className="pointer-events-none absolute top-0.5 bottom-0.5 left-0 z-0 rounded-md bg-[var(--color-surface)] opacity-0 shadow-xs"
      />

      {/* Pixel-synced upper contrast text layer clipped to the liquid capsule */}
      <div
        ref={clipOverlayRef}
        aria-hidden="true"
        className="pointer-events-none absolute top-0.5 right-0 bottom-0.5 left-0 z-20 bg-[var(--color-surface)]"
        style={{ clipPath: 'inset(0 100% 0 0)' }}
      >
        {options.map((opt, index) => {
          const isDisabled = disabled || Boolean(opt.disabled);
          const isOptionIconOnly = iconOnly && opt.icon !== undefined && opt.icon !== null;
          return (
            <span
              key={opt.value}
              ref={(el) => {
                overlaySlotRefs.current[index] = el;
              }}
              className={`absolute top-0 bottom-0 inline-flex items-center justify-center overflow-hidden font-medium whitespace-nowrap text-[var(--color-text)] tabular-nums ${OVERLAY_TEXT_SIZE_CLASSES[size]} ${
                isDisabled ? 'opacity-45' : ''
              }`.trim()}
            >
              {renderSegmentOptionContent(opt, isOptionIconOnly)}
            </span>
          );
        })}
      </div>
    </div>
  );
}
