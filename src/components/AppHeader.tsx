import {
  Camera,
  Download,
  FolderOpen,
  Moon,
  MousePointerClick,
  PanelRightClose,
  PanelRightOpen,
  Ruler,
  Sun,
} from 'lucide-react';
import type { InteractionMode } from '../editor';
import { useI18n } from '../i18n';
import type { ThemeMode } from '../viewer';
import { Button, SegmentedControl, type SegmentedControlOption } from './ui';

export interface AppHeaderProps {
  readonly formula: string;
  readonly sourceLabel: string;
  readonly isDirty: boolean;
  readonly interactionMode: InteractionMode;
  readonly theme: ThemeMode;
  readonly desktopInspectorOpen: boolean;
  readonly onToggleMode: (mode: InteractionMode) => void;
  readonly onOpenImport: () => void;
  readonly onOpenSnapshot: () => void;
  readonly onOpenExport: () => void;
  readonly onToggleTheme: () => void;
  readonly onToggleDesktopInspector: () => void;
}

export function AppHeader({
  formula,
  sourceLabel,
  isDirty,
  interactionMode,
  theme,
  desktopInspectorOpen,
  onToggleMode,
  onOpenImport,
  onOpenSnapshot,
  onOpenExport,
  onToggleTheme,
  onToggleDesktopInspector,
}: AppHeaderProps) {
  const { locale, toggleLocale, t } = useI18n();

  const modeOptions: readonly SegmentedControlOption<InteractionMode>[] = [
    {
      value: 'inspect',
      ariaLabel: t('header.inspectAria'),
      title: t('header.inspectTitle'),
      label: (
        <span className="inline-flex items-center gap-1.5">
          <MousePointerClick className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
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
            className={`h-3.5 w-3.5 shrink-0 ${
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
    <header className="z-20 flex h-13 shrink-0 items-center justify-between gap-1 border-b border-[var(--color-border)] bg-[var(--color-surface)] px-1.5 sm:gap-3 sm:px-4">
      {/* Left: Brand wordmark + plain typographic structure & source + Modified state */}
      <div className="flex min-w-0 shrink-0 items-center gap-1 sm:gap-3">
        <span className="shrink-0 whitespace-nowrap text-[1.0625rem] font-semibold leading-none tracking-[-0.03em] text-[var(--color-text)] sm:text-[1.125rem]">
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
            className="shrink-0 whitespace-nowrap text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-warning)] sm:font-semibold"
          >
            {t('header.modified')}
          </span>
        )}
      </div>

      {/* Center: Inspect / Measure segmented switcher */}
      <div className="shrink-0">
        <SegmentedControl
          options={modeOptions}
          value={interactionMode}
          onChange={onToggleMode}
          ariaLabel={t('header.interactionModeAria')}
          size="sm"
          className="[&>button]:px-1.5! sm:[&>button]:px-2.5!"
        />
      </div>

      {/* Right: Secondary utilities + single Primary Export CTA + locale, theme & inspector toggles */}
      <div className="flex shrink-0 items-center gap-0.5 sm:gap-1.5">
        <Button
          variant="secondary"
          size="sm"
          onClick={onOpenImport}
          aria-label={t('header.importAria')}
          title={t('header.importAria')}
          className="w-7! px-0! sm:w-auto! sm:px-3!"
        >
          <FolderOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline">{t('header.import')}</span>
        </Button>

        <Button
          variant="secondary"
          size="sm"
          onClick={onOpenSnapshot}
          aria-label={t('header.snapshotAria')}
          title={t('header.snapshotAria')}
          className="w-7! px-0! lg:w-auto! lg:px-3!"
        >
          <Camera className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="hidden lg:inline">{t('header.snapshot')}</span>
        </Button>

        <Button
          variant="primary"
          size="sm"
          onClick={onOpenExport}
          aria-label={t('header.exportAria')}
          className="px-1.5! sm:px-3!"
        >
          <Download className="hidden h-3.5 w-3.5 shrink-0 sm:block" aria-hidden="true" />
          <span>{t('header.export')}</span>
        </Button>

        <Button
          variant="ghost"
          size="sm"
          onClick={toggleLocale}
          data-testid="locale-toggle"
          data-locale={locale}
          aria-label={t('header.switchLocaleAria')}
          title={t('header.switchLocaleTitle')}
          className="min-w-7! px-1! font-medium text-[var(--color-text)] sm:px-2!"
        >
          {t('header.localeLabel')}
        </Button>

        <Button
          variant="ghost"
          size="sm"
          iconOnly
          onClick={onToggleTheme}
          aria-label={themeToggleLabel}
          title={themeToggleLabel}
          className="w-7! sm:w-8!"
        >
          {theme === 'dark' ? (
            <Sun className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4" aria-hidden="true" />
          )}
        </Button>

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
