import { memo, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Minimize2, RefreshCw, Upload } from 'lucide-react';
import type { HeaderTier } from '../hooks/deviceProfile';
import type { AppUpdateStatus } from '../hooks/appVersionController';
import type { StaleActiveResource } from '../project';
import { useI18n } from '../i18n';
import { useExitPresence, useReducedMotion } from '../motion';
import type { MainCanvasView } from './AppHeader';
import { Button } from './ui';
import {
  WarningBanner,
  type ParseErrorState,
  type StructureNotice,
} from './WarningBanner';

const EMPTY_STRUCTURE_NOTICES: readonly StructureNotice[] = [];

export interface WorkspaceBannerStackProps {
  readonly mainView: MainCanvasView;
  readonly zenMode: boolean;
  readonly isCompactAxisBar: boolean;
  readonly headerTier: HeaderTier;
  readonly appUpdateStatus: AppUpdateStatus;
  readonly pwaBannerVisible: boolean;
  readonly isApplyingUpdate: boolean;
  readonly onRequestApplyUpdate: () => void;
  readonly onDismissPwaBanner: () => void;
  readonly staleActiveResource: StaleActiveResource | null;
  readonly onReloadStaleResource: () => void;
  readonly onDismissStaleActiveResource: () => void;
  readonly combinedWarnings: readonly StructureNotice[];
  readonly structureKey: number;
  readonly loadNoticeKey: number;
  readonly infoWarningsEligible: boolean;
  readonly onDismissInfoWarnings: () => void;
  readonly parseError: ParseErrorState | null;
  readonly onDismissParseError: () => void;
  readonly operationError: string | null;
  readonly onDismissOperationError: () => void;
  readonly infoNotice: string | null;
  readonly infoNoticeKey: number;
  readonly onDismissInfoNotice: () => void;
  readonly onExitZenMode: () => void;
}

