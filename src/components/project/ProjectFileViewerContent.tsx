import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  AlertTriangle,
  Box,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  KeyRound,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import {
  useCopyFeedback,
  type ProjectFilePreviewRequestMode,
  type ProjectFilePreviewResult,
} from '../../hooks';
import { useI18n } from '../../i18n';
import type { ProjectFileEntry } from '../../project';
import { Button, SegmentedControl, type SegmentedControlOption } from '../ui';

export const FILE_VIEWER_LINE_HEIGHT_PX = 22;
const FILE_VIEWER_OVERSCAN_LINES = 30;
const FILE_VIEWER_MAX_SEARCH_MATCHES = 10_000;

export interface VirtualLineWindow {
  readonly startIndex: number;
  readonly endIndex: number;
  readonly offsetY: number;
  readonly totalHeight: number;
}

export interface TextSearchMatch {
  readonly matchIndex: number;
  readonly lineIndex: number;
  readonly startCol: number;
  readonly endCol: number;
}

export interface TextSearchResult {
  readonly matches: readonly TextSearchMatch[];
  readonly matchesByLine: ReadonlyMap<number, readonly TextSearchMatch[]>;
  readonly capped: boolean;
}

/**
 * Pure fixed-row virtual scroll window calculation (`O(1)` per frame).
 */
export function computeVirtualLineWindow(
  totalLines: number,
  scrollTop: number,
  viewportHeight: number,
  lineHeight: number = FILE_VIEWER_LINE_HEIGHT_PX,
  overscan: number = FILE_VIEWER_OVERSCAN_LINES,
): VirtualLineWindow {
  const safeTotal = Math.max(0, Math.floor(totalLines));
  const safeLineHeight = Math.max(1, lineHeight);
  if (safeTotal === 0) {
    return {
      startIndex: 0,
      endIndex: 0,
      offsetY: 0,
      totalHeight: 0,
    };
  }
  const safeScrollTop = Math.max(0, scrollTop);
  const safeViewportHeight = Math.max(safeLineHeight, viewportHeight);
  const rawStart = Math.floor(safeScrollTop / safeLineHeight) - overscan;
  const rawEnd =
    Math.ceil((safeScrollTop + safeViewportHeight) / safeLineHeight) + overscan;
  const startIndex = Math.max(0, Math.min(safeTotal, rawStart));
  const endIndex = Math.max(startIndex, Math.min(safeTotal, rawEnd));

  return {
    startIndex,
    endIndex,
    offsetY: startIndex * safeLineHeight,
    totalHeight: safeTotal * safeLineHeight,
  };
}

/**
 * Pure case-insensitive search across split text lines with match cap protection.
 */
export function findSearchMatchesInLines(
  lines: readonly string[],
  query: string,
  maxMatches: number = FILE_VIEWER_MAX_SEARCH_MATCHES,
): TextSearchResult {
  const normalized = query.toLowerCase();
  const matchesByLine = new Map<number, TextSearchMatch[]>();
  if (normalized.length === 0 || lines.length === 0) {
    return { matches: [], matchesByLine, capped: false };
  }

  const matches: TextSearchMatch[] = [];
  const limit = Math.max(1, Math.floor(maxMatches));
  const queryLen = normalized.length;
  let capped = false;

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const lowerLine = lines[lineIndex]!.toLowerCase();
    let searchFrom = 0;
    while (searchFrom <= lowerLine.length - queryLen) {
      const hitCol = lowerLine.indexOf(normalized, searchFrom);
      if (hitCol < 0) break;
      if (matches.length >= limit) {
        capped = true;
        break;
      }
      const match: TextSearchMatch = {
        matchIndex: matches.length,
        lineIndex,
        startCol: hitCol,
        endCol: hitCol + queryLen,
      };
      matches.push(match);
      const lineBucket = matchesByLine.get(lineIndex);
      if (lineBucket) {
        lineBucket.push(match);
      } else {
        matchesByLine.set(lineIndex, [match]);
      }
      searchFrom = hitCol + queryLen;
    }
    if (capped) break;
  }

  return { matches, matchesByLine, capped };
}

/**
 * Compute centered vertical scroll offset for jumping to a target line index.
 */
