import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ChangeEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { AlertCircle, Copy, Loader2, Plus, X } from 'lucide-react';
import {
  MAX_ELECTRONIC_TABS,
  type ElectronicTabDisplayItem,
  type WorkspaceTabDisplayItem,
} from '../hooks';
import { useI18n } from '../i18n';
import { useExpandingTabs, useTactilePress } from '../motion';
import { normalizeWheelDeltaToPx } from './EditorToolbar';
import { Button } from './ui';

export interface WorkspaceTabBarProps {
  readonly viewMode?: '3d' | 'electronic';
  readonly tabs: readonly WorkspaceTabDisplayItem[];
  readonly maxTabs: number;
  readonly canAddTab: boolean;
  readonly useTouchTargetSizing?: boolean;
  readonly onSelectTab: (tabId: string) => void;
  readonly onCloseTab: (tabId: string) => void;
  readonly onNewTab: () => void;
  readonly onDuplicateTab: () => void;
  readonly electronicTabs?: readonly ElectronicTabDisplayItem[];
  readonly maxElectronicTabs?: number;
  readonly canAddElectronicTab?: boolean;
  readonly onSelectElectronicTab?: (tabId: string) => void;
  readonly onCloseElectronicTab?: (tabId: string) => void;
  readonly onAddElectronicFiles?: (files: FileList | readonly File[]) => void;
  readonly onElectronicTabLimitReached?: () => void;
}

interface WorkspaceTabItemProps {
  readonly tab: WorkspaceTabDisplayItem;
  readonly index: number;
  readonly totalTabs: number;
  readonly showCloseButton: boolean;
  readonly useTouchTargetSizing: boolean;
  readonly onRegisterTab: (tabId: string, node: HTMLElement | null) => void;
  readonly onSelectTab: (tabId: string) => void;
  readonly onCloseTab: (tabId: string) => void;
}

