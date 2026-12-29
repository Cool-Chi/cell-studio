import {
  memo,
  useEffect,
  useState,
  type MouseEvent as ReactMouseEvent,
  type MutableRefObject,
  type ReactNode,
} from 'react';
import {
  ChevronDown,
  ChevronUp,
  PanelRightClose,
  PanelRightOpen,
  X,
} from 'lucide-react';
import type { InspectorMode } from '../hooks';
import { useI18n } from '../i18n';
import {
  isWithinDrawerEdgeGuard,
  useExitPresence,
  useMagneticSheet,
  useReducedMotion,
  useSwipeDismissDrawer,
  useTactilePress,
  type SheetAnchorMetrics,
} from '../motion';
import { Button } from './ui';

export type MobileSheetSnap = 'collapsed' | 'half' | 'full';

export interface RightPanelShellProps {
  readonly inspectorMode: InspectorMode;
  readonly open: boolean;
  readonly onCloseOverlay: () => void;
  readonly mobileSheetSnap: MobileSheetSnap;
  readonly onChangeMobileSheetSnap: (next: MobileSheetSnap) => void;
  readonly onMobileSheetVisualHeightChange?: (
    visualHeightPx: number,
    anchors: SheetAnchorMetrics,
  ) => void;
  readonly sheetAnimateToRef?: MutableRefObject<((next: MobileSheetSnap) => void) | null>;
  readonly dockedTestId: string;
  readonly overlayTestId: string;
  readonly overlayCloseTestId: string;
  readonly desktopAsideAriaLabel: string;
  readonly overlayDrawerAriaLabel: string;
  readonly overlayCloseAriaLabel: string;
  readonly mobileAsideAriaLabel: string;
  readonly compactOpenButtonLabel: string;
  readonly dockedHeader?: ReactNode;
  readonly overlayHeaderContent: ReactNode;
  readonly compactHeaderContent: ReactNode;
  readonly bottomSheetHeaderContent: ReactNode;
  readonly compactHeaderPaddingClass?: string;
  readonly children: ReactNode;
}

/**
 * Shared 4-state responsive right panel shell (`docked`, `overlay-drawer`,
 * `compact-landscape`, and `bottom-sheet`) preserving zero-rerender GPU motion
 * and ADR-013/ADR-050/ADR-054 invariants across 3D Inspector and Electronic Control panels.
 */