export function computeTargetScrollTopForLine(
  lineIndex: number,
  viewportHeight: number,
  lineHeight: number = FILE_VIEWER_LINE_HEIGHT_PX,
): number {
  const targetTop = Math.max(0, lineIndex) * Math.max(1, lineHeight);
  const centerOffset = Math.max(0, (viewportHeight - lineHeight) / 2);
  return Math.max(0, Math.round(targetTop - centerOffset));
}

/**
 * Pure byte size formatter for file viewer header and truncation banners.
 */
export function formatViewerByteSize(bytes: number): string {
  const safe = Number.isFinite(bytes) && bytes >= 0 ? bytes : 0;
  if (safe < 1024) return `${safe} B`;
  if (safe < 1024 * 1024) {
    const kb = safe / 1024;
    return kb < 10 ? `${kb.toFixed(1)} KB` : `${Math.round(kb)} KB`;
  }
  if (safe < 1024 * 1024 * 1024) {
    const mb = safe / (1024 * 1024);
    return mb < 10 ? `${mb.toFixed(2)} MB` : `${mb.toFixed(1)} MB`;
  }
  return `${(safe / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function renderHighlightedLine(
  lineText: string,
  lineMatches: readonly TextSearchMatch[] | undefined,
  activeMatchIndex: number,
): ReactNode {
  if (!lineMatches || lineMatches.length === 0) {
    return lineText.length > 0 ? lineText : ' ';
  }
  const nodes: ReactNode[] = [];
  let cursor = 0;

  for (const match of lineMatches) {
    if (match.startCol > cursor) {
      nodes.push(lineText.slice(cursor, match.startCol));
    }
    const isActive = match.matchIndex === activeMatchIndex;
    nodes.push(
      <mark
        key={match.matchIndex}
        className={
          isActive
            ? 'rounded-[2px] bg-[var(--color-accent)] text-[var(--color-surface)]'
            : 'rounded-[2px] bg-[var(--color-warning-subtle)] text-[var(--color-text)]'
        }
      >
        {lineText.slice(match.startCol, match.endCol)}
      </mark>,
    );
    cursor = match.endCol;
  }

  if (cursor < lineText.length) {
    nodes.push(lineText.slice(cursor));
  }
  return nodes;
}

export interface ProjectFileViewerContentProps {
  readonly fileEntry: ProjectFileEntry;
  readonly preview: ProjectFilePreviewResult | null;
  readonly isLoading: boolean;
  readonly isReconnecting?: boolean;
  /** Whether keyboard shortcuts such as `Ctrl/Cmd+F` should be intercepted. */
  readonly isActive?: boolean;
  readonly onChangeSliceMode: (mode: 'head' | 'tail') => void;
  readonly onReconnectHandle?: () => void;
  readonly onOpenIn3d?: (fileEntry: ProjectFileEntry) => void;
}

/**
 * Layer 2 standalone read-only text file viewer component (zero Modal coupling).
 * Features zero-dependency fixed-row virtual scrolling, `Ctrl/Cmd+F` search with
 * live `i / N` match navigation, `Head (128 KB)` / `Tail (256 KB)` switching,
 * clipboard copy via `useCopyFeedback`, and one-click "Open in 3D" for structures.
 */
export const ProjectFileViewerContent = memo(function ProjectFileViewerContent({
  fileEntry,
  preview,
  isLoading,
  isReconnecting = false,
  isActive = true,
  onChangeSliceMode,
  onReconnectHandle,
  onOpenIn3d,
}: ProjectFileViewerContentProps) {
  const { t } = useI18n();
  const { copiedKey, copy } = useCopyFeedback();

  const [searchQuery, setSearchQuery] = useState('');
  const [activeMatchCursor, setActiveMatchCursor] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(480);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollRafRef = useRef<number | null>(null);

  const okPreview = preview?.status === 'ok' ? preview : null;
  const textContent = okPreview?.text ?? '';
  const hasText = okPreview !== null && textContent.length > 0;

  const lines = useMemo<readonly string[]>(() => {
    if (!hasText) return [];
    return textContent.split(/\r?\n/);
  }, [hasText, textContent]);

  // Reset search & scroll position when switching target file
  useEffect(() => {
    setSearchQuery('');
    setActiveMatchCursor(0);
    setScrollTop(0);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
      scrollContainerRef.current.scrollLeft = 0;
    }
  }, [fileEntry.relativePath]);

  // Reset scroll when switching Head <-> Tail slice mode
  useEffect(() => {
    setScrollTop(0);
    setActiveMatchCursor(0);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [okPreview?.mode]);

  // Observe scroll viewport height for accurate virtual windowing
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const measure = () => {
      const nextHeight = container.clientHeight;
      if (nextHeight > 0) {
        setViewportHeight(nextHeight);
      }
    };
    measure();

    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(measure);
      observer.observe(container);
      return () => observer.disconnect();
    }
    return undefined;
  }, [hasText]);

  // Cancel any pending rAF scroll update on unmount
  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
      }
    };
  }, []);

  // Intercept Ctrl/Cmd+F while active to focus the lightweight inline search input
  useEffect(() => {
    if (!isActive) return;
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        event.stopPropagation();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isActive]);

  const searchResult = useMemo(
    () => findSearchMatchesInLines(lines, searchQuery),
    [lines, searchQuery],
  );

  // Keep activeMatchCursor within bounds when search result count changes
  useEffect(() => {
    setActiveMatchCursor(0);
  }, [searchQuery, lines]);

  const totalMatches = searchResult.matches.length;
  const clampedMatchIndex =
    totalMatches > 0 ? activeMatchCursor % totalMatches : -1;
  const currentMatch =
    clampedMatchIndex >= 0 ? searchResult.matches[clampedMatchIndex] : null;

  // Scroll virtualized viewport to center active search match
  useEffect(() => {
    if (!currentMatch || !scrollContainerRef.current) return;
    const nextScrollTop = computeTargetScrollTopForLine(
      currentMatch.lineIndex,
      viewportHeight,
      FILE_VIEWER_LINE_HEIGHT_PX,
    );
    scrollContainerRef.current.scrollTop = nextScrollTop;
    setScrollTop(nextScrollTop);
  }, [currentMatch, viewportHeight]);

  const handleScroll = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      if (scrollContainerRef.current) {
        setScrollTop(scrollContainerRef.current.scrollTop);
      }
    });
  }, []);

  const handlePrevMatch = useCallback(() => {
    if (totalMatches === 0) return;
    setActiveMatchCursor((prev) => (prev - 1 + totalMatches) % totalMatches);
  }, [totalMatches]);

  const handleNextMatch = useCallback(() => {
    if (totalMatches === 0) return;
    setActiveMatchCursor((prev) => (prev + 1) % totalMatches);
  }, [totalMatches]);

  const handleSearchKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (event.shiftKey) {
          handlePrevMatch();
        } else {
          handleNextMatch();
        }
      }
    },
    [handleNextMatch, handlePrevMatch],
  );

  const handleCopyAll = useCallback(() => {
    if (!hasText) return;
    void copy(textContent, 'file-viewer-copy');
  }, [hasText, copy, textContent]);

  const sliceModeOptions = useMemo<
    readonly SegmentedControlOption<'head' | 'tail'>[]
  >(
    () => [
      { value: 'head', label: t('fileViewer.modeHead') },
      { value: 'tail', label: t('fileViewer.modeTail') },
    ],
    [t],
  );

  const windowMetrics = useMemo(
    () =>
      computeVirtualLineWindow(
        lines.length,
        scrollTop,
        viewportHeight,
        FILE_VIEWER_LINE_HEIGHT_PX,
        FILE_VIEWER_OVERSCAN_LINES,
      ),
    [lines.length, scrollTop, viewportHeight],
  );

  const visibleLines = useMemo(
    () => lines.slice(windowMetrics.startIndex, windowMetrics.endIndex),
    [lines, windowMetrics.startIndex, windowMetrics.endIndex],
  );

  const gutterDigits = Math.max(3, String(lines.length).length);
  const gutterWidthCh = gutterDigits + 2;

  const formattedLastModified = useMemo(() => {
    const ts = okPreview?.lastModified ?? fileEntry.lastModified;
    if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return null;
    try {
      return new Date(ts).toLocaleString();
    } catch {
      return null;
    }
  }, [okPreview?.lastModified, fileEntry.lastModified]);

  const effectiveSizeLabel = useMemo(() => {
    if (okPreview) {
      return formatViewerByteSize(okPreview.totalBytes);
    }
    if (fileEntry.sizeKnown !== false && fileEntry.size >= 0) {
      return formatViewerByteSize(fileEntry.size);
    }
    return null;
  }, [okPreview, fileEntry.size, fileEntry.sizeKnown]);

  const activeSliceValue: ProjectFilePreviewRequestMode =
    okPreview?.mode === 'tail' ? 'tail' : 'head';

  const isCopied = copiedKey === 'file-viewer-copy';

  return (
    <div
      data-testid="project-file-viewer-content"
      className="flex h-full min-h-0 flex-col bg-[var(--color-surface)] text-[var(--color-text)]"
    >
      {/* Top Info & Action Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-4 py-2.5">
        <div className="min-w-0 flex-1 space-y-0.5">
          <p
            title={fileEntry.relativePath}
            className="truncate font-mono text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)]"
          >
            {fileEntry.relativePath}
          </p>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[length:var(--text-sm)] leading-[1.35] text-[var(--color-text-muted)] tabular-nums">
            {effectiveSizeLabel && <span>{effectiveSizeLabel}</span>}
            {okPreview && (
              <>
                {effectiveSizeLabel && <span aria-hidden="true">·</span>}
                <span>
                  {t('fileViewer.linesSummary', { count: lines.length })}
                </span>
              </>
            )}
            {formattedLastModified && (
              <>
                <span aria-hidden="true">·</span>
                <span>{formattedLastModified}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {okPreview?.isTruncated && (
            <SegmentedControl
              options={sliceModeOptions}
              value={activeSliceValue}
              onChange={onChangeSliceMode}
              ariaLabel={t('fileViewer.modeAria')}
              size="sm"
            />
          )}

          <Button
            variant="secondary"
            size="sm"
            disabled={!hasText}
            onClick={handleCopyAll}
            className="min-h-9!"
          >
            {isCopied ? (
              <Check
                className="h-3.5 w-3.5 text-[var(--color-success)]"
                aria-hidden="true"
              />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {isCopied ? t('fileViewer.copied') : t('fileViewer.copyAll')}
            </span>
          </Button>

          {fileEntry.role === 'structure' && onOpenIn3d && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => onOpenIn3d(fileEntry)}
              className="min-h-9!"
            >
              <Box className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('fileViewer.openIn3d')}</span>
            </Button>
          )}
        </div>
      </div>

      {/* Large File Truncation Indicator */}
      {okPreview?.isTruncated && (
        <div
          data-testid="file-viewer-truncation-banner"
          className="shrink-0 border-b border-[var(--color-border)] bg-[var(--color-warning-subtle)] px-4 py-1.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-warning)] tabular-nums"
        >
          {okPreview.mode === 'tail'
            ? t('fileViewer.truncatedTailNotice', {
                shown: formatViewerByteSize(okPreview.displayedBytes),
                total: formatViewerByteSize(okPreview.totalBytes),
              })
            : t('fileViewer.truncatedHeadNotice', {
                shown: formatViewerByteSize(okPreview.displayedBytes),
                total: formatViewerByteSize(okPreview.totalBytes),
              })}
        </div>
      )}

      {/* Lightweight Inline Search Bar */}
      {hasText && (
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--color-border)] px-4 py-2">
          <div className="relative flex min-w-0 flex-1 items-center">
            <Search
              className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--color-text-muted)]"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder={t('fileViewer.searchPlaceholder')}
              aria-label={t('fileViewer.searchAria')}
              className="h-9 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] pl-8 pr-9 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label={t('fileViewer.clearSearchAria')}
                className="absolute right-0 inline-flex h-9 w-9 items-center justify-center rounded text-[var(--color-text-muted)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {searchQuery.length > 0 && (
            <div className="flex shrink-0 items-center gap-1">
              <span
                data-testid="file-viewer-search-count"
                className="min-w-[5rem] text-right font-mono text-[length:var(--text-sm)] text-[var(--color-text-muted)] tabular-nums"
              >
                {totalMatches > 0
                  ? t('fileViewer.searchCount', {
                      current: clampedMatchIndex + 1,
                      total: searchResult.capped
                        ? `${FILE_VIEWER_MAX_SEARCH_MATCHES}+`
                        : String(totalMatches),
                    })
                  : t('fileViewer.searchNoMatch')}
              </span>
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                disabled={totalMatches === 0}
                onClick={handlePrevMatch}
                aria-label={t('fileViewer.searchPrevAria')}
                className="h-9! w-9!"
              >
                <ChevronUp className="h-4 w-4" aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                disabled={totalMatches === 0}
                onClick={handleNextMatch}
                aria-label={t('fileViewer.searchNextAria')}
                className="h-9! w-9!"
              >
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Main Content Area */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {isLoading ? (
          <div className="flex h-full items-center justify-center gap-2 px-4 text-[length:var(--text-sm)] text-[var(--color-text-muted)]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>{t('fileViewer.loading')}</span>
          </div>
        ) : preview?.status === 'permission-required' ? (
          <div
            data-testid="file-viewer-permission-prompt"
            className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center"
          >
            <KeyRound
              className="h-7 w-7 text-[var(--color-warning)]"
              aria-hidden="true"
            />
            <div className="max-w-md space-y-1">
              <p className="text-[length:var(--text-body)] font-semibold text-[var(--color-text)]">
                {t('fileViewer.permissionRequiredTitle')}
              </p>
              <p className="text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text-muted)]">
                {t('fileViewer.permissionRequiredDesc')}
              </p>
            </div>
            {onReconnectHandle && (
              <Button
                variant="primary"
                size="sm"
                disabled={isReconnecting}
                onClick={onReconnectHandle}
                className="min-h-9!"
              >
                <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('fileViewer.reconnectAndLoad')}</span>
              </Button>
            )}
          </div>
        ) : preview?.status === 'error' ? (
          <div className="flex h-full flex-col items-center justify-center gap-2.5 px-6 text-center">
            <AlertTriangle
              className="h-6 w-6 text-[var(--color-danger)]"
              aria-hidden="true"
            />
            <p className="max-w-md text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-danger)]">
              {preview.message}
            </p>
          </div>
        ) : okPreview && !hasText ? (
          <div className="flex h-full items-center justify-center px-6 text-[length:var(--text-sm)] text-[var(--color-text-muted)]">
            {t('fileViewer.emptyFile')}
          </div>
        ) : (
          <div
            ref={scrollContainerRef}
            onScroll={handleScroll}
            data-testid="file-viewer-scroll-container"
            className="h-full w-full overflow-auto bg-[var(--color-surface)] font-mono text-[length:var(--text-sm)]"
          >
            <div
              style={{
                height: `${windowMetrics.totalHeight}px`,
                position: 'relative',
                minWidth: '100%',
                width: 'max-content',
              }}
            >
              <div
                style={{
                  transform: `translate3d(0, ${windowMetrics.offsetY}px, 0)`,
                }}
              >
                {visibleLines.map((lineText, idx) => {
                  const lineIndex = windowMetrics.startIndex + idx;
                  const lineMatches = searchResult.matchesByLine.get(lineIndex);
                  const isActiveMatchLine =
                    currentMatch !== null && currentMatch.lineIndex === lineIndex;

                  return (
                    <div
                      key={lineIndex}
                      style={{ height: `${FILE_VIEWER_LINE_HEIGHT_PX}px` }}
                      className={`flex items-center whitespace-pre leading-[22px] ${
                        isActiveMatchLine
                          ? 'bg-[var(--color-accent-subtle)]'
                          : ''
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        style={{ width: `${gutterWidthCh}ch` }}
                        className="shrink-0 select-none border-r border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 text-right text-[var(--color-text-muted)] tabular-nums"
                      >
                        {lineIndex + 1}
                      </span>
                      <span className="pl-3 pr-4 text-[var(--color-text)]">
                        {renderHighlightedLine(
                          lineText,
                          lineMatches,
                          clampedMatchIndex,
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
