import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  AlertCircle,
  ChevronRight,
  Loader2,
  MoreHorizontal,
  Plus,
  X,
} from 'lucide-react';
import {
  MAX_ELECTRONIC_TABS,
  buildTabStripRenderItems,
  resolveAdjacentVisibleTabId,
  type ElectronicFolderInput,
  type ElectronicTabDisplayItem,
  type TabGroup,
  type TabGroupAdapter,
  type TabGroupColorToken,
  type WorkspaceTabDisplayItem,
} from '../hooks';
import { useI18n } from '../i18n';
import {
  computeCompensatedScrollLeft,
  useExpandingTabs,
  useTabDragReorder,
  useTactilePress,
  type TabDragAnchorRect,
  type TabDragDescriptor,
  type TabGroupHeaderDescriptor,
} from '../motion';
import { getPlatformBridge } from '../platform';
import { isAbortError } from '../project';
import { normalizeWheelDeltaToPx } from './EditorToolbar';
import {
  ElectronicAddSplitMenuPopover,
  TabContextMenuPopover,
  TabGroupManagePopover,
  getTabGroupBgVar,
  getTabGroupColorVar,
} from './WorkspaceTabGroupMenus';
import { Button } from './ui';

export interface WorkspaceTabBarProps {
  readonly viewMode?: '3d' | 'electronic';
  readonly projectId?: string | null;
  readonly tabs: readonly WorkspaceTabDisplayItem[];
  readonly tabGroups?: readonly TabGroup[];
  readonly maxTabs: number;
  readonly canAddTab: boolean;
  readonly useTouchTargetSizing?: boolean;
  readonly onSelectTab: (tabId: string) => void;
  readonly onCloseTab: (tabId: string) => void;
  readonly onNewTab: () => void;
  readonly onDuplicateTab?: (tabId?: string) => void;
  readonly onReorderTabs?: (
    draggedTabId: string,
    targetIndex: number,
    targetGroupId?: string,
  ) => void;
  readonly onCreateTabGroup?: (
    tabId: string,
    title: string,
    colorToken?: TabGroupColorToken,
  ) => TabGroup | null;
  readonly onAddTabToGroup?: (tabId: string, groupId: string) => void;
  readonly onRemoveTabFromGroup?: (tabId: string) => void;
  readonly onToggleTabGroupCollapsed?: (groupId: string) => void;
  readonly onRenameTabGroup?: (groupId: string, nextTitle: string) => void;
  readonly onRecolorTabGroup?: (groupId: string, colorToken: TabGroupColorToken) => void;
  readonly onUngroupTabGroup?: (groupId: string) => void;
  readonly electronicTabs?: readonly ElectronicTabDisplayItem[];
  readonly electronicTabGroups?: readonly TabGroup[];
  readonly maxElectronicTabs?: number;
  readonly canAddElectronicTab?: boolean;
  readonly onSelectElectronicTab?: (tabId: string) => void;
  readonly onCloseElectronicTab?: (tabId: string) => void;
  readonly onAddElectronicFiles?: (files: FileList | readonly File[]) => void;
  readonly onLoadElectronicFolder?: (input: ElectronicFolderInput) => Promise<boolean> | void;
  readonly supportsElectronicFolderHandle?: boolean;
  readonly supportsElectronicWebkitDirectory?: boolean;
  readonly onElectronicTabLimitReached?: () => void;
  readonly onReorderElectronicTabs?: (
    draggedTabId: string,
    targetIndex: number,
    targetGroupId?: string,
  ) => void;
  readonly onCreateElectronicTabGroup?: (
    tabId: string,
    title: string,
    colorToken?: TabGroupColorToken,
  ) => TabGroup | null;
  readonly onAddElectronicTabToGroup?: (tabId: string, groupId: string) => void;
  readonly onRemoveElectronicTabFromGroup?: (tabId: string) => void;
  readonly onToggleElectronicTabGroupCollapsed?: (groupId: string) => void;
  readonly onRenameElectronicTabGroup?: (groupId: string, nextTitle: string) => void;
  readonly onRecolorElectronicTabGroup?: (
    groupId: string,
    colorToken: TabGroupColorToken,
  ) => void;
  readonly onUngroupElectronicTabGroup?: (groupId: string) => void;
}

const WORKSPACE_DISPLAY_ADAPTER: TabGroupAdapter<WorkspaceTabDisplayItem> = {
  getId: (tab) => tab.id,
  getGroupId: (tab) => tab.groupId,
  withGroupId: (tab, groupId) => (groupId === undefined ? tab : { ...tab, groupId }),
};

const ELECTRONIC_DISPLAY_ADAPTER: TabGroupAdapter<ElectronicTabDisplayItem> = {
  getId: (tab) => tab.id,
  getGroupId: (tab) => tab.tabGroupId,
  withGroupId: (tab, tabGroupId) => (tabGroupId === undefined ? tab : { ...tab, tabGroupId }),
};

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

function rectFromElement(el: HTMLElement): TabDragAnchorRect {
  const rect = el.getBoundingClientRect();
  return {
    left: rect.left,
    right: rect.right,
    top: rect.top,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height,
  };
}

