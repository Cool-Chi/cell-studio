import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type MutableRefObject,
} from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  BandProjectionStyle,
  DosOrientation,
  PlotAspectRatioPreset,
  PlotLayoutMode,
  SpinDisplayFilter,
  SpinGapInfo,
} from '../../analysis/electronic';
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
  SliderField,
  Switch,
  type SegmentedControlOption,
} from '../ui';

export interface ElectronicControlPanelProps {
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
  readonly onOpenExportModal: () => void;
}

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatExtremumLocation(
  extremum: SpinGapInfo['vbm'],
  eFermi: number | null,
): string {
  if (!extremum) return 'N/A';
  const rel = eFermi !== null ? extremum.energy - eFermi : extremum.energy;
  const kPart = extremum.kLabel ? ` @ ${extremum.kLabel}` : ` @ k#${extremum.kIndex + 1}`;
  return `${rel.toFixed(3)} eV${kPart}`;
}

function buildGapClipboardSummary(
  groupName: string | null,
  workspace: UseElectronicWorkspaceReturn,
  labels: {
    readonly direct: string;
    readonly indirect: string;
    readonly metal: string;
    readonly spinUp: string;
    readonly spinDown: string;
    readonly overall: string;
  },
): string {
  const gap = workspace.bandGap;
  if (!gap) return '';
  const ef = workspace.resolvedFermi.eFermi;
  const lines: string[] = [];
  if (groupName) {
    lines.push(`Structure: ${groupName}`);
  }
  if (ef !== null) {
    const src = workspace.resolvedFermi.sourceLabel
      ? ` (${workspace.resolvedFermi.sourceLabel})`
      : '';
    lines.push(`E_F = ${ef.toFixed(4)} eV${src}`);
  }

  const formatRow = (prefix: string, info: SpinGapInfo) => {
    if (info.isMetal) {
      return `${prefix}: ${labels.metal} (0.000 eV)`;
    }
    const kind = info.isDirect ? labels.direct : labels.indirect;
    return `${prefix}: ${info.gapEv.toFixed(3)} eV (${kind}) | VBM ${formatExtremumLocation(
      info.vbm,
      ef,
    )} | CBM ${formatExtremumLocation(info.cbm, ef)}`;
  };

  if (gap.spinUp && gap.spinDown) {
    lines.push(formatRow(labels.overall, gap.overall));
    lines.push(formatRow(labels.spinUp, gap.spinUp));
    lines.push(formatRow(labels.spinDown, gap.spinDown));
  } else {
    lines.push(formatRow('Band Gap', gap.overall));
  }
  return lines.join('\n');
}

function resolveCurrentLayout(
  layoutMode: PlotLayoutMode,
  hasBand: boolean,
  hasDos: boolean,
): 'linked' | 'band' | 'dos' {
  if (layoutMode === 'band' && hasBand) return 'band';
  if (layoutMode === 'dos' && hasDos) return 'dos';
  if (hasBand && hasDos) return 'linked';
  if (hasBand) return 'band';
  return 'dos';
}

