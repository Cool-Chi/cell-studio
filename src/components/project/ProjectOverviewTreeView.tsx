import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  Activity,
  Box,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Folder,
  Layers,
  Search,
  Square,
  Star,
  X,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import {
  filterOverviewTree,
  getInitialExpandedOverviewFolderIds,
  type OverviewMaterialCapabilities,
  type OverviewMaterialNode,
  type OverviewTreeNode,
  type ProjectOverviewTree,
} from '../../project';
import type { MainCanvasView } from '../AppHeader';
import { Button, Switch } from '../ui';

export interface VisibleOverviewRow {
  readonly node: OverviewTreeNode;
  readonly depth: number;
  readonly parentId: string | null;
  readonly hasChildren: boolean;
  readonly isExpanded: boolean;
}

/**
 * Pure helper flattening visible Overview hierarchy rows respecting expanded
 * folder IDs (or forced expansion during active keyword search).
 */
export function flattenVisibleOverviewRows(
  nodes: readonly OverviewTreeNode[],
  expandedFolderIds: ReadonlySet<string>,
  forceExpandAll: boolean,
): VisibleOverviewRow[] {
  const rows: VisibleOverviewRow[] = [];

  const walk = (
    list: readonly OverviewTreeNode[],
    depth: number,
    parentId: string | null,
  ) => {
    for (const node of list) {
      if (node.kind === 'folder') {
        const hasChildren = node.children.length > 0;
        const isExpanded =
          hasChildren && (forceExpandAll || expandedFolderIds.has(node.id));
        rows.push({
          node,
          depth,
          parentId,
          hasChildren,
          isExpanded,
        });
        if (isExpanded) {
          walk(node.children, depth + 1, node.id);
        }
      } else {
        rows.push({
          node,
          depth,
          parentId,
          hasChildren: false,
          isExpanded: false,
        });
      }
    }
  };

  walk(nodes, 0, null);
  return rows;
}

/**
 * Confirmed Decision Q1: resolve the primary click action for an Overview material
 * row based on the active main canvas view, falling back cleanly when unavailable.
 */
export function resolveOverviewMaterialRowAction(
  material: Pick<
    OverviewMaterialNode,
    'primaryStructureNodeId' | 'electronicGroupId'
  >,
  mainView: MainCanvasView,
): '3d' | 'electronic' | 'none' {
  if (mainView === 'electronic') {
    if (material.electronicGroupId !== null) return 'electronic';
    if (material.primaryStructureNodeId !== null) return '3d';
    return 'none';
  }
  if (material.primaryStructureNodeId !== null) return '3d';
  if (material.electronicGroupId !== null) return 'electronic';
  return 'none';
}

export type OverviewCapabilityToken = '3D' | 'B' | 'D' | 'P';

/**
 * Pure helper extracting compact plain-text monospace capability markers (`3D B D P`).
 */
export function formatOverviewCapabilityTokens(
  capabilities: OverviewMaterialCapabilities,
): OverviewCapabilityToken[] {
  const tokens: OverviewCapabilityToken[] = [];
  if (capabilities.has3D) tokens.push('3D');
  if (capabilities.hasBand) tokens.push('B');
  if (capabilities.hasDos) tokens.push('D');
  if (capabilities.hasProcar) tokens.push('P');
  return tokens;
}

export interface ProjectOverviewTreeViewProps {
  readonly projectId: string;
  readonly overviewTree: ProjectOverviewTree;
  readonly mainView: MainCanvasView;
  readonly activeNodeId: string | null;
  readonly activeFilePath: string | null;
  readonly activeElectronicGroupId: string | null;
  readonly expandedFolderIds?: ReadonlySet<string>;
  readonly onToggleFolderExpanded?: (folderId: string) => void;
  readonly onSetFolderExpanded?: (folderId: string, expanded: boolean) => void;
  readonly selectedNodeIds: ReadonlySet<string>;
  readonly projectReferenceNodeId: string | null;
  readonly isOverlayMode: boolean;
  readonly supportsHoverReveal: boolean;
  readonly useTouchTargetSizing: boolean;
  readonly onCloseOverlay: () => void;
  readonly onToggleNodeSelected: (nodeId: string) => void;
  readonly onClearNodeSelection: () => void;
  readonly onSetReferenceNodeId: (nodeId: string | null) => void;
  readonly onOpenStructureByNodeId: (
    nodeId: string,
    overrideFilePath?: string,
  ) => void;
  readonly onSelectElectronicGroupById: (groupId: string) => void;
  readonly onOpenBatchAnalysis?: () => void;
}

