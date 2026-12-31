import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, FilePlus2, FolderOpen, FolderPlus, LogOut, Ungroup } from 'lucide-react';
import {
  TAB_GROUP_COLOR_TOKENS,
  type TabGroup,
  type TabGroupColorToken,
} from '../hooks';
import { useI18n, type TranslationKey } from '../i18n';
import type { TabDragAnchorRect } from '../motion';

export function getTabGroupColorVar(token: TabGroupColorToken): string {
  const index = token.replace('group-', '');
  return `var(--tab-group-${index})`;
}

export function getTabGroupBgVar(token: TabGroupColorToken): string {
  const index = token.replace('group-', '');
  return `var(--tab-group-${index}-bg)`;
}

const COLOR_LABEL_KEYS: Record<TabGroupColorToken, TranslationKey> = {
  'group-1': 'tabs.groupColor1',
  'group-2': 'tabs.groupColor2',
  'group-3': 'tabs.groupColor3',
  'group-4': 'tabs.groupColor4',
  'group-5': 'tabs.groupColor5',
  'group-6': 'tabs.groupColor6',
};

export function computePopoverCoords(
  anchor: TabDragAnchorRect,
  popoverWidth: number,
  popoverHeight: number,
  viewportWidth = typeof window !== 'undefined' && Number.isFinite(window.innerWidth) && window.innerWidth > 0
    ? window.innerWidth
    : 1024,
  viewportHeight = typeof window !== 'undefined' && Number.isFinite(window.innerHeight) && window.innerHeight > 0
    ? window.innerHeight
    : 768,
): { readonly left: number; readonly top: number } {
  const margin = 8;
  const maxLeft = Math.max(margin, viewportWidth - popoverWidth - margin);
  const left = Math.max(margin, Math.min(anchor.left, maxLeft));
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

export interface TabContextMenuPopoverProps {
  readonly tabId: string;
  readonly currentGroupId: string | undefined;
  readonly groups: readonly TabGroup[];
  readonly anchor: TabDragAnchorRect;
  readonly useTouchTargetSizing: boolean;
  readonly onDuplicateTab?: (tabId: string) => void;
  readonly onAddToNewGroup: (tabId: string, anchor: TabDragAnchorRect) => void;
  readonly onMoveToGroup: (tabId: string, groupId: string) => void;
  readonly onRemoveFromGroup: (tabId: string) => void;
  readonly onClose: () => void;
}

export function TabContextMenuPopover({
  tabId,
  currentGroupId,
  groups,
  anchor,
  useTouchTargetSizing,
  onDuplicateTab,
  onAddToNewGroup,
  onMoveToGroup,
  onRemoveFromGroup,
  onClose,
}: TabContextMenuPopoverProps) {
  const { t } = useI18n();
  const menuRef = useRef<HTMLDivElement | null>(null);

  const otherGroups = groups.filter((group) => group.id !== currentGroupId);
  const estimatedHeight =
    52 +
    (onDuplicateTab ? 44 : 0) +
    (otherGroups.length > 0 ? 32 + otherGroups.length * 36 : 0) +
    (currentGroupId ? 44 : 0);
  const [coords, setCoords] = useState(() =>
    computePopoverCoords(anchor, 224, estimatedHeight),
  );

  useLayoutEffect(() => {
    const el = menuRef.current;
    const rect =
      el && typeof el.getBoundingClientRect === 'function'
        ? el.getBoundingClientRect()
        : null;
    const width = rect && rect.width > 0 ? rect.width : 224;
    const height = rect && rect.height > 0 ? rect.height : estimatedHeight;
    setCoords(computePopoverCoords(anchor, width, height));
  }, [anchor, estimatedHeight]);

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (menuRef.current && target && menuRef.current.contains(target)) {
        return;
      }
      onClose();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [onClose]);

  const rowHeightClass = useTouchTargetSizing ? 'min-h-9' : 'min-h-8';

  return renderInBodyPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={t('tabs.groupMenuAria')}
      data-testid="tab-group-context-menu"
      style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
      className="fixed z-[60] w-56 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] p-1 text-[length:var(--text-sm)] text-[var(--color-text)] shadow-lg"
    >
      <button
        type="button"
        role="menuitem"
        data-testid="tab-menu-add-new-group"
        onClick={() => onAddToNewGroup(tabId, anchor)}
        className={`flex w-full ${rowHeightClass} items-center gap-2 rounded-sm px-2.5 text-left font-medium text-[var(--color-text)] transition-[background-color,color] [transition-duration:var(--duration-ui)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]`}
      >
        <FolderPlus className="h-4 w-4 shrink-0 text-[var(--color-accent)]" aria-hidden="true" />
        <span className="truncate">{t('tabs.groupAddToNew')}</span>
      </button>

      {otherGroups.length > 0 && (
        <div className="mt-1 border-t border-[var(--color-border)] pt-1">
          <div className="px-2.5 py-1 text-[length:var(--text-sm)] font-medium text-[var(--color-text-muted)]">
            {t('tabs.groupMoveTo')}
          </div>
          {otherGroups.map((group) => (
            <button
              key={group.id}
              type="button"
              role="menuitem"
              data-testid={`tab-menu-move-group-${group.id}`}
              onClick={() => {
                onMoveToGroup(tabId, group.id);
                onClose();
              }}
              className={`flex w-full ${rowHeightClass} items-center gap-2 rounded-sm px-2.5 text-left text-[var(--color-text)] transition-[background-color] [transition-duration:var(--duration-ui)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]`}
            >
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: getTabGroupColorVar(group.colorToken) }}
                aria-hidden="true"
              />
              <span className="truncate">{group.title}</span>
            </button>
          ))}
        </div>
      )}

      {currentGroupId && (
        <div className="mt-1 border-t border-[var(--color-border)] pt-1">
          <button
            type="button"
            role="menuitem"
            data-testid="tab-menu-remove-from-group"
            onClick={() => {
              onRemoveFromGroup(tabId);
              onClose();
            }}
            className={`flex w-full ${rowHeightClass} items-center gap-2 rounded-sm px-2.5 text-left text-[var(--color-text)] transition-[background-color] [transition-duration:var(--duration-ui)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]`}
          >
            <LogOut className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" aria-hidden="true" />
            <span className="truncate">{t('tabs.groupRemoveFrom')}</span>
          </button>
        </div>
      )}

      {onDuplicateTab && (
        <div className="mt-1 border-t border-[var(--color-border)] pt-1">
          <button
            type="button"
            role="menuitem"
            data-testid="tab-menu-duplicate-tab"
            onClick={() => {
              onDuplicateTab(tabId);
              onClose();
            }}
            className={`flex w-full ${rowHeightClass} items-center gap-2 rounded-sm px-2.5 text-left text-[var(--color-text)] transition-[background-color] [transition-duration:var(--duration-ui)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]`}
          >
            <Copy className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" aria-hidden="true" />
            <span className="truncate">{t('tabs.duplicateTabMenu')}</span>
          </button>
        </div>
      )}
    </div>,
  );
}

