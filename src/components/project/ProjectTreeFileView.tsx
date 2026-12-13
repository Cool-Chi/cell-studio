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
  ChevronDown,
  ChevronRight,
  File,
  FileCode2,
  FileText,
  Folder,
  Search,
  X,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import type {
  ProjectFileEntry,
  ProjectIndex,
  ProjectRawTreeNode,
  ProjectTreeNode,
} from '../../project';

export type VisibleRawRow =
  | {
      readonly kind: 'directory';
      readonly id: string;
      readonly node: ProjectRawTreeNode;
      readonly depth: number;
      readonly parentId: string | null;
      readonly hasChildren: boolean;
      readonly isExpanded: boolean;
    }
  | {
      readonly kind: 'file';
      readonly id: string;
      readonly file: ProjectFileEntry;
      readonly depth: number;
      readonly parentId: string | null;
    };

/**
 * Pure compatibility fallback that synthesizes `ProjectRawTreeNode[]` from
 * `ProjectIndex.rootNodes` when reading a pre-Phase-2 cached project index
 * that did not persist `rawRootNodes`.
 */
export function synthesizeRawRootNodesFallback(
  rootNodes: readonly ProjectTreeNode[],
): ProjectRawTreeNode[] {
  const convert = (node: ProjectTreeNode): ProjectRawTreeNode => ({
    id: node.id,
    name: node.name,
    relativePath: node.relativePath,
    files: node.calculation?.files ?? [],
    children: node.children.map(convert),
  });
  return rootNodes.map(convert);
}

/**
 * Pure helper resolving effective raw root nodes (preferring Phase 2 `rawRootNodes`
 * and gracefully falling back to `rootNodes` for pre-Phase-2 cached indexes).
 */
export function resolveRawRootNodes(
  projectIndex: Pick<ProjectIndex, 'rawRootNodes' | 'rootNodes'>,
): readonly ProjectRawTreeNode[] {
  if (projectIndex.rawRootNodes && projectIndex.rawRootNodes.length > 0) {
    return projectIndex.rawRootNodes;
  }
  return synthesizeRawRootNodesFallback(projectIndex.rootNodes);
}

/**
 * Pure helper determining whether a raw file entry can be opened in the
 * read-only text viewer.
 */
export function isRawFileTextViewable(file: ProjectFileEntry): boolean {
  if (typeof file.isTextViewable === 'boolean') {
    return file.isTextViewable;
  }
  return file.role !== 'other';
}

/**
 * Pure helper formatting raw file byte sizes in compact monospace units.
 * Returns `null` when `sizeKnown === false` (unprobed handle-lazy entry).
 */