function rectFromMouseEvent(event: ReactMouseEvent<HTMLElement>): TabDragAnchorRect {
  return {
    left: event.clientX,
    right: event.clientX,
    top: event.clientY,
    bottom: event.clientY,
    width: 0,
    height: 0,
  };
}

interface TabGroupHeaderProps {
  readonly group: TabGroup;
  readonly memberCount: number;
  readonly hasActiveTab: boolean;
  readonly useTouchTargetSizing: boolean;
  readonly onRegisterHeader: (groupId: string, node: HTMLElement | null) => void;
  readonly onToggleCollapsed: (groupId: string) => void;
  readonly onOpenManage: (groupId: string, anchor: TabDragAnchorRect) => void;
}

function TabGroupHeader({
  group,
  memberCount,
  hasActiveTab,
  useTouchTargetSizing,
  onRegisterHeader,
  onToggleCollapsed,
  onOpenManage,
}: TabGroupHeaderProps) {
  const { t } = useI18n();
  const groupColor = getTabGroupColorVar(group.colorToken);
  const groupBg = getTabGroupBgVar(group.colorToken);
  const settingsBtnSize = useTouchTargetSizing ? 'h-9 w-9' : 'h-7 w-7';
  const activeCollapsed = group.collapsed && hasActiveTab;

  return (
    <div
      ref={(node) => onRegisterHeader(group.id, node)}
      data-testid={`tab-group-header-${group.id}`}
      data-collapsed={group.collapsed ? 'true' : 'false'}
      data-active-inside={activeCollapsed ? 'true' : 'false'}
      style={{
        borderBottomColor: groupColor,
        backgroundColor: groupBg,
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onOpenManage(group.id, rectFromMouseEvent(event));
      }}
      className="relative flex shrink-0 items-center border-r border-[var(--color-border)] border-b-2 transition-[background-color,border-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)]"
    >
      <button
        type="button"
        data-testid={`tab-group-toggle-${group.id}`}
        aria-expanded={!group.collapsed}
        aria-label={
          group.collapsed
            ? t('tabs.groupExpandAria', { name: group.title, count: memberCount })
            : t('tabs.groupCollapseAria', { name: group.title, count: memberCount })
        }
        onClick={() => onToggleCollapsed(group.id)}
        className={`flex h-full items-center gap-1.5 pl-2.5 pr-1 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] transition-[background-color] [transition-duration:var(--duration-ui)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)] ${
          activeCollapsed ? 'font-semibold' : 'font-medium'
        }`}
      >
        <ChevronRight
          className={`h-3.5 w-3.5 shrink-0 text-[var(--color-text-muted)] transition-transform [transition-duration:var(--duration-ui)] ${
            group.collapsed ? 'rotate-0' : 'rotate-90'
          }`}
          aria-hidden="true"
        />
        <span
          className="h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: groupColor }}
          aria-hidden="true"
        />
        <span className="max-w-[116px] truncate">{group.title}</span>
        {group.collapsed && (
          <span
            data-testid={`tab-group-count-${group.id}`}
            className="shrink-0 font-mono text-[length:var(--text-sm)] tabular-nums text-[var(--color-text-muted)]"
          >
            {memberCount}
          </span>
        )}
        {activeCollapsed && (
          <span
            className="sr-only"
            data-testid={`tab-group-active-indicator-${group.id}`}
          >
            {t('tabs.groupActiveInsideAria')}
          </span>
        )}
      </button>

      <button
        type="button"
        data-testid={`tab-group-manage-btn-${group.id}`}
        aria-label={t('tabs.groupManageAria', { name: group.title })}
        title={t('tabs.groupManageTitle')}
        onClick={(event) => {
          event.stopPropagation();
          onOpenManage(group.id, rectFromElement(event.currentTarget));
        }}
        className={`mr-0.5 inline-flex ${settingsBtnSize} shrink-0 items-center justify-center rounded-sm text-[var(--color-text-muted)] transition-[background-color,color] [transition-duration:var(--duration-ui)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]`}
      >
        <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

interface WorkspaceTabItemProps {
  readonly tab: WorkspaceTabDisplayItem;
  readonly index: number;
  readonly totalTabs: number;
  readonly groupColorToken?: TabGroupColorToken;
  readonly showCloseButton: boolean;
  readonly useTouchTargetSizing: boolean;
  readonly onRegisterTab: (tabId: string, node: HTMLElement | null) => void;
  readonly onRegisterTabButton: (tabId: string, node: HTMLButtonElement | null) => void;
  readonly onTabPointerDown: (tabId: string, event: ReactPointerEvent<HTMLElement>) => void;
  readonly shouldSuppressClick: () => boolean;
  readonly onOpenContextMenu: (tabId: string, anchor: TabDragAnchorRect) => void;
  readonly onSelectTab: (tabId: string) => void;
  readonly onCloseTab: (tabId: string) => void;
}

function WorkspaceTabItem({
  tab,
  index,
  totalTabs,
  groupColorToken,
  showCloseButton,
  useTouchTargetSizing,
  onRegisterTab,
  onRegisterTabButton,
  onTabPointerDown,
  shouldSuppressClick,
  onOpenContextMenu,
  onSelectTab,
  onCloseTab,
}: WorkspaceTabItemProps) {
  const { t } = useI18n();
  const tooltip =
    tab.sourceLabel && tab.sourceLabel !== tab.formula
      ? `${tab.sourceLabel} · ${tab.formula}`
      : tab.formula;

  // Keep grouped tabs flush so the 2px bottom semantic color line stays continuous
  const isExpandedActive = !groupColorToken && totalTabs >= 2 && tab.isActive;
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
    onClick: () => {
      if (shouldSuppressClick()) return;
      onSelectTab(tab.id);
    },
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

  const setButtonRef = useCallback(
    (node: HTMLButtonElement | null) => {
      tabTactile.ref(node);
      onRegisterTabButton(tab.id, node);
    },
    [onRegisterTabButton, tab.id, tabTactile],
  );

  const groupStyle = groupColorToken
    ? {
        borderBottomColor: getTabGroupColorVar(groupColorToken),
        backgroundColor: tab.isActive ? undefined : getTabGroupBgVar(groupColorToken),
      }
    : undefined;

  return (
    <div
      ref={(el) => onRegisterTab(tab.id, el)}
      data-testid={`workspace-tab-${tab.id}`}
      data-active={tab.isActive ? 'true' : 'false'}
      data-group-id={tab.groupId ?? ''}
      style={groupStyle}
      onPointerDown={(event) => onTabPointerDown(tab.id, event)}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onOpenContextMenu(tab.id, rectFromMouseEvent(event));
      }}
      className={`group relative flex shrink-0 origin-center items-center border-r border-[var(--color-border)] border-b-2 transition-[background-color,border-color,color,margin] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] ${neighborSpacingClass} ${
        isExpandedActive ? 'z-10 rounded-t-sm shadow-xs' : 'z-0'
      } ${
        tab.isActive
          ? `${
              groupColorToken ? '' : 'border-b-[var(--color-accent)]'
            } bg-[var(--color-surface-subtle)] text-[var(--color-text)]`
          : `${
              groupColorToken ? '' : 'border-b-transparent bg-transparent'
            } text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]`
      }`.trim()}
    >
      <button
        ref={setButtonRef}
        type="button"
        role="tab"
        data-tab-id={tab.id}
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
          data-tab-no-drag="true"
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
  readonly groupColorToken?: TabGroupColorToken;
  readonly useTouchTargetSizing: boolean;
  readonly onRegisterTab: (tabId: string, node: HTMLElement | null) => void;
  readonly onRegisterTabButton: (tabId: string, node: HTMLButtonElement | null) => void;
  readonly onTabPointerDown: (tabId: string, event: ReactPointerEvent<HTMLElement>) => void;
  readonly shouldSuppressClick: () => boolean;
  readonly onOpenContextMenu: (tabId: string, anchor: TabDragAnchorRect) => void;
  readonly onSelectTab: (tabId: string) => void;
  readonly onCloseTab: (tabId: string) => void;
}

