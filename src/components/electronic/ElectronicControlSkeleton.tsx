import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type MutableRefObject,
} from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { ElectronicFermiMode, UseElectronicWorkspaceReturn } from '../../hooks';
import { useI18n } from '../../i18n';
import {
  useMagneticSheet,
  useTactilePress,
  type SheetAnchorMetrics,
} from '../../motion';
import type { MobileSheetSnap } from '../InspectorPanel';
import {
  Button,
  CollapsibleSection,
  SegmentedControl,
  type SegmentedControlOption,
} from '../ui';

export interface ElectronicControlSkeletonProps {
  readonly workspace: UseElectronicWorkspaceReturn;
  readonly desktopOpen: boolean;
  readonly mobileSheetSnap: MobileSheetSnap;
  readonly isCompactLandscape: boolean;
  readonly isPortraitMobileSheet?: boolean;
  readonly onChangeMobileSheetSnap: (next: MobileSheetSnap) => void;
  readonly onMobileSheetVisualHeightChange?: (
    visualHeightPx: number,
    anchors: SheetAnchorMetrics,
  ) => void;
  readonly sheetAnimateToRef?: MutableRefObject<((next: MobileSheetSnap) => void) | null>;
}

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ElectronicControlSkeleton({
  workspace,
  desktopOpen,
  mobileSheetSnap,
  isCompactLandscape,
  isPortraitMobileSheet = false,
  onChangeMobileSheetSnap,
  onMobileSheetVisualHeightChange,
  sheetAnimateToRef,
}: ElectronicControlSkeletonProps) {
  const { t } = useI18n();
  const [sourceOpen, setSourceOpen] = useState(true);
  const [fermiOpen, setFermiOpen] = useState(true);
  const [channelsOpen, setChannelsOpen] = useState(true);
  const [manualInput, setManualInput] = useState('');
  const [selectedSpecies, setSelectedSpecies] = useState('');
  const [selectedOrbital, setSelectedOrbital] = useState('p');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (workspace.availableSpecies.length > 0 && !workspace.availableSpecies.includes(selectedSpecies)) {
      setSelectedSpecies(workspace.availableSpecies[0]!);
    }
  }, [workspace.availableSpecies, selectedSpecies]);

  useEffect(() => {
    if (workspace.manualEFermi !== null) {
      setManualInput(String(workspace.manualEFermi));
    }
  }, [workspace.manualEFermi]);

  const magneticSheet = useMagneticSheet({
    enabled: isPortraitMobileSheet,
    snap: mobileSheetSnap,
    onCommitSnap: onChangeMobileSheetSnap,
    onVisualHeightChange: onMobileSheetVisualHeightChange,
  });

  useEffect(() => {
    if (!sheetAnimateToRef) return;
    sheetAnimateToRef.current = isPortraitMobileSheet
      ? magneticSheet.animateToSnap
      : onChangeMobileSheetSnap;
    return () => {
      sheetAnimateToRef.current = null;
    };
  }, [
    sheetAnimateToRef,
    isPortraitMobileSheet,
    magneticSheet.animateToSnap,
    onChangeMobileSheetSnap,
  ]);

  const landscapeOpenTactile = useTactilePress<HTMLButtonElement>({
    onClick: () => onChangeMobileSheetSnap('half'),
  });

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (files && files.length > 0) {
      void workspace.loadStandaloneElectronicFiles(files);
    }
    event.target.value = '';
  };

  const handleManualFermiCommit = () => {
    const parsed = Number.parseFloat(manualInput.trim());
    if (Number.isFinite(parsed)) {
      workspace.setManualEFermi(parsed);
      workspace.setFermiMode('manual');
    }
  };

  const fermiOptions: readonly SegmentedControlOption<ElectronicFermiMode>[] = [
    { value: 'auto', label: t('electronic.fermiModeAuto') },
    { value: 'vbm', label: t('electronic.fermiModeVbm') },
    { value: 'manual', label: t('electronic.fermiModeManual') },
  ];

  const orbitalSelectChoices = [
    'tot',
    's',
    'p',
    'd',
    ...(workspace.availableOrbitals.some((o) => o.startsWith('f')) ? ['f'] : []),
    ...workspace.availableOrbitals.filter(
      (o) => o !== 's' && o !== 'p' && o !== 'd' && o !== 'f',
    ),
  ];

  const headerTitle = workspace.groupName ?? t('electronic.panelTitle');
  const mobileGapText = workspace.bandGap
    ? workspace.bandGap.overall.isMetal
      ? t('electronic.gapMetal')
      : `${workspace.bandGap.overall.gapEv.toFixed(2)} eV`
    : null;

  const isCollapsedAtRest = mobileSheetSnap === 'collapsed' && !magneticSheet.isTransitioning;
  const isPortraitBodyVisible = mobileSheetSnap !== 'collapsed' || magneticSheet.isTransitioning;
  const isVisualExpanded = magneticSheet.visualSnap !== 'collapsed';
  const isVisualFull = magneticSheet.visualSnap === 'full';

  const handleCollapsedBarClick = () => {
    if (magneticSheet.consumeSuppressedCollapsedClick()) return;
    magneticSheet.animateToSnap('half');
  };

  const panelBody = (
    <div className="flex h-full min-h-0 flex-col bg-[var(--color-surface)] text-[var(--color-text)]">
      {/* Intentionally zero accept= attribute across all file inputs */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        aria-label={t('electronic.fileInputAria')}
        onChange={handleFileChange}
        className="sr-only"
      />

      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-2.5">
        {/* Section 1: Source & Paired Files */}
        <CollapsibleSection
          title={t('electronic.sourceSection')}
          summary={
            workspace.loadedFiles.length > 0 ? String(workspace.loadedFiles.length) : undefined
          }
          expanded={sourceOpen}
          onToggle={() => setSourceOpen((prev) => !prev)}
        >
          <div className="space-y-2.5">
            {workspace.loadedFiles.length > 0 ? (
              <ul className="divide-y divide-[var(--color-border)] text-[length:var(--text-sm)] leading-[1.4]">
                {workspace.loadedFiles.map((file) => (
                  <li
                    key={`${file.role}:${file.path}`}
                    className="flex items-center justify-between gap-2 py-1.5"
                  >
                    <span
                      title={file.path}
                      className="min-w-0 flex-1 truncate font-mono text-[var(--color-text)]"
                    >
                      {file.path}
                    </span>
                    {file.sizeKnown !== false && file.size > 0 && (
                      <span className="shrink-0 font-mono text-[var(--color-text-muted)] tabular-nums">
                        {formatByteSize(file.size)}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)]">
                {t('electronic.dropHint')}
              </p>
            )}

            {workspace.uncachedFiles.length > 0 && (
              <div className="flex items-start gap-2 text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-warning)]">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  {t('electronic.uncachedNotice', {
                    names: workspace.uncachedFiles.map((f) => f.name).join(', '),
                  })}
                </span>
              </div>
            )}

            <div className="flex items-center gap-2 pt-0.5">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                className="flex-1 justify-center"
              >
                <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('electronic.addFiles')}</span>
              </Button>
              {(workspace.loadedFiles.length > 0 || workspace.uncachedFiles.length > 0) && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={workspace.clearElectronicWorkspace}
                >
                  <span>{t('electronic.clearWorkspace')}</span>
                </Button>
              )}
            </div>
          </div>
        </CollapsibleSection>

        {/* Section 2: Reference Fermi Level & Band Gap */}
        <CollapsibleSection
          title={t('electronic.fermiSection')}
          summary={
            workspace.resolvedFermi.eFermi !== null
              ? `${workspace.resolvedFermi.eFermi.toFixed(2)} eV`
              : undefined
          }
          expanded={fermiOpen}
          onToggle={() => setFermiOpen((prev) => !prev)}
        >
          <div className="space-y-2.5">
              <SegmentedControl
                options={fermiOptions}
                value={workspace.fermiMode}
                onChange={workspace.setFermiMode}
                ariaLabel={t('electronic.fermiModeAria')}
                size="sm"
                fullWidth
              />

              {workspace.fermiMode === 'manual' && (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={manualInput}
                    onChange={(e) => setManualInput(e.target.value)}
                    onBlur={handleManualFermiCommit}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleManualFermiCommit();
                    }}
                    placeholder={t('electronic.fermiManualPlaceholder')}
                    aria-label={t('electronic.fermiManualAria')}
                    className="h-8 min-w-0 flex-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 font-mono text-[length:var(--text-sm)] text-[var(--color-text)] tabular-nums focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
                  />
                  <Button variant="secondary" size="sm" onClick={handleManualFermiCommit}>
                    eV
                  </Button>
                </div>
              )}

              <div className="space-y-1 text-[length:var(--text-sm)] leading-[1.45]">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[var(--color-text-muted)]">
                    {t('electronic.fermiValueLabel')}
                  </span>
                  <span className="font-mono font-medium text-[var(--color-text)] tabular-nums">
                    {workspace.resolvedFermi.eFermi !== null
                      ? `${workspace.resolvedFermi.eFermi.toFixed(4)} eV`
                      : t('electronic.fermiUnavailable')}
                  </span>
                </div>
                {workspace.resolvedFermi.sourceLabel && (
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[var(--color-text-muted)]">
                      {t('electronic.fermiSourceLabel')}
                    </span>
                    <span className="max-w-[190px] truncate font-mono text-[var(--color-text-muted)]">
                      {workspace.resolvedFermi.sourceLabel}
                    </span>
                  </div>
                )}
              </div>

              {workspace.resolvedFermi.nonScfWarning && (
                <p className="text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-warning)]">
                  {t('electronic.fermiNonScfWarning')}
                </p>
              )}

              {workspace.bandGap && (
                <div className="space-y-1 border-t border-[var(--color-border)] pt-2 text-[length:var(--text-sm)] leading-[1.45]">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[var(--color-text-muted)]">
                      {t('electronic.gapLabel')}
                    </span>
                    <span className="font-mono font-semibold text-[var(--color-accent)] tabular-nums">
                      {workspace.bandGap.overall.isMetal
                        ? t('electronic.gapMetal')
                        : `${workspace.bandGap.overall.gapEv.toFixed(3)} eV (${
                            workspace.bandGap.overall.isDirect
                              ? t('electronic.gapDirect')
                              : t('electronic.gapIndirect')
                          })`}
                    </span>
                  </div>
                </div>
              )}
          </div>
        </CollapsibleSection>

        {/* Section 3: Projection Channels & M9.5 Palette Linkage */}
        <CollapsibleSection
          title={t('electronic.channelsSection')}
          summary={
            workspace.projectionChannels.length > 0
              ? String(workspace.projectionChannels.length)
              : undefined
          }
          expanded={channelsOpen}
          onToggle={() => setChannelsOpen((prev) => !prev)}
        >
          <div className="space-y-2.5">
              {workspace.availableSpecies.length === 0 ? (
                <p className="text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)]">
                  {t('electronic.noChannelsHint')}
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => workspace.applyProjectionPreset('by-element')}
                    >
                      {t('electronic.presetByElement')}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => workspace.applyProjectionPreset('by-shell')}
                    >
                      {t('electronic.presetByShell')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={workspace.resetProjectionChannelColors}
                    >
                      <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{t('electronic.resetColors')}</span>
                    </Button>
                  </div>

                  {/* Add custom element + orbital channel */}
                  <div className="flex items-center gap-1.5">
                    <select
                      value={selectedSpecies}
                      onChange={(e) => setSelectedSpecies(e.target.value)}
                      aria-label={t('electronic.channelSpeciesAria')}
                      className="h-8 min-w-0 flex-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 text-[length:var(--text-sm)] text-[var(--color-text)] focus:border-[var(--color-accent)] focus:outline-none"
                    >
                      {workspace.availableSpecies.map((sp) => (
                        <option key={sp} value={sp}>
                          {sp}
                        </option>
                      ))}
                    </select>
                    <select
                      value={selectedOrbital}
                      onChange={(e) => setSelectedOrbital(e.target.value)}
                      aria-label={t('electronic.channelOrbitalAria')}
                      className="h-8 min-w-0 flex-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 font-mono text-[length:var(--text-sm)] text-[var(--color-text)] focus:border-[var(--color-accent)] focus:outline-none"
                    >
                      {orbitalSelectChoices.map((orb) => (
                        <option key={orb} value={orb}>
                          {orb}
                        </option>
                      ))}
                    </select>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        workspace.addProjectionChannel(selectedSpecies, selectedOrbital)
                      }
                    >
                      <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{t('electronic.addChannelButton')}</span>
                    </Button>
                  </div>

                  {/* Active Channel List */}
                  <ul className="divide-y divide-[var(--color-border)]">
                    {workspace.projectionChannels.map((ch) => (
                      <li
                        key={ch.id}
                        className="flex items-center justify-between gap-2 py-1.5 text-[length:var(--text-sm)]"
                      >
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={ch.enabled}
                            onChange={() => workspace.toggleProjectionChannel(ch.id)}
                            className="h-4 w-4 accent-[var(--color-accent)]"
                          />
                          <span className="truncate font-mono text-[var(--color-text)]">
                            {ch.label}
                          </span>
                        </label>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <input
                            type="color"
                            value={ch.resolvedColor}
                            onChange={(e) =>
                              workspace.setProjectionChannelColor(ch.id, e.target.value)
                            }
                            aria-label={t('electronic.channelColorAria', { label: ch.label })}
                            className="h-6 w-7 cursor-pointer rounded border border-[var(--color-border)] bg-transparent p-0.5"
                          />
                          <button
                            type="button"
                            onClick={() => workspace.removeProjectionChannel(ch.id)}
                            aria-label={t('electronic.removeChannelAria', { label: ch.label })}
                            className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--color-text-muted)] transition-[color,background-color] [transition-duration:var(--duration-ui)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-danger)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </>
              )}
          </div>
        </CollapsibleSection>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop (>= 768px): Matching 344px right rail */}
      {desktopOpen && (
        <aside
          aria-label={t('electronic.panelAria')}
          data-testid="electronic-control-panel"
          className="hidden h-full w-[344px] shrink-0 flex-col border-l border-[var(--color-border)] bg-[var(--color-surface)] md:flex"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-[var(--color-border)] px-3.5 py-2.5">
            <h2 className="truncate text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
              {t('electronic.panelTitle')}
            </h2>
          </div>
          <div className="min-h-0 flex-1">{panelBody}</div>
        </aside>
      )}

      {/* Mobile (< 768px): Compact landscape right drawer or portrait magnetic bottom sheet */}
      {isCompactLandscape ? (
        mobileSheetSnap !== 'collapsed' ? (
          <aside
            aria-label={t('electronic.panelAria')}
            className="flex h-full w-[280px] shrink-0 flex-col border-l border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] md:hidden"
          >
            <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[var(--color-border)] px-2.5">
              <span className="min-w-0 truncate text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-text)]">
                {headerTitle}
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onChangeMobileSheetSnap('collapsed')}
                aria-label={t('inspector.collapseSheet')}
                className="min-h-7! shrink-0 px-2!"
              >
                <PanelRightClose className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('inspector.collapseSheet')}</span>
              </Button>
            </div>
            <div className="min-h-0 flex-1">{panelBody}</div>
          </aside>
        ) : (
          <div className="pointer-events-none fixed bottom-2 right-2 z-30 md:hidden">
            <button
              ref={landscapeOpenTactile.ref}
              type="button"
              onPointerDown={landscapeOpenTactile.onPointerDown}
              onPointerMove={landscapeOpenTactile.onPointerMove}
              onPointerUp={landscapeOpenTactile.onPointerUp}
              onPointerCancel={landscapeOpenTactile.onPointerCancel}
              onLostPointerCapture={landscapeOpenTactile.onLostPointerCapture}
              onClick={landscapeOpenTactile.onClick}
              aria-expanded={false}
              aria-label={t('header.expandInspectorAria')}
              className="tactile-press-surface pointer-events-auto inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)]/95 px-3 py-1.5 text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)] shadow-lg backdrop-blur-sm transition-[background-color,border-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
            >
              <PanelRightOpen className="h-4 w-4 shrink-0 text-[var(--color-accent)]" aria-hidden="true" />
              <span>{t('electronic.panelTitle')}</span>
            </button>
          </div>
        )
      ) : (
        <aside
          ref={magneticSheet.sheetRef}
          aria-label={t('electronic.panelAria')}
          data-mobile-sheet-snap={mobileSheetSnap}
          className={`fixed inset-x-0 bottom-0 z-30 flex flex-col overflow-hidden border-t border-[var(--color-border)] bg-[var(--color-surface)] pb-[env(safe-area-inset-bottom)] text-[var(--color-text)] md:hidden ${
            mobileSheetSnap === 'full'
              ? 'h-[78dvh] rounded-t-xl shadow-2xl'
              : mobileSheetSnap === 'half'
                ? 'h-[min(40dvh,340px)] rounded-t-xl shadow-lg'
                : magneticSheet.isTransitioning
                  ? 'rounded-t-xl shadow-2xl'
                  : 'h-[calc(48px+env(safe-area-inset-bottom))] shadow-lg'
          }`}
        >
          <div
            role="group"
            aria-label={t('inspector.dragHandleAria')}
            onClick={isCollapsedAtRest ? handleCollapsedBarClick : undefined}
            onPointerDown={(e) =>
              magneticSheet.handleDragPointerDown(e, {
                allowInteractiveChild: isCollapsedAtRest,
              })
            }
            onPointerMove={magneticSheet.handleDragPointerMove}
            onPointerUp={magneticSheet.handleDragPointerEnd}
            onPointerCancel={magneticSheet.handleDragPointerEnd}
            className={`flex h-12 shrink-0 touch-none select-none flex-col justify-center bg-[var(--color-surface)] px-3 ${
              isPortraitBodyVisible ? 'border-b border-[var(--color-border)]' : ''
            } ${
              isCollapsedAtRest
                ? 'cursor-pointer transition-[background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)]'
                : ''
            }`}
          >
            <div
              aria-hidden="true"
              className="mx-auto mb-1 h-1 w-9 rounded-full bg-[var(--color-border-strong)]"
            />
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-baseline gap-1.5">
                <span className="min-w-0 truncate text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
                  {headerTitle}
                </span>
                {mobileGapText && (
                  <>
                    <span
                      aria-hidden="true"
                      className="shrink-0 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
                    >
                      ·
                    </span>
                    <span className="shrink-0 font-mono text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-accent)] tabular-nums">
                      {mobileGapText}
                    </span>
                  </>
                )}
              </div>

              <div className="relative flex min-w-7 shrink-0 items-center justify-end">
                <div
                  aria-hidden={!isVisualExpanded || undefined}
                  className={`grid transition-[grid-template-columns,opacity,transform] [transition-duration:150ms] [transition-timing-function:var(--ease-instrument)] ${
                    isVisualExpanded
                      ? 'pointer-events-auto grid-cols-[1fr] translate-x-0 opacity-100'
                      : 'pointer-events-none grid-cols-[0fr] translate-x-1 opacity-0'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-1 overflow-hidden whitespace-nowrap">
                    <Button
                      variant="ghost"
                      size="sm"
                      tabIndex={isVisualExpanded ? 0 : -1}
                      onClick={() => magneticSheet.animateToSnap(isVisualFull ? 'half' : 'full')}
                      className="min-h-7! shrink-0 px-2!"
                    >
                      <ChevronUp
                        className={`h-3.5 w-3.5 shrink-0 transition-transform [transition-duration:150ms] [transition-timing-function:var(--ease-instrument)] ${
                          isVisualFull ? 'rotate-180' : 'rotate-0'
                        }`}
                        aria-hidden="true"
                      />
                      <span>
                        {isVisualFull ? t('inspector.halfHeight') : t('inspector.expandMore')}
                      </span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      tabIndex={isVisualExpanded ? 0 : -1}
                      onClick={() => magneticSheet.animateToSnap('collapsed')}
                      className="min-h-7! shrink-0 px-2!"
                    >
                      {isVisualFull ? (
                        <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      )}
                      <span>{t('inspector.collapseSheet')}</span>
                    </Button>
                  </div>
                </div>

                <button
                  type="button"
                  tabIndex={isVisualExpanded ? -1 : 0}
                  aria-hidden={isVisualExpanded || undefined}
                  aria-expanded={false}
                  aria-label={t('header.expandInspectorAria')}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCollapsedBarClick();
                  }}
                  className={`absolute right-0 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-[var(--color-text-muted)] transition-[opacity,transform] [transition-duration:150ms] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                    isVisualExpanded
                      ? 'pointer-events-none scale-90 opacity-0'
                      : 'pointer-events-auto scale-100 opacity-100'
                  }`}
                >
                  <ChevronUp className="h-4 w-4 shrink-0" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>

          <div
            aria-hidden={!isPortraitBodyVisible || undefined}
            className={isPortraitBodyVisible ? 'min-h-0 flex-1' : 'hidden'}
          >
            {panelBody}
          </div>
        </aside>
      )}
    </>
  );
}
