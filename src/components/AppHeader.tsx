import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Box,
  Camera,
  Download,
  FileCode2,
  FolderTree,
  HelpCircle,
  Languages,
  Maximize2,
  Minimize2,
  Moon,
  MoreHorizontal,
  MousePointerClick,
  PanelRightClose,
  PanelRightOpen,
  Ruler,
  Sun,
} from 'lucide-react';
import type { InteractionMode } from '../editor';
import type { HeaderTier, InspectorMode } from '../hooks';
import { useI18n } from '../i18n';
import {
  getElementCenterOrigin,
  getMouseEventOrigin,
  usePopoverMotion,
  type ThemeTransitionOrigin,
} from '../motion';
import type { ThemeMode } from '../viewer';
import { Button, SegmentedControl, type SegmentedControlOption } from './ui';

export type MainCanvasView = '3d' | 'electronic';

/**
 * Extract up to the last two segments from a multi-segment electronic group name
 * (e.g. `"Project / Dopant / Sn_ISPIN2"` -> `"Dopant/Sn_ISPIN2"`,
 * `"Mn / ISPIN2"` -> `"Mn/ISPIN2"`). Single-segment labels are preserved as-is.
 */
export function formatLeafGroupName(groupName: string | null | undefined): string | null {
  if (!groupName) return null;
  const segments = groupName
    .split(/[/\\]/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
  if (segments.length === 0) {
    const trimmed = groupName.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return segments.slice(-2).join('/');
}

function isStructureFileSegment(segment: string): boolean {
  const lower = segment.trim().toLowerCase();
  if (!lower) return false;
  if (
    lower === 'contcar' ||
    lower === 'poscar' ||
    lower === 'sposcar' ||
    lower === 'xdatcar' ||
    lower.startsWith('poscar.') ||
    lower.startsWith('poscar_') ||
    lower.startsWith('poscar-') ||
    lower.startsWith('contcar.') ||
    lower.startsWith('contcar_') ||
    lower.startsWith('contcar-')
  ) {
    return true;
  }
  return /\.(?:vasp|poscar|contcar|cif|xyz|json)$/i.test(lower);
}

/**
 * Extract up to the last two folder segments from a multi-segment 3D structure path,
 * stripping a trailing structure filename when present
 * (e.g. `"vasp-project/VASP_CsPbBr3/Sn/relax/CONTCAR"` -> `"Sn/relax"`,
 * `"vasp-project/VASP_CsPbBr3/Sn/relax"` -> `"Sn/relax"`,
 * `"relax/CONTCAR"` -> `"relax"`). Single-segment filenames or built-in sample
 * titles are preserved as-is.
 */
export function formatLeafStructureFolder(sourceLabel: string): string {
  const segments = sourceLabel
    .split(/[/\\]/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
  if (segments.length === 0) {
    return sourceLabel;
  }
  if (segments.length === 1) {
    return segments[0]!;
  }
  const lastSegment = segments[segments.length - 1]!;
  const folderSegments = isStructureFileSegment(lastSegment)
    ? segments.slice(0, -1)
    : segments;
  if (folderSegments.length === 0) {
    return lastSegment;
  }
  return folderSegments.slice(-2).join('/');
}

export interface AppHeaderLayoutFlags {
  readonly showLeftContext: boolean;
  readonly showLeftSourcePath: boolean;
  readonly showElectronicGapSummary: boolean;
  readonly showInlineInteractionMode: boolean;
  readonly showInteractionModeLabels: boolean;
  readonly showInlineZen: boolean;
  readonly showInlineShortcuts: boolean;
  readonly showInlineLocale: boolean;
  readonly showInlineTheme: boolean;
  readonly showInlineUtilities: boolean;
  readonly showMoreMenu: boolean;
  readonly showInteractionModeInMore: boolean;
  readonly showInlineInspectorToggle: boolean;
  readonly useShortElectronicLabel: boolean;
  readonly showExportLabel: boolean;
}

/**
 * Pure layout allocation helper for the four-tier overflow-proof AppHeader.
 * Progressively exposes context and actions as horizontal room increases while
 * keeping ultra-narrow phones overflow-free and right-side actions locked at
 * 0px horizontal shift across 3D and Band & DOS view transitions (ADR-057).
 */
export function resolveAppHeaderLayout(
  headerTier: HeaderTier,
  inspectorMode: InspectorMode,
): AppHeaderLayoutFlags {
  const isCompact = headerTier === 'compact';
  const isNarrow = headerTier === 'narrow';
  const isWide = headerTier === 'wide';

  const showInlineZen = !isCompact && !isNarrow;
  const showInlineShortcuts = !isCompact && !isNarrow;
  const showInlineLocale = !isCompact && !isNarrow;
  const showInlineTheme = !isCompact;
  const showInlineUtilities =
    showInlineZen && showInlineShortcuts && showInlineLocale && showInlineTheme;
  const showInteractionModeInMore = isCompact;
  const showMoreMenu =
    showInteractionModeInMore ||
    !showInlineZen ||
    !showInlineShortcuts ||
    !showInlineLocale ||
    !showInlineTheme;

  return {
    showLeftContext: !isCompact,
    showLeftSourcePath: !isCompact,
    showElectronicGapSummary: isWide,
    showInlineInteractionMode: !isCompact,
    showInteractionModeLabels: isWide,
    showInlineZen,
    showInlineShortcuts,
    showInlineLocale,
    showInlineTheme,
    showInlineUtilities,
    showMoreMenu,
    showInteractionModeInMore,
    showInlineInspectorToggle:
      inspectorMode === 'docked' || inspectorMode === 'overlay-drawer',
    useShortElectronicLabel: !isWide,
    showExportLabel: isWide,
  };
}

export interface AppHeaderProps {
  readonly formula: string;
  readonly sourceLabel: string;
  readonly isDirty: boolean;
  readonly mainView: MainCanvasView;
  readonly electronicGroupName?: string | null;
  readonly electronicGapSummary?: string | null;
  readonly hasElectronicData?: boolean;
  readonly zenMode?: boolean;
  readonly interactionMode: InteractionMode;
  readonly theme: ThemeMode;
  readonly headerTier: HeaderTier;
  readonly inspectorMode: InspectorMode;
  readonly useTouchTargetSizing?: boolean;
  readonly inspectorOpen: boolean;
  readonly projectTreeOpen: boolean;
  readonly hasActiveProject: boolean;
  readonly onChangeMainView: (view: MainCanvasView) => void;
  readonly onToggleMode: (mode: InteractionMode) => void;
  readonly onToggleProjectTree: () => void;
  readonly onToggleZenMode?: () => void;
  readonly onOpenShortcuts?: () => void;
  readonly onOpenSnapshot: () => void;
  readonly onOpenExport: () => void;
  readonly onToggleTheme: (
    origin: ThemeTransitionOrigin | null,
    beforeCommit?: () => void,
  ) => void;
  readonly onToggleInspector: () => void;
}

export function AppHeader({
  formula,
  sourceLabel,
  isDirty,
  mainView,
  electronicGroupName = null,
  electronicGapSummary = null,
  hasElectronicData = false,
  zenMode = false,
  interactionMode,
  theme,
  headerTier,
  inspectorMode,
  useTouchTargetSizing = false,
  inspectorOpen,
  projectTreeOpen,
  hasActiveProject,
  onChangeMainView,
  onToggleMode,
  onToggleProjectTree,
  onToggleZenMode,
  onOpenShortcuts,
  onOpenSnapshot,
  onOpenExport,
  onToggleTheme,
  onToggleInspector,
}: AppHeaderProps) {
  const { locale, toggleLocale, t } = useI18n();
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const moreTriggerRef = useRef<HTMLButtonElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const exportTriggerRef = useRef<HTMLButtonElement | null>(null);

  const layout = resolveAppHeaderLayout(headerTier, inspectorMode);
  const showZenInMore = !layout.showInlineZen && Boolean(onToggleZenMode);
  const showShortcutsInMore = !layout.showInlineShortcuts && Boolean(onOpenShortcuts);
  const showLocaleInMore = !layout.showInlineLocale;
  const showThemeInMore = !layout.showInlineTheme;
  const hasAnyInlineUtility =
    (layout.showInlineZen && Boolean(onToggleZenMode)) ||
    (layout.showInlineShortcuts && Boolean(onOpenShortcuts)) ||
    layout.showInlineLocale ||
    layout.showInlineTheme;
  const shouldRenderMoreMenu =
    layout.showMoreMenu &&
    ((mainView === '3d' && layout.showInteractionModeInMore) ||
      showZenInMore ||
      showShortcutsInMore ||
      showLocaleInMore ||
      showThemeInMore);
  const effectiveMoreOpen = shouldRenderMoreMenu && moreMenuOpen;
  const effectiveExportMenuOpen = mainView === '3d' && exportMenuOpen;

  const { isRendered: moreMenuRendered, popoverRef: morePopoverRef } =
    usePopoverMotion<HTMLDivElement>(effectiveMoreOpen);
  const { isRendered: exportMenuRendered, popoverRef: exportPopoverRef } =
    usePopoverMotion<HTMLDivElement>(effectiveExportMenuOpen);

  useEffect(() => {
    if (!shouldRenderMoreMenu && moreMenuOpen) {
      setMoreMenuOpen(false);
    }
  }, [shouldRenderMoreMenu, moreMenuOpen]);

  useEffect(() => {
    if (mainView !== '3d' && exportMenuOpen) {
      setExportMenuOpen(false);
    }
  }, [mainView, exportMenuOpen]);

  useEffect(() => {
    if (!effectiveMoreOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) {
        setMoreMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setMoreMenuOpen(false);
        moreTriggerRef.current?.focus();
      }
    };

    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [effectiveMoreOpen]);

  useEffect(() => {
    if (!effectiveExportMenuOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(event.target as Node)) {
        setExportMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setExportMenuOpen(false);
        exportTriggerRef.current?.focus();
      }
    };

    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [effectiveExportMenuOpen]);

  const iconButtonSizeClass = useTouchTargetSizing
    ? 'h-9! min-w-9! w-9!'
    : 'h-8! min-w-8! w-8!';

  const viewOptions: readonly SegmentedControlOption<MainCanvasView>[] = [
    {
      value: '3d',
      ariaLabel: t('header.view3d'),
      title: t('header.view3d'),
      label: (
        <span className="inline-flex items-center gap-1">
          {!layout.useShortElectronicLabel && (
            <Box className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>{t('header.view3d')}</span>
        </span>
      ),
    },
    {
      value: 'electronic',
      ariaLabel: t('header.viewElectronic'),
      title: t('header.viewElectronic'),
      label: (
        <span className="inline-flex items-center gap-1">
          {!layout.useShortElectronicLabel && (
            <Activity className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>
            {layout.useShortElectronicLabel
              ? t('header.viewElectronicShort')
              : t('header.viewElectronic')}
          </span>
        </span>
      ),
    },
  ];

  const modeOptions: readonly SegmentedControlOption<InteractionMode>[] = [
    {
      value: 'inspect',
      ariaLabel: t('header.inspectAria'),
      title: t('header.inspectTitle'),
      label: (
        <span className="inline-flex items-center gap-1.5">
          <MousePointerClick className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {layout.showInteractionModeLabels && <span>{t('header.inspect')}</span>}
        </span>
      ),
    },
    {
      value: 'measure',
      ariaLabel: t('header.measureAria'),
      title: t('header.measureTitle'),
      label: (
        <span className="inline-flex items-center gap-1.5">
          <Ruler
            className={`h-3.5 w-3.5 shrink-0 ${
              interactionMode === 'measure' ? 'text-[var(--color-warning)]' : ''
            }`}
            aria-hidden="true"
          />
          {layout.showInteractionModeLabels && <span>{t('header.measure')}</span>}
        </span>
      ),
    },
  ];

  const themeToggleLabel =
    theme === 'dark' ? t('header.switchToLightAria') : t('header.switchToDarkAria');
  const exportDisabled = mainView === 'electronic' && !hasElectronicData;
  const exportAriaLabel =
    mainView === 'electronic' ? t('header.exportElectronicAria') : t('header.exportAria');
  const zenButtonTitle = zenMode ? t('header.zenModeExitTitle') : t('header.zenModeEnterTitle');
  const zenButtonLabel = zenMode ? t('header.zenModeExit') : t('header.zenModeEnter');

  const viewSegmentedClass = useTouchTargetSizing
    ? layout.useShortElectronicLabel
      ? '[&>button]:min-h-9! [&>button]:min-w-9! [&>button]:px-2!'
      : '[&>button]:min-h-9! [&>button]:min-w-9! [&>button]:px-2.5!'
    : layout.useShortElectronicLabel
      ? '[&>button]:min-h-7! [&>button]:min-w-0! [&>button]:px-2!'
      : '[&>button]:min-h-7! [&>button]:min-w-0! [&>button]:px-2.5!';

  const modeSegmentedClass = useTouchTargetSizing
    ? '[&>button]:min-h-9! [&>button]:min-w-9! [&>button]:px-2.5!'
    : '[&>button]:min-h-7! [&>button]:px-2.5!';

  const displaySourceLabel = formatLeafStructureFolder(sourceLabel);
  const displayElectronicGroupName = formatLeafGroupName(electronicGroupName);

  const headerSpacingClass =
    headerTier === 'compact'
      ? 'gap-1 px-2'
      : headerTier === 'narrow'
        ? 'gap-1.5 px-2'
        : headerTier === 'medium'
          ? 'gap-2 px-2.5'
          : 'gap-2.5 px-3 lg:px-4';

  const leftClusterGapClass =
    headerTier === 'compact' || headerTier === 'narrow' ? 'gap-1.5' : 'gap-2';

  const brandWordmarkSizeClass =
    headerTier === 'compact' || headerTier === 'narrow'
      ? 'text-[1rem]'
      : 'text-[1.125rem]';

  const centerClusterGapClass = headerTier === 'wide' ? 'gap-2' : 'gap-1';

  const rightClusterGapClass =
    headerTier === 'compact' || headerTier === 'narrow' ? 'gap-1' : 'gap-1.5';

  return (
    <header
      data-header-tier={headerTier}
      className={`relative z-40 flex h-13 shrink-0 items-center justify-between border-b border-[var(--color-border)] bg-[var(--color-surface)] ${headerSpacingClass}`}
    >
      {/* Left: Project Tree toggle + Brand wordmark + adaptive typographic context (flex-1 min-w-0 prevents right-side overflow) */}
      <div className={`flex min-w-0 flex-1 items-center ${leftClusterGapClass}`}>
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          onClick={onToggleProjectTree}
          aria-pressed={!zenMode && projectTreeOpen}
          aria-label={t('header.projectTreeAria')}
          title={t('header.projectTreeTitle')}
          data-testid="project-tree-toggle"
          data-touch-target={useTouchTargetSizing ? 'true' : undefined}
          className={`relative shrink-0 ${iconButtonSizeClass} ${
            !zenMode && projectTreeOpen
              ? 'bg-[var(--color-accent-subtle)] text-[var(--color-accent)]'
              : 'text-[var(--color-text)]'
          }`}
        >
          <FolderTree className="h-4 w-4" aria-hidden="true" />
          {hasActiveProject && (
            <span
              aria-label={t('header.projectLoadedDotAria')}
              className="pointer-events-none absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-[var(--color-accent)]"
            />
          )}
        </Button>

        <span
          className={`shrink-0 whitespace-nowrap font-semibold leading-none tracking-[-0.03em] text-[var(--color-text)] ${brandWordmarkSizeClass}`}
        >
          CellStudio
        </span>

        {layout.showLeftContext &&
          (mainView === '3d' ? (
            <>
              <div
                data-testid="header-left-context"
                className="flex min-w-0 flex-1 items-center gap-1.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
              >
                <span
                  title={formula}
                  data-testid="header-formula"
                  className="min-w-0 max-w-[130px] shrink truncate font-medium text-[var(--color-text)] tabular-nums"
                >
                  {formula}
                </span>
                {layout.showLeftSourcePath && (
                  <>
                    <span aria-hidden="true" className="shrink-0">
                      ·
                    </span>
                    <span
                      title={sourceLabel}
                      data-testid="header-source-label"
                      className="min-w-0 shrink-[2] truncate"
                    >
                      {displaySourceLabel}
                    </span>
                  </>
                )}
              </div>

              {isDirty && (
                <span
                  data-testid="modified-badge"
                  className="shrink-0 whitespace-nowrap text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-warning)]"
                >
                  {t('header.modified')}
                </span>
              )}
            </>
          ) : (
            <div
              data-testid="header-electronic-context"
              className="flex min-w-0 flex-1 items-center gap-1.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
            >
              <span
                title={electronicGroupName ?? t('header.electronicEmptyContext')}
                data-testid="header-electronic-group-name"
                className={`min-w-0 max-w-[200px] truncate font-medium ${
                  displayElectronicGroupName
                    ? 'text-[var(--color-text)]'
                    : 'text-[var(--color-text-muted)]'
                }`}
              >
                {displayElectronicGroupName ?? t('header.electronicEmptyContext')}
              </span>
              {layout.showElectronicGapSummary && electronicGapSummary && (
                <>
                  <span aria-hidden="true" className="shrink-0">
                    ·
                  </span>
                  <span
                    data-testid="header-electronic-gap"
                    className="shrink-0 whitespace-nowrap font-medium text-[var(--color-accent)] tabular-nums"
                  >
                    {electronicGapSummary}
                  </span>
                </>
              )}
            </div>
          ))}
      </div>

      {/* Center: 3D-only interaction mode (Inspect / Measure); keeps right cluster horizontally locked */}
      {mainView === '3d' && layout.showInlineInteractionMode && (
        <div
          data-testid="header-center-3d-tools"
          className={`flex shrink-0 items-center ${centerClusterGapClass}`}
        >
          <SegmentedControl
            options={modeOptions}
            value={interactionMode}
            onChange={onToggleMode}
            ariaLabel={t('header.interactionModeAria')}
            size="sm"
            className={modeSegmentedClass}
          />
        </div>
      )}

      {/* Right: Fixed-position [3D | Band & DOS] + Export + progressive inline utilities + overflow More + inspector toggle */}
      <div
        data-testid="header-right-actions"
        className={`flex shrink-0 items-center ${rightClusterGapClass}`}
      >
        <SegmentedControl
          options={viewOptions}
          value={mainView}
          onChange={onChangeMainView}
          ariaLabel={t('header.viewSwitchAria')}
          size="sm"
          className={viewSegmentedClass}
        />

        <div
          ref={exportMenuRef}
          data-testid="header-export-container"
          className="relative shrink-0"
        >
          <Button
            ref={exportTriggerRef}
            variant="primary"
            size="sm"
            iconOnly={!layout.showExportLabel}
            disabled={exportDisabled}
            onClick={() => {
              if (mainView === '3d') {
                setMoreMenuOpen(false);
                setExportMenuOpen((prev) => !prev);
              } else {
                onOpenExport();
              }
            }}
            aria-haspopup={mainView === '3d' ? 'menu' : undefined}
            aria-expanded={mainView === '3d' ? effectiveExportMenuOpen : undefined}
            aria-label={exportAriaLabel}
            title={exportAriaLabel}
            data-testid="header-export-btn"
            data-variant="primary"
            data-touch-target={useTouchTargetSizing ? 'true' : undefined}
            className={
              layout.showExportLabel
                ? useTouchTargetSizing
                  ? 'h-9! min-w-9! px-3!'
                  : 'px-3!'
                : `${iconButtonSizeClass} px-0!`
            }
          >
            <Download
              className={layout.showExportLabel ? 'h-3.5 w-3.5 shrink-0' : 'h-4 w-4 shrink-0'}
              aria-hidden="true"
            />
            {layout.showExportLabel && <span>{t('header.export')}</span>}
          </Button>

          {mainView === '3d' && exportMenuRendered && (
            <div
              ref={exportPopoverRef}
              role="menu"
              aria-label={t('header.exportMenuAria')}
              aria-hidden={!effectiveExportMenuOpen || undefined}
              data-testid="header-export-menu"
              className={`absolute right-0 top-full z-40 mt-1.5 w-64 origin-top-right rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-1 shadow-xl ${
                effectiveExportMenuOpen ? '' : 'pointer-events-none'
              }`.trim()}
            >
              <button
                type="button"
                role="menuitem"
                data-testid="header-export-structure-item"
                onClick={() => {
                  setExportMenuOpen(false);
                  onOpenExport();
                }}
                className="flex min-h-10 w-full items-start gap-2.5 rounded-lg px-3 py-2 text-left transition-[background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)]"
              >
                <FileCode2
                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-text-muted)]"
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-[length:var(--text-body)] font-medium leading-[1.35] text-[var(--color-text)]">
                    {t('header.exportStructureLabel')}
                  </span>
                  <span className="block text-[length:var(--text-sm)] leading-[1.35] text-[var(--color-text-muted)]">
                    {t('header.exportStructureDesc')}
                  </span>
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid="header-export-snapshot-item"
                onClick={() => {
                  setExportMenuOpen(false);
                  onOpenSnapshot();
                }}
                className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left transition-[background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)]"
              >
                <Camera
                  className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]"
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 text-[length:var(--text-body)] font-medium leading-[1.35] text-[var(--color-text)]">
                  {t('header.exportSnapshotLabel')}
                </span>
                <kbd className="shrink-0 rounded border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-1.5 py-0.5 font-mono text-[length:var(--text-sm)] leading-[1.2] text-[var(--color-text-muted)]">
                  Shift+S
                </kbd>
              </button>
            </div>
          )}
        </div>

        {hasAnyInlineUtility && (
          <div
            data-testid="header-inline-utilities"
            className="flex shrink-0 items-center gap-1"
          >
            {layout.showInlineZen && onToggleZenMode && (
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                onClick={onToggleZenMode}
                aria-pressed={zenMode}
                aria-label={zenButtonTitle}
                title={zenButtonTitle}
                data-testid="zen-mode-toggle"
                data-touch-target={useTouchTargetSizing ? 'true' : undefined}
                className={`${iconButtonSizeClass} ${
                  zenMode
                    ? 'bg-[var(--color-accent-subtle)] text-[var(--color-accent)]'
                    : 'text-[var(--color-text)]'
                }`}
              >
                {zenMode ? (
                  <Minimize2 className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Maximize2 className="h-4 w-4" aria-hidden="true" />
                )}
              </Button>
            )}

            {layout.showInlineShortcuts && onOpenShortcuts && (
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                onClick={onOpenShortcuts}
                aria-label={t('header.shortcutsAria')}
                title={t('header.shortcutsTitle')}
                data-testid="shortcuts-modal-trigger"
                data-touch-target={useTouchTargetSizing ? 'true' : undefined}
                className={`${iconButtonSizeClass} text-[var(--color-text)]`}
              >
                <HelpCircle className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}

            {layout.showInlineLocale && (
              <Button
                variant="ghost"
                size="sm"
                onClick={toggleLocale}
                data-testid="locale-toggle"
                data-locale={locale}
                data-touch-target={useTouchTargetSizing ? 'true' : undefined}
                aria-label={t('header.switchLocaleAria')}
                title={t('header.switchLocaleTitle')}
                className={
                  useTouchTargetSizing
                    ? 'h-9! min-w-9! px-2! font-medium text-[var(--color-text)]'
                    : 'h-8! min-w-8! px-2! font-medium text-[var(--color-text)]'
                }
              >
                {t('header.localeLabel')}
              </Button>
            )}

            {layout.showInlineTheme && (
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                onClick={(event) => onToggleTheme(getMouseEventOrigin(event))}
                aria-label={themeToggleLabel}
                title={themeToggleLabel}
                data-testid="theme-toggle"
                data-touch-target={useTouchTargetSizing ? 'true' : undefined}
                className={iconButtonSizeClass}
              >
                {theme === 'dark' ? (
                  <Sun className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Moon className="h-4 w-4" aria-hidden="true" />
                )}
              </Button>
            )}
          </div>
        )}

        {/* Overflow-proof More popup menu (rendered only when at least one action remains tucked) */}
        {shouldRenderMoreMenu && (
          <div ref={moreMenuRef} className="relative shrink-0">
            <Button
              ref={moreTriggerRef}
              variant="ghost"
              size="sm"
              iconOnly
              onClick={() => {
                setExportMenuOpen(false);
                setMoreMenuOpen((prev) => !prev);
              }}
              aria-haspopup="menu"
              aria-expanded={effectiveMoreOpen}
              aria-label={t('header.moreActionsAria')}
              title={t('header.moreActionsAria')}
              data-testid="header-more-btn"
              data-touch-target={useTouchTargetSizing ? 'true' : undefined}
              className={`${iconButtonSizeClass} text-[var(--color-text)]`}
            >
              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
            </Button>

            {moreMenuRendered && (
              <div
                ref={morePopoverRef}
                role="menu"
                aria-label={t('header.moreActionsAria')}
                aria-hidden={!effectiveMoreOpen || undefined}
                className={`absolute right-0 top-full z-40 mt-1.5 w-56 origin-top-right rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-1 shadow-xl ${
                  effectiveMoreOpen ? '' : 'pointer-events-none'
                }`.trim()}
              >
                {mainView === '3d' && layout.showInteractionModeInMore && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onToggleMode(interactionMode === 'measure' ? 'inspect' : 'measure');
                    }}
                    className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[length:var(--text-body)] font-medium leading-[1.4] text-[var(--color-text)] transition-[background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)]"
                  >
                    {interactionMode === 'measure' ? (
                      <MousePointerClick
                        className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]"
                        aria-hidden="true"
                      />
                    ) : (
                      <Ruler
                        className="h-4 w-4 shrink-0 text-[var(--color-warning)]"
                        aria-hidden="true"
                      />
                    )}
                    <span>
                      {interactionMode === 'measure'
                        ? t('header.inspect')
                        : t('header.measure')}
                    </span>
                  </button>
                )}

                {showZenInMore && onToggleZenMode && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onToggleZenMode();
                    }}
                    className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[length:var(--text-body)] font-medium leading-[1.4] text-[var(--color-text)] transition-[background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)]"
                  >
                    {zenMode ? (
                      <Minimize2
                        className="h-4 w-4 shrink-0 text-[var(--color-accent)]"
                        aria-hidden="true"
                      />
                    ) : (
                      <Maximize2
                        className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]"
                        aria-hidden="true"
                      />
                    )}
                    <span>{zenButtonLabel}</span>
                  </button>
                )}

                {showShortcutsInMore && onOpenShortcuts && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onOpenShortcuts();
                    }}
                    className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[length:var(--text-body)] font-medium leading-[1.4] text-[var(--color-text)] transition-[background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)]"
                  >
                    <HelpCircle
                      className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]"
                      aria-hidden="true"
                    />
                    <span>{t('header.shortcutsLabel')}</span>
                  </button>
                )}

                {showLocaleInMore && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      toggleLocale();
                    }}
                    className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[length:var(--text-body)] font-medium leading-[1.4] text-[var(--color-text)] transition-[background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)]"
                  >
                    <Languages
                      className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]"
                      aria-hidden="true"
                    />
                    <span>{t('header.moreSwitchLocale')}</span>
                  </button>
                )}

                {showThemeInMore && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const origin = getElementCenterOrigin(moreTriggerRef.current);
                      onToggleTheme(origin, () => {
                        if (morePopoverRef.current) {
                          morePopoverRef.current.style.visibility = 'hidden';
                        }
                        setMoreMenuOpen(false);
                      });
                    }}
                    className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[length:var(--text-body)] font-medium leading-[1.4] text-[var(--color-text)] transition-[background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)]"
                  >
                    {theme === 'dark' ? (
                      <Sun
                        className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]"
                        aria-hidden="true"
                      />
                    ) : (
                      <Moon
                        className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]"
                        aria-hidden="true"
                      />
                    )}
                    <span>{themeToggleLabel}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Right Inspector Toggle: strictly driven by inspectorMode (docked / overlay-drawer), never md:hidden */}
        {layout.showInlineInspectorToggle && (
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            onClick={onToggleInspector}
            aria-pressed={!zenMode && inspectorOpen}
            aria-label={
              !zenMode && inspectorOpen
                ? t('header.collapseInspectorAria')
                : t('header.expandInspectorAria')
            }
            title={
              !zenMode && inspectorOpen
                ? t('header.hideInspectorTitle')
                : t('header.showInspectorTitle')
            }
            data-testid="inspector-toggle"
            data-touch-target={useTouchTargetSizing ? 'true' : undefined}
            className={`shrink-0 ${iconButtonSizeClass} ${
              !zenMode && inspectorOpen && inspectorMode === 'overlay-drawer'
                ? 'bg-[var(--color-accent-subtle)] text-[var(--color-accent)]'
                : 'text-[var(--color-text)]'
            }`}
          >
            {!zenMode && inspectorOpen ? (
              <PanelRightClose className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelRightOpen className="h-4 w-4" aria-hidden="true" />
            )}
          </Button>
        )}
      </div>
    </header>
  );
}
