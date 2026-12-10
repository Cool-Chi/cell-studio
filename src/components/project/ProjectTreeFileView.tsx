import {
  memo,
  useCallback,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import {
  Activity,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Flag,
  Folder,
  ListChecks,
  Search,
  Square,
  X,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import {
  nodeHasElectronicData,
  type ProjectFilterMode,
  type ProjectIndex,
  type ProjectTreeNode,
} from '../../project';
import type { MainCanvasView } from '../AppHeader';
import { Button, SegmentedControl, type SegmentedControlOption } from '../ui';

interface VisibleTreeRow {
  readonly node: ProjectTreeNode;
  readonly depth: number;
  readonly parentId: string | null;
  readonly hasChildren: boolean;
  readonly isExpanded: boolean;
}

function flattenVisibleTree(
  nodes: readonly ProjectTreeNode[],
  expandedIds: ReadonlySet<string>,
  forceExpandAll: boolean,
): VisibleTreeRow[] {
  const rows: VisibleTreeRow[] = [];

  const walk = (
    list: readonly ProjectTreeNode[],
    depth: number,
    parentId: string | null,
  ) => {
    for (const node of list) {
      const hasChildren = node.children.length > 0;
      const isExpanded = hasChildren && (forceExpandAll || expandedIds.has(node.id));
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
    }
  };

  walk(nodes, 0, null);
  return rows;
}

export interface ProjectTreeFileViewProps {
  readonly projectIndex: ProjectIndex;
  readonly filteredRootNodes: readonly ProjectTreeNode[];
  readonly searchQuery: string;
  readonly filterMode: ProjectFilterMode;
  readonly expandedNodeIds: ReadonlySet<string>;
  readonly activeNodeId: string | null;
  readonly activeFilePath: string | null;
  readonly selectedNodeIds: ReadonlySet<string>;
  readonly projectReferenceNodeId: string | null;
  readonly batchMode: boolean;
  readonly onToggleBatchMode: () => void;
  readonly isOverlayMode: boolean;
  readonly mainView: MainCanvasView;
  readonly activeElectronicGroupId: string | null;
  readonly activeElectronicNodeIds?: ReadonlySet<string>;
  readonly supportsHoverReveal: boolean;
  readonly useTouchTargetSizing: boolean;
  readonly onCloseOverlay: () => void;
  readonly onChangeSearchQuery: (query: string) => void;
  readonly onChangeFilterMode: (mode: ProjectFilterMode) => void;
  readonly onToggleNodeExpanded: (nodeId: string) => void;
  readonly onSetNodeExpanded: (nodeId: string, expanded: boolean) => void;
  readonly onToggleNodeSelected: (nodeId: string) => void;
  readonly onSelectNodesByFolderName: (folderName: string) => void;
  readonly onClearNodeSelection: () => void;
  readonly onSetReferenceNodeId: (nodeId: string | null) => void;
  readonly onOpenNodePinned: (node: ProjectTreeNode) => void;
  readonly onOpenNodeStructureFile: (node: ProjectTreeNode, filePath: string) => void;
  readonly onPlotElectronicNode?: (node: ProjectTreeNode) => void;
  readonly onOpenBatchAnalysis?: () => void;
}

export const ProjectTreeFileView = memo(function ProjectTreeFileView({
  projectIndex,
  filteredRootNodes,
  searchQuery,
  filterMode,
  expandedNodeIds,
  activeNodeId,
  activeFilePath,
  selectedNodeIds,
  projectReferenceNodeId,
  batchMode,
  onToggleBatchMode,
  isOverlayMode,
  mainView,
  activeElectronicGroupId,
  activeElectronicNodeIds,
  supportsHoverReveal,
  useTouchTargetSizing,
  onCloseOverlay,
  onChangeSearchQuery,
  onChangeFilterMode,
  onToggleNodeExpanded,
  onSetNodeExpanded,
  onToggleNodeSelected,
  onSelectNodesByFolderName,
  onClearNodeSelection,
  onSetReferenceNodeId,
  onOpenNodePinned,
  onOpenNodeStructureFile,
  onPlotElectronicNode,
  onOpenBatchAnalysis,
}: ProjectTreeFileViewProps) {
  const { t } = useI18n();
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const forceExpandAll = searchQuery.trim().length > 0 || filterMode !== 'all';
  const visibleRows = useMemo(
    () => flattenVisibleTree(filteredRootNodes, expandedNodeIds, forceExpandAll),
    [filteredRootNodes, expandedNodeIds, forceExpandAll],
  );

  const filterOptions = useMemo<readonly SegmentedControlOption<ProjectFilterMode>[]>(
    () => [
      { value: 'all', label: t('projectTree.filterAll') },
      { value: 'has-structure', label: t('projectTree.filterStructure') },
      { value: 'has-contcar', label: t('projectTree.filterContcar') },
    ],
    [t],
  );

  const focusRowById = useCallback((nodeId: string) => {
    setFocusedNodeId(nodeId);
    rowRefs.current.get(nodeId)?.focus();
  }, []);

  const handleNodePrimaryClick = useCallback(
    (row: VisibleTreeRow) => {
      setFocusedNodeId(row.node.id);
      if (!row.node.isCalculation) {
        onToggleNodeExpanded(row.node.id);
        return;
      }
      if (batchMode) {
        onToggleNodeSelected(row.node.id);
        return;
      }
      const hasElectronic =
        row.node.calculation !== null &&
        (row.node.calculation.roleFlags.hasBand || row.node.calculation.roleFlags.hasDos);
      if (mainView === 'electronic' && hasElectronic && onPlotElectronicNode) {
        onPlotElectronicNode(row.node);
        if (isOverlayMode) {
          onCloseOverlay();
        }
        return;
      }
      onOpenNodePinned(row.node);
      if (isOverlayMode) {
        onCloseOverlay();
      }
    },
    [
      batchMode,
      isOverlayMode,
      mainView,
      onCloseOverlay,
      onOpenNodePinned,
      onPlotElectronicNode,
      onToggleNodeExpanded,
      onToggleNodeSelected,
    ],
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
          onSetNodeExpanded(row.node.id, true);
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
          onSetNodeExpanded(row.node.id, false);
        } else if (row.parentId) {
          focusRowById(row.parentId);
        }
        return;
      }

      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        handleNodePrimaryClick(row);
      }
    },
    [
      visibleRows,
      focusRowById,
      forceExpandAll,
      onSetNodeExpanded,
      handleNodePrimaryClick,
    ],
  );

  const treeRowHeightClass = useTouchTargetSizing ? 'min-h-10' : 'min-h-9';
  const chevronBtnClass = useTouchTargetSizing ? 'h-9 w-9' : 'h-6 w-5';
  const rowActionBtnSizeClass = useTouchTargetSizing ? 'h-9 w-9' : 'h-6 w-6';
  const inactiveActionVisibilityClass = supportsHoverReveal
    ? 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
    : 'opacity-75 active:opacity-100';

  return (
    <>
      {/* Search, Filter & Batch Mode Toolbar */}
      <div className="shrink-0 space-y-2 border-b border-[var(--color-border)] px-3 py-2.5">
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--color-text-muted)]"
            aria-hidden="true"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onChangeSearchQuery(e.target.value)}
            placeholder={t('projectTree.searchPlaceholder')}
            aria-label={t('projectTree.searchAria')}
            className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] pl-8 pr-7 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onChangeSearchQuery('')}
              aria-label={t('projectTree.clearSearchAria')}
              className="absolute right-1.5 inline-flex h-6 w-6 items-center justify-center rounded text-[var(--color-text-muted)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        <SegmentedControl
          options={filterOptions}
          value={filterMode}
          onChange={onChangeFilterMode}
          ariaLabel={t('projectTree.filterAria')}
          size="sm"
          fullWidth
        />

        <div className="flex items-center justify-between gap-2">
          <Button
            variant={batchMode ? 'secondary' : 'ghost'}
            size="sm"
            onClick={onToggleBatchMode}
            className="h-7! px-2! text-[length:var(--text-sm)]!"
          >
            <ListChecks className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              {batchMode
                ? t('projectTree.batchSelectExit')
                : t('projectTree.batchSelectToggle')}
            </span>
          </Button>

          {batchMode && selectedNodeIds.size > 0 && (
            <button
              type="button"
              onClick={onClearNodeSelection}
              className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)] transition-[color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
            >
              {t('projectTree.clearSelection')}
            </button>
          )}
        </div>

        {/* Dynamic common subfolder quick-select strip in batch mode */}
        {batchMode && projectIndex.commonSubfolderNames.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {projectIndex.commonSubfolderNames.slice(0, 6).map((item) => (
              <button
                key={item.name}
                type="button"
                onClick={() => onSelectNodesByFolderName(item.name)}
                className="rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] tabular-nums transition-[background-color,border-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
              >
                {t('projectTree.quickSelectFolder', {
                  name: item.name,
                  count: item.count,
                })}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Recursive Directory Tree List */}
      <div
        role="tree"
        aria-label={t('projectTree.panelAria')}
        className="min-h-0 flex-1 touch-pan-y overflow-y-auto py-1"
      >
        {visibleRows.length === 0 ? (
          <p className="px-3 py-6 text-center text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text-muted)]">
            {t('projectTree.noMatches')}
          </p>
        ) : (
          visibleRows.map((row, rowIndex) => {
            const { node, depth, hasChildren, isExpanded } = row;
            const isActive = node.id === activeNodeId;
            const isReference = node.id === projectReferenceNodeId;
            const isSelected = selectedNodeIds.has(node.id);
            const isFocused =
              focusedNodeId === node.id || (focusedNodeId === null && rowIndex === 0);
            const bundle = node.calculation;
            const rowHasElectronic = nodeHasElectronicData(node);
            const isElectronicTarget =
              mainView === 'electronic' &&
              (node.id === activeElectronicGroupId ||
                Boolean(activeElectronicNodeIds?.has(node.id)));
            const isRowHighlighted = mainView === 'electronic' ? isElectronicTarget : isActive;
            const showStructureSwitcher =
              mainView === '3d' &&
              isActive &&
              bundle !== null &&
              (bundle.structureFiles.length > 1 || bundle.emptyContcarFallback);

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
                  aria-expanded={hasChildren ? isExpanded : undefined}
                  aria-selected={batchMode ? isSelected : isRowHighlighted}
                  onFocus={() => setFocusedNodeId(node.id)}
                  onKeyDown={(e) => handleRowKeyDown(e, rowIndex)}
                  onClick={() => handleNodePrimaryClick(row)}
                  style={{ paddingLeft: `${8 + depth * 14}px` }}
                  className={`group flex ${treeRowHeightClass} cursor-pointer items-center gap-1 pr-2 text-[length:var(--text-sm)] leading-[1.4] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)] ${
                    isRowHighlighted
                      ? 'bg-[var(--color-accent-subtle)] text-[var(--color-text)]'
                      : 'text-[var(--color-text)] hover:bg-[var(--color-surface-hover)]'
                  }`}
                >
                  {/* Expand / collapse chevron */}
                  {hasChildren ? (
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleNodeExpanded(node.id);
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
                  ) : (
                    <span
                      className={`inline-block ${chevronBtnClass} shrink-0`}
                      aria-hidden="true"
                    />
                  )}

                  {/* Batch selection checkbox for calculation nodes */}
                  {batchMode && node.isCalculation ? (
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleNodeSelected(node.id);
                      }}
                      aria-label={t('projectTree.selectNodeAria', { name: node.name })}
                      className={`inline-flex ${chevronBtnClass} shrink-0 items-center justify-center text-[var(--color-accent)]`}
                    >
                      {isSelected ? (
                        <CheckSquare className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Square
                          className="h-4 w-4 text-[var(--color-text-muted)]"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  ) : !node.isCalculation ? (
                    <Folder
                      className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-muted)]"
                      aria-hidden="true"
                    />
                  ) : null}

                  {/* Folder / Calculation Name */}
                  <span
                    title={node.relativePath}
                    className={`min-w-0 flex-1 truncate ${
                      isActive
                        ? 'font-semibold text-[var(--color-text)]'
                        : node.isCalculation
                          ? 'font-medium text-[var(--color-text)]'
                          : 'text-[var(--color-text-muted)]'
                    }`}
                  >
                    {node.name}
                  </span>

                  {/* Group folder descendant calculation count + Plot Band/DOS shortcut */}
                  {!node.isCalculation && (
                    <div className="flex shrink-0 items-center gap-1">
                      <span className="shrink-0 text-[length:var(--text-sm)] text-[var(--color-text-muted)] tabular-nums">
                        {node.descendantCalculationCount}
                      </span>
                      {rowHasElectronic && onPlotElectronicNode && (
                        <button
                          type="button"
                          tabIndex={-1}
                          onClick={(e) => {
                            e.stopPropagation();
                            onPlotElectronicNode(node);
                            if (isOverlayMode) {
                              onCloseOverlay();
                            }
                          }}
                          aria-label={t('projectTree.plotElectronicAria', {
                            name: node.name,
                          })}
                          title={t('projectTree.plotElectronicTitle')}
                          className={`inline-flex ${rowActionBtnSizeClass} items-center justify-center rounded transition-[opacity,color,background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-accent)] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                            isElectronicTarget
                              ? 'text-[var(--color-accent)] opacity-100'
                              : `text-[var(--color-text-muted)] ${inactiveActionVisibilityClass}`
                          }`}
                        >
                          <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  )}

                  {/* Calculation node right metadata: Ref marker, minimal plain-text role flags & quick actions */}
                  {node.isCalculation && bundle && (
                    <div className="flex shrink-0 items-center gap-1">
                      {isReference && (
                        <span
                          title={t('projectTree.clearReferenceTitle')}
                          className="inline-flex items-center gap-0.5 font-semibold text-[var(--color-accent)]"
                        >
                          <Flag className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>{t('projectTree.referenceTag')}</span>
                        </span>
                      )}

                      {/* Minimal plain-text role markers (zero rounded pills) */}
                      <span className="inline-flex items-center gap-1 font-mono text-[length:var(--text-sm)] text-[var(--color-text-muted)]">
                        {bundle.roleFlags.hasContcar && (
                          <span title={t('projectTree.roleContcarTitle')}>C</span>
                        )}
                        {bundle.roleFlags.hasPoscar && (
                          <span title={t('projectTree.rolePoscarTitle')}>P</span>
                        )}
                        {!bundle.roleFlags.hasContcar &&
                          !bundle.roleFlags.hasPoscar &&
                          bundle.roleFlags.hasOtherStructure && (
                            <span title={t('projectTree.roleStructureTitle')}>S</span>
                          )}
                        {bundle.roleFlags.hasDos && (
                          <span title={t('projectTree.roleDosTitle')}>D</span>
                        )}
                        {bundle.roleFlags.hasBand && (
                          <span title={t('projectTree.roleBandTitle')}>B</span>
                        )}
                        {bundle.roleFlags.hasEnergy && (
                          <span title={t('projectTree.roleEnergyTitle')}>E</span>
                        )}
                      </span>

                      {/* Plot Band / DOS quick action */}
                      {(bundle.roleFlags.hasBand || bundle.roleFlags.hasDos) &&
                        onPlotElectronicNode && (
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={(e) => {
                              e.stopPropagation();
                              onPlotElectronicNode(node);
                              if (isOverlayMode) {
                                onCloseOverlay();
                              }
                            }}
                            aria-label={t('projectTree.plotElectronicAria', {
                              name: node.name,
                            })}
                            title={t('projectTree.plotElectronicTitle')}
                            className={`inline-flex ${rowActionBtnSizeClass} items-center justify-center rounded transition-[opacity,color,background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-accent)] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                              isElectronicTarget
                                ? 'text-[var(--color-accent)] opacity-100'
                                : `text-[var(--color-text-muted)] ${inactiveActionVisibilityClass}`
                            }`}
                          >
                            <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}

                      {/* Pin reference button */}
                      <button
                        type="button"
                        tabIndex={-1}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSetReferenceNodeId(isReference ? null : node.id);
                        }}
                        aria-label={
                          isReference
                            ? t('projectTree.clearReferenceAria', { name: node.name })
                            : t('projectTree.setReferenceAria', { name: node.name })
                        }
                        title={
                          isReference
                            ? t('projectTree.clearReferenceTitle')
                            : t('projectTree.setReferenceTitle')
                        }
                        className={`inline-flex ${rowActionBtnSizeClass} items-center justify-center rounded transition-[opacity,color,background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                          isReference
                            ? 'text-[var(--color-accent)] opacity-100'
                            : `text-[var(--color-text-muted)] ${inactiveActionVisibilityClass}`
                        }`}
                      >
                        <Flag className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Active node inline CONTCAR <-> POSCAR switcher & 0-byte fallback notice */}
                {showStructureSwitcher && bundle && (
                  <div
                    style={{ paddingLeft: `${28 + depth * 14}px` }}
                    className="space-y-1 border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] py-1.5 pr-2.5"
                  >
                    {bundle.structureFiles.length > 1 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {bundle.structureFiles.map((file) => {
                          const isLoadedFile = activeFilePath === file.relativePath;
                          return (
                            <button
                              key={file.relativePath}
                              type="button"
                              onClick={() => {
                                onOpenNodeStructureFile(node, file.relativePath);
                                if (isOverlayMode) {
                                  onCloseOverlay();
                                }
                              }}
                              aria-label={t('projectTree.switchStructureAria', {
                                file: file.name,
                                node: node.name,
                              })}
                              className={`rounded border px-2 py-0.5 text-[length:var(--text-sm)] leading-[1.35] transition-[background-color,border-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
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
                    {bundle.emptyContcarFallback && (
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

      {/* Sticky Batch Action Bar */}
      {batchMode && (
        <div className="shrink-0 space-y-2 border-t border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 py-2.5">
          <div className="flex items-center justify-between gap-2 text-[length:var(--text-sm)] leading-[1.4]">
            <span className="font-medium text-[var(--color-text)] tabular-nums">
              {t('projectTree.batchSelectedCount', { count: selectedNodeIds.size })}
            </span>
          </div>
          {!projectReferenceNodeId && (
            <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
              {t('projectTree.batchRefHint')}
            </p>
          )}
          <Button
            variant="primary"
            size="sm"
            disabled={selectedNodeIds.size === 0 || !onOpenBatchAnalysis}
            title={t('projectTree.batchAnalysisHint')}
            onClick={() => {
              if (!onOpenBatchAnalysis || selectedNodeIds.size === 0) return;
              if (isOverlayMode) {
                onCloseOverlay();
              }
              onOpenBatchAnalysis();
            }}
            className="w-full justify-center"
          >
            {t('projectTree.batchAnalysisButton', { count: selectedNodeIds.size })}
          </Button>
        </div>
      )}
    </>
  );
});
