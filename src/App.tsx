import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  FolderOpen,
  Moon,
  MousePointerClick,
  PanelRightClose,
  PanelRightOpen,
  RotateCcw,
  Ruler,
  Sun,
  Upload,
} from 'lucide-react';
import { PoscarParseError, parsePoscar, type StructureState } from './core';
import {
  DEFAULT_SAMPLE_ID,
  DEFAULT_VIEWER_SETTINGS,
  buildRenderScene,
  getSampleById,
  loadSampleStructure,
  type AxisPreset,
  type HitCandidate,
  type RenderAtomInstance,
  type ViewerSettings,
} from './viewer';
import type { PickScreenPoint } from './renderer';
import {
  HitDisambiguationMenu,
  ImportModal,
  InspectorPanel,
  ViewportCanvas,
  WarningBanner,
  type ParseErrorState,
  type ViewportCanvasHandle,
} from './components';

type InteractionMode = 'view' | 'measure';
type BaseAxis = 'a' | 'b' | 'c' | 'a*' | 'b*' | 'c*';

const AXIS_BUTTONS: readonly BaseAxis[] = ['a', 'b', 'c', 'a*', 'b*', 'c*'];
const SUBSCRIPT_DIGITS = ['₀', '₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉'] as const;

function toSubscript(n: number): string {
  return String(n)
    .split('')
    .map((ch) => SUBSCRIPT_DIGITS[Number(ch)] ?? ch)
    .join('');
}

function formatChemicalFormula(state: StructureState): string {
  const counts = new Map<string, number>();
  for (const atom of state.atoms) {
    counts.set(atom.element, (counts.get(atom.element) ?? 0) + 1);
  }
  if (counts.size === 0) return 'Empty Cell';
  return Array.from(counts.entries())
    .map(([el, count]) => (count === 1 ? el : `${el}${toSubscript(count)}`))
    .join('');
}

interface DisambiguationState {
  readonly candidates: readonly HitCandidate[];
  readonly x: number;
  readonly y: number;
}