function ElectronicTabItem({
  tab,
  index,
  totalTabs,
  groupColorToken,
  useTouchTargetSizing,
  onRegisterTab,
  onRegisterTabButton,
  onTabPointerDown,
  shouldSuppressClick,
  onOpenContextMenu,
  onSelectTab,
  onCloseTab,
}: ElectronicTabItemProps) {
  const { t } = useI18n();
  const baseLabel = tab.fullPath || tab.title;
  const tooltip =
    tab.structureFormula && tab.structureFormula !== baseLabel
      ? `${baseLabel} · ${tab.structureFormula}`
      : baseLabel;

  const isExpandedActive = !groupColorToken && totalTabs >= 2 && tab.isActive;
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
    onClick: () => {
      if (shouldSuppressClick()) return;
      onSelectTab(tab.id);
    },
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

  const setButtonRef = useCallback(
    (node: HTMLButtonElement | null) => {
      tabTactile.ref(node);
      onRegisterTabButton(tab.id, node);
    },
    [onRegisterTabButton, tab.id, tabTactile],
  );

  const groupStyle = groupColorToken
    ? {
        borderBottomColor: getTabGroupColorVar(groupColorToken),
        backgroundColor: tab.isActive ? undefined : getTabGroupBgVar(groupColorToken),
      }
    : undefined;

  return (
    <div
      ref={(el) => onRegisterTab(tab.id, el)}
      data-testid={`electronic-tab-${tab.id}`}
      data-active={tab.isActive ? 'true' : 'false'}
      data-status={tab.status}
      data-group-id={tab.tabGroupId ?? ''}
      style={groupStyle}
      onPointerDown={(event) => onTabPointerDown(tab.id, event)}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onOpenContextMenu(tab.id, rectFromMouseEvent(event));
      }}
      className={`group relative flex shrink-0 origin-center items-center border-r border-[var(--color-border)] border-b-2 transition-[background-color,border-color,color,margin] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] ${neighborSpacingClass} ${
        isExpandedActive ? 'z-10 rounded-t-sm shadow-xs' : 'z-0'
      } ${
        tab.isActive
          ? `${
              groupColorToken ? '' : 'border-b-[var(--color-accent)]'
            } bg-[var(--color-surface-subtle)] text-[var(--color-text)]`
          : `${
              groupColorToken ? '' : 'border-b-transparent bg-transparent'
            } text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]`
      }`.trim()}
    >
      <button
        ref={setButtonRef}
        type="button"
        role="tab"
        data-tab-id={tab.id}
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
        data-tab-no-drag="true"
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
const EMPTY_TAB_GROUPS: readonly TabGroup[] = [];