export const RightPanelShell = memo(function RightPanelShell({
  inspectorMode,
  open,
  onCloseOverlay,
  mobileSheetSnap,
  onChangeMobileSheetSnap,
  onMobileSheetVisualHeightChange,
  sheetAnimateToRef,
  dockedTestId,
  overlayTestId,
  overlayCloseTestId,
  desktopAsideAriaLabel,
  overlayDrawerAriaLabel,
  overlayCloseAriaLabel,
  mobileAsideAriaLabel,
  compactOpenButtonLabel,
  dockedHeader,
  overlayHeaderContent,
  compactHeaderContent,
  bottomSheetHeaderContent,
  compactHeaderPaddingClass = 'px-3',
  children,
}: RightPanelShellProps) {
  const { t } = useI18n();
  const reducedMotion = useReducedMotion();
  const [overlayEntered, setOverlayEntered] = useState(false);

  const isDockedMode = inspectorMode === 'docked';
  const isOverlayMode = inspectorMode === 'overlay-drawer';
  const isBottomSheetMode = inspectorMode === 'bottom-sheet';
  const isCompactLandscapeMode = inspectorMode === 'compact-landscape';

  const magneticSheet = useMagneticSheet({
    snap: mobileSheetSnap,
    enabled: isBottomSheetMode,
    onCommitSnap: onChangeMobileSheetSnap,
    onVisualHeightChange: onMobileSheetVisualHeightChange,
  });

  useEffect(() => {
    if (!sheetAnimateToRef) return;
    sheetAnimateToRef.current = isBottomSheetMode
      ? magneticSheet.animateToSnap
      : onChangeMobileSheetSnap;
    return () => {
      sheetAnimateToRef.current = null;
    };
  }, [sheetAnimateToRef, isBottomSheetMode, magneticSheet.animateToSnap, onChangeMobileSheetSnap]);

  const overlayDrawerPresent = useExitPresence(
    isOverlayMode && open,
    reducedMotion ? 0 : 150,
  );
  const swipeDrawer = useSwipeDismissDrawer({
    enabled: isOverlayMode,
    open,
    side: 'right',
    onClose: onCloseOverlay,
  });

  useEffect(() => {
    if (!isOverlayMode || !open) {
      setOverlayEntered(false);
      return;
    }
    if (reducedMotion) {
      setOverlayEntered(true);
      return;
    }
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        setOverlayEntered(true);
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [isOverlayMode, open, reducedMotion]);

  useEffect(() => {
    if (!isOverlayMode || !open) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseOverlay();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOverlayMode, open, onCloseOverlay]);

  const handleOverlayScrimClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (typeof window !== 'undefined') {
      if (isWithinDrawerEdgeGuard(event.clientX, window.innerWidth, 'right')) {
        return;
      }
    }
    onCloseOverlay();
  };

  const landscapeOpenTactile = useTactilePress<HTMLButtonElement>({
    onClick: () => onChangeMobileSheetSnap('half'),
  });

  const handleCollapsedBarClick = () => {
    if (magneticSheet.consumeSuppressedCollapsedClick()) {
      return;
    }
    magneticSheet.animateToSnap('half');
  };

  const isMobileExpanded = mobileSheetSnap !== 'collapsed';
  const isVisualExpanded = magneticSheet.visualSnap !== 'collapsed';
  const isVisualFull = magneticSheet.visualSnap === 'full';
  const isPortraitBodyVisible = isMobileExpanded || magneticSheet.isTransitioning;
  const isCollapsedAtRest = mobileSheetSnap === 'collapsed' && !magneticSheet.isTransitioning;

  // 1. Docked right rail (344px, asymmetric 220ms/150ms width + GPU translate3d/opacity slide; zero md: overrides)
  if (isDockedMode) {
    const dockedDurationClass = reducedMotion
      ? 'duration-0'
      : open
        ? 'duration-[220ms]'
        : 'duration-[150ms]';

    return (
      <div
        data-testid={dockedTestId}
        data-inspector-mode="docked"
        data-open={open ? 'true' : 'false'}
        aria-hidden={!open || undefined}
        inert={!open}
        className={`h-full shrink-0 overflow-hidden transition-[width] ${dockedDurationClass} [transition-timing-function:var(--ease-instrument)] ${
          open ? 'w-[344px]' : 'w-0'
        }`}
      >
        <aside
          aria-label={desktopAsideAriaLabel}
          className={`flex h-full w-[344px] flex-col bg-[var(--color-surface)] text-[var(--color-text)] will-change-[transform,opacity] transition-[transform,opacity] ${dockedDurationClass} [transition-timing-function:var(--ease-instrument)] ${
            open
              ? 'border-l border-[var(--color-border)] [transform:translate3d(0,0,0)] opacity-100'
              : 'pointer-events-none border-l border-transparent [transform:translate3d(100%,0,0)] opacity-0'
          }`}
        >
          {dockedHeader}
          {dockedHeader ? <div className="min-h-0 flex-1">{children}</div> : children}
        </aside>
      </div>
    );
  }

  // 2. Right overlay slide-over drawer (narrow desktop & tablet split-screen)
  if (isOverlayMode) {
    if (!overlayDrawerPresent) return null;

    const drawerVisible = open && overlayEntered;
    const durationClass = reducedMotion
      ? 'duration-0'
      : drawerVisible
        ? 'duration-[220ms]'
        : 'duration-[150ms]';

    return (
      <div
        className="fixed inset-0 z-50 flex justify-end"
        role="dialog"
        aria-modal="true"
        aria-label={overlayDrawerAriaLabel}
        data-testid={overlayTestId}
        data-inspector-mode="overlay-drawer"
        onPointerDown={swipeDrawer.onPointerDown}
        onPointerMove={swipeDrawer.onPointerMove}
        onPointerUp={swipeDrawer.onPointerUp}
        onPointerCancel={swipeDrawer.onPointerCancel}
        onClickCapture={swipeDrawer.onClickCapture}
      >
        <div
          ref={swipeDrawer.scrimRef}
          aria-hidden="true"
          onClick={handleOverlayScrimClick}
          className={`fixed inset-0 touch-none bg-black/40 transition-[opacity] ${durationClass} [transition-timing-function:var(--ease-instrument)] ${
            drawerVisible ? 'opacity-100' : 'pointer-events-none opacity-0'
          }`}
        />

        <aside
          ref={swipeDrawer.drawerRef}
          className={`relative z-10 flex h-full w-[min(88vw,344px)] max-w-full touch-pan-y flex-col border-l border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] shadow-2xl will-change-transform transition-[transform] ${durationClass} [transition-timing-function:var(--ease-instrument)] ${
            drawerVisible
              ? '[transform:translate3d(0,0,0)]'
              : '[transform:translate3d(100%,0,0)]'
          }`}
        >
          <div className="flex h-10 shrink-0 touch-none items-center justify-between gap-2 border-b border-[var(--color-border)] px-3">
            <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
              {overlayHeaderContent}
            </div>
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={onCloseOverlay}
              aria-label={overlayCloseAriaLabel}
              title={overlayCloseAriaLabel}
              data-testid={overlayCloseTestId}
              className="h-8! w-8! shrink-0"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
          <div className="min-h-0 flex-1">{children}</div>
        </aside>
      </div>
    );
  }

  // 3. Compact landscape phone guard (docked side drawer + floating reopen button)
  if (isCompactLandscapeMode) {
    return isMobileExpanded ? (
      <aside
        aria-label={mobileAsideAriaLabel}
        data-mobile-sheet-snap="landscape-docked"
        data-inspector-mode="compact-landscape"
        className="flex h-full w-[min(320px,48vw)] shrink-0 flex-col border-l border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
      >
        <div
          className={`flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[var(--color-border)] ${compactHeaderPaddingClass}`}
        >
          {compactHeaderContent}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onChangeMobileSheetSnap('collapsed')}
            aria-label={t('inspector.collapseSheet')}
            title={t('inspector.collapseSheet')}
            className="min-h-7! shrink-0 px-2!"
          >
            <PanelRightClose className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('inspector.collapseSheet')}</span>
          </Button>
        </div>
        <div className="min-h-0 flex-1">{children}</div>
      </aside>
    ) : (
      <div
        data-mobile-sheet-snap="landscape-collapsed"
        data-inspector-mode="compact-landscape"
        className="pointer-events-none fixed bottom-2 right-2 z-30"
      >
        <button
          ref={landscapeOpenTactile.ref}
          type="button"
          onPointerDown={landscapeOpenTactile.onPointerDown}
          onPointerMove={landscapeOpenTactile.onPointerMove}
          onPointerUp={landscapeOpenTactile.onPointerUp}
          onPointerCancel={landscapeOpenTactile.onPointerCancel}
          onLostPointerCapture={landscapeOpenTactile.onLostPointerCapture}
          onClick={landscapeOpenTactile.onClick}
          aria-expanded={false}
          aria-label={t('header.expandInspectorAria')}
          className="tactile-press-surface pointer-events-auto inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)]/95 px-3 py-1.5 text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)] shadow-lg backdrop-blur-sm transition-[background-color,border-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
        >
          <PanelRightOpen
            className="h-4 w-4 shrink-0 text-[var(--color-accent)]"
            aria-hidden="true"
          />
          <span>{compactOpenButtonLabel}</span>
        </button>
      </div>
    );
  }

  // 4. Portrait touch bottom sheet (phones and portrait tablets, zero md:hidden)
  return (
    <aside
      ref={magneticSheet.sheetRef}
      aria-label={mobileAsideAriaLabel}
      data-mobile-sheet-snap={mobileSheetSnap}
      data-inspector-mode="bottom-sheet"
      className={`fixed inset-x-0 bottom-0 z-30 flex flex-col overflow-hidden border-t border-[var(--color-border)] bg-[var(--color-surface)] pb-[env(safe-area-inset-bottom)] text-[var(--color-text)] ${
        mobileSheetSnap === 'full'
          ? 'h-[78dvh] rounded-t-xl shadow-2xl'
          : mobileSheetSnap === 'half'
            ? 'h-[min(48dvh,440px)] rounded-t-xl shadow-lg'
            : magneticSheet.isTransitioning
              ? 'rounded-t-xl shadow-2xl'
              : 'h-[calc(48px+env(safe-area-inset-bottom))] shadow-lg'
      }`}
    >
      {/* Persistent fixed-height (48px) drag header bar: preserves pointer capture & prevents settle height jump */}
      <div
        role="group"
        aria-label={t('inspector.dragHandleAria')}
        onClick={isCollapsedAtRest ? handleCollapsedBarClick : undefined}
        onPointerDown={(e) =>
          magneticSheet.handleDragPointerDown(e, {
            allowInteractiveChild: isCollapsedAtRest,
          })
        }
        onPointerMove={magneticSheet.handleDragPointerMove}
        onPointerUp={magneticSheet.handleDragPointerEnd}
        onPointerCancel={magneticSheet.handleDragPointerEnd}
        className={`flex h-12 shrink-0 touch-none select-none flex-col justify-center bg-[var(--color-surface)] px-3 ${
          isPortraitBodyVisible ? 'border-b border-[var(--color-border)]' : ''
        } ${
          isCollapsedAtRest
            ? 'cursor-pointer transition-[background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)]'
            : ''
        }`}
      >
        <div
          aria-hidden="true"
          className="mx-auto mb-1 h-1 w-9 rounded-full bg-[var(--color-border-strong)]"
        />
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
            {bottomSheetHeaderContent}
          </div>

          {/* Intent-synced cross-fading action slot: smoothly transitions on trigger/drag with zero late settle snap */}
          <div className="relative flex min-w-7 shrink-0 items-center justify-end">
            <div
              aria-hidden={!isVisualExpanded || undefined}
              className={`grid transition-[grid-template-columns,opacity,transform] [transition-duration:150ms] [transition-timing-function:var(--ease-instrument)] ${
                isVisualExpanded
                  ? 'pointer-events-auto grid-cols-[1fr] translate-x-0 opacity-100'
                  : 'pointer-events-none grid-cols-[0fr] translate-x-1 opacity-0'
              }`}
            >
              <div className="flex min-w-0 items-center gap-1 overflow-hidden whitespace-nowrap">
                <Button
                  variant="ghost"
                  size="sm"
                  tabIndex={isVisualExpanded ? 0 : -1}
                  aria-label={isVisualFull ? t('inspector.halfHeight') : t('inspector.expandMore')}
                  title={isVisualFull ? t('inspector.halfHeight') : t('inspector.expandMore')}
                  data-testid="bottom-sheet-expand-toggle-btn"
                  onClick={() => magneticSheet.animateToSnap(isVisualFull ? 'half' : 'full')}
                  className="min-h-8! min-w-8! shrink-0 px-1.5! sm:min-w-0! sm:px-2!"
                >
                  <ChevronUp
                    className={`h-3.5 w-3.5 shrink-0 transition-transform [transition-duration:150ms] [transition-timing-function:var(--ease-instrument)] ${
                      isVisualFull ? 'rotate-180' : 'rotate-0'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="hidden sm:inline">
                    {isVisualFull ? t('inspector.halfHeight') : t('inspector.expandMore')}
                  </span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  tabIndex={isVisualExpanded ? 0 : -1}
                  aria-label={t('inspector.collapseSheet')}
                  title={t('inspector.collapseSheet')}
                  data-testid="bottom-sheet-collapse-btn"
                  onClick={() => magneticSheet.animateToSnap('collapsed')}
                  className="min-h-8! min-w-8! shrink-0 px-1.5! sm:min-w-0! sm:px-2!"
                >
                  {isVisualFull ? (
                    <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span className="hidden sm:inline">{t('inspector.collapseSheet')}</span>
                </Button>
              </div>
            </div>

            <button
              type="button"
              tabIndex={isVisualExpanded ? -1 : 0}
              aria-hidden={isVisualExpanded || undefined}
              aria-expanded={false}
              aria-label={t('header.expandInspectorAria')}
              onClick={(e) => {
                e.stopPropagation();
                handleCollapsedBarClick();
              }}
              className={`absolute right-0 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-[var(--color-text-muted)] transition-[opacity,transform] [transition-duration:150ms] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                isVisualExpanded
                  ? 'pointer-events-none scale-90 opacity-0'
                  : 'pointer-events-auto scale-100 opacity-100'
              }`}
            >
              <ChevronUp className="h-4 w-4 shrink-0" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Persistent slot: body never unmounts/remounts across drag or snap transitions */}
      <div
        aria-hidden={!isPortraitBodyVisible || undefined}
        className={isPortraitBodyVisible ? 'min-h-0 flex-1' : 'hidden'}
      >
        {children}
      </div>
    </aside>
  );
});