export function formatRawFileSize(
  file: Pick<ProjectFileEntry, 'size' | 'sizeKnown'>,
): string | null {
  if (file.sizeKnown === false) return null;
  const size = Number.isFinite(file.size) && file.size >= 0 ? file.size : 0;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) {
    const kb = size / 1024;
    return kb < 10 ? `${kb.toFixed(1)} KB` : `${Math.round(kb)} KB`;
  }
  if (size < 1024 * 1024 * 1024) {
    const mb = size / (1024 * 1024);
    return mb < 10 ? `${mb.toFixed(1)} MB` : `${Math.round(mb)} MB`;
  }
  return `${(size / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

/**
 * Pure helper filtering raw directory/file tree nodes by keyword query on
 * directory names, filenames, or relative paths while preserving ancestor chains.
 */
export function filterRawTreeNodes(
  nodes: readonly ProjectRawTreeNode[],
  query: string,
): ProjectRawTreeNode[] {
  const normalized = query.trim().toLowerCase();
  if (normalized.length === 0) {
    return [...nodes];
  }

  const walk = (
    list: readonly ProjectRawTreeNode[],
    ancestorMatched: boolean,
  ): ProjectRawTreeNode[] => {
    const out: ProjectRawTreeNode[] = [];
    for (const dir of list) {
      const dirMatched =
        ancestorMatched ||
        dir.name.toLowerCase().includes(normalized) ||
        dir.relativePath.toLowerCase().includes(normalized);

      const matchedFiles = dirMatched
        ? dir.files
        : dir.files.filter(
            (file) =>
              file.name.toLowerCase().includes(normalized) ||
              file.relativePath.toLowerCase().includes(normalized),
          );

      const matchedChildren = walk(dir.children, dirMatched);

      if (dirMatched || matchedFiles.length > 0 || matchedChildren.length > 0) {
        out.push({
          ...dir,
          files: matchedFiles,
          children: matchedChildren,
        });
      }
    }
    return out;
  };

  return walk(nodes, false);
}

/**
 * Return initial expanded directory IDs for the raw file explorer (depth 0 only).
 */
export function getInitialExpandedRawDirIds(
  nodes: readonly ProjectRawTreeNode[],
): string[] {
  return nodes.map((dir) => dir.id);
}

/**
 * Flatten visible raw directory and file rows for rendering and keyboard navigation.
 * Synthetic root node `.` unwraps its direct files at depth 0 alongside top-level dirs.
 */
export function flattenVisibleRawRows(
  nodes: readonly ProjectRawTreeNode[],
  expandedDirIds: ReadonlySet<string>,
  forceExpandAll: boolean,
): VisibleRawRow[] {
  const rows: VisibleRawRow[] = [];

  const walkDir = (
    dir: ProjectRawTreeNode,
    depth: number,
    parentId: string | null,
  ) => {
    // Unwrap synthetic root bucket `.` so root-level files sit directly at depth 0
    if (depth === 0 && dir.id === '.') {
      for (const child of dir.children) {
        walkDir(child, 0, null);
      }
      for (const file of dir.files) {
        rows.push({
          kind: 'file',
          id: `file::${file.relativePath}`,
          file,
          depth: 0,
          parentId: null,
        });
      }
      return;
    }

    const dirRowId = `dir::${dir.id}`;
    const hasChildren = dir.children.length > 0 || dir.files.length > 0;
    const isExpanded =
      hasChildren && (forceExpandAll || expandedDirIds.has(dir.id));

    rows.push({
      kind: 'directory',
      id: dirRowId,
      node: dir,
      depth,
      parentId,
      hasChildren,
      isExpanded,
    });

    if (isExpanded) {
      for (const child of dir.children) {
        walkDir(child, depth + 1, dirRowId);
      }
      for (const file of dir.files) {
        rows.push({
          kind: 'file',
          id: `file::${file.relativePath}`,
          file,
          depth: depth + 1,
          parentId: dirRowId,
        });
      }
    }
  };

  for (const node of nodes) {
    walkDir(node, 0, null);
  }
  return rows;
}

export interface ProjectTreeFileViewProps {
  readonly projectIndex: ProjectIndex;
  readonly isOverlayMode: boolean;
  readonly useTouchTargetSizing: boolean;
  readonly onCloseOverlay: () => void;
  readonly onOpenFileViewer?: (file: ProjectFileEntry) => void;
  readonly onBinaryFileNotice?: (file: ProjectFileEntry) => void;
}

export const ProjectTreeFileView = memo(function ProjectTreeFileView({
  projectIndex,
  isOverlayMode,
  useTouchTargetSizing,
  onCloseOverlay,
  onOpenFileViewer,
  onBinaryFileNotice,
}: ProjectTreeFileViewProps) {
  const { t } = useI18n();
  const [searchQuery, setSearchQuery] = useState('');
  const [focusedRowId, setFocusedRowId] = useState<string | null>(null);
  const rawRoots = useMemo(
    () => resolveRawRootNodes(projectIndex),
    [projectIndex],
  );
  const [expandedDirIds, setExpandedDirIds] = useState<ReadonlySet<string>>(
    () => new Set(getInitialExpandedRawDirIds(rawRoots)),
  );
  const prevProjectIdRef = useRef<string>(projectIndex.id);
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  useEffect(() => {
    if (prevProjectIdRef.current !== projectIndex.id) {
      prevProjectIdRef.current = projectIndex.id;
      setSearchQuery('');
      setFocusedRowId(null);
      setExpandedDirIds(new Set(getInitialExpandedRawDirIds(rawRoots)));
    }
  }, [projectIndex.id, rawRoots]);

  const filteredRoots = useMemo(
    () => filterRawTreeNodes(rawRoots, searchQuery),
    [rawRoots, searchQuery],
  );
  const forceExpandAll = searchQuery.trim().length > 0;
  const visibleRows = useMemo(
    () => flattenVisibleRawRows(filteredRoots, expandedDirIds, forceExpandAll),
    [filteredRoots, expandedDirIds, forceExpandAll],
  );

  const toggleDirExpanded = useCallback((dirId: string) => {
    setExpandedDirIds((prev) => {
      const next = new Set(prev);
      if (next.has(dirId)) {
        next.delete(dirId);
      } else {
        next.add(dirId);
      }
      return next;
    });
  }, []);

  const setDirExpanded = useCallback((dirId: string, expanded: boolean) => {
    setExpandedDirIds((prev) => {
      const has = prev.has(dirId);
      if (has === expanded) return prev;
      const next = new Set(prev);
      if (expanded) {
        next.add(dirId);
      } else {
        next.delete(dirId);
      }
      return next;
    });
  }, []);

  const focusRowById = useCallback((rowId: string) => {
    setFocusedRowId(rowId);
    rowRefs.current.get(rowId)?.focus();
  }, []);

  const openFileEntry = useCallback(
    (
      file: ProjectFileEntry,
      options?: { readonly keepSidebarOpen?: boolean },
    ) => {
      if (isRawFileTextViewable(file)) {
        onOpenFileViewer?.(file);
        if (isOverlayMode && !options?.keepSidebarOpen) {
          onCloseOverlay();
        }
      } else {
        onBinaryFileNotice?.(file);
      }
    },
    [onOpenFileViewer, onBinaryFileNotice, isOverlayMode, onCloseOverlay],
  );

  const handleRowPrimaryClick = useCallback(
    (row: VisibleRawRow) => {
      setFocusedRowId(row.id);
      if (row.kind === 'directory') {
        toggleDirExpanded(row.node.id);
        return;
      }
      openFileEntry(row.file);
    },
    [toggleDirExpanded, openFileEntry],
  );

  const handleFileMiddleMouseDown = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (event.button === 1) {
        event.preventDefault();
      }
    },
    [],
  );

  const handleFileMiddleAuxClick = useCallback(
    (
      row: Extract<VisibleRawRow, { readonly kind: 'file' }>,
      event: ReactMouseEvent<HTMLDivElement>,
    ) => {
      if (event.button !== 1) return;
      event.preventDefault();
      setFocusedRowId(row.id);
      openFileEntry(row.file, { keepSidebarOpen: true });
    },
    [openFileEntry],
  );

  const handleRowKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>, rowIndex: number) => {
      const row = visibleRows[rowIndex];
      if (!row) return;

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        const next = visibleRows[Math.min(visibleRows.length - 1, rowIndex + 1)];
        if (next) focusRowById(next.id);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        const prev = visibleRows[Math.max(0, rowIndex - 1)];
        if (prev) focusRowById(prev.id);
        return;
      }
      if (event.key === 'Home') {
        event.preventDefault();
        const first = visibleRows[0];
        if (first) focusRowById(first.id);
        return;
      }
      if (event.key === 'End') {
        event.preventDefault();
        const last = visibleRows[visibleRows.length - 1];
        if (last) focusRowById(last.id);
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        if (row.kind === 'directory' && row.hasChildren && !row.isExpanded) {
          setDirExpanded(row.node.id, true);
        } else if (row.kind === 'directory' && row.isExpanded) {
          const firstChild = visibleRows[rowIndex + 1];
          if (firstChild && firstChild.parentId === row.id) {
            focusRowById(firstChild.id);
          }
        }
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        if (
          row.kind === 'directory' &&
          row.hasChildren &&
          row.isExpanded &&
          !forceExpandAll
        ) {
          setDirExpanded(row.node.id, false);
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
      setDirExpanded,
      handleRowPrimaryClick,
    ],
  );

  const treeRowHeightClass = useTouchTargetSizing ? 'min-h-10' : 'min-h-8';
  const chevronBtnClass = useTouchTargetSizing ? 'h-9 w-9' : 'h-6 w-5';
  const searchInputSizeClass = useTouchTargetSizing ? 'h-9 pr-9' : 'h-8 pr-7';
  const clearSearchBtnClass = useTouchTargetSizing
    ? 'right-0 h-9 w-9'
    : 'right-1.5 h-6 w-6';

  return (
    <>
      {/* Raw File Explorer Search */}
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
            placeholder={t('projectTree.filesSearchPlaceholder')}
            aria-label={t('projectTree.filesSearchAria')}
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

      {/* Pure Raw Directory & File Tree */}
      <div
        role="tree"
        data-testid="project-raw-file-tree"
        aria-label={t('projectTree.viewFiles')}
        className="min-h-0 flex-1 touch-pan-y overflow-y-auto py-1"
      >
        {visibleRows.length === 0 ? (
          <p className="px-3 py-6 text-center text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text-muted)]">
            {searchQuery.trim().length > 0
              ? t('projectTree.filesNoMatches')
              : t('projectTree.filesEmpty')}
          </p>
        ) : (
          visibleRows.map((row, rowIndex) => {
            const isFocused =
              focusedRowId === row.id ||
              (focusedRowId === null && rowIndex === 0);

            if (row.kind === 'directory') {
              const { node, depth, hasChildren, isExpanded } = row;
              return (
                <div
                  key={row.id}
                  ref={(el) => {
                    if (el) {
                      rowRefs.current.set(row.id, el);
                    } else {
                      rowRefs.current.delete(row.id);
                    }
                  }}
                  role="treeitem"
                  tabIndex={isFocused ? 0 : -1}
                  aria-expanded={hasChildren ? isExpanded : undefined}
                  onFocus={() => setFocusedRowId(row.id)}
                  onKeyDown={(e) => handleRowKeyDown(e, rowIndex)}
                  onClick={() => handleRowPrimaryClick(row)}
                  style={{ paddingLeft: `${8 + depth * 14}px` }}
                  className={`flex ${treeRowHeightClass} cursor-pointer select-none items-center gap-1 pr-2.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)]`}
                >
                  {hasChildren ? (
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleDirExpanded(node.id);
                      }}
                      aria-label={
                        isExpanded
                          ? t('projectTree.collapseFolderAria', {
                              name: node.name,
                            })
                          : t('projectTree.expandFolderAria', {
                              name: node.name,
                            })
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
                </div>
              );
            }

            const { file, depth } = row;
            const viewable = isRawFileTextViewable(file);
            const sizeLabel = formatRawFileSize(file);
            const isCodeOrConfig =
              file.fileCategory === 'script' || file.fileCategory === 'config';

            return (
              <div
                key={row.id}
                ref={(el) => {
                  if (el) {
                    rowRefs.current.set(row.id, el);
                  } else {
                    rowRefs.current.delete(row.id);
                  }
                }}
                role="treeitem"
                tabIndex={isFocused ? 0 : -1}
                onFocus={() => setFocusedRowId(row.id)}
                onKeyDown={(e) => handleRowKeyDown(e, rowIndex)}
                onMouseDown={handleFileMiddleMouseDown}
                onAuxClick={(e) => handleFileMiddleAuxClick(row, e)}
                onClick={() => handleRowPrimaryClick(row)}
                style={{ paddingLeft: `${8 + depth * 14 + (useTouchTargetSizing ? 12 : 8)}px` }}
                className={`flex ${treeRowHeightClass} cursor-pointer select-none items-center gap-1.5 pr-2.5 text-[length:var(--text-sm)] leading-[1.4] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)] ${
                  viewable
                    ? 'text-[var(--color-text)]'
                    : 'text-[var(--color-text-muted)]'
                }`}
              >
                {viewable ? (
                  isCodeOrConfig ? (
                    <FileCode2
                      className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-muted)]"
                      aria-hidden="true"
                    />
                  ) : (
                    <FileText
                      className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-muted)]"
                      aria-hidden="true"
                    />
                  )
                ) : (
                  <File
                    className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-muted)] opacity-60"
                    aria-hidden="true"
                  />
                )}

                <span
                  title={file.relativePath}
                  className={`min-w-0 flex-1 truncate font-mono ${
                    viewable ? '' : 'opacity-70'
                  }`}
                >
                  {file.name}
                </span>

                {sizeLabel !== null && (
                  <span className="shrink-0 font-mono text-[length:var(--text-sm)] text-[var(--color-text-muted)] tabular-nums">
                    {sizeLabel}
                  </span>
                )}
              </div>
            );
          })
        )}
      </div>
    </>
  );
});
