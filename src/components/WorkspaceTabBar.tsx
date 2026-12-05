import { useMemo } from 'react';
import { Copy, Plus, X } from 'lucide-react';
import type { WorkspaceTabDisplayItem } from '../hooks';
import { useI18n } from '../i18n';
import { useExpandingTabs, useTactilePress } from '../motion';
import { Button } from './ui';

export interface WorkspaceTabBarProps {
  readonly tabs: readonly WorkspaceTabDisplayItem[];
  readonly maxTabs: number;
  readonly canAddTab: boolean;
  readonly onSelectTab: (tabId: string) => void;
  readonly onCloseTab: (tabId: string) => void;
  readonly onNewTab: () => void;
  readonly onDuplicateTab: () => void;
  readonly onPinTab?: (tabId: string) => void;
}

interface WorkspaceTabItemProps {
  readonly tab: WorkspaceTabDisplayItem;
  readonly index: number;
  readonly totalTabs: number;
  readonly showCloseButton: boolean;
  readonly onRegisterTab: (tabId: string, node: HTMLElement | null) => void;
  readonly onSelectTab: (tabId: string) => void;
  readonly onCloseTab: (tabId: string) => void;
  readonly onPinTab?: (tabId: string) => void;
}

function WorkspaceTabItem({
  tab,
  index,
  totalTabs,
  showCloseButton,
  onRegisterTab,
  onSelectTab,
  onCloseTab,
  onPinTab,
}: WorkspaceTabItemProps) {
  const { t } = useI18n();
  const baseTooltip =
    tab.sourceLabel && tab.sourceLabel !== tab.formula
      ? `${tab.sourceLabel} · ${tab.formula}`
      : tab.formula;
  const tooltip = tab.isPreview
    ? `${baseTooltip} · ${t('tabs.previewTabHint')}`
    : baseTooltip;

  // Q1: Only expand and push neighbors apart by 4px when >= 2 tabs exist
  const isExpandedActive = totalTabs >= 2 && tab.isActive;
  const neighborSpacingClass = isExpandedActive
    ? index === 0
      ? 'mr-1'
      : index === totalTabs - 1
        ? 'ml-1'
        : 'mx-1'
    : '';

  // Inner buttons own tactile press (70ms horizontal scroll yield); outer div owns FLIP + 1.05x scale
  const tabTactile = useTactilePress<HTMLButtonElement>({
    sinkScale: 0.96,
    sinkTranslateY: 1,
    onClick: () => onSelectTab(tab.id),
  });

  const closeTactile = useTactilePress<HTMLButtonElement>({
    onClick: () => onCloseTab(tab.id),
  });

  return (
    <div
      ref={(el) => onRegisterTab(tab.id, el)}
      data-testid={`workspace-tab-${tab.id}`}
      data-active={tab.isActive ? 'true' : 'false'}
      data-preview={tab.isPreview ? 'true' : 'false'}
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
        onClick={tabTactile.onClick}
        onDoubleClick={
          tab.isPreview && onPinTab ? () => onPinTab(tab.id) : undefined
        }
        className={`tactile-press-surface flex h-full min-w-0 items-center gap-0.5 rounded-t-sm text-left text-[length:var(--text-sm)] leading-[1.4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)] ${
          showCloseButton ? 'pl-3 pr-1' : 'px-3'
        } ${tab.isActive ? 'font-semibold' : 'font-medium'}`}
      >
        <span
          className={`max-w-[140px] truncate tabular-nums ${
            tab.isPreview ? 'italic' : ''
          }`.trim()}
        >
          {tab.formula}
        </span>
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
          onClick={closeTactile.onClick}
          aria-label={t('tabs.closeTabAria', { name: tooltip })}
          title={t('tabs.closeTabTitle')}
          className="tactile-press-surface mr-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--color-text-muted)] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function WorkspaceTabBar({
  tabs,
  maxTabs,
  canAddTab,
  onSelectTab,
  onCloseTab,
  onNewTab,
  onDuplicateTab,
  onPinTab,
}: WorkspaceTabBarProps) {
  const { t } = useI18n();
  const showCloseButton = tabs.length > 1;

  const tabIds = useMemo(() => tabs.map((tab) => tab.id), [tabs]);
  const activeTabId = useMemo(
    () => tabs.find((tab) => tab.isActive)?.id ?? null,
    [tabs],
  );

  const { scrollRef, registerTab } = useExpandingTabs({
    tabIds,
    activeTabId,
  });

  return (
    <nav
      aria-label={t('tabs.barAria')}
      className="z-10 flex h-10 shrink-0 items-stretch border-b border-[var(--color-border)] bg-[var(--color-surface)] md:h-9"
    >
      {/* Horizontally scrollable tab strip with bidirectional 32px fade mask & FLIP reflow */}
      <div
        ref={scrollRef}
        role="tablist"
        aria-label={t('tabs.listAria')}
        className="flex min-w-0 flex-1 touch-pan-x items-stretch overflow-x-auto overflow-y-hidden py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((tab, index) => (
          <WorkspaceTabItem
            key={tab.id}
            tab={tab}
            index={index}
            totalTabs={tabs.length}
            showCloseButton={showCloseButton}
            onRegisterTab={registerTab}
            onSelectTab={onSelectTab}
            onCloseTab={onCloseTab}
            onPinTab={onPinTab}
          />
        ))}
      </div>

      {/* Compact tab bar actions: New tab (+) and Duplicate current tab */}
      <div className="flex shrink-0 items-center gap-0.5 border-l border-[var(--color-border)] bg-[var(--color-surface)] px-1.5">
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
          className="h-7! w-7!"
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
          className="h-7! w-7!"
        >
          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      </div>
    </nav>
  );
}