export function App() {
  const [structure, setStructure] = useState<StructureState>(() =>
    loadSampleStructure(DEFAULT_SAMPLE_ID),
  );
  const [structureKey, setStructureKey] = useState<number>(1);
  const [activeSampleId, setActiveSampleId] = useState<string | null>(DEFAULT_SAMPLE_ID);
  const [sourceLabel, setSourceLabel] = useState<string>(
    () => getSampleById(DEFAULT_SAMPLE_ID).name,
  );
  const [settings, setSettings] = useState<ViewerSettings>(DEFAULT_VIEWER_SETTINGS);

  const [interactionMode, setInteractionMode] = useState<InteractionMode>('view');
  const [selectedInstanceKey, setSelectedInstanceKey] = useState<string | null>(null);
  const [measurementKeys, setMeasurementKeys] = useState<readonly string[]>([]);
  const [disambiguation, setDisambiguation] = useState<DisambiguationState | null>(null);

  const [activeAxisPreset, setActiveAxisPreset] = useState<AxisPreset | null>(null);
  const [importOpen, setImportOpen] = useState<boolean>(false);
  const [desktopInspectorOpen, setDesktopInspectorOpen] = useState<boolean>(true);
  const [parseError, setParseError] = useState<ParseErrorState | null>(null);
  const [windowDragActive, setWindowDragActive] = useState<boolean>(false);

  const viewportRef = useRef<ViewportCanvasHandle | null>(null);
  const dragCounterRef = useRef<number>(0);

  // Sync Tailwind v4 `.dark` class and PWA theme-color meta tag with ViewerSettings.theme
  useEffect(() => {
    const isDark = settings.theme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) {
      meta.content = isDark ? '#0f172a' : '#f8fafc';
    }
  }, [settings.theme]);

  // Pure deterministic visual projection
  const sceneData = useMemo(
    () => buildRenderScene(structure, settings),
    [structure, settings],
  );

  const formula = useMemo(() => formatChemicalFormula(structure), [structure]);

  const atomByKey = useMemo(
    () => new Map(sceneData.atoms.map((a) => [a.instanceKey, a])),
    [sceneData.atoms],
  );

  const selectedAtom: RenderAtomInstance | null = useMemo(
    () => (selectedInstanceKey ? atomByKey.get(selectedInstanceKey) ?? null : null),
    [selectedInstanceKey, atomByKey],
  );

  const measurementAtoms: readonly RenderAtomInstance[] = useMemo(() => {
    const resolved: RenderAtomInstance[] = [];
    for (const key of measurementKeys) {
      const atom = atomByKey.get(key);
      if (atom) resolved.push(atom);
    }
    return resolved;
  }, [measurementKeys, atomByKey]);

  const selectedKeys = useMemo(
    () => (selectedAtom ? [selectedAtom.instanceKey] : []),
    [selectedAtom],
  );

  const applyNewStructure = useCallback(
    (next: StructureState, label: string, sampleId: string | null) => {
      setStructure(next);
      setStructureKey((k) => k + 1);
      setSourceLabel(label);
      setActiveSampleId(sampleId);
      setSelectedInstanceKey(null);
      setMeasurementKeys([]);
      setDisambiguation(null);
      setActiveAxisPreset(null);
      setParseError(null);
      // Clear structure-specific custom cutoffs when loading a new structure
      setSettings((prev) =>
        Object.keys(prev.customCutoffs).length > 0 ? { ...prev, customCutoffs: {} } : prev,
      );
    },
    [],
  );

  const handleLoadText = useCallback(
    (content: string, label: string): boolean => {
      try {
        const parsed = parsePoscar(content);
        applyNewStructure(parsed, label, null);
        return true;
      } catch (err) {
        if (err instanceof PoscarParseError) {
          setParseError({ message: err.message, lineNumber: err.lineNumber });
        } else {
          setParseError({
            message: err instanceof Error ? err.message : 'Unable to parse structure file.',
          });
        }
        return false;
      }
    },
    [applyNewStructure],
  );

  const handleSelectSample = useCallback(
    (sampleId: string) => {
      const sample = getSampleById(sampleId);
      const parsed = loadSampleStructure(sample.id);
      applyNewStructure(parsed, sample.name, sample.id);
    },
    [applyNewStructure],
  );

  // Full-window Drag & Drop for instant POSCAR / CONTCAR loading
  useEffect(() => {
    const hasFiles = (e: DragEvent): boolean =>
      Array.from(e.dataTransfer?.types ?? []).includes('Files');

    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragCounterRef.current += 1;
      setWindowDragActive(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
    };
    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
      if (dragCounterRef.current === 0) {
        setWindowDragActive(false);
      }
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragCounterRef.current = 0;
      setWindowDragActive(false);
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      void file.text().then((text) => {
        const ok = handleLoadText(text, file.name || 'POSCAR');
        if (ok) setImportOpen(false);
      });
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [handleLoadText]);

  const commitAtomPick = useCallback(
    (candidate: HitCandidate) => {
      if (interactionMode === 'view') {
        setSelectedInstanceKey(candidate.instanceKey);
      } else {
        // Measure mode: 4th atom automatically resets and starts a new measurement at point 1
        setMeasurementKeys((prev) =>
          prev.length >= 3 ? [candidate.instanceKey] : [...prev, candidate.instanceKey],
        );
      }
    },
    [interactionMode],
  );

  const handleViewportPick = useCallback(
    (candidates: readonly HitCandidate[], point: PickScreenPoint) => {
      if (candidates.length === 0) {
        setDisambiguation(null);
        // Empty click clears selection in view mode; preserves measurement points in measure mode
        if (interactionMode === 'view') {
          setSelectedInstanceKey(null);
        }
        return;
      }

      if (candidates.length === 1) {
        setDisambiguation(null);
        commitAtomPick(candidates[0]!);
        return;
      }

      // Multiple overlapping hits along ray:
      // In view mode select the nearest immediately and show menu to switch;
      // in measure mode open menu first so user chooses the exact atom without double-adding.
      if (interactionMode === 'view') {
        setSelectedInstanceKey(candidates[0]!.instanceKey);
      }
      setDisambiguation({
        candidates,
        x: point.clientX,
        y: point.clientY,
      });
    },
    [interactionMode, commitAtomPick],
  );

  const handleDisambiguationSelect = useCallback(
    (candidate: HitCandidate) => {
      commitAtomPick(candidate);
      setDisambiguation(null);
    },
    [commitAtomPick],
  );

  const handleUpdateSettings = useCallback((patch: Partial<ViewerSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleSetCustomCutoff = useCallback((pairKey: string, value: number | undefined) => {
    setSettings((prev) => {
      const nextCutoffs: Record<string, number> = { ...prev.customCutoffs };
      if (value === undefined) {
        delete nextCutoffs[pairKey];
      } else {
        nextCutoffs[pairKey] = value;
      }
      return { ...prev, customCutoffs: nextCutoffs };
    });
  }, []);

  const handleClearCustomCutoffs = useCallback(() => {
    setSettings((prev) => ({ ...prev, customCutoffs: {} }));
  }, []);

  const handleAxisClick = useCallback(
    (axis: BaseAxis) => {
      const posPreset = `+${axis}` as AxisPreset;
      const negPreset = `-${axis}` as AxisPreset;
      const nextPreset = activeAxisPreset === posPreset ? negPreset : posPreset;
      setActiveAxisPreset(nextPreset);
      viewportRef.current?.alignToAxis(nextPreset);
    },
    [activeAxisPreset],
  );

  const handleResetView = useCallback(() => {
    setActiveAxisPreset(null);
    viewportRef.current?.resetView();
  }, []);

  const handleToggleMode = useCallback((mode: InteractionMode) => {
    setInteractionMode(mode);
    setDisambiguation(null);
  }, []);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-slate-50 text-slate-900 dark:bg-[#0f172a] dark:text-slate-100">
      {/* Top Toolbar */}
      <header className="z-20 flex h-12 shrink-0 items-center justify-between gap-1.5 border-b border-slate-200 bg-white px-2 sm:gap-3 sm:px-3 dark:border-slate-800 dark:bg-slate-900">
        {/* Brand + Active Structure */}
        <div className="flex min-w-0 items-center gap-2 sm:gap-3 shrink-0">
          <span className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            CellStudio
          </span>
          <span
            aria-hidden="true"
            className="hidden text-slate-300 sm:inline dark:text-slate-700"
          >
            /
          </span>
          <span className="hidden max-w-[140px] truncate font-mono text-xs text-slate-600 sm:inline dark:text-slate-300">
            {formula}
          </span>
          <span
            title={sourceLabel}
            className="hidden max-w-[160px] truncate rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600 md:inline dark:bg-slate-800 dark:text-slate-300"
          >
            {sourceLabel}
          </span>
        </div>

        {/* Center/Right Compact Controls (horizontally scrollable on very narrow screens) */}
        <div className="flex items-center gap-1 overflow-x-auto py-1 sm:gap-1.5">
          {/* Import Structure */}
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex h-8 items-center gap-1 rounded-md bg-sky-600 px-2 text-xs font-medium text-white transition-colors hover:bg-sky-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 sm:gap-1.5 sm:px-2.5 whitespace-nowrap shrink-0"
          >
            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Import</span>
          </button>

          {/* Interaction Mode: View / Measure */}
          <div
            role="group"
            aria-label="Interaction mode"
            className="flex items-center rounded-md bg-slate-100 p-0.5 dark:bg-slate-950 shrink-0"
          >
            <button
              type="button"
              aria-pressed={interactionMode === 'view'}
              onClick={() => handleToggleMode('view')}
              className={`inline-flex h-7 items-center gap-1 rounded px-1.5 text-xs font-medium transition-colors sm:px-2 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                interactionMode === 'view'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <MousePointerClick className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">View</span>
            </button>
            <button
              type="button"
              aria-pressed={interactionMode === 'measure'}
              onClick={() => handleToggleMode('measure')}
              className={`inline-flex h-7 items-center gap-1 rounded px-1.5 text-xs font-medium transition-colors sm:px-2 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                interactionMode === 'measure'
                  ? 'bg-amber-500 text-slate-950 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Ruler className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Measure</span>
            </button>
          </div>

          {/* Projection Toggle: Ortho / Persp */}
          <button
            type="button"
            onClick={() =>
              handleUpdateSettings({
                projection:
                  settings.projection === 'orthographic' ? 'perspective' : 'orthographic',
              })
            }
            aria-label={`Switch projection mode (currently ${settings.projection})`}
            className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 sm:px-2 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            <Box className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{settings.projection === 'orthographic' ? 'Ortho' : 'Persp'}</span>
          </button>

          {/* Crystallographic Axis Alignment Presets */}
          <div
            role="group"
            aria-label="Crystallographic axis views"
            className="hidden items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 lg:flex dark:border-slate-800 dark:bg-slate-950 shrink-0"
          >
            {AXIS_BUTTONS.map((axis) => {
              const isPos = activeAxisPreset === `+${axis}`;
              const isNeg = activeAxisPreset === `-${axis}`;
              const isActive = isPos || isNeg;
              const label = isNeg ? `-${axis}` : axis;
              return (
                <button
                  key={axis}
                  type="button"
                  onClick={() => handleAxisClick(axis)}
                  aria-label={`Align view along ${axis} axis`}
                  title={`Align along +${axis} (click again for -${axis})`}
                  className={`h-7 min-w-[28px] rounded px-1.5 font-mono text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                    isActive
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-700 hover:bg-slate-200/80 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {/* Reset Camera */}
          <button
            type="button"
            onClick={handleResetView}
            aria-label="Reset camera view"
            title="Reset View"
            className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden xl:inline">Reset</span>
          </button>

          {/* Theme Toggle */}
          <button
            type="button"
            onClick={() =>
              handleUpdateSettings({
                theme: settings.theme === 'dark' ? 'light' : 'dark',
              })
            }
            aria-label={`Switch to ${settings.theme === 'dark' ? 'light' : 'dark'} theme`}
            title={settings.theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {settings.theme === 'dark' ? (
              <Sun className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Moon className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>

          {/* Desktop Inspector Toggle */}
          <button
            type="button"
            onClick={() => setDesktopInspectorOpen((prev) => !prev)}
            aria-label={desktopInspectorOpen ? 'Collapse inspector panel' : 'Expand inspector panel'}
            title={desktopInspectorOpen ? 'Hide Inspector' : 'Show Inspector'}
            className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 md:flex dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {desktopInspectorOpen ? (
              <PanelRightClose className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelRightOpen className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <main className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* 3D Viewport Stage */}
        <div className="relative min-w-0 flex-1">
          <ViewportCanvas
            ref={viewportRef}
            sceneData={sceneData}
            lattice={structure.lattice}
            structureKey={structureKey}
            theme={settings.theme}
            projection={settings.projection}
            showUnitCell={settings.showUnitCell}
            selectedKeys={selectedKeys}
            measurementAtoms={measurementAtoms}
            interactionMode={interactionMode}
            onPick={handleViewportPick}
          />

          {/* Compact Axis Preset Strip for tablet/mobile screens (< lg) */}
          <div
            role="group"
            aria-label="Axis alignment presets"
            className="absolute left-3 top-2.5 z-10 flex items-center gap-0.5 rounded-md border border-slate-300/80 bg-white/92 p-0.5 shadow-sm lg:hidden dark:border-slate-700/90 dark:bg-slate-900/92"
          >
            {AXIS_BUTTONS.map((axis) => {
              const isPos = activeAxisPreset === `+${axis}`;
              const isNeg = activeAxisPreset === `-${axis}`;
              const isActive = isPos || isNeg;
              return (
                <button
                  key={axis}
                  type="button"
                  onClick={() => handleAxisClick(axis)}
                  aria-label={`Align view along ${axis} axis`}
                  className={`h-7 min-w-[28px] rounded px-1.5 font-mono text-xs font-medium transition-colors ${
                    isActive
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-700 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  {isNeg ? `-${axis}` : axis}
                </button>
              );
            })}
          </div>

          {/* Parser Warnings & Error Overlay */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 max-w-xl lg:top-0">
            <div className="mt-11 lg:mt-0">
              <WarningBanner
                warnings={structure.warnings}
                parseError={parseError}
                onDismissError={() => setParseError(null)}
              />
            </div>
          </div>
        </div>

        {/* Responsive Inspector & Display Panel */}
        <InspectorPanel
          structure={structure}
          formula={formula}
          sourceLabel={sourceLabel}
          sceneData={sceneData}
          settings={settings}
          interactionMode={interactionMode}
          selectedAtom={selectedAtom}
          measurementAtoms={measurementAtoms}
          desktopOpen={desktopInspectorOpen}
          onUpdateSettings={handleUpdateSettings}
          onSetCustomCutoff={handleSetCustomCutoff}
          onClearCustomCutoffs={handleClearCustomCutoffs}
          onClearMeasurement={() => setMeasurementKeys([])}
        />
      </main>

      {/* Overlapping Atom Raycast Disambiguation Menu */}
      {disambiguation && (
        <HitDisambiguationMenu
          candidates={disambiguation.candidates}
          anchorX={disambiguation.x}
          anchorY={disambiguation.y}
          onSelect={handleDisambiguationSelect}
          onClose={() => setDisambiguation(null)}
        />
      )}

      {/* Import Modal */}
      <ImportModal
        open={importOpen}
        activeSampleId={activeSampleId}
        parseError={parseError}
        onClose={() => setImportOpen(false)}
        onLoadText={handleLoadText}
        onSelectSample={handleSelectSample}
      />

      {/* Full-Window Drag & Drop Overlay */}
      {windowDragActive && !importOpen && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-6"
        >
          <div className="flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-sky-400 bg-slate-900 px-10 py-8 text-center text-slate-100 shadow-2xl">
            <Upload className="h-8 w-8 text-sky-400" aria-hidden="true" />
            <p className="text-base font-semibold">Drop POSCAR or CONTCAR file</p>
            <p className="text-xs text-slate-300">
              Release to parse and render the crystal structure immediately
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