function WorkspaceTabItem({
  tab,
  index,
  totalTabs,
  showCloseButton,
  useTouchTargetSizing,
  onRegisterTab,
  onSelectTab,
  onCloseTab,
}: WorkspaceTabItemProps) {
  const { t } = useI18n();
  const tooltip =
    tab.sourceLabel && tab.sourceLabel !== tab.formula
      ? `${tab.sourceLabel} · ${tab.formula}`
      : tab.formula;

  // Only expand and push neighbors apart by 4px when >= 2 tabs exist
  const isExpandedActive = totalTabs >= 2 && tab.isActive;
  const neighborSpacingClass = isExpandedActive
    ? index === 0
      ? 'mr-1'
      : index === totalTabs - 1
        ? 'ml-1'
        : 'mx-1'
    : '';

  const iconButtonSizeClass = useTouchTargetSizing ? 'h-9 w-9' : 'h-7 w-7';

  // Inner buttons own tactile press (70ms dual-axis scroll yield); outer div owns FLIP + 1.05x scale
  const tabTactile = useTactilePress<HTMLButtonElement>({
    sinkScale: 0.96,
    sinkTranslateY: 1,
    onClick: () => onSelectTab(tab.id),
  });

  const closeTactile = useTactilePress<HTMLButtonElement>({
    onClick: () => onCloseTab(tab.id),
  });

  const handleMiddleMouseDown = (e: ReactMouseEvent<HTMLButtonElement>) => {
    if (e.button === 1) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const handleMiddleAuxClick = (e: ReactMouseEvent<HTMLButtonElement>) => {
    if (e.button === 1) {
      e.preventDefault();
      e.stopPropagation();
      onCloseTab(tab.id);
    }
  };

  return (
    <div
      ref={(el) => onRegisterTab(tab.id, el)}
      data-testid={`workspace-tab-${tab.id}`}
      data-active={tab.isActive ? 'true' : 'false'}
      className={`group relative flex shrink-0 origin-center items-center border-r border-[var(--color-border)] border-b-2 transition-[background-color,border-color,color,margin] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] ${neighborSpacingClass} ${
        isExpandedActive ? 'z-10 rounded-t-sm shadow-xs' : 'z-0'
      } ${
        tab.isActive
          ? 'border-b-[var(--color-accent)] bg-[var(--color-surface-subtle)] text-[var(--color-text)]'
          : 'border-b-transparent bg-transparent text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]'
      }`.trim()}
    >
      <button
        ref={tabTactile.ref}
        type="button"
        role="tab"
        aria-selected={tab.isActive}
        title={tooltip}
        onPointerDown={tabTactile.onPointerDown}
        onPointerMove={tabTactile.onPointerMove}
        onPointerUp={tabTactile.onPointerUp}
        onPointerCancel={tabTactile.onPointerCancel}
        onLostPointerCapture={tabTactile.onLostPointerCapture}
        onMouseDown={handleMiddleMouseDown}
        onAuxClick={handleMiddleAuxClick}
        onClick={tabTactile.onClick}
        className={`tactile-press-surface flex h-full min-w-0 items-center gap-0.5 rounded-t-sm text-left text-[length:var(--text-sm)] leading-[1.4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)] ${
          showCloseButton ? 'pl-3 pr-1' : 'px-3'
        } ${tab.isActive ? 'font-semibold' : 'font-medium'}`}
      >
        <span className="max-w-[140px] truncate tabular-nums">{tab.formula}</span>
        {tab.isDirty && (
          <span
            aria-label={t('tabs.unsavedIndicatorAria')}
            className="shrink-0 font-semibold text-[var(--color-warning)]"
          >
            *
          </span>
        )}
      </button>

      {showCloseButton && (
        <button
          ref={closeTactile.ref}
          type="button"
          onPointerDown={closeTactile.onPointerDown}
          onPointerMove={closeTactile.onPointerMove}
          onPointerUp={closeTactile.onPointerUp}
          onPointerCancel={closeTactile.onPointerCancel}
          onLostPointerCapture={closeTactile.onLostPointerCapture}
          onMouseDown={handleMiddleMouseDown}
          onAuxClick={handleMiddleAuxClick}
          onClick={closeTactile.onClick}
          aria-label={t('tabs.closeTabAria', { name: tooltip })}
          title={t('tabs.closeTabTitle')}
          className={`tactile-press-surface mr-1 inline-flex ${iconButtonSizeClass} shrink-0 items-center justify-center rounded-md text-[var(--color-text-muted)] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]`}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

interface ElectronicTabItemProps {
  readonly tab: ElectronicTabDisplayItem;
  readonly index: number;
  readonly totalTabs: number;
  readonly useTouchTargetSizing: boolean;
  readonly onRegisterTab: (tabId: string, node: HTMLElement | null) => void;
  readonly onSelectTab: (tabId: string) => void;
  readonly onCloseTab: (tabId: string) => void;
}

function ElectronicTabItem({
  tab,
  index,
  totalTabs,
  useTouchTargetSizing,
  onRegisterTab,
  onSelectTab,
  onCloseTab,
}: ElectronicTabItemProps) {
  const { t } = useI18n();
  const baseLabel = tab.fullPath || tab.title;
  const tooltip =
    tab.structureFormula && tab.structureFormula !== baseLabel
      ? `${baseLabel} · ${tab.structureFormula}`
      : baseLabel;

  const isExpandedActive = totalTabs >= 2 && tab.isActive;
  const neighborSpacingClass = isExpandedActive
    ? index === 0
      ? 'mr-1'
      : index === totalTabs - 1
        ? 'ml-1'
        : 'mx-1'
    : '';

  const iconButtonSizeClass = useTouchTargetSizing ? 'h-9 w-9' : 'h-7 w-7';

  const tabTactile = useTactilePress<HTMLButtonElement>({
    sinkScale: 0.96,
    sinkTranslateY: 1,
    onClick: () => onSelectTab(tab.id),
  });

  const closeTactile = useTactilePress<HTMLButtonElement>({
    onClick: () => onCloseTab(tab.id),
  });

  const handleMiddleMouseDown = (e: ReactMouseEvent<HTMLButtonElement>) => {
    if (e.button === 1) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const handleMiddleAuxClick = (e: ReactMouseEvent<HTMLButtonElement>) => {
    if (e.button === 1) {
      e.preventDefault();
      e.stopPropagation();
      onCloseTab(tab.id);
    }
  };

  return (
    <div
      ref={(el) => onRegisterTab(tab.id, el)}
      data-testid={`electronic-tab-${tab.id}`}
      data-active={tab.isActive ? 'true' : 'false'}
      data-status={tab.status}
      className={`group relative flex shrink-0 origin-center items-center border-r border-[var(--color-border)] border-b-2 transition-[background-color,border-color,color,margin] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] ${neighborSpacingClass} ${
        isExpandedActive ? 'z-10 rounded-t-sm shadow-xs' : 'z-0'
      } ${
        tab.isActive
          ? 'border-b-[var(--color-accent)] bg-[var(--color-surface-subtle)] text-[var(--color-text)]'
          : 'border-b-transparent bg-transparent text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]'
      }`.trim()}
    >
      <button
        ref={tabTactile.ref}
        type="button"
        role="tab"
        aria-selected={tab.isActive}
        title={tooltip}
        onPointerDown={tabTactile.onPointerDown}
        onPointerMove={tabTactile.onPointerMove}
        onPointerUp={tabTactile.onPointerUp}
        onPointerCancel={tabTactile.onPointerCancel}
        onLostPointerCapture={tabTactile.onLostPointerCapture}
        onMouseDown={handleMiddleMouseDown}
        onAuxClick={handleMiddleAuxClick}
        onClick={tabTactile.onClick}
        className={`tactile-press-surface flex h-full min-w-0 items-center gap-1.5 rounded-t-sm pl-3 pr-1 text-left text-[length:var(--text-sm)] leading-[1.4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)] ${
          tab.isActive ? 'font-semibold' : 'font-medium'
        }`}
      >
        <span className="max-w-[160px] truncate">{tab.title}</span>
        {tab.status === 'loading' && (
          <Loader2
            className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--color-accent)]"
            aria-label={t('electronic.tabStatusLoading')}
          />
        )}
        {tab.status === 'error' && (
          <AlertCircle
            className="h-3.5 w-3.5 shrink-0 text-[var(--color-danger)]"
            aria-label={t('electronic.tabStatusError')}
          />
        )}
      </button>

      <button
        ref={closeTactile.ref}
        type="button"
        onPointerDown={closeTactile.onPointerDown}
        onPointerMove={closeTactile.onPointerMove}
        onPointerUp={closeTactile.onPointerUp}
        onPointerCancel={closeTactile.onPointerCancel}
        onLostPointerCapture={closeTactile.onLostPointerCapture}
        onMouseDown={handleMiddleMouseDown}
        onAuxClick={handleMiddleAuxClick}
        onClick={closeTactile.onClick}
        aria-label={t('tabs.closeTabAria', { name: tooltip })}
        title={t('tabs.closeTabTitle')}
        className={`tactile-press-surface mr-1 inline-flex ${iconButtonSizeClass} shrink-0 items-center justify-center rounded-md text-[var(--color-text-muted)] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]`}
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

const EMPTY_ELECTRONIC_TABS: readonly ElectronicTabDisplayItem[] = [];

export function WorkspaceTabBar({
  viewMode = '3d',
  tabs,
  maxTabs,
  canAddTab,
  useTouchTargetSizing = false,
  onSelectTab,
  onCloseTab,
  onNewTab,
  onDuplicateTab,
  electronicTabs = EMPTY_ELECTRONIC_TABS,
  maxElectronicTabs = MAX_ELECTRONIC_TABS,
  canAddElectronicTab = true,
  onSelectElectronicTab,
  onCloseElectronicTab,
  onAddElectronicFiles,
  onElectronicTabLimitReached,
}: WorkspaceTabBarProps) {
  const { t } = useI18n();
  const isElectronicMode = viewMode === 'electronic';
  const showCloseButton3D = tabs.length > 1;
  const actionButtonClass = useTouchTargetSizing ? 'h-9! w-9!' : 'h-7! w-7!';

  const electronicFileInputRef = useRef<HTMLInputElement | null>(null);

  const tabIds = useMemo(
    () =>
      isElectronicMode
        ? electronicTabs.map((tab) => tab.id)
        : tabs.map((tab) => tab.id),
    [isElectronicMode, electronicTabs, tabs],
  );
  const activeTabId = useMemo(
    () =>
      isElectronicMode
        ? (electronicTabs.find((tab) => tab.isActive)?.id ?? null)
        : (tabs.find((tab) => tab.isActive)?.id ?? null),
    [isElectronicMode, electronicTabs, tabs],
  );

  const { scrollRef, registerTab } = useExpandingTabs({
    tabIds,
    activeTabId,
  });

  // Map vertical mouse wheel to horizontal tab-strip scrolling when overflowing (ADR-17)
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const handleWheel = (event: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;

      const absY = Math.abs(event.deltaY);
      const absX = Math.abs(event.deltaX);

      if (absY > absX && event.deltaY !== 0) {
        const deltaPx = normalizeWheelDeltaToPx(
          event.deltaY,
          event.deltaMode,
          el.clientWidth,
        );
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

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheel);
    };
  }, [scrollRef, viewMode]);

  const handleSelectElectronicTabSafe = useCallback(
    (tabId: string) => {
      onSelectElectronicTab?.(tabId);
    },
    [onSelectElectronicTab],
  );

  const handleCloseElectronicTabSafe = useCallback(
    (tabId: string) => {
      onCloseElectronicTab?.(tabId);
    },
    [onCloseElectronicTab],
  );

  const handleTriggerNewElectronicTab = useCallback(() => {
    if (!canAddElectronicTab) {
      onElectronicTabLimitReached?.();
      return;
    }
    electronicFileInputRef.current?.click();
  }, [canAddElectronicTab, onElectronicTabLimitReached]);

  const handleElectronicFileChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const files = event.target.files;
      if (files && files.length > 0) {
        onAddElectronicFiles?.(files);
      }
      event.target.value = '';
    },
    [onAddElectronicFiles],
  );

  return (
    <nav
      aria-label={isElectronicMode ? t('tabs.electronicBarAria') : t('tabs.barAria')}
      data-testid="workspace-tab-bar"
      data-view-mode={viewMode}
      className={`z-10 flex ${
        useTouchTargetSizing ? 'h-10' : 'h-9'
      } shrink-0 items-stretch border-b border-[var(--color-border)] bg-[var(--color-surface)]`}
    >
      {/* Horizontally scrollable tab strip with bidirectional 32px fade mask & FLIP reflow */}
      <div
        ref={scrollRef}
        role="tablist"
        aria-label={isElectronicMode ? t('tabs.electronicListAria') : t('tabs.listAria')}
        className="flex min-w-0 flex-1 touch-pan-x items-stretch overflow-x-auto overflow-y-hidden py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {isElectronicMode ? (
          electronicTabs.length > 0 ? (
            electronicTabs.map((tab, index) => (
              <ElectronicTabItem
                key={tab.id}
                tab={tab}
                index={index}
                totalTabs={electronicTabs.length}
                useTouchTargetSizing={useTouchTargetSizing}
                onRegisterTab={registerTab}
                onSelectTab={handleSelectElectronicTabSafe}
                onCloseTab={handleCloseElectronicTabSafe}
              />
            ))
          ) : (
            <div
              data-testid="electronic-tab-empty-hint"
              className="flex items-center px-3 font-mono text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
            >
              <span className="truncate">{t('tabs.electronicEmptyHint')}</span>
            </div>
          )
        ) : (
          tabs.map((tab, index) => (
            <WorkspaceTabItem
              key={tab.id}
              tab={tab}
              index={index}
              totalTabs={tabs.length}
              showCloseButton={showCloseButton3D}
              useTouchTargetSizing={useTouchTargetSizing}
              onRegisterTab={registerTab}
              onSelectTab={onSelectTab}
              onCloseTab={onCloseTab}
            />
          ))
        )}
      </div>

      {/* Trailing tab bar actions: 3D shows '+' and Duplicate; Electronic shows single '+' only (Q1) */}
      <div className="flex shrink-0 items-center gap-0.5 border-l border-[var(--color-border)] bg-[var(--color-surface)] px-1.5">
        {isElectronicMode ? (
          <>
            {/* Strictly zero file extension filter attribute to support extensionless VASP files */}
            <input
              ref={electronicFileInputRef}
              type="file"
              multiple
              data-testid="electronic-tab-file-input"
              aria-label={t('tabs.newElectronicTabAria')}
              onChange={handleElectronicFileChange}
              className="sr-only"
            />
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              data-testid="electronic-tab-add-button"
              onClick={handleTriggerNewElectronicTab}
              aria-label={t('tabs.newElectronicTabAria')}
              title={
                canAddElectronicTab
                  ? t('tabs.newElectronicTabTitle')
                  : t('tabs.electronicLimitReachedShort', { max: maxElectronicTabs })
              }
              className={actionButtonClass}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={onNewTab}
              aria-label={t('tabs.newTabAria')}
              title={
                canAddTab
                  ? t('tabs.newTabTitle')
                  : t('tabs.limitReachedShort', { max: maxTabs })
              }
              className={actionButtonClass}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </Button>

            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={onDuplicateTab}
              aria-label={t('tabs.duplicateTabAria')}
              title={
                canAddTab
                  ? t('tabs.duplicateTabTitle')
                  : t('tabs.limitReachedShort', { max: maxTabs })
              }
              className={actionButtonClass}
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </>
        )}
      </div>
    </nav>
  );
}
