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
  readonly desktopInspectorOpen: boolean;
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
  readonly onToggleDesktopInspector: () => void;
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
  desktopInspectorOpen,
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
  onToggleDesktopInspector,
}: AppHeaderProps) {
  const { locale, toggleLocale, t } = useI18n();
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const moreTriggerRef = useRef<HTMLButtonElement | null>(null);
  const { isRendered: moreMenuRendered, popoverRef: morePopoverRef } =
    usePopoverMotion<HTMLDivElement>(moreMenuOpen);

  useEffect(() => {
    if (!moreMenuOpen) return;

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
  }, [moreMenuOpen]);

  const viewOptions: readonly SegmentedControlOption<MainCanvasView>[] = [
    {
      value: '3d',
      ariaLabel: t('header.view3d'),
      title: t('header.view3d'),
      label: (
        <span className="inline-flex items-center gap-1">
          <Box className="hidden h-3.5 w-3.5 shrink-0 sm:inline" aria-hidden="true" />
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
          <Activity className="hidden h-3.5 w-3.5 shrink-0 sm:inline" aria-hidden="true" />
          <span className="sm:hidden">{t('header.viewElectronicShort')}</span>
          <span className="hidden sm:inline">{t('header.viewElectronic')}</span>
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
          <MousePointerClick className="h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
          <span className="hidden md:inline">{t('header.inspect')}</span>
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
            className={`h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5 ${
              interactionMode === 'measure' ? 'text-[var(--color-warning)]' : ''
            }`}
            aria-hidden="true"
          />
          <span className="hidden md:inline">{t('header.measure')}</span>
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

  return (
    <header className="relative z-40 flex h-13 shrink-0 items-center justify-between gap-1.5 border-b border-[var(--color-border)] bg-[var(--color-surface)] px-2 sm:gap-2.5 sm:px-4">
      {/* Left: Project Tree toggle + Brand wordmark + view-adaptive typographic context (>= lg) */}
      <div className="flex min-w-0 shrink-0 items-center gap-1.5 sm:gap-2.5">
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          onClick={onToggleProjectTree}
          aria-pressed={!zenMode && projectTreeOpen}
          aria-label={t('header.projectTreeAria')}
          title={t('header.projectTreeTitle')}
          data-testid="project-tree-toggle"
          className={`relative h-9! min-w-9! w-9! sm:h-8! sm:min-w-8! sm:w-8! ${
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

        <span className="shrink-0 whitespace-nowrap text-[1rem] font-semibold leading-none tracking-[-0.03em] text-[var(--color-text)] sm:text-[1.125rem]">
          CellStudio
        </span>

        {mainView === '3d' ? (
          <>
            <div className="hidden min-w-0 items-center gap-1.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] lg:flex">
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
                className="hidden shrink-0 whitespace-nowrap text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-warning)] lg:inline"
              >
                {t('header.modified')}
              </span>
            )}
          </>
        ) : (
          <div
            data-testid="header-electronic-context"
            className="hidden min-w-0 items-center gap-1.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] lg:flex"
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
        )}
      </div>

      {/* Center: Main View switcher (3D / Band & DOS) + same-material jump (>= sm) + 3D Inspect / Measure (>= sm) */}
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <SegmentedControl
          options={viewOptions}
          value={mainView}
          onChange={onChangeMainView}
          ariaLabel={t('header.viewSwitchAria')}
          size="sm"
          className="[&>button]:min-h-9! [&>button]:min-w-9! [&>button]:px-2! sm:[&>button]:min-h-7! sm:[&>button]:min-w-0! sm:[&>button]:px-2.5!"
        />

        {crossViewJumpTarget && (
          <div className="hidden shrink-0 sm:flex">
            <Button
              variant="secondary"
              size="sm"
              onClick={crossViewJumpTarget.onJump}
              aria-label={crossViewJumpTarget.title}
              title={crossViewJumpTarget.title}
              data-testid="cross-view-jump-btn"
              className="max-w-[152px] gap-1! px-2.5!"
            >
              {crossViewJumpTarget.targetView === 'electronic' ? (
                <Activity className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent)]" aria-hidden="true" />
              ) : (
                <Box className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent)]" aria-hidden="true" />
              )}
              <span className="truncate">{crossViewJumpTarget.label}</span>
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-muted)]" aria-hidden="true" />
            </Button>
          </div>
        )}

        {mainView === '3d' && (
          <div className="hidden shrink-0 sm:block">
            <SegmentedControl
              options={modeOptions}
              value={interactionMode}
              onChange={onToggleMode}
              ariaLabel={t('header.interactionModeAria')}
              size="sm"
              className="[&>button]:min-h-7! [&>button]:px-2.5!"
            />
          </div>
        )}
      </div>

      {/* Right: Secondary utilities + single Primary Export CTA + Zen/Locale/Theme / mobile More menu */}
      <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
        <Button
          variant="secondary"
          size="sm"
          onClick={onOpenImport}
          aria-label={t('header.importAria')}
          title={t('header.importAria')}
          className="h-9! min-w-9! w-9! px-0! sm:h-auto! sm:min-w-0! sm:w-auto! sm:px-3!"
        >
          <FolderOpen className="h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">{t('header.import')}</span>
        </Button>

        {mainView === '3d' && (
          <div className="hidden shrink-0 sm:flex">
            <Button
              variant="secondary"
              size="sm"
              onClick={onOpenSnapshot}
              aria-label={t('header.snapshotAria')}
              title={t('header.snapshotAria')}
              className="w-8! px-0! lg:w-auto! lg:px-3!"
            >
              <Camera className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden lg:inline">{t('header.snapshot')}</span>
            </Button>
          </div>
        )}

        <Button
          variant="primary"
          size="sm"
          disabled={exportDisabled}
          onClick={onOpenExport}
          aria-label={exportAriaLabel}
          title={exportAriaLabel}
          data-testid="header-export-btn"
          className="h-9! min-w-9! px-2.5! sm:h-auto! sm:min-w-0! sm:px-3!"
        >
          <Download className="hidden h-3.5 w-3.5 shrink-0 sm:block" aria-hidden="true" />
          <span>{t('header.export')}</span>
        </Button>

        <div className="hidden shrink-0 items-center gap-1 sm:flex">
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
              className={`w-8! ${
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
              className="w-8! text-[var(--color-text)]"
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
            className="min-w-8! px-2! font-medium text-[var(--color-text)]"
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
            className="w-8!"
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Moon className="h-4 w-4" aria-hidden="true" />
            )}
          </Button>
        </div>

        {/* Mobile (< 640px): Accessible More popup menu for Jump, Mode, Snapshot, Zen, Language, and Theme */}
        <div ref={moreMenuRef} className="relative shrink-0 sm:hidden">
          <Button
            ref={moreTriggerRef}
            variant="ghost"
            size="sm"
            iconOnly
            onClick={() => setMoreMenuOpen((prev) => !prev)}
            aria-haspopup="menu"
            aria-expanded={moreMenuOpen}
            aria-label={t('header.moreActionsAria')}
            title={t('header.moreActionsAria')}
            className="h-9! min-w-9! w-9! text-[var(--color-text)]"
          >
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          </Button>

          {moreMenuRendered && (
            <div
              ref={morePopoverRef}
              role="menu"
              aria-label={t('header.moreActionsAria')}
              aria-hidden={!moreMenuOpen || undefined}
              className={`absolute right-0 top-full z-40 mt-1.5 w-56 origin-top-right rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-1 shadow-xl ${
                moreMenuOpen ? '' : 'pointer-events-none'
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

              {mainView === '3d' && (
                <>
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

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onOpenSnapshot();
                    }}
                    className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[length:var(--text-body)] font-medium leading-[1.4] text-[var(--color-text)] transition-[background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)]"
                  >
                    <Camera className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" aria-hidden="true" />
                    <span>{t('header.snapshot')}</span>
                  </button>
                </>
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
                  <Sun className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" aria-hidden="true" />
                ) : (
                  <Moon className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" aria-hidden="true" />
                )}
                <span>{themeToggleLabel}</span>
              </button>
            </div>
          )}
        </div>

        <div className="hidden shrink-0 md:flex">
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            onClick={onToggleDesktopInspector}
            aria-label={
              !zenMode && desktopInspectorOpen
                ? t('header.collapseInspectorAria')
                : t('header.expandInspectorAria')
            }
            title={
              !zenMode && desktopInspectorOpen
                ? t('header.hideInspectorTitle')
                : t('header.showInspectorTitle')
            }
          >
            {!zenMode && desktopInspectorOpen ? (
              <PanelRightClose className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelRightOpen className="h-4 w-4" aria-hidden="true" />
            )}
          </Button>
        </div>
      </div>
    </header>
  );
}
