import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Box,
  Camera,
  Download,
  FolderOpen,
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

export interface CrossViewJumpTarget {
  readonly label: string;
  readonly title: string;
  readonly targetView: MainCanvasView;
  readonly onJump: () => void;
}

export interface AppHeaderLayoutFlags {
  readonly showLeftContext: boolean;
  readonly showInlineCrossViewJump: boolean;
  readonly showInlineInteractionMode: boolean;
  readonly showInteractionModeLabels: boolean;
  readonly showInlineSnapshot: boolean;
  readonly showInlineUtilities: boolean;
  readonly showMoreMenu: boolean;
  readonly showInteractionModeInMore: boolean;
  readonly showInlineInspectorToggle: boolean;
  readonly useShortElectronicLabel: boolean;
  readonly showImportLabel: boolean;
}

/**
 * Pure layout allocation helper for the three-tier overflow-proof AppHeader.
 * Decouples header density from CSS width breakpoints so tablets and narrow
 * desktop windows never overflow or hide required drawer toggles.
 */
export function resolveAppHeaderLayout(
  headerTier: HeaderTier,
  inspectorMode: InspectorMode,
): AppHeaderLayoutFlags {
  const isCompact = headerTier === 'compact';
  const isWide = headerTier === 'wide';
  return {
    showLeftContext: isWide,
    showInlineCrossViewJump: isWide,
    showInlineInteractionMode: !isCompact,
    showInteractionModeLabels: isWide,
    showInlineSnapshot: isWide,
    showInlineUtilities: isWide,
    showMoreMenu: !isWide,
    showInteractionModeInMore: isCompact,
    showInlineInspectorToggle:
      inspectorMode === 'docked' || inspectorMode === 'overlay-drawer',
    useShortElectronicLabel: isCompact,
    showImportLabel: !isCompact,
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
  readonly crossViewJumpTarget?: CrossViewJumpTarget | null;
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
  readonly onOpenImport: () => void;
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
  crossViewJumpTarget = null,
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
  onOpenImport,
  onOpenSnapshot,
  onOpenExport,
  onToggleTheme,
  onToggleInspector,
}: AppHeaderProps) {
  const { locale, toggleLocale, t } = useI18n();
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const moreTriggerRef = useRef<HTMLButtonElement | null>(null);

  const layout = resolveAppHeaderLayout(headerTier, inspectorMode);
  const effectiveMoreOpen = layout.showMoreMenu && moreMenuOpen;

  const { isRendered: moreMenuRendered, popoverRef: morePopoverRef } =
    usePopoverMotion<HTMLDivElement>(effectiveMoreOpen);

  useEffect(() => {
    if (!layout.showMoreMenu && moreMenuOpen) {
      setMoreMenuOpen(false);
    }
  }, [layout.showMoreMenu, moreMenuOpen]);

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

  return (
    <header
      data-header-tier={headerTier}
      className={`relative z-40 flex h-13 shrink-0 items-center justify-between border-b border-[var(--color-border)] bg-[var(--color-surface)] ${
        headerTier === 'compact' ? 'gap-1.5 px-2' : 'gap-2.5 px-3 lg:px-4'
      }`}
    >
      {/* Left: Project Tree toggle + Brand wordmark + wide-only typographic context (flex-1 min-w-0 prevents right-side overflow) */}
      <div
        className={`flex min-w-0 flex-1 items-center ${
          headerTier === 'compact' ? 'gap-1.5' : 'gap-2.5'
        }`}
      >
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          onClick={onToggleProjectTree}
          aria-pressed={!zenMode && projectTreeOpen}
          aria-label={t('header.projectTreeAria')}
          title={t('header.projectTreeTitle')}
          data-testid="project-tree-toggle"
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
          className={`shrink-0 whitespace-nowrap font-semibold leading-none tracking-[-0.03em] text-[var(--color-text)] ${
            headerTier === 'compact' ? 'text-[1rem]' : 'text-[1.125rem]'
          }`}
        >
          CellStudio
        </span>

        {layout.showLeftContext &&
          (mainView === '3d' ? (
            <>
              <div className="flex min-w-0 items-center gap-1.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                <span className="max-w-[130px] truncate font-medium text-[var(--color-text)] tabular-nums">
                  {formula}
                </span>
                <span aria-hidden="true" className="hidden xl:inline">
                  ·
                </span>
                <span title={sourceLabel} className="hidden max-w-[150px] truncate xl:inline">
                  {sourceLabel}
                </span>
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
              className="flex min-w-0 items-center gap-1.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
            >
              <span
                title={electronicGroupName ?? t('header.electronicEmptyContext')}
                className={`max-w-[150px] truncate font-medium ${
                  electronicGroupName
                    ? 'text-[var(--color-text)]'
                    : 'text-[var(--color-text-muted)]'
                }`}
              >
                {electronicGroupName ?? t('header.electronicEmptyContext')}
              </span>
              {electronicGapSummary && (
                <>
                  <span aria-hidden="true" className="hidden xl:inline">
                    ·
                  </span>
                  <span className="hidden shrink-0 whitespace-nowrap font-medium text-[var(--color-accent)] tabular-nums xl:inline">
                    {electronicGapSummary}
                  </span>
                </>
              )}
            </div>
          ))}
      </div>

      {/* Center: Main View switcher (3D / Band & DOS) + wide same-material jump + medium/wide Inspect / Measure */}
      <div
        className={`flex shrink-0 items-center ${
          headerTier === 'compact' ? 'gap-1.5' : 'gap-2'
        }`}
      >
        <SegmentedControl
          options={viewOptions}
          value={mainView}
          onChange={onChangeMainView}
          ariaLabel={t('header.viewSwitchAria')}
          size="sm"
          className={viewSegmentedClass}
        />

        {layout.showInlineCrossViewJump && crossViewJumpTarget && (
          <Button
            variant="secondary"
            size="sm"
            onClick={crossViewJumpTarget.onJump}
            aria-label={crossViewJumpTarget.title}
            title={crossViewJumpTarget.title}
            data-testid="cross-view-jump-btn"
            className={`max-w-[136px] shrink-0 gap-1! px-2.5! xl:max-w-[152px] ${
              useTouchTargetSizing ? 'h-9!' : ''
            }`}
          >
            {crossViewJumpTarget.targetView === 'electronic' ? (
              <Activity
                className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent)]"
                aria-hidden="true"
              />
            ) : (
              <Box
                className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent)]"
                aria-hidden="true"
              />
            )}
            <span className="truncate">{crossViewJumpTarget.label}</span>
            <ArrowUpRight
              className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-muted)]"
              aria-hidden="true"
            />
          </Button>
        )}

        {mainView === '3d' && layout.showInlineInteractionMode && (
          <SegmentedControl
            options={modeOptions}
            value={interactionMode}
            onChange={onToggleMode}
            ariaLabel={t('header.interactionModeAria')}
            size="sm"
            className={modeSegmentedClass}
          />
        )}
      </div>

      {/* Right: Import + wide Snapshot + primary Export + wide utilities or compact/medium More menu + inspector toggle */}
      <div
        className={`flex shrink-0 items-center ${
          headerTier === 'compact' ? 'gap-1' : 'gap-1.5'
        }`}
      >
        <Button
          variant="secondary"
          size="sm"
          iconOnly={!layout.showImportLabel}
          onClick={onOpenImport}
          aria-label={t('header.importAria')}
          title={t('header.importAria')}
          data-testid="header-import-btn"
          className={
            layout.showImportLabel
              ? useTouchTargetSizing
                ? 'h-9! px-3!'
                : 'px-3!'
              : `${iconButtonSizeClass} px-0!`
          }
        >
          <FolderOpen
            className={layout.showImportLabel ? 'h-3.5 w-3.5 shrink-0' : 'h-4 w-4 shrink-0'}
            aria-hidden="true"
          />
          {layout.showImportLabel && <span>{t('header.import')}</span>}
        </Button>

        {mainView === '3d' && layout.showInlineSnapshot && (
          <Button
            variant="secondary"
            size="sm"
            onClick={onOpenSnapshot}
            aria-label={t('header.snapshotAria')}
            title={t('header.snapshotAria')}
            data-testid="header-snapshot-btn"
            className={
              useTouchTargetSizing
                ? 'h-9! w-9! px-0! xl:w-auto! xl:px-3!'
                : 'w-8! px-0! xl:w-auto! xl:px-3!'
            }
          >
            <Camera className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden xl:inline">{t('header.snapshot')}</span>
          </Button>
        )}

        <Button
          variant="primary"
          size="sm"
          disabled={exportDisabled}
          onClick={onOpenExport}
          aria-label={exportAriaLabel}
          title={exportAriaLabel}
          data-testid="header-export-btn"
          className={
            useTouchTargetSizing
              ? layout.showImportLabel
                ? 'h-9! min-w-9! px-3!'
                : 'h-9! min-w-9! px-2.5!'
              : layout.showImportLabel
                ? 'px-3!'
                : 'h-8! min-w-8! px-2.5!'
          }
        >
          {layout.showImportLabel && (
            <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>{t('header.export')}</span>
        </Button>

        {layout.showInlineUtilities && (
          <div className="flex shrink-0 items-center gap-1">
            {onToggleZenMode && (
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                onClick={onToggleZenMode}
                aria-pressed={zenMode}
                aria-label={zenButtonTitle}
                title={zenButtonTitle}
                data-testid="zen-mode-toggle"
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

            {onOpenShortcuts && (
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                onClick={onOpenShortcuts}
                aria-label={t('header.shortcutsAria')}
                title={t('header.shortcutsTitle')}
                data-testid="shortcuts-modal-trigger"
                className={`${iconButtonSizeClass} text-[var(--color-text)]`}
              >
                <HelpCircle className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}

            <Button
              variant="ghost"
              size="sm"
              onClick={toggleLocale}
              data-testid="locale-toggle"
              data-locale={locale}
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

            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={(event) => onToggleTheme(getMouseEventOrigin(event))}
              aria-label={themeToggleLabel}
              title={themeToggleLabel}
              className={iconButtonSizeClass}
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
          </div>
        )}

        {/* Compact / Medium tiers (< 1024px): Overflow-proof More popup menu */}
        {layout.showMoreMenu && (
          <div ref={moreMenuRef} className="relative shrink-0">
            <Button
              ref={moreTriggerRef}
              variant="ghost"
              size="sm"
              iconOnly
              onClick={() => setMoreMenuOpen((prev) => !prev)}
              aria-haspopup="menu"
              aria-expanded={effectiveMoreOpen}
              aria-label={t('header.moreActionsAria')}
              title={t('header.moreActionsAria')}
              data-testid="header-more-btn"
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
                {crossViewJumpTarget && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      crossViewJumpTarget.onJump();
                    }}
                    className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[length:var(--text-body)] font-medium leading-[1.4] text-[var(--color-text)] transition-[background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)]"
                  >
                    {crossViewJumpTarget.targetView === 'electronic' ? (
                      <Activity
                        className="h-4 w-4 shrink-0 text-[var(--color-accent)]"
                        aria-hidden="true"
                      />
                    ) : (
                      <Box
                        className="h-4 w-4 shrink-0 text-[var(--color-accent)]"
                        aria-hidden="true"
                      />
                    )}
                    <span className="truncate">{crossViewJumpTarget.title}</span>
                  </button>
                )}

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

                {mainView === '3d' && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onOpenSnapshot();
                    }}
                    className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[length:var(--text-body)] font-medium leading-[1.4] text-[var(--color-text)] transition-[background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)]"
                  >
                    <Camera
                      className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]"
                      aria-hidden="true"
                    />
                    <span>{t('header.snapshot')}</span>
                  </button>
                )}

                {onToggleZenMode && (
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

                {onOpenShortcuts && (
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