type OpenPopoverState =
  | { readonly kind: 'tab-menu'; readonly tabId: string; readonly anchor: TabDragAnchorRect }
  | {
      readonly kind: 'group-manage';
      readonly groupId: string;
      readonly anchor: TabDragAnchorRect;
      readonly autoFocusInput: boolean;
    }
  | { readonly kind: 'electronic-add-menu'; readonly anchor: TabDragAnchorRect }
  | null;

export function WorkspaceTabBar({
  viewMode = '3d',
  projectId = null,
  tabs,
  tabGroups = EMPTY_TAB_GROUPS,
  maxTabs,
  canAddTab,
  useTouchTargetSizing = false,
  onSelectTab,
  onCloseTab,
  onNewTab,
  onDuplicateTab,
  onReorderTabs,
  onCreateTabGroup,
  onAddTabToGroup,
  onRemoveTabFromGroup,
  onToggleTabGroupCollapsed,
  onRenameTabGroup,
  onRecolorTabGroup,
  onUngroupTabGroup,
  electronicTabs = EMPTY_ELECTRONIC_TABS,
  electronicTabGroups = EMPTY_TAB_GROUPS,
  maxElectronicTabs = MAX_ELECTRONIC_TABS,
  canAddElectronicTab = true,
  onSelectElectronicTab,
  onCloseElectronicTab,
  onAddElectronicFiles,
  onLoadElectronicFolder,
  supportsElectronicFolderHandle,
  supportsElectronicWebkitDirectory,
  onElectronicTabLimitReached,
  onReorderElectronicTabs,
  onCreateElectronicTabGroup,
  onAddElectronicTabToGroup,
  onRemoveElectronicTabFromGroup,
  onToggleElectronicTabGroupCollapsed,
  onRenameElectronicTabGroup,
  onRecolorElectronicTabGroup,
  onUngroupElectronicTabGroup,
}: WorkspaceTabBarProps) {
  const { t } = useI18n();
  const isElectronicMode = viewMode === 'electronic';
  const showCloseButton3D = tabs.length > 1;
  const actionButtonClass = useTouchTargetSizing ? 'h-9! w-9!' : 'h-7! w-7!';

  const platformCaps = useMemo(() => getPlatformBridge().getCapabilities(), []);
  const resolvedSupportsFolderHandle =
    supportsElectronicFolderHandle ?? platformCaps.supportsDirectoryHandle;
  const resolvedSupportsWebkitDir =
    supportsElectronicWebkitDirectory ?? platformCaps.supportsWebkitDirectoryInput;
  const canSelectElectronicFolder =
    Boolean(onLoadElectronicFolder) &&
    (resolvedSupportsFolderHandle || resolvedSupportsWebkitDir);

  const electronicFileInputRef = useRef<HTMLInputElement | null>(null);
  const electronicFolderInputRef = useRef<HTMLInputElement | null>(null);
  const electronicAddButtonRef = useRef<HTMLButtonElement | null>(null);
  const tabButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const groupHeaderNodesRef = useRef<Map<string, HTMLElement>>(new Map());
  const pendingGroupToggleAnchorRef = useRef<{
    readonly groupId: string;
    readonly beforeLeft: number;
  } | null>(null);
  const [openPopover, setOpenPopover] = useState<OpenPopoverState>(null);

  useEffect(() => {
    setOpenPopover(null);
    pendingGroupToggleAnchorRef.current = null;
  }, [viewMode, projectId]);

  // Configure non-standard webkitdirectory imperatively (strictly zero accept attribute per ADR-002)
  useEffect(() => {
    const input = electronicFolderInputRef.current;
    if (!input || !resolvedSupportsWebkitDir) return;
    input.setAttribute('webkitdirectory', '');
    input.setAttribute('directory', '');
  }, [isElectronicMode, resolvedSupportsWebkitDir, onLoadElectronicFolder]);

  const activeGroups = isElectronicMode ? electronicTabGroups : tabGroups;
  const activeTabId = useMemo(
    () =>
      isElectronicMode
        ? (electronicTabs.find((tab) => tab.isActive)?.id ?? null)
        : (tabs.find((tab) => tab.isActive)?.id ?? null),
    [isElectronicMode, electronicTabs, tabs],
  );

  const renderItems3D = useMemo(
    () =>
      buildTabStripRenderItems(tabs, tabGroups, activeTabId, WORKSPACE_DISPLAY_ADAPTER),
    [tabs, tabGroups, activeTabId],
  );
  const renderItemsElectronic = useMemo(
    () =>
      buildTabStripRenderItems(
        electronicTabs,
        electronicTabGroups,
        activeTabId,
        ELECTRONIC_DISPLAY_ADAPTER,
      ),
    [electronicTabs, electronicTabGroups, activeTabId],
  );

  const visibleTabIds = useMemo(() => {
    const ids: string[] = [];
    const items = isElectronicMode ? renderItemsElectronic : renderItems3D;
    for (const item of items) {
      if (item.kind === 'ungrouped-tab') {
        ids.push(item.tab.id);
      } else if (!item.group.collapsed) {
        for (const entry of item.entries) {
          ids.push(entry.tab.id);
        }
      }
    }
    return ids;
  }, [isElectronicMode, renderItemsElectronic, renderItems3D]);

  const { scrollRef, registerTab, seedFlipOffset, syncScrollMask } = useExpandingTabs({
    tabIds: visibleTabIds,
    activeTabId,
  });

  const dragDescriptors = useMemo(() => {
    const tabDescriptors: TabDragDescriptor[] = [];
    const headerDescriptors: TabGroupHeaderDescriptor[] = [];
    const items = isElectronicMode ? renderItemsElectronic : renderItems3D;

    for (const item of items) {
      if (item.kind === 'ungrouped-tab') {
        tabDescriptors.push({
          tabId: item.tab.id,
          tabIndex: item.tabIndex,
        });
      } else {
        const firstTabIndex = item.entries[0]?.tabIndex ?? 0;
        const lastTabIndex = item.entries[item.entries.length - 1]?.tabIndex ?? firstTabIndex;
        headerDescriptors.push({
          groupId: item.group.id,
          groupColorToken: item.group.colorToken,
          collapsed: item.group.collapsed,
          firstTabIndex,
          lastTabIndex,
        });
        if (!item.group.collapsed) {
          for (const entry of item.entries) {
            tabDescriptors.push({
              tabId: entry.tab.id,
              tabIndex: entry.tabIndex,
              groupId: item.group.id,
              groupColorToken: item.group.colorToken,
            });
          }
        }
      }
    }
    return { tabDescriptors, headerDescriptors };
  }, [isElectronicMode, renderItemsElectronic, renderItems3D]);

  const activeReorderHandler = isElectronicMode ? onReorderElectronicTabs : onReorderTabs;
  const activeCreateGroupHandler = isElectronicMode
    ? onCreateElectronicTabGroup
    : onCreateTabGroup;
  const activeAddToGroupHandler = isElectronicMode
    ? onAddElectronicTabToGroup
    : onAddTabToGroup;
  const activeRemoveFromGroupHandler = isElectronicMode
    ? onRemoveElectronicTabFromGroup
    : onRemoveTabFromGroup;
  const activeToggleCollapseHandler = isElectronicMode
    ? onToggleElectronicTabGroupCollapsed
    : onToggleTabGroupCollapsed;
  const activeRenameGroupHandler = isElectronicMode
    ? onRenameElectronicTabGroup
    : onRenameTabGroup;
  const activeRecolorGroupHandler = isElectronicMode
    ? onRecolorElectronicTabGroup
    : onRecolorTabGroup;
  const activeUngroupHandler = isElectronicMode
    ? onUngroupElectronicTabGroup
    : onUngroupTabGroup;

  const canManageGroups = Boolean(activeCreateGroupHandler);

  const handleOpenTabContextMenu = useCallback(
    (tabId: string, anchor: TabDragAnchorRect) => {
      if (!canManageGroups) return;
      setOpenPopover({ kind: 'tab-menu', tabId, anchor });
    },
    [canManageGroups],
  );

  const handleOpenGroupManage = useCallback(
    (groupId: string, anchor: TabDragAnchorRect, autoFocusInput = true) => {
      setOpenPopover({ kind: 'group-manage', groupId, anchor, autoFocusInput });
    },
    [],
  );

  const handleCommitReorder = useCallback(
    (draggedTabId: string, targetIndex: number, targetGroupId?: string) => {
      activeReorderHandler?.(draggedTabId, targetIndex, targetGroupId);
    },
    [activeReorderHandler],
  );

  const {
    indicatorRef,
    registerTabDragElement,
    registerGroupHeaderElement,
    handleTabPointerDown,
    shouldSuppressClick,
  } = useTabDragReorder({
    scrollRef,
    enabled: Boolean(activeReorderHandler),
    tabs: dragDescriptors.tabDescriptors,
    groupHeaders: dragDescriptors.headerDescriptors,
    onCommitReorder: handleCommitReorder,
    onTouchLongPressMenu: handleOpenTabContextMenu,
    onSeedFlipOffset: seedFlipOffset,
  });

  const handleRegisterTabNode = useCallback(
    (tabId: string, node: HTMLElement | null) => {
      registerTab(tabId, node);
      registerTabDragElement(tabId, node);
    },
    [registerTab, registerTabDragElement],
  );

  const handleRegisterTabButton = useCallback(
    (tabId: string, node: HTMLButtonElement | null) => {
      if (node) {
        tabButtonRefs.current.set(tabId, node);
      } else {
        tabButtonRefs.current.delete(tabId);
      }
    },
    [],
  );

  const handleRegisterGroupHeader = useCallback(
    (groupId: string, node: HTMLElement | null) => {
      registerGroupHeaderElement(groupId, node);
      if (node) {
        groupHeaderNodesRef.current.set(groupId, node);
      } else {
        groupHeaderNodesRef.current.delete(groupId);
      }
    },
    [registerGroupHeaderElement],
  );

  const handleToggleGroupCollapsed = useCallback(
    (groupId: string) => {
      const headerEl = groupHeaderNodesRef.current.get(groupId);
      if (headerEl) {
        pendingGroupToggleAnchorRef.current = {
          groupId,
          beforeLeft: headerEl.getBoundingClientRect().left,
        };
      }
      activeToggleCollapseHandler?.(groupId);
    },
    [activeToggleCollapseHandler],
  );

  // Preserve toggled group header horizontal viewport position on expand/collapse
  useLayoutEffect(() => {
    const pending = pendingGroupToggleAnchorRef.current;
    if (!pending) return;
    pendingGroupToggleAnchorRef.current = null;

    const scrollEl = scrollRef.current;
    const headerEl = groupHeaderNodesRef.current.get(pending.groupId);
    if (!scrollEl || !headerEl) return;

    const afterLeft = headerEl.getBoundingClientRect().left;
    const nextScrollLeft = computeCompensatedScrollLeft(
      scrollEl.scrollLeft,
      pending.beforeLeft,
      afterLeft,
      scrollEl.clientWidth,
      scrollEl.scrollWidth,
    );
    if (Math.abs(nextScrollLeft - scrollEl.scrollLeft) > 0.5) {
      scrollEl.scrollLeft = nextScrollLeft;
    }
    syncScrollMask();
  }, [renderItems3D, renderItemsElectronic, isElectronicMode, scrollRef, syncScrollMask]);

  // Map vertical mouse wheel to horizontal tab-strip scrolling when overflowing (ADR-017)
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

  const handleTriggerNewElectronicTab = useCallback(
    (event: ReactMouseEvent<HTMLButtonElement>) => {
      if (!canAddElectronicTab) {
        setOpenPopover(null);
        onElectronicTabLimitReached?.();
        return;
      }
      if (canSelectElectronicFolder) {
        const anchor = rectFromElement(event.currentTarget);
        setOpenPopover((prev) =>
          prev?.kind === 'electronic-add-menu'
            ? null
            : { kind: 'electronic-add-menu', anchor },
        );
        return;
      }
      electronicFileInputRef.current?.click();
    },
    [canAddElectronicTab, canSelectElectronicFolder, onElectronicTabLimitReached],
  );

  const handleCloseElectronicAddMenu = useCallback((restoreFocus = false) => {
    setOpenPopover((prev) => (prev?.kind === 'electronic-add-menu' ? null : prev));
    if (restoreFocus) {
      electronicAddButtonRef.current?.focus();
    }
  }, []);

  const handleSelectElectronicFilesFromMenu = useCallback(() => {
    setOpenPopover(null);
    electronicFileInputRef.current?.click();
  }, []);

  const handleSelectElectronicFolderFromMenu = useCallback(() => {
    setOpenPopover(null);
    if (!onLoadElectronicFolder) return;
    if (resolvedSupportsFolderHandle) {
      void (async () => {
        try {
          const handle = await getPlatformBridge().picker.pickDirectory({
            id: 'cellstudio-electronic-folder',
          });
          if (handle) {
            void onLoadElectronicFolder({
              kind: 'directory-handles',
              handles: [handle],
            });
          }
        } catch (err) {
          if (!isAbortError(err)) {
            // Non-abort picker errors are safely contained without crashing the tab bar
          }
        }
      })();
      return;
    }
    if (resolvedSupportsWebkitDir) {
      electronicFolderInputRef.current?.click();
    }
  }, [onLoadElectronicFolder, resolvedSupportsFolderHandle, resolvedSupportsWebkitDir]);

  const handleElectronicFileChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const files = event.target.files;
      if (files && files.length > 0) {
        onAddElectronicFiles?.(Array.from(files));
      }
      event.target.value = '';
    },
    [onAddElectronicFiles],
  );

  const handleElectronicFolderChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const files = event.target.files;
      if (files && files.length > 0) {
        void onLoadElectronicFolder?.({
          kind: 'file-list',
          files: Array.from(files),
        });
      }
      event.target.value = '';
    },
    [onLoadElectronicFolder],
  );

  // Standard tablist ArrowLeft / ArrowRight navigation across visible tabs (clamped, no wrap per Q4)
  const handleTabListKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (
        event.nativeEvent.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      ) {
        return;
      }
      if (isEditableKeyboardTarget(event.target)) return;

      event.preventDefault();
      event.stopPropagation();

      const direction = event.key === 'ArrowRight' ? 'next' : 'prev';
      const focusedEl = document.activeElement as HTMLElement | null;
      const focusedTabId = focusedEl?.getAttribute('data-tab-id') ?? activeTabId;

      const nextTabId = isElectronicMode
        ? resolveAdjacentVisibleTabId(
            electronicTabs,
            electronicTabGroups,
            focusedTabId,
            direction,
            ELECTRONIC_DISPLAY_ADAPTER,
          )
        : resolveAdjacentVisibleTabId(
            tabs,
            tabGroups,
            focusedTabId,
            direction,
            WORKSPACE_DISPLAY_ADAPTER,
          );

      if (!nextTabId) return;

      if (isElectronicMode) {
        onSelectElectronicTab?.(nextTabId);
      } else {
        onSelectTab(nextTabId);
      }

      const nextBtn = tabButtonRefs.current.get(nextTabId);
      if (nextBtn) {
        nextBtn.focus({ preventScroll: true });
      }
    },
    [
      activeTabId,
      electronicTabGroups,
      electronicTabs,
      isElectronicMode,
      onSelectElectronicTab,
      onSelectTab,
      tabGroups,
      tabs,
    ],
  );

  // Q3: Creating a new group immediately assigns a default name & color and pops open rename/color popover
  const handleAddTabToNewGroup = useCallback(
    (tabId: string, anchor: TabDragAnchorRect) => {
      if (!activeCreateGroupHandler) return;
      const defaultTitle = t('tabs.groupDefaultTitle', { index: activeGroups.length + 1 });
      const created = activeCreateGroupHandler(tabId, defaultTitle);
      if (created) {
        setOpenPopover({
          kind: 'group-manage',
          groupId: created.id,
          anchor,
          autoFocusInput: true,
        });
      } else {
        setOpenPopover(null);
      }
    },
    [activeCreateGroupHandler, activeGroups.length, t],
  );

  const activePopoverTabGroupId = useMemo(() => {
    if (openPopover?.kind !== 'tab-menu') return undefined;
    if (isElectronicMode) {
      return electronicTabs.find((tab) => tab.id === openPopover.tabId)?.tabGroupId;
    }
    return tabs.find((tab) => tab.id === openPopover.tabId)?.groupId;
  }, [electronicTabs, isElectronicMode, openPopover, tabs]);

  const activeManagedGroup = useMemo(() => {
    if (openPopover?.kind !== 'group-manage') return null;
    return activeGroups.find((group) => group.id === openPopover.groupId) ?? null;
  }, [activeGroups, openPopover]);

  return (
    <nav
      aria-label={isElectronicMode ? t('tabs.electronicBarAria') : t('tabs.barAria')}
      data-testid="workspace-tab-bar"
      data-view-mode={viewMode}
      className={`z-10 flex ${
        useTouchTargetSizing ? 'h-10' : 'h-9'
      } shrink-0 items-stretch border-b border-[var(--color-border)] bg-[var(--color-surface)]`}
    >
      {/* Horizontally scrollable tab strip with bidirectional 32px fade mask, FLIP reflow & drag indicator */}
      <div
        ref={scrollRef}
        role="tablist"
        aria-label={isElectronicMode ? t('tabs.electronicListAria') : t('tabs.listAria')}
        onKeyDown={handleTabListKeyDown}
        className="relative flex min-w-0 flex-1 touch-pan-x items-stretch overflow-x-auto overflow-y-hidden py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {/* GPU-composited drop insertion line (zero re-render during drag) */}
        <div
          ref={indicatorRef}
          aria-hidden="true"
          data-testid="tab-drag-drop-indicator"
          style={{ opacity: 0 }}
          className="pointer-events-none absolute top-0.5 bottom-0.5 left-0 z-40 w-0.5 rounded-full bg-[var(--color-accent)] will-change-transform"
        />

        {isElectronicMode ? (
          electronicTabs.length > 0 ? (
            renderItemsElectronic.map((item) => {
              if (item.kind === 'ungrouped-tab') {
                return (
                  <ElectronicTabItem
                    key={item.tab.id}
                    tab={item.tab}
                    index={item.tabIndex}
                    totalTabs={electronicTabs.length}
                    useTouchTargetSizing={useTouchTargetSizing}
                    onRegisterTab={handleRegisterTabNode}
                    onRegisterTabButton={handleRegisterTabButton}
                    onTabPointerDown={handleTabPointerDown}
                    shouldSuppressClick={shouldSuppressClick}
                    onOpenContextMenu={handleOpenTabContextMenu}
                    onSelectTab={handleSelectElectronicTabSafe}
                    onCloseTab={handleCloseElectronicTabSafe}
                  />
                );
              }
              return (
                <div
                  key={`grp-${item.group.id}`}
                  data-testid={`tab-group-block-${item.group.id}`}
                  className="flex shrink-0 items-stretch"
                >
                  <TabGroupHeader
                    group={item.group}
                    memberCount={item.entries.length}
                    hasActiveTab={item.hasActiveTab}
                    useTouchTargetSizing={useTouchTargetSizing}
                    onRegisterHeader={handleRegisterGroupHeader}
                    onToggleCollapsed={handleToggleGroupCollapsed}
                    onOpenManage={(groupId, anchor) =>
                      handleOpenGroupManage(groupId, anchor, true)
                    }
                  />
                  {!item.group.collapsed &&
                    item.entries.map((entry) => (
                      <ElectronicTabItem
                        key={entry.tab.id}
                        tab={entry.tab}
                        index={entry.tabIndex}
                        totalTabs={electronicTabs.length}
                        groupColorToken={item.group.colorToken}
                        useTouchTargetSizing={useTouchTargetSizing}
                        onRegisterTab={handleRegisterTabNode}
                        onRegisterTabButton={handleRegisterTabButton}
                        onTabPointerDown={handleTabPointerDown}
                        shouldSuppressClick={shouldSuppressClick}
                        onOpenContextMenu={handleOpenTabContextMenu}
                        onSelectTab={handleSelectElectronicTabSafe}
                        onCloseTab={handleCloseElectronicTabSafe}
                      />
                    ))}
                </div>
              );
            })
          ) : (
            <div
              data-testid="electronic-tab-empty-hint"
              className="flex items-center px-3 font-mono text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
            >
              <span className="truncate">{t('tabs.electronicEmptyHint')}</span>
            </div>
          )
        ) : (
          renderItems3D.map((item) => {
            if (item.kind === 'ungrouped-tab') {
              return (
                <WorkspaceTabItem
                  key={item.tab.id}
                  tab={item.tab}
                  index={item.tabIndex}
                  totalTabs={tabs.length}
                  showCloseButton={showCloseButton3D}
                  useTouchTargetSizing={useTouchTargetSizing}
                  onRegisterTab={handleRegisterTabNode}
                  onRegisterTabButton={handleRegisterTabButton}
                  onTabPointerDown={handleTabPointerDown}
                  shouldSuppressClick={shouldSuppressClick}
                  onOpenContextMenu={handleOpenTabContextMenu}
                  onSelectTab={onSelectTab}
                  onCloseTab={onCloseTab}
                />
              );
            }
            return (
              <div
                key={`grp-${item.group.id}`}
                data-testid={`tab-group-block-${item.group.id}`}
                className="flex shrink-0 items-stretch"
              >
                <TabGroupHeader
                  group={item.group}
                  memberCount={item.entries.length}
                  hasActiveTab={item.hasActiveTab}
                  useTouchTargetSizing={useTouchTargetSizing}
                  onRegisterHeader={handleRegisterGroupHeader}
                  onToggleCollapsed={handleToggleGroupCollapsed}
                  onOpenManage={(groupId, anchor) =>
                    handleOpenGroupManage(groupId, anchor, true)
                  }
                />
                {!item.group.collapsed &&
                  item.entries.map((entry) => (
                    <WorkspaceTabItem
                      key={entry.tab.id}
                      tab={entry.tab}
                      index={entry.tabIndex}
                      totalTabs={tabs.length}
                      groupColorToken={item.group.colorToken}
                      showCloseButton={showCloseButton3D}
                      useTouchTargetSizing={useTouchTargetSizing}
                      onRegisterTab={handleRegisterTabNode}
                      onRegisterTabButton={handleRegisterTabButton}
                      onTabPointerDown={handleTabPointerDown}
                      shouldSuppressClick={shouldSuppressClick}
                      onOpenContextMenu={handleOpenTabContextMenu}
                      onSelectTab={onSelectTab}
                      onCloseTab={onCloseTab}
                    />
                  ))}
              </div>
            );
          })
        )}
      </div>

      {/* Trailing tab bar actions */}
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
            {resolvedSupportsWebkitDir && Boolean(onLoadElectronicFolder) && (
              <input
                ref={electronicFolderInputRef}
                type="file"
                multiple
                data-testid="electronic-tab-folder-input"
                aria-label={t('tabs.electronicAddSelectFolder')}
                onChange={handleElectronicFolderChange}
                className="sr-only"
              />
            )}
            <Button
              ref={electronicAddButtonRef}
              variant="ghost"
              size="sm"
              iconOnly
              data-testid="electronic-tab-add-button"
              onClick={handleTriggerNewElectronicTab}
              aria-label={t('tabs.newElectronicTabAria')}
              aria-haspopup={canSelectElectronicFolder ? 'menu' : undefined}
              aria-expanded={
                canSelectElectronicFolder
                  ? openPopover?.kind === 'electronic-add-menu'
                  : undefined
              }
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
        )}
      </div>

      {/* Lightweight tab context menu popover (portaled to document.body at z-[60]) */}
      {openPopover?.kind === 'tab-menu' && canManageGroups && (
        <TabContextMenuPopover
          tabId={openPopover.tabId}
          currentGroupId={activePopoverTabGroupId}
          groups={activeGroups}
          anchor={openPopover.anchor}
          useTouchTargetSizing={useTouchTargetSizing}
          onDuplicateTab={!isElectronicMode ? onDuplicateTab : undefined}
          onAddToNewGroup={handleAddTabToNewGroup}
          onMoveToGroup={(tabId, groupId) => activeAddToGroupHandler?.(tabId, groupId)}
          onRemoveFromGroup={(tabId) => activeRemoveFromGroupHandler?.(tabId)}
          onClose={() => setOpenPopover(null)}
        />
      )}

      {/* Lightweight group management popover (rename, 6 semantic colors, ungroup) */}
      {openPopover?.kind === 'group-manage' && activeManagedGroup && (
        <TabGroupManagePopover
          group={activeManagedGroup}
          anchor={openPopover.anchor}
          useTouchTargetSizing={useTouchTargetSizing}
          autoFocusInput={openPopover.autoFocusInput}
          onRename={(groupId, nextTitle) => activeRenameGroupHandler?.(groupId, nextTitle)}
          onRecolor={(groupId, colorToken) =>
            activeRecolorGroupHandler?.(groupId, colorToken)
          }
          onUngroup={(groupId) => activeUngroupHandler?.(groupId)}
          onClose={() => setOpenPopover(null)}
        />
      )}

      {/* Lightweight electronic + split menu popover (Select files / Select folder) */}
      {openPopover?.kind === 'electronic-add-menu' && canSelectElectronicFolder && (
        <ElectronicAddSplitMenuPopover
          anchor={openPopover.anchor}
          triggerRef={electronicAddButtonRef}
          onSelectFiles={handleSelectElectronicFilesFromMenu}
          onSelectFolder={handleSelectElectronicFolderFromMenu}
          onClose={handleCloseElectronicAddMenu}
        />
      )}
    </nav>
  );
}