export const ProjectOverviewTreeView = memo(function ProjectOverviewTreeView({
  projectId,
  overviewTree,
  mainView,
  activeNodeId,
  activeFilePath,
  activeElectronicGroupId,
  expandedFolderIds: expandedFolderIdsProp,
  onToggleFolderExpanded: onToggleFolderExpandedProp,
  onSetFolderExpanded: onSetFolderExpandedProp,
  selectedNodeIds,
  projectReferenceNodeId,
  isOverlayMode,
  supportsHoverReveal,
  useTouchTargetSizing,
  onCloseOverlay,
  onToggleNodeSelected,
  onClearNodeSelection,
  onSetReferenceNodeId,
  onOpenStructureByNodeId,
  onSelectElectronicGroupById,
  onOpenBatchAnalysis,
}: ProjectOverviewTreeViewProps) {
  const { t } = useI18n();
  const [searchQuery, setSearchQuery] = useState('');
  const [showAuxiliary, setShowAuxiliary] = useState(false);
  const [focusedRowId, setFocusedRowId] = useState<string | null>(null);
  const [localExpandedFolderIds, setLocalExpandedFolderIds] = useState<ReadonlySet<string>>(
    () => new Set(getInitialExpandedOverviewFolderIds(overviewTree, 0)),
  );
  const isControlledExpansion = expandedFolderIdsProp !== undefined;
  const expandedFolderIds = isControlledExpansion
    ? expandedFolderIdsProp
    : localExpandedFolderIds;
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const prevProjectIdRef = useRef<string>(projectId);

  // Reset search, auxiliary toggle, and uncontrolled expansion when switching projects
  useEffect(() => {
    if (prevProjectIdRef.current !== projectId) {
      prevProjectIdRef.current = projectId;
      setSearchQuery('');
      setShowAuxiliary(false);
      setFocusedRowId(null);
      if (!isControlledExpansion) {
        setLocalExpandedFolderIds(
          new Set(getInitialExpandedOverviewFolderIds(overviewTree, 0)),
        );
      }
    }
  }, [projectId, overviewTree, isControlledExpansion]);

  const effectiveShowAuxiliary =
    showAuxiliary || overviewTree.primaryMaterialCount === 0;

  const filteredTree = useMemo(
    () =>
      filterOverviewTree(overviewTree, {
        query: searchQuery,
        showAuxiliary: effectiveShowAuxiliary,
        compactAfterFilter: true,
      }),
    [overviewTree, searchQuery, effectiveShowAuxiliary],
  );

  const forceExpandAll = searchQuery.trim().length > 0;

  const visibleRows = useMemo(
    () =>
      flattenVisibleOverviewRows(
        filteredTree.rootNodes,
        expandedFolderIds,
        forceExpandAll,
      ),
    [filteredTree.rootNodes, expandedFolderIds, forceExpandAll],
  );

  const toggleFolderExpanded = useCallback(
    (folderId: string) => {
      if (onToggleFolderExpandedProp) {
        onToggleFolderExpandedProp(folderId);
        return;
      }
      setLocalExpandedFolderIds((prev) => {
        const next = new Set(prev);
        if (next.has(folderId)) {
          next.delete(folderId);
        } else {
          next.add(folderId);
        }
        return next;
      });
    },
    [onToggleFolderExpandedProp],
  );

  const setFolderExpanded = useCallback(
    (folderId: string, expanded: boolean) => {
      if (onSetFolderExpandedProp) {
        onSetFolderExpandedProp(folderId, expanded);
        return;
      }
      setLocalExpandedFolderIds((prev) => {
        const has = prev.has(folderId);
        if (has === expanded) return prev;
        const next = new Set(prev);
        if (expanded) {
          next.add(folderId);
        } else {
          next.delete(folderId);
        }
        return next;
      });
    },
    [onSetFolderExpandedProp],
  );

  const focusRowById = useCallback((rowId: string) => {
    setFocusedRowId(rowId);
    rowRefs.current.get(rowId)?.focus();
  }, []);

  const handleOpenMaterial3D = useCallback(
    (
      material: OverviewMaterialNode,
      overrideFilePath?: string,
      options?: { readonly keepSidebarOpen?: boolean },
    ) => {
      if (!material.primaryStructureNodeId) return;
      onOpenStructureByNodeId(material.primaryStructureNodeId, overrideFilePath);
      if (isOverlayMode && !options?.keepSidebarOpen) {
        onCloseOverlay();
      }
    },
    [onOpenStructureByNodeId, isOverlayMode, onCloseOverlay],
  );

  const handleOpenMaterialElectronic = useCallback(
    (
      material: OverviewMaterialNode,
      options?: { readonly keepSidebarOpen?: boolean },
    ) => {
      if (!material.electronicGroupId) return;
      onSelectElectronicGroupById(material.electronicGroupId);
      if (isOverlayMode && !options?.keepSidebarOpen) {
        onCloseOverlay();
      }
    },
    [onSelectElectronicGroupById, isOverlayMode, onCloseOverlay],
  );

  const handleRowPrimaryClick = useCallback(
    (row: VisibleOverviewRow) => {
      setFocusedRowId(row.node.id);
      if (row.node.kind === 'folder') {
        toggleFolderExpanded(row.node.id);
        return;
      }
      const action = resolveOverviewMaterialRowAction(row.node, mainView);
      if (action === 'electronic') {
        handleOpenMaterialElectronic(row.node);
      } else if (action === '3d') {
        handleOpenMaterial3D(row.node);
      }
    },
    [
      toggleFolderExpanded,
      mainView,
      handleOpenMaterialElectronic,
      handleOpenMaterial3D,
    ],
  );

  const handleMaterialMiddleMouseDown = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      if (event.button === 1) {
        event.preventDefault();
      }
    },
    [],
  );

  const handleMaterialMiddleAuxClick = useCallback(
    (row: VisibleOverviewRow, event: ReactMouseEvent<HTMLDivElement>) => {
      if (event.button !== 1) return;
      event.preventDefault();
      if (row.node.kind !== 'material') return;
      setFocusedRowId(row.node.id);
      const action = resolveOverviewMaterialRowAction(row.node, mainView);
      if (action === 'electronic') {
        handleOpenMaterialElectronic(row.node, { keepSidebarOpen: true });
      } else if (action === '3d') {
        handleOpenMaterial3D(row.node, undefined, { keepSidebarOpen: true });
      }
    },
    [mainView, handleOpenMaterialElectronic, handleOpenMaterial3D],
  );

  const handleRowKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>, rowIndex: number) => {
      const row = visibleRows[rowIndex];
      if (!row) return;

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        const next = visibleRows[Math.min(visibleRows.length - 1, rowIndex + 1)];
        if (next) focusRowById(next.node.id);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        const prev = visibleRows[Math.max(0, rowIndex - 1)];
        if (prev) focusRowById(prev.node.id);
        return;
      }
      if (event.key === 'Home') {
        event.preventDefault();
        const first = visibleRows[0];
        if (first) focusRowById(first.node.id);
        return;
      }
      if (event.key === 'End') {
        event.preventDefault();
        const last = visibleRows[visibleRows.length - 1];
        if (last) focusRowById(last.node.id);
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        if (row.hasChildren && !row.isExpanded) {
          setFolderExpanded(row.node.id, true);
        } else if (row.hasChildren && row.isExpanded) {
          const firstChild = visibleRows[rowIndex + 1];
          if (firstChild && firstChild.parentId === row.node.id) {
            focusRowById(firstChild.node.id);
          }
        }
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        if (row.hasChildren && row.isExpanded && !forceExpandAll) {
          setFolderExpanded(row.node.id, false);
        } else if (row.parentId) {
          focusRowById(row.parentId);
        }
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        handleRowPrimaryClick(row);
      }
    },
    [
      visibleRows,
      focusRowById,
      forceExpandAll,
      setFolderExpanded,
      handleRowPrimaryClick,
    ],
  );

  const treeRowHeightClass = useTouchTargetSizing ? 'min-h-10' : 'min-h-9';
  const controlBtnClass = useTouchTargetSizing ? 'h-9 w-9' : 'h-6 w-6';
  const chevronBtnClass = useTouchTargetSizing ? 'h-9 w-9' : 'h-6 w-5';
  const searchInputSizeClass = useTouchTargetSizing ? 'h-9 pr-9' : 'h-8 pr-7';
  const clearSearchBtnClass = useTouchTargetSizing
    ? 'right-0 h-9 w-9'
    : 'right-1.5 h-6 w-6';
  const structureCandidateBtnClass = useTouchTargetSizing
    ? 'min-h-9 px-2.5 py-1'
    : 'px-2 py-0.5';
  const inactiveActionVisibilityClass = supportsHoverReveal
    ? 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
    : 'opacity-75 active:opacity-100';

  const getCapabilityTitle = (token: OverviewCapabilityToken): string => {
    if (token === '3D') return t('projectTree.cap3dTitle');
    if (token === 'B') return t('projectTree.roleBandTitle');
    if (token === 'D') return t('projectTree.roleDosTitle');
    return t('projectTree.capProcarTitle');
  };

  return (
    <>
      {/* Overview Search Bar */}
      <div className="shrink-0 border-b border-[var(--color-border)] px-3 py-2">
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--color-text-muted)]"
            aria-hidden="true"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('projectTree.overviewSearchPlaceholder')}
            aria-label={t('projectTree.overviewSearchAria')}
            className={`${searchInputSizeClass} w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] pl-8 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]`}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label={t('projectTree.clearSearchAria')}
              className={`absolute ${clearSearchBtnClass} inline-flex items-center justify-center rounded text-[var(--color-text-muted)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]`}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Overview Hierarchy Tree */}
      <div
        role="tree"
        data-testid="project-overview-tree"
        aria-label={t('projectTree.viewOverview')}
        className="min-h-0 flex-1 touch-pan-y overflow-y-auto py-1"
      >
        {visibleRows.length === 0 ? (
          <p className="px-3 py-6 text-center text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text-muted)]">
            {searchQuery.trim().length > 0
              ? t('projectTree.overviewNoMatches')
              : t('projectTree.noMatches')}
          </p>
        ) : (
          visibleRows.map((row, rowIndex) => {
            const { node, depth, hasChildren, isExpanded } = row;
            const isFocused =
              focusedRowId === node.id ||
              (focusedRowId === null && rowIndex === 0);

            if (node.kind === 'folder') {
              return (
                <div
                  key={node.id}
                  ref={(el) => {
                    if (el) {
                      rowRefs.current.set(node.id, el);
                    } else {
                      rowRefs.current.delete(node.id);
                    }
                  }}
                  role="treeitem"
                  tabIndex={isFocused ? 0 : -1}
                  aria-expanded={hasChildren ? isExpanded : undefined}
                  onFocus={() => setFocusedRowId(node.id)}
                  onKeyDown={(e) => handleRowKeyDown(e, rowIndex)}
                  onClick={() => handleRowPrimaryClick(row)}
                  style={{ paddingLeft: `${8 + depth * 14}px` }}
                  className={`group flex ${treeRowHeightClass} cursor-pointer select-none items-center gap-1 pr-2.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)]`}
                >
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleFolderExpanded(node.id);
                    }}
                    aria-label={
                      isExpanded
                        ? t('projectTree.collapseFolderAria', { name: node.name })
                        : t('projectTree.expandFolderAria', { name: node.name })
                    }
                    className={`inline-flex ${chevronBtnClass} shrink-0 items-center justify-center rounded text-[var(--color-text-muted)] hover:text-[var(--color-text)]`}
                  >
                    {isExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                  <Folder
                    className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-muted)]"
                    aria-hidden="true"
                  />
                  <span
                    title={node.relativePath || node.name}
                    className="min-w-0 flex-1 truncate font-medium"
                  >
                    {node.name}
                  </span>
                  <span className="shrink-0 font-mono text-[length:var(--text-sm)] text-[var(--color-text-muted)] tabular-nums">
                    {node.materialCount}
                  </span>
                </div>
              );
            }

            const structureNodeId = node.primaryStructureNodeId;
            const isStructureActive =
              structureNodeId !== null &&
              (activeNodeId === structureNodeId ||
                (activeNodeId !== null && node.memberNodeIds.includes(activeNodeId)));
            const isElectronicActive =
              node.electronicGroupId !== null &&
              activeElectronicGroupId === node.electronicGroupId;
            const isRowHighlighted =
              mainView === 'electronic' ? isElectronicActive : isStructureActive;
            const isSelected =
              structureNodeId !== null && selectedNodeIds.has(structureNodeId);
            const isReference =
              structureNodeId !== null && projectReferenceNodeId === structureNodeId;
            const capabilityTokens = formatOverviewCapabilityTokens(node.capabilities);
            const showStructureSwitcher =
              mainView === '3d' &&
              isStructureActive &&
              structureNodeId !== null &&
              (node.structureCandidates.length > 1 || node.emptyContcarFallback);

            return (
              <div key={node.id} className="select-none">
                <div
                  ref={(el) => {
                    if (el) {
                      rowRefs.current.set(node.id, el);
                    } else {
                      rowRefs.current.delete(node.id);
                    }
                  }}
                  role="treeitem"
                  tabIndex={isFocused ? 0 : -1}
                  aria-selected={isRowHighlighted}
                  onFocus={() => setFocusedRowId(node.id)}
                  onKeyDown={(e) => handleRowKeyDown(e, rowIndex)}
                  onMouseDown={handleMaterialMiddleMouseDown}
                  onAuxClick={(e) => handleMaterialMiddleAuxClick(row, e)}
                  onClick={() => handleRowPrimaryClick(row)}
                  style={{ paddingLeft: `${8 + depth * 14}px` }}
                  className={`group flex ${treeRowHeightClass} cursor-pointer items-center gap-1 pr-2 text-[length:var(--text-sm)] leading-[1.4] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)] ${
                    isRowHighlighted
                      ? 'bg-[var(--color-accent-subtle)] text-[var(--color-text)]'
                      : 'text-[var(--color-text)] hover:bg-[var(--color-surface-hover)]'
                  }`}
                >
                  {/* Always-visible batch checkbox for structure-capable material rows (Confirmed Q2) */}
                  {structureNodeId !== null ? (
                    <button
                      type="button"
                      tabIndex={-1}
                      onMouseDown={(e) => {
                        if (e.button === 1) {
                          e.preventDefault();
                          e.stopPropagation();
                        }
                      }}
                      onAuxClick={(e) => {
                        if (e.button === 1) {
                          e.preventDefault();
                          e.stopPropagation();
                        }
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleNodeSelected(structureNodeId);
                      }}
                      aria-label={t('projectTree.selectNodeAria', {
                        name: node.name,
                      })}
                      aria-pressed={isSelected}
                      className={`inline-flex ${controlBtnClass} shrink-0 items-center justify-center rounded transition-[color,opacity] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                        isSelected
                          ? 'text-[var(--color-accent)] opacity-100'
                          : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                      }`}
                    >
                      {isSelected ? (
                        <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Square className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                  ) : (
                    <span
                      className={`inline-block ${controlBtnClass} shrink-0`}
                      aria-hidden="true"
                    />
                  )}

                  {/* Leaf material display name with full path in title */}
                  <span
                    title={node.relativePath || node.displayName}
                    className={`min-w-0 flex-1 truncate ${
                      isRowHighlighted ? 'font-semibold' : 'font-medium'
                    } ${
                      node.isAuxiliary
                        ? 'text-[var(--color-text-muted)]'
                        : 'text-[var(--color-text)]'
                    }`}
                  >
                    {node.name}
                  </span>

                  {/* Plain-text monospace capability markers (3D B D P, zero decorative pills) */}
                  {capabilityTokens.length > 0 && (
                    <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[length:var(--text-sm)] text-[var(--color-text-muted)]">
                      {capabilityTokens.map((token) => (
                        <span key={token} title={getCapabilityTitle(token)}>
                          {token}
                        </span>
                      ))}
                    </span>
                  )}

                  {/* Direct action buttons: Pin Reference (Star), Open 3D (Box), Open Band & DOS (Activity) */}
                  <div className="flex shrink-0 items-center gap-0.5">
                    {structureNodeId !== null && (
                      <button
                        type="button"
                        tabIndex={-1}
                        onMouseDown={(e) => {
                          if (e.button === 1) {
                            e.preventDefault();
                            e.stopPropagation();
                          }
                        }}
                        onAuxClick={(e) => {
                          if (e.button === 1) {
                            e.preventDefault();
                            e.stopPropagation();
                          }
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSetReferenceNodeId(isReference ? null : structureNodeId);
                        }}
                        aria-label={
                          isReference
                            ? t('projectTree.clearReferenceAria', {
                                name: node.name,
                              })
                            : t('projectTree.setReferenceAria', {
                                name: node.name,
                              })
                        }
                        title={
                          isReference
                            ? t('projectTree.clearReferenceTitle')
                            : t('projectTree.setReferenceTitle')
                        }
                        className={`inline-flex ${controlBtnClass} items-center justify-center rounded transition-[opacity,color,background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                          isReference
                            ? 'text-[var(--color-warning)] opacity-100'
                            : `text-[var(--color-text-muted)] ${inactiveActionVisibilityClass}`
                        }`}
                      >
                        <Star
                          className={`h-3.5 w-3.5 ${isReference ? 'fill-current' : ''}`}
                          aria-hidden="true"
                        />
                      </button>
                    )}

                    {structureNodeId !== null && (
                      <button
                        type="button"
                        tabIndex={-1}
                        onMouseDown={(e) => {
                          if (e.button === 1) {
                            e.preventDefault();
                            e.stopPropagation();
                          }
                        }}
                        onAuxClick={(e) => {
                          if (e.button === 1) {
                            e.preventDefault();
                            e.stopPropagation();
                            handleOpenMaterial3D(node, undefined, {
                              keepSidebarOpen: true,
                            });
                          }
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenMaterial3D(node);
                        }}
                        aria-label={t('projectTree.open3dAria', {
                          name: node.name,
                        })}
                        title={t('projectTree.open3dTitle')}
                        className={`inline-flex ${controlBtnClass} items-center justify-center rounded transition-[opacity,color,background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-accent)] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                          mainView === '3d' && isStructureActive
                            ? 'text-[var(--color-accent)] opacity-100'
                            : `text-[var(--color-text-muted)] ${inactiveActionVisibilityClass}`
                        }`}
                      >
                        <Box className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}

                    {node.electronicGroupId !== null && (
                      <button
                        type="button"
                        tabIndex={-1}
                        onMouseDown={(e) => {
                          if (e.button === 1) {
                            e.preventDefault();
                            e.stopPropagation();
                          }
                        }}
                        onAuxClick={(e) => {
                          if (e.button === 1) {
                            e.preventDefault();
                            e.stopPropagation();
                            handleOpenMaterialElectronic(node, {
                              keepSidebarOpen: true,
                            });
                          }
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenMaterialElectronic(node);
                        }}
                        aria-label={t('projectTree.plotElectronicAria', {
                          name: node.name,
                        })}
                        title={t('projectTree.plotElectronicTitle')}
                        className={`inline-flex ${controlBtnClass} items-center justify-center rounded transition-[opacity,color,background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-accent)] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                          isElectronicActive
                            ? 'text-[var(--color-accent)] opacity-100'
                            : `text-[var(--color-text-muted)] ${inactiveActionVisibilityClass}`
                        }`}
                      >
                        <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Inline CONTCAR <-> POSCAR candidate switcher for the active material */}
                {showStructureSwitcher && structureNodeId !== null && (
                  <div
                    style={{ paddingLeft: `${30 + depth * 14}px` }}
                    className="space-y-1 border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] py-1.5 pr-2.5"
                  >
                    {node.structureCandidates.length > 1 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {node.structureCandidates.map((file) => {
                          const isLoadedFile = activeFilePath === file.relativePath;
                          return (
                            <button
                              key={file.relativePath}
                              type="button"
                              onMouseDown={(e) => {
                                if (e.button === 1) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                }
                              }}
                              onAuxClick={(e) => {
                                if (e.button === 1) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  handleOpenMaterial3D(node, file.relativePath, {
                                    keepSidebarOpen: true,
                                  });
                                }
                              }}
                              onClick={() =>
                                handleOpenMaterial3D(node, file.relativePath)
                              }
                              aria-label={t('projectTree.switchStructureAria', {
                                file: file.name,
                                node: node.name,
                              })}
                              className={`rounded border ${structureCandidateBtnClass} font-mono text-[length:var(--text-sm)] leading-[1.35] transition-[background-color,border-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                                isLoadedFile
                                  ? 'border-[var(--color-accent)] bg-[var(--color-accent-subtle)] font-semibold text-[var(--color-accent)]'
                                  : 'border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-muted)] hover:border-[var(--color-border-strong)] hover:text-[var(--color-text)]'
                              }`}
                            >
                              {file.name}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {node.emptyContcarFallback && (
                      <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-warning)]">
                        {t('projectTree.emptyContcarFallback')}
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Auxiliary (conv / test) visibility toggle */}
      {overviewTree.auxiliaryMaterialCount > 0 &&
        overviewTree.primaryMaterialCount > 0 && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 py-2">
            <span className="min-w-0 truncate text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
              {t('projectTree.overviewShowAuxiliaryCount', {
                count: overviewTree.auxiliaryMaterialCount,
              })}
            </span>
            <Switch
              checked={showAuxiliary}
              onChange={setShowAuxiliary}
              ariaLabel={t('projectTree.overviewShowAuxiliary')}
            />
          </div>
        )}

      {/* Sticky bottom Batch Analysis (N) bar shown automatically when N >= 1 (Confirmed Q2) */}
      {selectedNodeIds.size > 0 && (
        <div
          data-testid="overview-batch-bar"
          className="shrink-0 space-y-2 border-t border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 py-2.5"
        >
          <div className="flex items-center justify-between gap-2 text-[length:var(--text-sm)] leading-[1.4]">
            <span className="font-medium text-[var(--color-text)] tabular-nums">
              {t('projectTree.batchSelectedCount', {
                count: selectedNodeIds.size,
              })}
            </span>
            <button
              type="button"
              onClick={onClearNodeSelection}
              className="text-[length:var(--text-sm)] font-medium text-[var(--color-text-muted)] transition-[color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
            >
              {t('projectTree.clearSelection')}
            </button>
          </div>
          {!projectReferenceNodeId && (
            <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
              {t('projectTree.batchRefHint')}
            </p>
          )}
          <Button
            variant="primary"
            size="sm"
            disabled={!onOpenBatchAnalysis}
            title={t('projectTree.batchAnalysisHint')}
            onClick={() => {
              if (!onOpenBatchAnalysis) return;
              if (isOverlayMode) {
                onCloseOverlay();
              }
              onOpenBatchAnalysis();
            }}
            className="w-full justify-center"
          >
            <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              {t('projectTree.batchAnalysisButton', {
                count: selectedNodeIds.size,
              })}
            </span>
          </Button>
        </div>
      )}
    </>
  );
});