export interface TabGroupManagePopoverProps {
  readonly group: TabGroup;
  readonly anchor: TabDragAnchorRect;
  readonly useTouchTargetSizing: boolean;
  readonly autoFocusInput?: boolean;
  readonly onRename: (groupId: string, nextTitle: string) => void;
  readonly onRecolor: (groupId: string, colorToken: TabGroupColorToken) => void;
  readonly onUngroup: (groupId: string) => void;
  readonly onClose: () => void;
}

export function TabGroupManagePopover({
  group,
  anchor,
  useTouchTargetSizing,
  autoFocusInput = true,
  onRename,
  onRecolor,
  onUngroup,
  onClose,
}: TabGroupManagePopoverProps) {
  const { t } = useI18n();
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [draftTitle, setDraftTitle] = useState(group.title);
  const [coords, setCoords] = useState(() => computePopoverCoords(anchor, 248, 196));

  useEffect(() => {
    setDraftTitle(group.title);
  }, [group.id, group.title]);

  useLayoutEffect(() => {
    const el = popoverRef.current;
    const rect =
      el && typeof el.getBoundingClientRect === 'function'
        ? el.getBoundingClientRect()
        : null;
    const width = rect && rect.width > 0 ? rect.width : 248;
    const height = rect && rect.height > 0 ? rect.height : 196;
    setCoords(computePopoverCoords(anchor, width, height));
  }, [anchor]);

  useEffect(() => {
    if (!autoFocusInput) return;
    const input = inputRef.current;
    if (!input) return;
    if (typeof input.focus === 'function') {
      input.focus();
    }
    if (typeof input.select === 'function') {
      input.select();
    }
  }, [autoFocusInput, group.id]);

  const commitTitle = () => {
    const trimmed = draftTitle.trim();
    if (trimmed && trimmed !== group.title) {
      onRename(group.id, trimmed);
    }
  };

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (popoverRef.current && target && popoverRef.current.contains(target)) {
        return;
      }
      const trimmed = inputRef.current?.value.trim() ?? '';
      if (trimmed && trimmed !== group.title) {
        onRename(group.id, trimmed);
      }
      onClose();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [group.id, group.title, onClose, onRename]);

  const handleInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      commitTitle();
      onClose();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  };

  const swatchSizeClass = useTouchTargetSizing ? 'h-9 w-9' : 'h-7 w-7';
  const actionHeightClass = useTouchTargetSizing ? 'min-h-9' : 'min-h-8';

  return renderInBodyPortal(
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={t('tabs.groupManageAria', { name: group.title })}
      data-testid="tab-group-manage-popover"
      style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
      className="fixed z-[60] w-62 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] p-3 text-[length:var(--text-sm)] text-[var(--color-text)] shadow-lg"
    >
      <div className="space-y-2.5">
        <label className="block space-y-1">
          <span className="block text-[length:var(--text-sm)] font-medium text-[var(--color-text-muted)]">
            {t('tabs.groupRenameLabel')}
          </span>
          <input
            ref={inputRef}
            type="text"
            value={draftTitle}
            maxLength={32}
            data-testid="tab-group-rename-input"
            placeholder={t('tabs.groupRenamePlaceholder')}
            onChange={(event) => {
              const value = event.target.value;
              setDraftTitle(value);
              const trimmed = value.trim();
              if (trimmed) {
                onRename(group.id, trimmed);
              }
            }}
            onBlur={commitTitle}
            onKeyDown={handleInputKeyDown}
            className={`w-full ${actionHeightClass} rounded-sm border border-[var(--color-border-strong)] bg-[var(--color-surface-subtle)] px-2.5 text-[length:var(--text-sm)] text-[var(--color-text)] focus-visible:border-[var(--color-accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]`}
          />
        </label>

        <div className="space-y-1.5">
          <span className="block text-[length:var(--text-sm)] font-medium text-[var(--color-text-muted)]">
            {t('tabs.groupColorLabel')}
          </span>
          <div className="flex items-center justify-between gap-1">
            {TAB_GROUP_COLOR_TOKENS.map((token) => {
              const selected = group.colorToken === token;
              return (
                <button
                  key={token}
                  type="button"
                  aria-pressed={selected}
                  aria-label={t(COLOR_LABEL_KEYS[token])}
                  data-testid={`tab-group-color-${token}`}
                  onClick={() => onRecolor(group.id, token)}
                  className={`inline-flex ${swatchSizeClass} items-center justify-center rounded-sm border transition-[border-color,transform] [transition-duration:var(--duration-ui)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                    selected
                      ? 'border-[var(--color-text)]'
                      : 'border-transparent hover:border-[var(--color-border-strong)]'
                  }`}
                >
                  <span
                    className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[var(--color-accent-text)]"
                    style={{ backgroundColor: getTabGroupColorVar(token) }}
                  >
                    {selected && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="border-t border-[var(--color-border)] pt-2">
          <button
            type="button"
            data-testid="tab-group-ungroup-btn"
            onClick={() => {
              onUngroup(group.id);
              onClose();
            }}
            className={`flex w-full ${actionHeightClass} items-center gap-2 rounded-sm px-2 text-left text-[var(--color-danger)] transition-[background-color] [transition-duration:var(--duration-ui)] hover:bg-[var(--color-danger-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]`}
          >
            <Ungroup className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('tabs.groupUngroup')}</span>
          </button>
        </div>
      </div>
    </div>,
  );
}

export interface ElectronicAddSplitMenuPopoverProps {
  readonly anchor: TabDragAnchorRect;
  readonly triggerRef?: RefObject<HTMLButtonElement | null>;
  readonly onSelectFiles: () => void;
  readonly onSelectFolder: () => void;
  readonly onClose: (restoreFocus?: boolean) => void;
}

export function ElectronicAddSplitMenuPopover({
  anchor,
  triggerRef,
  onSelectFiles,
  onSelectFolder,
  onClose,
}: ElectronicAddSplitMenuPopoverProps) {
  const { t } = useI18n();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState(() => computePopoverCoords(anchor, 192, 88));

  useLayoutEffect(() => {
    const el = menuRef.current;
    const rect =
      el && typeof el.getBoundingClientRect === 'function'
        ? el.getBoundingClientRect()
        : null;
    const width = rect && rect.width > 0 ? rect.width : 192;
    const height = rect && rect.height > 0 ? rect.height : 88;
    setCoords(computePopoverCoords(anchor, width, height));
  }, [anchor]);

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (menuRef.current && target && menuRef.current.contains(target)) {
        return;
      }
      if (triggerRef?.current && target && triggerRef.current.contains(target)) {
        return;
      }
      onClose(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose(true);
      }
    };
    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [onClose, triggerRef]);

  return renderInBodyPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={t('tabs.electronicAddMenuAria')}
      data-testid="electronic-add-split-menu"
      style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
      className="fixed z-[60] w-48 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] p-1 text-[length:var(--text-sm)] text-[var(--color-text)] shadow-lg"
    >
      <button
        type="button"
        role="menuitem"
        data-testid="electronic-add-select-files"
        data-touch-target="true"
        onClick={onSelectFiles}
        className="flex min-h-9 w-full items-center gap-2 rounded-sm px-2.5 text-left font-medium text-[var(--color-text)] transition-[background-color,color] [transition-duration:var(--duration-ui)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
      >
        <FilePlus2 className="h-4 w-4 shrink-0 text-[var(--color-accent)]" aria-hidden="true" />
        <span className="truncate">{t('tabs.electronicAddSelectFiles')}</span>
      </button>
      <button
        type="button"
        role="menuitem"
        data-testid="electronic-add-select-folder"
        data-touch-target="true"
        onClick={onSelectFolder}
        className="flex min-h-9 w-full items-center gap-2 rounded-sm px-2.5 text-left font-medium text-[var(--color-text)] transition-[background-color,color] [transition-duration:var(--duration-ui)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
      >
        <FolderOpen className="h-4 w-4 shrink-0 text-[var(--color-accent)]" aria-hidden="true" />
        <span className="truncate">{t('tabs.electronicAddSelectFolder')}</span>
      </button>
    </div>,
  );
}