export function ElectronicControlPanel({
  workspace,
  desktopOpen,
  mobileSheetSnap,
  isCompactLandscape,
  isPortraitMobileSheet = false,
  onChangeMobileSheetSnap,
  onMobileSheetVisualHeightChange,
  sheetAnimateToRef,
  onOpenExportModal,
}: ElectronicControlPanelProps) {
  const { t } = useI18n();
  const [sourceOpen, setSourceOpen] = useState(true);
  const [gapOpen, setGapOpen] = useState(true);
  const [axesOpen, setAxesOpen] = useState(true);
  const [projectionOpen, setProjectionOpen] = useState(true);

  const [manualFermiInput, setManualFermiInput] = useState('');
  const [eMinInput, setEMinInput] = useState('');
  const [eMaxInput, setEMaxInput] = useState('');
  const [dosMaxInput, setDosMaxInput] = useState('');
  const [selectedSpecies, setSelectedSpecies] = useState('');
  const [selectedOrbital, setSelectedOrbital] = useState('p');
  const [copiedGap, setCopiedGap] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const hasBand = workspace.bandData !== null;
  const hasDos = workspace.dosData !== null;
  const hasData = hasBand || hasDos;
  const hasProjectedBand = hasBand && workspace.projectedBand !== null;
  const hasPdos = hasDos && Boolean(workspace.dosData?.hasPartial);
  const isSpinPolarized =
    workspace.bandData?.spinMode === 2 || workspace.dosData?.spinMode === 2;
  const showProjectionSection = hasProjectedBand || hasPdos || isSpinPolarized;
  const resolvedLayout = resolveCurrentLayout(
    workspace.plotSettings.layoutMode,
    hasBand,
    hasDos,
  );

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (
      workspace.availableSpecies.length > 0 &&
      !workspace.availableSpecies.includes(selectedSpecies)
    ) {
      setSelectedSpecies(workspace.availableSpecies[0]!);
    }
  }, [workspace.availableSpecies, selectedSpecies]);

  useEffect(() => {
    if (workspace.manualEFermi !== null) {
      setManualFermiInput(String(workspace.manualEFermi));
    }
  }, [workspace.manualEFermi]);

  useEffect(() => {
    const win = workspace.plotSettings.energyWindow;
    if (win) {
      setEMinInput(String(win[0]));
      setEMaxInput(String(win[1]));
    } else {
      setEMinInput('');
      setEMaxInput('');
    }
  }, [workspace.plotSettings.energyWindow]);

  useEffect(() => {
    setDosMaxInput(
      workspace.plotSettings.dosMax !== null ? String(workspace.plotSettings.dosMax) : '',
    );
  }, [workspace.plotSettings.dosMax]);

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
    const parsed = Number.parseFloat(manualFermiInput.trim());
    if (Number.isFinite(parsed)) {
      workspace.setManualEFermi(parsed);
      workspace.setFermiMode('manual');
    }
  };

  const handleEnergyWindowCommit = () => {
    const minStr = eMinInput.trim();
    const maxStr = eMaxInput.trim();
    if (!minStr && !maxStr) {
      workspace.updatePlotSettings({ energyWindow: null });
      return;
    }
    const parsedMin = Number.parseFloat(minStr);
    const parsedMax = Number.parseFloat(maxStr);
    if (Number.isFinite(parsedMin) && Number.isFinite(parsedMax) && parsedMax > parsedMin) {
      workspace.updatePlotSettings({ energyWindow: [parsedMin, parsedMax] });
    }
  };

  const handleDosMaxCommit = () => {
    const trimmed = dosMaxInput.trim();
    if (!trimmed) {
      workspace.updatePlotSettings({ dosMax: null });
      return;
    }
    const parsed = Number.parseFloat(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) {
      workspace.updatePlotSettings({ dosMax: parsed });
    }
  };

  const handleCopyGapSummary = async () => {
    const summaryText = buildGapClipboardSummary(workspace.groupName, workspace, {
      direct: t('electronic.gapDirect'),
      indirect: t('electronic.gapIndirect'),
      metal: t('electronic.gapMetal'),
      spinUp: t('electronic.gapSpinUp'),
      spinDown: t('electronic.gapSpinDown'),
      overall: t('electronic.gapOverall'),
    });
    if (!summaryText) return;
    try {
      await navigator.clipboard.writeText(summaryText);
      setCopiedGap(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedGap(false);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  const fermiOptions: readonly SegmentedControlOption<ElectronicFermiMode>[] = [
    { value: 'auto', label: t('electronic.fermiModeAuto') },
    { value: 'vbm', label: t('electronic.fermiModeVbm') },
    { value: 'manual', label: t('electronic.fermiModeManual') },
  ];

  const layoutOptions: readonly SegmentedControlOption<'linked' | 'band' | 'dos'>[] = [
    { value: 'linked', label: t('electronic.layoutLinked') },
    { value: 'band', label: t('electronic.layoutBand') },
    { value: 'dos', label: t('electronic.layoutDos') },
  ];

  const dosOrientationOptions: readonly SegmentedControlOption<DosOrientation>[] = [
    { value: 'horizontal', label: t('electronic.dosOrientHorizontal') },
    { value: 'vertical', label: t('electronic.dosOrientVertical') },
  ];

  const aspectRatioOptions: readonly SegmentedControlOption<PlotAspectRatioPreset>[] = [
    { value: 'standard', label: t('electronic.aspectStandard') },
    { value: 'wide', label: t('electronic.aspectWide') },
    { value: 'compact', label: t('electronic.aspectCompact') },
  ];

  const projectionStyleOptions: readonly SegmentedControlOption<BandProjectionStyle>[] = [
    { value: 'plain', label: t('electronic.projPlain') },
    { value: 'colorline', label: t('electronic.projColorline') },
    { value: 'fatband', label: t('electronic.projFatband') },
  ];

  const spinDisplayOptions: readonly SegmentedControlOption<SpinDisplayFilter>[] = [
    { value: 'both', label: t('electronic.spinBoth') },
    { value: 'up', label: t('electronic.gapSpinUp') },
    { value: 'down', label: t('electronic.gapSpinDown') },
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

  const activeWindow = workspace.plotSettings.energyWindow;
  const isPresetAuto = activeWindow === null;
  const isPreset4 = activeWindow !== null && activeWindow[0] === -4 && activeWindow[1] === 4;
  const isPreset6 = activeWindow !== null && activeWindow[0] === -6 && activeWindow[1] === 6;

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

      {/* Primary Publication Export CTA */}
      <div className="shrink-0 border-b border-[var(--color-border)] px-3.5 py-2.5">
        <Button
          variant="primary"
          size="md"
          disabled={!hasData}
          onClick={onOpenExportModal}
          className="w-full justify-center"
        >
          <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t('electronic.exportFigureCta')}</span>
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-1.5">
        {/* Section 1: Data Source & Reference Fermi Level */}
        <CollapsibleSection
          title={t('electronic.sourceAndFermiSection')}
          summary={
            workspace.resolvedFermi.eFermi !== null
              ? `${workspace.resolvedFermi.eFermi.toFixed(2)} eV`
              : workspace.loadedFiles.length > 0
                ? String(workspace.loadedFiles.length)
                : undefined
          }
          expanded={sourceOpen}
          onToggle={() => setSourceOpen((prev) => !prev)}
        >
          <div className="space-y-3">
            {workspace.groupName && (
              <div className="flex items-baseline justify-between gap-2 text-[length:var(--text-sm)] leading-[1.4]">
                <span className="shrink-0 text-[var(--color-text-muted)]">
                  {t('electronic.activeGroupLabel')}
                </span>
                <span
                  title={workspace.groupName}
                  className="min-w-0 truncate font-medium text-[var(--color-text)]"
                >
                  {workspace.groupName}
                </span>
              </div>
            )}

            {workspace.loadedFiles.length > 0 ? (
              <ul className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)] text-[length:var(--text-sm)] leading-[1.4]">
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
                    <span className="shrink-0 font-mono text-[var(--color-text-muted)] tabular-nums">
                      {formatByteSize(file.size)}
                    </span>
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

            <div className="flex items-center gap-2">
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

            {/* Reference Fermi Level Sub-group */}
            <div className="space-y-2 border-t border-[var(--color-border)] pt-2.5">
              <div className="flex items-baseline justify-between gap-2 text-[length:var(--text-sm)]">
                <span className="font-medium text-[var(--color-text)]">
                  {t('electronic.fermiSection')}
                </span>
                <span className="font-mono font-medium text-[var(--color-text)] tabular-nums">
                  {workspace.resolvedFermi.eFermi !== null
                    ? `${workspace.resolvedFermi.eFermi.toFixed(4)} eV`
                    : t('electronic.fermiUnavailable')}
                </span>
              </div>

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
                    value={manualFermiInput}
                    onChange={(e) => setManualFermiInput(e.target.value)}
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

              {workspace.resolvedFermi.sourceLabel && (
                <div className="flex items-baseline justify-between gap-2 text-[length:var(--text-sm)] leading-[1.4]">
                  <span className="shrink-0 text-[var(--color-text-muted)]">
                    {t('electronic.fermiSourceLabel')}
                  </span>
                  <span
                    title={workspace.resolvedFermi.sourceLabel}
                    className="max-w-[190px] truncate font-mono text-[var(--color-text-muted)]"
                  >
                    {workspace.resolvedFermi.sourceLabel}
                  </span>
                </div>
              )}

              {workspace.resolvedFermi.nonScfWarning && (
                <p className="text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-warning)]">
                  {t('electronic.fermiNonScfWarning')}
                </p>
              )}
            </div>
          </div>
        </CollapsibleSection>

        {/* Section 2: Band Gap Summary */}
        {workspace.bandGap && (
          <CollapsibleSection
            title={t('electronic.gapSection')}
            summary={
              workspace.bandGap.overall.isMetal
                ? t('electronic.gapMetal')
                : `${workspace.bandGap.overall.gapEv.toFixed(3)} eV`
            }
            expanded={gapOpen}
            onToggle={() => setGapOpen((prev) => !prev)}
          >
            <div className="space-y-2.5 text-[length:var(--text-sm)] leading-[1.45]">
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

              {!workspace.bandGap.overall.isMetal && (
                <div className="space-y-1 border-t border-[var(--color-border)] pt-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="shrink-0 text-[var(--color-text-muted)]">VBM</span>
                    <span className="truncate font-mono text-[var(--color-text)] tabular-nums">
                      {formatExtremumLocation(
                        workspace.bandGap.overall.vbm,
                        workspace.resolvedFermi.eFermi,
                      )}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="shrink-0 text-[var(--color-text-muted)]">CBM</span>
                    <span className="truncate font-mono text-[var(--color-text)] tabular-nums">
                      {formatExtremumLocation(
                        workspace.bandGap.overall.cbm,
                        workspace.resolvedFermi.eFermi,
                      )}
                    </span>
                  </div>
                </div>
              )}

              {/* ISPIN=2 spin-resolved gap breakdown */}
              {workspace.bandGap.spinUp && workspace.bandGap.spinDown && (
                <div className="space-y-1 border-t border-[var(--color-border)] pt-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[var(--color-text-muted)]">
                        {t('electronic.gapSpinUp')}
                      </span>
                      <span className="font-mono text-[var(--color-text)] tabular-nums">
                        {workspace.bandGap.spinUp.isMetal
                          ? t('electronic.gapMetal')
                          : `${workspace.bandGap.spinUp.gapEv.toFixed(3)} eV (${
                              workspace.bandGap.spinUp.isDirect
                                ? t('electronic.gapDirect')
                                : t('electronic.gapIndirect')
                            })`}
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[var(--color-text-muted)]">
                        {t('electronic.gapSpinDown')}
                      </span>
                      <span className="font-mono text-[var(--color-text)] tabular-nums">
                        {workspace.bandGap.spinDown.isMetal
                          ? t('electronic.gapMetal')
                          : `${workspace.bandGap.spinDown.gapEv.toFixed(3)} eV (${
                              workspace.bandGap.spinDown.isDirect
                                ? t('electronic.gapDirect')
                                : t('electronic.gapIndirect')
                            })`}
                      </span>
                    </div>
                  </div>
                )}

              <div className="flex items-center justify-between gap-2 border-t border-[var(--color-border)] pt-2">
                <Switch
                  checked={workspace.plotSettings.showGapMarkers}
                  onChange={(checked) =>
                    workspace.updatePlotSettings({ showGapMarkers: checked })
                  }
                  disabled={workspace.bandGap.overall.isMetal}
                  label={t('electronic.showGapMarkersLabel')}
                  size="sm"
                />
              </div>

              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleCopyGapSummary()}
                className="w-full justify-center"
              >
                {copiedGap ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent)]" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {copiedGap ? t('electronic.gapCopied') : t('electronic.copyGapSummary')}
                </span>
              </Button>
            </div>
          </CollapsibleSection>
        )}

        {/* Section 3: Layout & Axes */}
        {hasData && (
          <CollapsibleSection
            title={t('electronic.layoutAxesSection')}
            expanded={axesOpen}
            onToggle={() => setAxesOpen((prev) => !prev)}
          >
            <div className="space-y-3">
              {hasBand && hasDos && (
                <div className="space-y-1.5">
                  <span className="block text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
                    {t('electronic.layoutModeLabel')}
                  </span>
                  <SegmentedControl
                    options={layoutOptions}
                    value={resolvedLayout}
                    onChange={(next) => workspace.updatePlotSettings({ layoutMode: next })}
                    ariaLabel={t('electronic.plotLayoutAria')}
                    size="sm"
                    fullWidth
                  />
                </div>
              )}

              {resolvedLayout === 'dos' && hasDos && (
                <div className="space-y-1.5">
                  <span className="block text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
                    {t('electronic.dosOrientationLabel')}
                  </span>
                  <SegmentedControl
                    options={dosOrientationOptions}
                    value={workspace.plotSettings.dosOrientation}
                    onChange={(next) =>
                      workspace.updatePlotSettings({ dosOrientation: next })
                    }
                    ariaLabel={t('electronic.dosOrientationAria')}
                    size="sm"
                    fullWidth
                  />
                </div>
              )}

              {/* Energy Window */}
              <div className="space-y-1.5">
                <span className="block text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
                  {t('electronic.energyWindowLabel')}
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={eMinInput}
                    onChange={(e) => setEMinInput(e.target.value)}
                    onBlur={handleEnergyWindowCommit}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleEnergyWindowCommit();
                    }}
                    placeholder={t('electronic.energyMinPlaceholder')}
                    aria-label={t('electronic.energyMinAria')}
                    className="h-8 min-w-0 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 font-mono text-[length:var(--text-sm)] text-[var(--color-text)] tabular-nums focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
                  />
                  <input
                    type="text"
                    inputMode="decimal"
                    value={eMaxInput}
                    onChange={(e) => setEMaxInput(e.target.value)}
                    onBlur={handleEnergyWindowCommit}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleEnergyWindowCommit();
                    }}
                    placeholder={t('electronic.energyMaxPlaceholder')}
                    aria-label={t('electronic.energyMaxAria')}
                    className="h-8 min-w-0 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 font-mono text-[length:var(--text-sm)] text-[var(--color-text)] tabular-nums focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant={isPresetAuto ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => workspace.updatePlotSettings({ energyWindow: null })}
                    className="flex-1 justify-center"
                  >
                    {t('electronic.presetAuto')}
                  </Button>
                  <Button
                    variant={isPreset4 ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => workspace.updatePlotSettings({ energyWindow: [-4, 4] })}
                    className="flex-1 justify-center font-mono"
                  >
                    [-4, 4]
                  </Button>
                  <Button
                    variant={isPreset6 ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => workspace.updatePlotSettings({ energyWindow: [-6, 6] })}
                    className="flex-1 justify-center font-mono"
                  >
                    [-6, 6]
                  </Button>
                </div>
              </div>

              {/* DOS Max */}
              {hasDos && (
                <div className="space-y-1.5">
                  <span className="block text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
                    {t('electronic.dosMaxLabel')}
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      inputMode="decimal"
                      value={dosMaxInput}
                      onChange={(e) => setDosMaxInput(e.target.value)}
                      onBlur={handleDosMaxCommit}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleDosMaxCommit();
                      }}
                      placeholder={t('electronic.presetAuto')}
                      aria-label={t('electronic.dosMaxAria')}
                      className="h-8 min-w-0 flex-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 font-mono text-[length:var(--text-sm)] text-[var(--color-text)] tabular-nums focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
                    />
                    <Button
                      variant={workspace.plotSettings.dosMax === null ? 'secondary' : 'ghost'}
                      size="sm"
                      onClick={() => workspace.updatePlotSettings({ dosMax: null })}
                    >
                      {t('electronic.presetAuto')}
                    </Button>
                  </div>
                </div>
              )}

              {/* Gaussian Smearing */}
              {hasDos && (
                <SliderField
                  label={t('electronic.dosSmearingLabel')}
                  value={workspace.plotSettings.dosSmearing}
                  min={0}
                  max={0.3}
                  step={0.01}
                  formatValue={(v) => `${v.toFixed(2)} eV`}
                  onChange={(v) => workspace.updatePlotSettings({ dosSmearing: v })}
                />
              )}

              {/* Line Width */}
              <SliderField
                label={t('electronic.lineWidthLabel')}
                value={workspace.plotSettings.lineWidth}
                min={1.0}
                max={3.0}
                step={0.1}
                formatValue={(v) => `${v.toFixed(1)} px`}
                onChange={(v) => workspace.updatePlotSettings({ lineWidth: v })}
              />

              {/* DOS Fill Opacity */}
              {hasDos && (
                <SliderField
                  label={t('electronic.dosFillOpacityLabel')}
                  value={workspace.plotSettings.dosFillOpacity}
                  min={0}
                  max={0.6}
                  step={0.02}
                  formatValue={(v) => `${Math.round(v * 100)}%`}
                  onChange={(v) => workspace.updatePlotSettings({ dosFillOpacity: v })}
                />
              )}

              {/* Aspect Ratio Preset */}
              <div className="space-y-1.5">
                <span className="block text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
                  {t('electronic.aspectRatioLabel')}
                </span>
                <SegmentedControl
                  options={aspectRatioOptions}
                  value={workspace.plotSettings.aspectRatioPreset}
                  onChange={(next) =>
                    workspace.updatePlotSettings({ aspectRatioPreset: next })
                  }
                  ariaLabel={t('electronic.aspectRatioAria')}
                  size="sm"
                  fullWidth
                />
              </div>

              {/* Font Scale */}
              <SliderField
                label={t('electronic.fontScaleLabel')}
                value={workspace.plotSettings.fontScale}
                min={1.0}
                max={1.3}
                step={0.05}
                formatValue={(v) => `${v.toFixed(2)}x`}
                onChange={(v) => workspace.updatePlotSettings({ fontScale: v })}
              />

              <div className="flex items-center justify-between gap-2 border-t border-[var(--color-border)] pt-2">
                <Switch
                  checked={workspace.plotSettings.showLegend}
                  onChange={(checked) =>
                    workspace.updatePlotSettings({ showLegend: checked })
                  }
                  label={t('electronic.showLegendLabel')}
                  size="sm"
                />
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={workspace.resetPlotSettings}
                >
                  <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('electronic.resetPlotSettings')}</span>
                </Button>
              </div>
            </div>
          </CollapsibleSection>
        )}

        {/* Section 4: Projection Orbitals & Spin Style */}
        {showProjectionSection && (
          <CollapsibleSection
            title={t('electronic.projectionSpinSection')}
            summary={
              workspace.projectionChannels.length > 0
                ? String(workspace.projectionChannels.filter((c) => c.enabled).length)
                : undefined
            }
            expanded={projectionOpen}
            onToggle={() => setProjectionOpen((prev) => !prev)}
          >
            <div className="space-y-3">
              {hasProjectedBand && (
                <div className="space-y-2">
                  <span className="block text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
                    {t('electronic.projectionStyleLabel')}
                  </span>
                  <SegmentedControl
                    options={projectionStyleOptions}
                    value={workspace.plotSettings.projectionStyle}
                    onChange={(next) =>
                      workspace.updatePlotSettings({ projectionStyle: next })
                    }
                    ariaLabel={t('electronic.projectionStyleAria')}
                    size="sm"
                    fullWidth
                  />

                  {workspace.plotSettings.projectionStyle === 'fatband' && (
                    <SliderField
                      label={t('electronic.fatbandScaleLabel')}
                      value={workspace.plotSettings.fatbandScale}
                      min={0.4}
                      max={2.4}
                      step={0.1}
                      formatValue={(v) => `${v.toFixed(1)}x`}
                      onChange={(v) => workspace.updatePlotSettings({ fatbandScale: v })}
                    />
                  )}
                </div>
              )}

              {isSpinPolarized && (
                <div className="space-y-2 border-t border-[var(--color-border)] pt-2.5">
                  <span className="block text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
                    {t('electronic.spinDisplayLabel')}
                  </span>
                  <SegmentedControl
                    options={spinDisplayOptions}
                    value={workspace.plotSettings.spinDisplay}
                    onChange={(next) =>
                      workspace.updatePlotSettings({ spinDisplay: next })
                    }
                    ariaLabel={t('electronic.spinDisplayAria')}
                    size="sm"
                    fullWidth
                  />
                  <Switch
                    checked={workspace.plotSettings.spinDownDashed}
                    onChange={(checked) =>
                      workspace.updatePlotSettings({ spinDownDashed: checked })
                    }
                    label={t('electronic.spinDownDashedLabel')}
                    size="sm"
                  />
                </div>
              )}

              {workspace.availableSpecies.length > 0 && (
                <div className="space-y-2.5 border-t border-[var(--color-border)] pt-2.5">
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
                </div>
              )}
            </div>
          </CollapsibleSection>
        )}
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
