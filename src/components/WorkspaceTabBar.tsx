import { Copy, Plus, X } from 'lucide-react';
import type { WorkspaceTabDisplayItem } from '../hooks';
import { useI18n } from '../i18n';
import { Button } from './ui';

export interface WorkspaceTabBarProps {
  readonly tabs: readonly WorkspaceTabDisplayItem[];
  readonly maxTabs: number;
  readonly canAddTab: boolean;
  readonly onSelectTab: (tabId: string) => void;
  readonly onCloseTab: (tabId: string) => void;
  readonly onNewTab: () => void;
  readonly onDuplicateTab: () => void;
}

export function WorkspaceTabBar({
  tabs,
  maxTabs,
  canAddTab,
  onSelectTab,
  onCloseTab,
  onNewTab,
  onDuplicateTab,
}: WorkspaceTabBarProps) {
  const { t } = useI18n();
  const showCloseButton = tabs.length > 1;

  return (
    <nav
      aria-label={t('tabs.barAria')}
      className="z-10 flex h-10 shrink-0 items-stretch border-b border-[var(--color-border)] bg-[var(--color-surface)] md:h-9"
    >
      {/* Horizontally scrollable tab strip */}
      <div
        role="tablist"
        aria-label={t('tabs.listAria')}
        className="flex min-w-0 flex-1 items-stretch overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((tab) => {
          const tooltip =
            tab.sourceLabel && tab.sourceLabel !== tab.formula
              ? `${tab.sourceLabel} · ${tab.formula}`
              : tab.formula;

          return (
            <div
              key={tab.id}
              data-testid={`workspace-tab-${tab.id}`}
              data-active={tab.isActive ? 'true' : 'false'}
              className={`group flex shrink-0 items-center border-r border-[var(--color-border)] border-b-2 transition-[background-color,border-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] ${
                tab.isActive
                  ? 'border-b-[var(--color-accent)] bg-[var(--color-surface-subtle)] text-[var(--color-text)]'
                  : 'border-b-transparent bg-transparent text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]'
              }`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab.isActive}
                title={tooltip}
                onClick={() => onSelectTab(tab.id)}
                className={`flex h-full min-w-0 items-center gap-0.5 text-left text-[length:var(--text-sm)] leading-[1.4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)] ${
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
                  type="button"
                  onClick={() => onCloseTab(tab.id)}
                  aria-label={t('tabs.closeTabAria', { name: tooltip })}
                  title={t('tabs.closeTabTitle')}
                  className="mr-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--color-text-muted)] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          );
        })}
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
