import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Download,
  FolderOpen,
  FolderTree,
  Languages,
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

export interface AppHeaderProps {
  readonly formula: string;
  readonly sourceLabel: string;
  readonly isDirty: boolean;
  readonly interactionMode: InteractionMode;
  readonly theme: ThemeMode;
  readonly desktopInspectorOpen: boolean;
  readonly projectTreeOpen: boolean;
  readonly hasActiveProject: boolean;
  readonly onToggleMode: (mode: InteractionMode) => void;
  readonly onToggleProjectTree: () => void;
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
  interactionMode,
  theme,
  desktopInspectorOpen,
  projectTreeOpen,
  hasActiveProject,
  onToggleMode,
  onToggleProjectTree,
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

  return (
    <header className="relative z-40 flex h-13 shrink-0 items-center justify-between gap-1.5 border-b border-[var(--color-border)] bg-[var(--color-surface)] px-2 sm:gap-3 sm:px-4">
      {/* Left: Project Tree toggle + Brand wordmark + plain typographic structure & source (>= sm) */}
      <div className="flex min-w-0 shrink-0 items-center gap-1.5 sm:gap-2.5">
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          onClick={onToggleProjectTree}
          aria-pressed={projectTreeOpen}
          aria-label={t('header.projectTreeAria')}
          title={t('header.projectTreeTitle')}
          data-testid="project-tree-toggle"
          className={`relative h-9! min-w-9! w-9! sm:h-8! sm:min-w-8! sm:w-8! ${
            projectTreeOpen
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

        <div className="hidden min-w-0 items-center gap-1.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] sm:flex">
          <span className="max-w-[140px] truncate font-medium text-[var(--color-text)] tabular-nums">
            {formula}
          </span>
          <span aria-hidden="true" className="hidden lg:inline">
            ·
          </span>
          <span title={sourceLabel} className="hidden max-w-[160px] truncate lg:inline">
            {sourceLabel}
          </span>
        </div>

        {isDirty && (
          <span
            data-testid="modified-badge"
            className="hidden shrink-0 whitespace-nowrap text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-warning)] sm:inline"
          >
            {t('header.modified')}
          </span>
        )}
      </div>

      {/* Center: Inspect / Measure segmented switcher (>= 36px touch targets on < sm) */}
      <div className="shrink-0">
        <SegmentedControl
          options={modeOptions}
          value={interactionMode}
          onChange={onToggleMode}
          ariaLabel={t('header.interactionModeAria')}
          size="sm"
          className="[&>button]:min-h-9! [&>button]:min-w-9! [&>button]:px-2.5! sm:[&>button]:min-h-7! sm:[&>button]:min-w-0! sm:[&>button]:px-2.5!"
        />
      </div>

      {/* Right: Secondary utilities + single Primary Export CTA + desktop toggles / mobile More menu */}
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

        <Button
          variant="primary"
          size="sm"
          onClick={onOpenExport}
          aria-label={t('header.exportAria')}
          className="h-9! min-w-9! px-2.5! sm:h-auto! sm:min-w-0! sm:px-3!"
        >
          <Download className="hidden h-3.5 w-3.5 shrink-0 sm:block" aria-hidden="true" />
          <span>{t('header.export')}</span>
        </Button>

        <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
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

        {/* Mobile (< 640px): Accessible More popup menu for Snapshot, Language, and Theme */}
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
              className={`absolute right-0 top-full z-40 mt-1.5 w-52 origin-top-right rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-1 shadow-xl ${
                moreMenuOpen ? '' : 'pointer-events-none'
              }`.trim()}
            >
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
              desktopInspectorOpen
                ? t('header.collapseInspectorAria')
                : t('header.expandInspectorAria')
            }
            title={
              desktopInspectorOpen
                ? t('header.hideInspectorTitle')
                : t('header.showInspectorTitle')
            }
          >
            {desktopInspectorOpen ? (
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