export const WorkspaceBannerStack = memo(function WorkspaceBannerStack({
  mainView,
  zenMode,
  isCompactAxisBar,
  headerTier,
  appUpdateStatus,
  pwaBannerVisible,
  isApplyingUpdate,
  onRequestApplyUpdate,
  onDismissPwaBanner,
  staleActiveResource,
  onReloadStaleResource,
  onDismissStaleActiveResource,
  combinedWarnings,
  structureKey,
  loadNoticeKey,
  infoWarningsEligible,
  onDismissInfoWarnings,
  parseError,
  onDismissParseError,
  operationError,
  onDismissOperationError,
  infoNotice,
  infoNoticeKey,
  onDismissInfoNotice,
  onExitZenMode,
}: WorkspaceBannerStackProps) {
  const { t } = useI18n();
  const reducedMotion = useReducedMotion();

  const [staleBannerVisible, setStaleBannerVisible] = useState<boolean>(false);
  const [pwaBannerVisibleState, setPwaBannerVisibleState] = useState<boolean>(false);

  const staleBannerOpen = staleActiveResource !== null;
  const staleBannerPresent = useExitPresence(staleBannerOpen, reducedMotion ? 0 : 140);
  const lastStaleResourceRef = useRef<StaleActiveResource | null>(staleActiveResource);
  if (staleActiveResource !== null) {
    lastStaleResourceRef.current = staleActiveResource;
  }
  const displayedStaleResource = staleActiveResource ?? lastStaleResourceRef.current;

  const pwaBannerOpen = appUpdateStatus === 'update-available' && pwaBannerVisible;
  const pwaBannerPresent = useExitPresence(pwaBannerOpen, reducedMotion ? 0 : 140);

  useEffect(() => {
    if (!staleBannerOpen) {
      setStaleBannerVisible(false);
      return;
    }
    if (reducedMotion) {
      setStaleBannerVisible(true);
      return;
    }
    let rafId = requestAnimationFrame(() => {
      rafId = requestAnimationFrame(() => {
        setStaleBannerVisible(true);
      });
    });
    return () => cancelAnimationFrame(rafId);
  }, [staleBannerOpen, reducedMotion]);

  useEffect(() => {
    if (!pwaBannerOpen) {
      setPwaBannerVisibleState(false);
      return;
    }
    if (reducedMotion) {
      setPwaBannerVisibleState(true);
      return;
    }
    let rafId = requestAnimationFrame(() => {
      rafId = requestAnimationFrame(() => {
        setPwaBannerVisibleState(true);
      });
    });
    return () => cancelAnimationFrame(rafId);
  }, [pwaBannerOpen, reducedMotion]);

  const useSpaciousOverlayOffset = !isCompactAxisBar && headerTier !== 'compact';
  const warningOverlayTopClass =
    staleBannerOpen && pwaBannerOpen
      ? useSpaciousOverlayOffset
        ? 'top-[7.5rem]'
        : 'top-28'
      : staleBannerOpen || pwaBannerOpen
        ? useSpaciousOverlayOffset
          ? 'top-[4.5rem]'
          : 'top-16'
        : zenMode
          ? useSpaciousOverlayOffset
            ? 'top-3'
            : 'top-2.5'
          : useSpaciousOverlayOffset
            ? 'top-16'
            : 'top-14';

  return (
    <>
      {/* Non-disruptive Out-of-Flow Top Floating Banners (PWA Update + Stale Disk Resource) */}
      {(pwaBannerPresent || (staleBannerPresent && displayedStaleResource)) && (
        <div
          className={`pointer-events-none absolute inset-x-0 z-30 flex flex-col items-center gap-2 px-3 ${
            useSpaciousOverlayOffset ? 'top-3' : 'top-2.5'
          }`}
        >
          {pwaBannerPresent && (
            <div
              role="status"
              aria-live="polite"
              aria-label={t('appUpdate.bannerAria')}
              data-testid="pwa-update-banner"
              className={`flex w-full justify-center transition-[opacity,transform] [transition-timing-function:var(--ease-instrument)] ${
                reducedMotion
                  ? 'duration-0'
                  : pwaBannerOpen && pwaBannerVisibleState
                    ? 'duration-[180ms]'
                    : 'duration-[140ms]'
              } ${
                pwaBannerOpen && pwaBannerVisibleState
                  ? 'translate-y-0 opacity-100'
                  : '-translate-y-1.5 opacity-0'
              }`}
            >
              <div
                className={`flex max-w-xl items-center gap-2.5 rounded-lg border border-[var(--color-accent)] bg-[var(--color-surface)] px-3.5 py-2 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] shadow-lg ${
                  pwaBannerOpen ? 'pointer-events-auto' : 'pointer-events-none'
                }`}
              >
                <RefreshCw
                  className={`h-4 w-4 shrink-0 text-[var(--color-accent)] ${
                    isApplyingUpdate ? 'animate-spin motion-reduce:animate-none' : ''
                  }`}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 truncate font-medium">
                  {t('appUpdate.bannerMessage')}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={isApplyingUpdate}
                    onClick={onRequestApplyUpdate}
                  >
                    {isApplyingUpdate ? t('appUpdate.updating') : t('appUpdate.updateNow')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={isApplyingUpdate}
                    onClick={onDismissPwaBanner}
                  >
                    {t('appUpdate.later')}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {staleBannerPresent && displayedStaleResource && (
            <div
              role="status"
              aria-live="polite"
              aria-label={t('staleBanner.aria')}
              data-testid="stale-active-resource-banner"
              className={`flex w-full justify-center transition-[opacity,transform] [transition-timing-function:var(--ease-instrument)] ${
                reducedMotion
                  ? 'duration-0'
                  : staleBannerOpen && staleBannerVisible
                    ? 'duration-[180ms]'
                    : 'duration-[140ms]'
              } ${
                staleBannerOpen && staleBannerVisible
                  ? 'translate-y-0 opacity-100'
                  : '-translate-y-1.5 opacity-0'
              }`}
            >
              <div
                className={`flex max-w-xl items-center gap-2.5 rounded-lg border border-[var(--color-accent)] bg-[var(--color-surface)] px-3.5 py-2 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] shadow-lg ${
                  staleBannerOpen ? 'pointer-events-auto' : 'pointer-events-none'
                }`}
              >
                {displayedStaleResource.isRemoved ? (
                  <AlertTriangle
                    className="h-4 w-4 shrink-0 text-[var(--color-warning)]"
                    aria-hidden="true"
                  />
                ) : (
                  <RefreshCw
                    className="h-4 w-4 shrink-0 text-[var(--color-accent)]"
                    aria-hidden="true"
                  />
                )}
                <span className="min-w-0 flex-1 truncate font-medium">
                  {displayedStaleResource.isRemoved
                    ? t('staleBanner.removedMessage', {
                        label: displayedStaleResource.label,
                      })
                    : t('staleBanner.updatedMessage', {
                        label: displayedStaleResource.label,
                      })}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  {!displayedStaleResource.isRemoved && (
                    <Button variant="primary" size="sm" onClick={onReloadStaleResource}>
                      {t('staleBanner.reload')}
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" onClick={onDismissStaleActiveResource}>
                    {t('staleBanner.dismiss')}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Cross-View System Notices, Errors & 3D Parser Warnings Overlay */}
      <div
        className={`pointer-events-none absolute inset-x-0 z-20 max-w-xl ${warningOverlayTopClass}`}
      >
        <WarningBanner
          warnings={mainView === '3d' ? combinedWarnings : EMPTY_STRUCTURE_NOTICES}
          warningsKey={structureKey}
          infoWarningsKey={loadNoticeKey}
          suppressInfoWarnings={!infoWarningsEligible || mainView !== '3d'}
          onDismissInfoWarnings={onDismissInfoWarnings}
          parseError={parseError}
          onDismissError={onDismissParseError}
          operationError={operationError}
          onDismissOperationError={onDismissOperationError}
          infoNotice={infoNotice}
          infoNoticeKey={infoNoticeKey}
          onDismissInfoNotice={onDismissInfoNotice}
        />
      </div>

      {/* Translucent Top-Right Exit Control during Zen Presentation Mode */}
      {zenMode && (
        <div className="pointer-events-auto absolute right-3 top-3 z-30">
          <button
            type="button"
            onClick={onExitZenMode}
            data-testid="zen-mode-floating-exit"
            aria-label={t('header.zenModeExitTitle')}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)]/85 px-3 py-1.5 text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)] shadow-sm backdrop-blur-sm transition-[background-color,border-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
          >
            <Minimize2
              className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent)]"
              aria-hidden="true"
            />
            <span>{t('header.zenModeFloatingExit')}</span>
          </button>
        </div>
      )}
    </>
  );
});

export interface WindowDragOverlayProps {
  readonly visible: boolean;
}

export const WindowDragOverlay = memo(function WindowDragOverlay({
  visible,
}: WindowDragOverlayProps) {
  const { t } = useI18n();
  if (!visible) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[var(--color-canvas)]/80 p-6 backdrop-blur-xs"
    >
      <div className="flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-[var(--color-accent)] bg-[var(--color-surface)] px-10 py-8 text-center text-[var(--color-text)] shadow-2xl">
        <Upload className="h-8 w-8 text-[var(--color-accent)]" aria-hidden="true" />
        <p className="text-[length:var(--text-heading)] font-semibold leading-[1.35]">
          {t('dragOverlay.title')}
        </p>
        <p className="text-[length:var(--text-body)] leading-[1.5] text-[var(--color-text-muted)]">
          {t('dragOverlay.subtitle')}
        </p>
      </div>
    </div>
  );
});
