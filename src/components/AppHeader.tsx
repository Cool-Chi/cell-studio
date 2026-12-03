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
  const modeOptions: readonly SegmentedControlOption<InteractionMode>[] = [
    {
      value: 'inspect',
      ariaLabel: 'Inspect mode',
      title: 'Inspect and select atoms',
      label: (
        <span className="inline-flex items-center gap-1.5">
          <MousePointerClick className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="hidden md:inline">Inspect</span>
        </span>
      ),
    },
    {
      value: 'measure',
      ariaLabel: 'Measure mode',
      title: 'Measure bond lengths and angles',
      label: (
        <span className="inline-flex items-center gap-1.5">
          <Ruler
            className={`h-3.5 w-3.5 shrink-0 ${
              interactionMode === 'measure' ? 'text-[var(--color-warning)]' : ''
            }`}
            aria-hidden="true"
          />
          <span className="hidden md:inline">Measure</span>
        </span>
      ),
    },
  ];

  return (
    <header className="z-20 flex h-13 shrink-0 items-center justify-between gap-1 border-b border-[var(--color-border)] bg-[var(--color-surface)] px-2 sm:gap-3 sm:px-4">
      {/* Left: Brand wordmark + plain typographic structure & source + Modified state */}
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-3">
        <span className="shrink-0 whitespace-nowrap text-[1.125rem] font-semibold leading-none tracking-[-0.03em] text-[var(--color-text)]">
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
            Modified
          </span>
        )}
      </div>

      {/* Center: Inspect / Measure segmented switcher */}
      <div className="shrink-0">
        <SegmentedControl
          options={modeOptions}
          value={interactionMode}
          onChange={onToggleMode}
          ariaLabel="Interaction mode"
          size="sm"
          className="[&>button]:px-1.5! sm:[&>button]:px-2.5!"
        />
      </div>

      {/* Right: Secondary utilities + single Primary Export CTA + theme & inspector toggles */}
      <div className="flex shrink-0 items-center gap-0.5 sm:gap-1.5">
        <Button
          variant="secondary"
          size="sm"
          onClick={onOpenImport}
          aria-label="Import structure or project"
          title="Import structure or project"
          className="w-8 px-0! sm:w-auto sm:px-3!"
        >
          <FolderOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline">Import</span>
        </Button>

        <Button
          variant="secondary"
          size="sm"
          onClick={onOpenSnapshot}
          aria-label="Export PNG snapshot"
          title="Export PNG snapshot"
          className="w-8 px-0! lg:w-auto lg:px-3!"
        >
          <Camera className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="hidden lg:inline">Snapshot</span>
        </Button>

        <Button
          variant="primary"
          size="sm"
          onClick={onOpenExport}
          aria-label="Export structure or project"
          className="px-2! sm:px-3!"
        >
          <Download className="hidden h-3.5 w-3.5 shrink-0 sm:block" aria-hidden="true" />
          <span>Export</span>
        </Button>

        <Button
          variant="ghost"
          size="sm"
          iconOnly
          onClick={onToggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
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
            aria-label={desktopInspectorOpen ? 'Collapse inspector panel' : 'Expand inspector panel'}
            title={desktopInspectorOpen ? 'Hide inspector' : 'Show inspector'}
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
