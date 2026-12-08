import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type MouseEvent as ReactMouseEvent,
  type MutableRefObject,
} from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Crosshair,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  computeAutoDosMax,
  computeElectronicDataBounds,
  getStrokeDasharrayForLineStyle,
  prepareElectronicPlotDataCache,
  resolveEnergySliderTrack,
  resolveOrbitalLineStyle,
  type DosOrientation,
  type EnergySliderTrackMode,
  type PlotAspectRatioPreset,
  type PlotLayoutMode,
  type SpinDisplayFilter,
  type SpinGapInfo,
} from '../../analysis/electronic';
import {
  applyLockEnergyWindowToggle,
  type ElectronicFermiMode,
  type ElectronicPlotSettings,
  type InspectorMode,
  type UseElectronicWorkspaceReturn,
} from '../../hooks';
import { useI18n } from '../../i18n';
import {
  isWithinDrawerEdgeGuard,
  useExitPresence,
  useMagneticSheet,
  useReducedMotion,
  useSwipeDismissDrawer,
  useTactilePress,
  type SheetAnchorMetrics,
} from '../../motion';
import {
  buildElectronicGroups,
  findProjectNodeById,
  type ElectronicGroup,
  type ElectronicGroupOverride,
  type ProjectIndex,
  type ProjectTreeNode,
} from '../../project';
import type { MobileSheetSnap } from '../InspectorPanel';
import {
  Button,
  CollapsibleSection,
  DualRangeSlider,
  SegmentedControl,
  SliderField,
  Switch,
  type SegmentedControlOption,
} from '../ui';

export interface ElectronicControlPanelProps {
  readonly workspace: UseElectronicWorkspaceReturn;
  readonly projectIndex?: ProjectIndex | null;
  readonly electronicGroups?: readonly ElectronicGroup[];
  readonly groupOverrides?: Readonly<Record<string, ElectronicGroupOverride>>;
  readonly onSelectElectronicGroup?: (group: ElectronicGroup) => void;
  readonly onSetGroupOverride?: (
    groupId: string,
    override: ElectronicGroupOverride,
  ) => void;
  readonly onResetGroupOverride?: (groupId: string) => void;
  readonly inspectorMode: InspectorMode;
  readonly open: boolean;
  readonly onCloseOverlay: () => void;
  readonly useTouchTargetSizing?: boolean;
  readonly mobileSheetSnap: MobileSheetSnap;
  readonly onChangeMobileSheetSnap: (next: MobileSheetSnap) => void;
  readonly onMobileSheetVisualHeightChange?: (
    visualHeightPx: number,
    anchors: SheetAnchorMetrics,
  ) => void;
  readonly sheetAnimateToRef?: MutableRefObject<((next: MobileSheetSnap) => void) | null>;
  readonly onOpenExportModal?: () => void;
}

const OVERRIDE_AUTO_VALUE = '__auto__';
const OVERRIDE_NONE_VALUE = '__none__';

function collectCalculationNodes(
  nodes: readonly ProjectTreeNode[],
  out: ProjectTreeNode[] = [],
): ProjectTreeNode[] {
  for (const node of nodes) {
    if (node.isCalculation && node.calculation) {
      out.push(node);
    }
    if (node.children.length > 0) {
      collectCalculationNodes(node.children, out);
    }
  }
  return out;
}

function getParentPrefix(relativePath: string): string {
  const slash = relativePath.lastIndexOf('/');
  return slash >= 0 ? relativePath.slice(0, slash) : '';
}

function isNodeInsideContainer(
  node: ProjectTreeNode,
  activeGroup: ElectronicGroup,
  projectIndex: ProjectIndex,
): boolean {
  if (activeGroup.containerNodeId) {
    const containerNode = findProjectNodeById(
      projectIndex.rootNodes,
      activeGroup.containerNodeId,
    );
    if (containerNode) {
      if (node.id === containerNode.id) return true;
      if (!containerNode.relativePath) return true;
      return node.relativePath.startsWith(`${containerNode.relativePath}/`);
    }
  }
  const anchorId =
    activeGroup.bandNodeId ??
    activeGroup.dosNodeId ??
    activeGroup.scfNodeId ??
    activeGroup.relaxNodeId;
  const anchorNode = anchorId
    ? findProjectNodeById(projectIndex.rootNodes, anchorId)
    : null;
  if (!anchorNode) return false;
  const anchorParent = getParentPrefix(anchorNode.relativePath);
  if (!anchorParent) return getParentPrefix(node.relativePath) === '';
  return (
    node.relativePath === anchorParent ||
    node.relativePath.startsWith(`${anchorParent}/`)
  );
}

function formatNodeOptionLabel(node: ProjectTreeNode): string {
  return node.relativePath || node.name || '.';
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
    const totalPairs = Math.max(1, info.degeneratePairs.length);
    const pairIdx =
      ((workspace.plotSettings.activeGapPairIndex % totalPairs) + totalPairs) % totalPairs;
    const pair = info.degeneratePairs[pairIdx];
    const isDirect = pair ? pair.isDirect : info.isDirect;
    const vbm = pair ? pair.vbm : info.vbm;
    const cbm = pair ? pair.cbm : info.cbm;
    const kind = isDirect ? labels.direct : labels.indirect;
    return `${prefix}: ${info.gapEv.toFixed(3)} eV (${kind}) | VBM ${formatExtremumLocation(
      vbm,
      ef,
    )} | CBM ${formatExtremumLocation(cbm, ef)}`;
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

export const ElectronicControlPanel = memo(function ElectronicControlPanel({
  workspace,
  projectIndex = null,
  electronicGroups = [],
  groupOverrides = {},
  onSelectElectronicGroup,
  onSetGroupOverride,
  onResetGroupOverride,
  inspectorMode,
  open,
  onCloseOverlay,
  useTouchTargetSizing = false,
  mobileSheetSnap,
  onChangeMobileSheetSnap,
  onMobileSheetVisualHeightChange,
  sheetAnimateToRef,
}: ElectronicControlPanelProps) {
  const { t } = useI18n();
  const reducedMotion = useReducedMotion();
  const [overlayEntered, setOverlayEntered] = useState(false);

  const isDockedMode = inspectorMode === 'docked';
  const isOverlayMode = inspectorMode === 'overlay-drawer';
  const isBottomSheetMode = inspectorMode === 'bottom-sheet';
  const isCompactLandscapeMode = inspectorMode === 'compact-landscape';
  const initialHasData = workspace.bandData !== null || workspace.dosData !== null;
  const [sourceOpen, setSourceOpen] = useState(!initialHasData);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [gapOpen, setGapOpen] = useState(false);
  const [axesOpen, setAxesOpen] = useState(true);
  const [projectionOpen, setProjectionOpen] = useState(true);

  const [manualFermiInput, setManualFermiInput] = useState('');
  const [selectedSpecies, setSelectedSpecies] = useState('');
  const [selectedOrbital, setSelectedOrbital] = useState('p');
  const [copiedGap, setCopiedGap] = useState(false);

  // Instant local drafts for continuous controls so sliders & swatches never feel sluggish
  const [sliderDrafts, setSliderDrafts] = useState<Partial<ElectronicPlotSettings>>({});
  const [colorDrafts, setColorDrafts] = useState<Readonly<Record<string, string>>>({});
  const [energyTrackMode, setEnergyTrackMode] = useState<EnergySliderTrackMode>('fine');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  // rAF coalescing refs for continuous plot settings & color picker drags
  const pendingPlotPatchRef = useRef<Partial<ElectronicPlotSettings>>({});
  const plotRafIdRef = useRef<number | null>(null);
  const pendingColorUpdatesRef = useRef<Map<string, string>>(new Map());
  const colorRafIdRef = useRef<number | null>(null);
  const colorTimeoutIdRef = useRef<number | null>(null);
  const lastColorCommitMsRef = useRef<number>(0);

  const updatePlotSettingsRef = useRef(workspace.updatePlotSettings);
  updatePlotSettingsRef.current = workspace.updatePlotSettings;
  const setProjectionChannelColorRef = useRef(workspace.setProjectionChannelColor);
  setProjectionChannelColorRef.current = workspace.setProjectionChannelColor;

  const hasBand = workspace.bandData !== null;
  const hasDos = workspace.dosData !== null;
  const hasData = hasBand || hasDos;
  const prevHasDataRef = useRef(hasData);
  useEffect(() => {
    if (hasData !== prevHasDataRef.current) {
      prevHasDataRef.current = hasData;
      setSourceOpen(!hasData);
    }
  }, [hasData]);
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
  const isHeavyColorline =
    hasProjectedBand && workspace.plotSettings.projectionStyle === 'colorline';

  // Cached dataset energy bounds & smeared Total DOS for fast DOS Max auto-range
  const dataBounds = useMemo(
    () =>
      computeElectronicDataBounds(
        workspace.bandData,
        workspace.dosData,
        workspace.resolvedFermi.eFermi,
      ),
    [workspace.bandData, workspace.dosData, workspace.resolvedFermi.eFermi],
  );

  const totalDosCache = useMemo(
    () =>
      workspace.dosData
        ? prepareElectronicPlotDataCache({
            bandData: null,
            dosData: workspace.dosData,
            eFermi: workspace.resolvedFermi.eFermi,
            dosSmearing: workspace.plotSettings.dosSmearing,
            channels: [],
          })
        : null,
    [workspace.dosData, workspace.resolvedFermi.eFermi, workspace.plotSettings.dosSmearing],
  );

  const committedEnergyWindow =
    workspace.plotSettings.energyWindow ?? dataBounds.defaultEnergyRange;

  const autoDosMax = useMemo(
    () =>
      computeAutoDosMax(
        workspace.dosData,
        workspace.resolvedFermi.eFermi,
        committedEnergyWindow,
        workspace.plotSettings.spinDisplay,
        workspace.plotSettings.dosSmearing,
        totalDosCache,
      ),
    [
      workspace.dosData,
      workspace.resolvedFermi.eFermi,
      committedEnergyWindow,
      workspace.plotSettings.spinDisplay,
      workspace.plotSettings.dosSmearing,
      totalDosCache,
    ],
  );

  const dosMaxSliderMin = Math.max(0.2, Math.round(autoDosMax * 0.2 * 10) / 10);
  const dosMaxSliderMax = Math.max(
    dosMaxSliderMin + 1,
    Math.round(Math.max(autoDosMax * 3.0, 2.0) * 10) / 10,
  );
  const dosMaxStep = dosMaxSliderMax > 40 ? 0.5 : dosMaxSliderMax > 10 ? 0.2 : 0.1;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      if (plotRafIdRef.current !== null) {
        window.cancelAnimationFrame(plotRafIdRef.current);
      }
      if (colorRafIdRef.current !== null) {
        window.cancelAnimationFrame(colorRafIdRef.current);
      }
      if (colorTimeoutIdRef.current !== null) {
        window.clearTimeout(colorTimeoutIdRef.current);
      }
    };
  }, []);

  // Clear local slider drafts when committed workspace plot settings update
  useEffect(() => {
    setSliderDrafts({});
  }, [workspace.plotSettings]);

  // Clear local color drafts when projection channels commit or reset
  useEffect(() => {
    setColorDrafts({});
  }, [workspace.projectionChannels]);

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

  const schedulePlotSettingsPatch = useCallback(
    (patch: Partial<ElectronicPlotSettings>) => {
      setSliderDrafts((prev) => ({ ...prev, ...patch }));
      pendingPlotPatchRef.current = { ...pendingPlotPatchRef.current, ...patch };
      if (plotRafIdRef.current === null) {
        plotRafIdRef.current = window.requestAnimationFrame(() => {
          plotRafIdRef.current = null;
          const batch = pendingPlotPatchRef.current;
          pendingPlotPatchRef.current = {};
          if (Object.keys(batch).length > 0) {
            updatePlotSettingsRef.current(batch);
          }
        });
      }
    },
    [],
  );

  const flushPendingColors = useCallback(() => {
    colorRafIdRef.current = null;
    colorTimeoutIdRef.current = null;
    const pending = pendingColorUpdatesRef.current;
    if (pending.size === 0) return;
    const entries = Array.from(pending.entries());
    pending.clear();
    lastColorCommitMsRef.current = performance.now();
    for (const [channelId, hex] of entries) {
      setProjectionChannelColorRef.current(channelId, hex);
    }
  }, []);

  const scheduleChannelColorChange = useCallback(
    (channelId: string, color: string) => {
      setColorDrafts((prev) => ({ ...prev, [channelId]: color }));
      pendingColorUpdatesRef.current.set(channelId, color);
      if (colorRafIdRef.current !== null || colorTimeoutIdRef.current !== null) {
        return;
      }
      const minIntervalMs = isHeavyColorline ? 32 : 0;
      const elapsed = performance.now() - lastColorCommitMsRef.current;
      if (minIntervalMs > 0 && elapsed < minIntervalMs) {
        colorTimeoutIdRef.current = window.setTimeout(() => {
          colorTimeoutIdRef.current = null;
          colorRafIdRef.current = window.requestAnimationFrame(flushPendingColors);
        }, Math.max(1, Math.ceil(minIntervalMs - elapsed)));
      } else {
        colorRafIdRef.current = window.requestAnimationFrame(flushPendingColors);
      }
    },
    [flushPendingColors, isHeavyColorline],
  );

  const magneticSheet = useMagneticSheet({
    enabled: isBottomSheetMode,
    snap: mobileSheetSnap,
    onCommitSnap: onChangeMobileSheetSnap,
    onVisualHeightChange: onMobileSheetVisualHeightChange,
  });

  useEffect(() => {
    if (!sheetAnimateToRef) return;
    sheetAnimateToRef.current = isBottomSheetMode
      ? magneticSheet.animateToSnap
      : onChangeMobileSheetSnap;
    return () => {
      sheetAnimateToRef.current = null;
    };
  }, [
    sheetAnimateToRef,
    isBottomSheetMode,
    magneticSheet.animateToSnap,
    onChangeMobileSheetSnap,
  ]);

  // Right slide-over overlay drawer lifecycle & symmetric right-swipe dismissal
  const overlayDrawerPresent = useExitPresence(
    isOverlayMode && open,
    reducedMotion ? 0 : 150,
  );
  const swipeDrawer = useSwipeDismissDrawer({
    enabled: isOverlayMode,
    open,
    side: 'right',
    onClose: onCloseOverlay,
  });

  useEffect(() => {
    if (!isOverlayMode || !open) {
      setOverlayEntered(false);
      return;
    }
    if (reducedMotion) {
      setOverlayEntered(true);
      return;
    }
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        setOverlayEntered(true);
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [isOverlayMode, open, reducedMotion]);

  // Close right overlay drawer on Escape (capture phase)
  useEffect(() => {
    if (!isOverlayMode || !open) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseOverlay();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOverlayMode, open, onCloseOverlay]);

  const handleOverlayScrimClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (typeof window !== 'undefined') {
      if (isWithinDrawerEdgeGuard(event.clientX, window.innerWidth, 'right')) {
        return;
      }
    }
    onCloseOverlay();
  };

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

  const dosOrientationOptions: readonly SegmentedControlOption<DosOrientation>[] = [
    { value: 'horizontal', label: t('electronic.dosOrientHorizontal') },
    { value: 'vertical', label: t('electronic.dosOrientVertical') },
  ];

  const aspectRatioOptions: readonly SegmentedControlOption<PlotAspectRatioPreset>[] = [
    { value: 'auto', label: t('electronic.aspectAuto') },
    { value: '16:9', label: t('electronic.aspect16x9') },
    { value: '4:3', label: t('electronic.aspect4x3') },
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

  const structureFormula = workspace.structureFormula;
  const groupDisplayTitle = workspace.groupName ?? t('electronic.panelTitle');
  const showSecondaryGroupName =
    Boolean(workspace.groupName) &&
    Boolean(structureFormula) &&
    workspace.groupName !== structureFormula;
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

  const activeEnergyWindow =
    sliderDrafts.energyWindow !== undefined
      ? (sliderDrafts.energyWindow ?? dataBounds.defaultEnergyRange)
      : (workspace.plotSettings.energyWindow ?? dataBounds.defaultEnergyRange);
  const isEnergyAuto =
    (sliderDrafts.energyWindow !== undefined
      ? sliderDrafts.energyWindow
      : workspace.plotSettings.energyWindow) === null;

  const energySliderTrack = useMemo(
    () =>
      resolveEnergySliderTrack(
        dataBounds.energyBounds,
        activeEnergyWindow,
        energyTrackMode,
      ),
    [dataBounds.energyBounds, activeEnergyWindow, energyTrackMode],
  );
  const energyTrackFineSpanText =
    energySliderTrack.fineHalfSpan !== null
      ? Number.isInteger(energySliderTrack.fineHalfSpan)
        ? String(energySliderTrack.fineHalfSpan)
        : energySliderTrack.fineHalfSpan.toFixed(1)
      : '8';

  const clearPendingEnergyWindowDraft = useCallback(() => {
    if (pendingPlotPatchRef.current.energyWindow !== undefined) {
      const { energyWindow: _discarded, ...restPending } = pendingPlotPatchRef.current;
      pendingPlotPatchRef.current = restPending;
    }
    setSliderDrafts((prev) => {
      if (prev.energyWindow === undefined) return prev;
      const { energyWindow: _discarded, ...rest } = prev;
      return rest;
    });
  }, []);

  const handleToggleEnergyTrackMode = useCallback(() => {
    if (energySliderTrack.mode === 'fine') {
      setEnergyTrackMode('full');
      return;
    }
    setEnergyTrackMode('fine');
    if (energySliderTrack.isAutoExpanded) {
      clearPendingEnergyWindowDraft();
      workspace.updatePlotSettings({
        energyWindow: null,
        lockEnergyWindow: false,
      });
    }
  }, [
    clearPendingEnergyWindowDraft,
    energySliderTrack.isAutoExpanded,
    energySliderTrack.mode,
    workspace,
  ]);

  const handleResetEnergyAuto = useCallback(() => {
    setEnergyTrackMode('fine');
    clearPendingEnergyWindowDraft();
    workspace.updatePlotSettings({
      energyWindow: null,
      lockEnergyWindow: false,
    });
  }, [clearPendingEnergyWindowDraft, workspace]);

  const activeDosMaxSetting =
    sliderDrafts.dosMax !== undefined ? sliderDrafts.dosMax : workspace.plotSettings.dosMax;
  const isDosMaxAuto = activeDosMaxSetting === null;
  const activeDosMaxValue = Math.max(
    dosMaxSliderMin,
    Math.min(dosMaxSliderMax, activeDosMaxSetting ?? autoDosMax),
  );

  const activeSmearing = sliderDrafts.dosSmearing ?? workspace.plotSettings.dosSmearing;
  const activeLineWidth = sliderDrafts.lineWidth ?? workspace.plotSettings.lineWidth;
  const activeDosFillOpacity =
    sliderDrafts.dosFillOpacity ?? workspace.plotSettings.dosFillOpacity;
  const activeFontScale = sliderDrafts.fontScale ?? workspace.plotSettings.fontScale;
  const activeFatbandScale =
    sliderDrafts.fatbandScale ?? workspace.plotSettings.fatbandScale;

  const activeSpinGap =
    isSpinPolarized &&
    workspace.plotSettings.spinDisplay === 'up' &&
    workspace.bandGap?.spinUp
      ? workspace.bandGap.spinUp
      : isSpinPolarized &&
          workspace.plotSettings.spinDisplay === 'down' &&
          workspace.bandGap?.spinDown
        ? workspace.bandGap.spinDown
        : workspace.bandGap?.overall ?? null;
  const totalGapPairs = Math.max(1, activeSpinGap?.degeneratePairs.length ?? 1);
  const activeGapPairIdx =
    ((workspace.plotSettings.activeGapPairIndex % totalGapPairs) + totalGapPairs) %
    totalGapPairs;
  const activeGapPair = activeSpinGap?.degeneratePairs[activeGapPairIdx] ?? null;

  const skipBandGapHint = useMemo<string | null>(() => {
    if (!workspace.plotSettings.skipBandGap) return null;
    if (!activeSpinGap || activeSpinGap.isMetal || !activeSpinGap.vbm || !activeSpinGap.cbm) {
      return null;
    }
    const ef = workspace.resolvedFermi.eFermi ?? 0;
    const vbmRel = activeSpinGap.vbm.energy - ef;
    const cbmRel = activeSpinGap.cbm.energy - ef;
    const rawGapSpan = cbmRel - vbmRel;
    if (rawGapSpan < 0.25) {
      return t('electronic.skipBandGapNarrowHint');
    }
    const pad = Math.min(0.18, Math.max(0.05, rawGapSpan * 0.14));
    const valenceMaxE = vbmRel + pad;
    const conductionMinE = cbmRel - pad;
    const [eMin, eMax] = activeEnergyWindow;
    const dEv = valenceMaxE - eMin;
    const dEc = eMax - conductionMinE;
    const minRegionSpan = Math.max(0.15, (eMax - eMin) * 0.04);
    if (conductionMinE - valenceMaxE < 0.08) {
      return t('electronic.skipBandGapNarrowHint');
    }
    if (dEv < minRegionSpan || dEc < minRegionSpan) {
      return t('electronic.skipBandGapOutOfWindowHint');
    }
    return t('electronic.skipBandGapActiveHint');
  }, [
    activeEnergyWindow,
    activeSpinGap,
    t,
    workspace.plotSettings.skipBandGap,
    workspace.resolvedFermi.eFermi,
  ]);

  const activeGroup = useMemo<ElectronicGroup | null>(() => {
    if (workspace.activeGroup) {
      const matched = electronicGroups.find((g) => g.id === workspace.activeGroup?.id);
      return matched ?? workspace.activeGroup;
    }
    if (workspace.groupId) {
      return electronicGroups.find((g) => g.id === workspace.groupId) ?? null;
    }
    return null;
  }, [electronicGroups, workspace.activeGroup, workspace.groupId]);

  const switchableGroups = useMemo<readonly ElectronicGroup[]>(() => {
    if (electronicGroups.length === 0) return [];
    const primary = electronicGroups.filter((g) => g.tier === 'primary');
    if (activeGroup && activeGroup.tier === 'auxiliary') {
      return [...primary, activeGroup];
    }
    return primary.length > 0 ? primary : electronicGroups;
  }, [electronicGroups, activeGroup]);

  const baseAutoGroup = useMemo<ElectronicGroup | null>(() => {
    if (!projectIndex || !activeGroup) return null;
    const autoList = buildElectronicGroups(projectIndex);
    return autoList.find((g) => g.id === activeGroup.id) ?? null;
  }, [projectIndex, activeGroup]);

  const activeOverride = activeGroup ? groupOverrides[activeGroup.id] : undefined;
  const hasActiveOverride =
    activeOverride !== undefined &&
    (activeOverride.bandNodeId !== undefined ||
      activeOverride.dosNodeId !== undefined ||
      activeOverride.fermiNodeId !== undefined);

  const overrideCandidates = useMemo(() => {
    if (!projectIndex || !activeGroup) {
      return {
        bandSame: [] as ProjectTreeNode[],
        bandOther: [] as ProjectTreeNode[],
        dosSame: [] as ProjectTreeNode[],
        dosOther: [] as ProjectTreeNode[],
        fermiSame: [] as ProjectTreeNode[],
        fermiOther: [] as ProjectTreeNode[],
      };
    }

    const allCalcs = collectCalculationNodes(projectIndex.rootNodes);
    const bandSame: ProjectTreeNode[] = [];
    const bandOther: ProjectTreeNode[] = [];
    const dosSame: ProjectTreeNode[] = [];
    const dosOther: ProjectTreeNode[] = [];
    const fermiSame: ProjectTreeNode[] = [];
    const fermiOther: ProjectTreeNode[] = [];

    for (const node of allCalcs) {
      const calc = node.calculation;
      if (!calc) continue;
      const inContainer = isNodeInsideContainer(node, activeGroup, projectIndex);

      if (calc.roleFlags.hasBand || node.id === activeOverride?.bandNodeId) {
        (inContainer ? bandSame : bandOther).push(node);
      }
      if (calc.roleFlags.hasDos || node.id === activeOverride?.dosNodeId) {
        (inContainer ? dosSame : dosOther).push(node);
      }
      const hasFermiSource =
        calc.roleFlags.hasDos ||
        calc.roleFlags.hasEnergy ||
        calc.files.some((f) => {
          const upper = f.name.toUpperCase();
          return upper === 'OUTCAR' || upper === 'DOSCAR';
        });
      if (hasFermiSource || node.id === activeOverride?.fermiNodeId) {
        (inContainer ? fermiSame : fermiOther).push(node);
      }
    }

    return { bandSame, bandOther, dosSame, dosOther, fermiSame, fermiOther };
  }, [projectIndex, activeGroup, activeOverride]);

  const resolveAutoNodeLabel = useCallback(
    (nodeId: string | null | undefined): string => {
      if (!nodeId || !projectIndex) return t('electronic.overrideAutoNone');
      const node = findProjectNodeById(projectIndex.rootNodes, nodeId);
      if (!node) return t('electronic.overrideAutoNone');
      return t('electronic.overrideAutoOption', { label: formatNodeOptionLabel(node) });
    },
    [projectIndex, t],
  );

  const handleOverrideFieldChange = useCallback(
    (field: 'bandNodeId' | 'dosNodeId' | 'fermiNodeId', rawValue: string) => {
      if (!activeGroup || !onSetGroupOverride) return;
      const current = groupOverrides[activeGroup.id] ?? {};
      const next: {
        bandNodeId?: string | null;
        dosNodeId?: string | null;
        fermiNodeId?: string | null;
      } = { ...current };

      if (rawValue === OVERRIDE_AUTO_VALUE) {
        delete next[field];
      } else if (rawValue === OVERRIDE_NONE_VALUE) {
        next[field] = null;
      } else {
        next[field] = rawValue;
      }

      if (
        next.bandNodeId === undefined &&
        next.dosNodeId === undefined &&
        next.fermiNodeId === undefined
      ) {
        onResetGroupOverride?.(activeGroup.id);
        return;
      }
      onSetGroupOverride(activeGroup.id, next);
    },
    [activeGroup, groupOverrides, onSetGroupOverride, onResetGroupOverride],
  );

  const bandSelectValue =
    activeOverride?.bandNodeId === undefined
      ? OVERRIDE_AUTO_VALUE
      : activeOverride.bandNodeId === null
        ? OVERRIDE_NONE_VALUE
        : activeOverride.bandNodeId;
  const dosSelectValue =
    activeOverride?.dosNodeId === undefined
      ? OVERRIDE_AUTO_VALUE
      : activeOverride.dosNodeId === null
        ? OVERRIDE_NONE_VALUE
        : activeOverride.dosNodeId;
  const fermiSelectValue =
    activeOverride?.fermiNodeId === undefined
      ? OVERRIDE_AUTO_VALUE
      : activeOverride.fermiNodeId === null
        ? OVERRIDE_NONE_VALUE
        : activeOverride.fermiNodeId;

  const gapSummaryText = activeSpinGap
    ? activeSpinGap.isMetal
      ? t('header.gapMetalShort')
      : `${activeSpinGap.gapEv.toFixed(3)} eV · ${
          (activeGapPair ? activeGapPair.isDirect : activeSpinGap.isDirect)
            ? t('header.gapDirectShort')
            : t('header.gapIndirectShort')
        }`
    : undefined;

  const sourceSummaryText =
    workspace.resolvedFermi.eFermi !== null
      ? `E_F ${workspace.resolvedFermi.eFermi.toFixed(2)} eV`
      : workspace.loadedFiles.length > 0
        ? String(workspace.loadedFiles.length)
        : undefined;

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

      {/* Compact single-row project electronic group quick-switcher */}
      {switchableGroups.length > 0 && (
        <div className="shrink-0 border-b border-[var(--color-border)] px-3 py-2 md:px-3.5">
          <div className="flex items-center gap-2">
            <label
              htmlFor="electronic-group-switcher"
              className="shrink-0 text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]"
            >
              {t('electronic.switchGroupLabel')}
            </label>
            <select
              id="electronic-group-switcher"
              value={activeGroup?.id ?? ''}
              aria-label={t('electronic.switchGroupAria')}
              onChange={(e) => {
                const nextGroup = switchableGroups.find((g) => g.id === e.target.value);
                if (!nextGroup) return;
                if (onSelectElectronicGroup) {
                  onSelectElectronicGroup(nextGroup);
                } else {
                  void workspace.loadElectronicFromGroup(nextGroup);
                }
              }}
              className="h-8 min-w-0 flex-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
            >
              {!activeGroup && (
                <option value="">{t('electronic.switchGroupLabel')}...</option>
              )}
              {switchableGroups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.displayName}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-1 md:px-3.5 md:py-1.5">
        {/* Section 1: Layout & Axes (default open when data is loaded) */}
        {hasData && (
          <CollapsibleSection
            title={t('electronic.layoutAxesSection')}
            expanded={axesOpen}
            onToggle={() => setAxesOpen((prev) => !prev)}
          >
            <div className="space-y-3">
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

              {/* Energy Window: Dual-Thumb Range Slider + Auto Reset + Lock Switch */}
              <div className="space-y-2">
                <DualRangeSlider
                  label={t('electronic.energyWindowLabel')}
                  value={activeEnergyWindow}
                  min={energySliderTrack.trackBounds[0]}
                  max={energySliderTrack.trackBounds[1]}
                  step={0.1}
                  minGap={0.5}
                  onChange={(next) => schedulePlotSettingsPatch({ energyWindow: next })}
                  formatRange={(val) =>
                    t('electronic.energyRangeReadout', {
                      min: val[0].toFixed(1),
                      max: val[1].toFixed(1),
                    })
                  }
                  formatBound={(v) => `${v.toFixed(1)} eV`}
                  minThumbAriaLabel={t('electronic.energyMinThumbAria')}
                  maxThumbAriaLabel={t('electronic.energyMaxThumbAria')}
                  resetAction={
                    <div className="flex items-center gap-1">
                      {energySliderTrack.canUseFine && energySliderTrack.canExpandFull && (
                        <Button
                          variant={energySliderTrack.mode === 'full' ? 'secondary' : 'ghost'}
                          size="sm"
                          aria-pressed={energySliderTrack.mode === 'full'}
                          title={
                            energySliderTrack.mode === 'fine'
                              ? t('electronic.energyTrackToFullTitle')
                              : t('electronic.energyTrackToFineTitle', {
                                  span: energyTrackFineSpanText,
                                })
                          }
                          data-testid="electronic-energy-track-toggle"
                          data-track-mode={energySliderTrack.mode}
                          onClick={handleToggleEnergyTrackMode}
                          className="min-h-7! px-2!"
                        >
                          {energySliderTrack.mode === 'fine'
                            ? t('electronic.energyTrackFineLabel', {
                                span: energyTrackFineSpanText,
                              })
                            : t('electronic.energyTrackFullLabel')}
                        </Button>
                      )}
                      <Button
                        variant={isEnergyAuto ? 'secondary' : 'ghost'}
                        size="sm"
                        onClick={handleResetEnergyAuto}
                        className="min-h-7! px-2!"
                      >
                        {t('electronic.presetAuto')}
                      </Button>
                    </div>
                  }
                />

                <div className="space-y-1">
                  <Switch
                    checked={workspace.plotSettings.lockEnergyWindow}
                    onChange={(checked) =>
                      workspace.updatePlotSettings(
                        applyLockEnergyWindowToggle(
                          workspace.plotSettings,
                          checked,
                          activeEnergyWindow,
                        ),
                      )
                    }
                    label={t('electronic.lockEnergyWindowLabel')}
                    size="sm"
                  />
                  {workspace.plotSettings.lockEnergyWindow && (
                    <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                      {t('electronic.lockEnergyWindowHint')}
                    </p>
                  )}
                </div>
              </div>

              {/* Skip Band Gap (Energy Axis Break) */}
              {workspace.bandGap && (
                <div className="space-y-1">
                  <Switch
                    checked={workspace.plotSettings.skipBandGap}
                    onChange={(checked) =>
                      workspace.updatePlotSettings({ skipBandGap: checked })
                    }
                    disabled={!activeSpinGap || activeSpinGap.isMetal}
                    label={t('electronic.skipBandGapLabel')}
                    size="sm"
                  />
                  {skipBandGapHint && (
                    <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                      {skipBandGapHint}
                    </p>
                  )}
                </div>
              )}

              {/* DOS Max: Single Slider + Auto Reset */}
              {hasDos && (
                <SliderField
                  label={t('electronic.dosMaxLabel')}
                  value={activeDosMaxValue}
                  min={dosMaxSliderMin}
                  max={dosMaxSliderMax}
                  step={dosMaxStep}
                  formatValue={(v) =>
                    isDosMaxAuto
                      ? t('electronic.dosMaxAutoReadout', { value: autoDosMax.toFixed(1) })
                      : `${v.toFixed(1)}`
                  }
                  onChange={(v) => schedulePlotSettingsPatch({ dosMax: v })}
                  resetAction={
                    <Button
                      variant={isDosMaxAuto ? 'secondary' : 'ghost'}
                      size="sm"
                      onClick={() => workspace.updatePlotSettings({ dosMax: null })}
                      className="min-h-7! px-2!"
                    >
                      {t('electronic.presetAuto')}
                    </Button>
                  }
                />
              )}

              {/* Gaussian Smearing */}
              {hasDos && (
                <SliderField
                  label={t('electronic.dosSmearingLabel')}
                  value={activeSmearing}
                  min={0}
                  max={0.3}
                  step={0.01}
                  formatValue={(v) => `${v.toFixed(2)} eV`}
                  onChange={(v) => schedulePlotSettingsPatch({ dosSmearing: v })}
                />
              )}

              {/* Line Width */}
              <SliderField
                label={t('electronic.lineWidthLabel')}
                value={activeLineWidth}
                min={1.0}
                max={3.0}
                step={0.1}
                formatValue={(v) => `${v.toFixed(1)} px`}
                onChange={(v) => schedulePlotSettingsPatch({ lineWidth: v })}
              />

              {/* DOS Fill Opacity */}
              {hasDos && (
                <SliderField
                  label={t('electronic.dosFillOpacityLabel')}
                  value={activeDosFillOpacity}
                  min={0}
                  max={0.6}
                  step={0.02}
                  formatValue={(v) => `${Math.round(v * 100)}%`}
                  onChange={(v) => schedulePlotSettingsPatch({ dosFillOpacity: v })}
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
                value={activeFontScale}
                min={1.0}
                max={1.3}
                step={0.05}
                formatValue={(v) => `${v.toFixed(2)}x`}
                onChange={(v) => schedulePlotSettingsPatch({ fontScale: v })}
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
                  onClick={() => {
                    setEnergyTrackMode('fine');
                    workspace.resetPlotSettings();
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('electronic.resetPlotSettings')}</span>
                </Button>
              </div>
            </div>
          </CollapsibleSection>
        )}

        {/* Section 2: Projection Orbitals & Spin Style (open when PROCAR / PDOS / ISPIN=2) */}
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
              {hasProjectedBand &&
                workspace.plotSettings.projectionStyle === 'fatband' && (
                  <SliderField
                    label={t('electronic.fatbandScaleLabel')}
                    value={activeFatbandScale}
                    min={0.4}
                    max={2.4}
                    step={0.1}
                    formatValue={(v) => `${v.toFixed(1)}x`}
                    onChange={(v) => schedulePlotSettingsPatch({ fatbandScale: v })}
                  />
                )}

              {isSpinPolarized && (
                <div
                  className={`space-y-2 ${
                    hasProjectedBand && workspace.plotSettings.projectionStyle === 'fatband'
                      ? 'border-t border-[var(--color-border)] pt-2.5'
                      : ''
                  }`}
                >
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
                <div
                  className={`space-y-2.5 ${
                    (hasProjectedBand &&
                      workspace.plotSettings.projectionStyle === 'fatband') ||
                    isSpinPolarized
                      ? 'border-t border-[var(--color-border)] pt-2.5'
                      : ''
                  }`}
                >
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

                  {/* Active Channel List with orbital line style + subtle fill preview */}
                  <ul className="divide-y divide-[var(--color-border)]">
                    {workspace.projectionChannels.map((ch) => {
                      const chColor = colorDrafts[ch.id] ?? ch.resolvedColor;
                      const chDash = getStrokeDasharrayForLineStyle(
                        resolveOrbitalLineStyle(ch.orbital),
                      );
                      return (
                        <li
                          key={ch.id}
                          className={`flex items-center justify-between gap-2 text-[length:var(--text-sm)] ${
                            useTouchTargetSizing ? 'py-0.5' : 'py-1.5'
                          }`}
                        >
                          <label
                            className={`flex min-w-0 flex-1 cursor-pointer items-center gap-2 ${
                              useTouchTargetSizing ? 'min-h-10 py-1.5' : ''
                            }`.trim()}
                          >
                            <input
                              type="checkbox"
                              checked={ch.enabled}
                              onChange={() => workspace.toggleProjectionChannel(ch.id)}
                              className="h-4 w-4 shrink-0 accent-[var(--color-accent)]"
                            />
                            <svg
                              width={24}
                              height={10}
                              viewBox="0 0 24 10"
                              aria-hidden="true"
                              className="shrink-0 overflow-visible"
                            >
                              {hasPdos && activeDosFillOpacity > 0 && (
                                <rect
                                  x={0}
                                  y={1}
                                  width={24}
                                  height={8}
                                  rx={1}
                                  fill={chColor}
                                  fillOpacity={Math.min(
                                    0.35,
                                    Math.max(0.14, activeDosFillOpacity),
                                  )}
                                />
                              )}
                              <line
                                x1={1}
                                y1={5}
                                x2={23}
                                y2={5}
                                stroke={chColor}
                                strokeWidth={2.2}
                                strokeLinecap="round"
                                strokeDasharray={chDash}
                              />
                            </svg>
                            <span className="truncate font-mono text-[var(--color-text)]">
                              {ch.label}
                            </span>
                          </label>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <input
                              type="color"
                              value={chColor}
                              onChange={(e) =>
                                scheduleChannelColorChange(ch.id, e.target.value)
                              }
                              aria-label={t('electronic.channelColorAria', { label: ch.label })}
                              className={`${
                                useTouchTargetSizing ? 'h-8 w-9' : 'h-6 w-7'
                              } cursor-pointer rounded border border-[var(--color-border)] bg-transparent p-0.5`}
                            />
                            <button
                              type="button"
                              onClick={() => workspace.removeProjectionChannel(ch.id)}
                              aria-label={t('electronic.removeChannelAria', { label: ch.label })}
                              className={`inline-flex ${
                                useTouchTargetSizing ? 'h-9 w-9' : 'h-7 w-7'
                              } items-center justify-center rounded text-[var(--color-text-muted)] transition-[color,background-color] [transition-duration:var(--duration-ui)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-danger)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]`}
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          </CollapsibleSection>
        )}

        {/* Section 3: Band Gap Summary (default collapsed, live tabular summary) */}
        {workspace.bandGap && activeSpinGap && (
          <CollapsibleSection
            title={t('electronic.gapSection')}
            summary={gapSummaryText}
            expanded={gapOpen}
            onToggle={() => setGapOpen((prev) => !prev)}
          >
            <div className="space-y-2.5 text-[length:var(--text-sm)] leading-[1.45]">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[var(--color-text-muted)]">
                  {t('electronic.gapLabel')}
                </span>
                <span className="font-mono font-semibold text-[var(--color-accent)] tabular-nums">
                  {activeSpinGap.isMetal
                    ? t('electronic.gapMetal')
                    : `${activeSpinGap.gapEv.toFixed(3)} eV (${
                        (activeGapPair ? activeGapPair.isDirect : activeSpinGap.isDirect)
                          ? t('electronic.gapDirect')
                          : t('electronic.gapIndirect')
                      })`}
                </span>
              </div>

              {!activeSpinGap.isMetal && (
                <div className="space-y-1 border-t border-[var(--color-border)] pt-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="shrink-0 text-[var(--color-text-muted)]">VBM</span>
                    <span className="truncate font-mono text-[var(--color-text)] tabular-nums">
                      {formatExtremumLocation(
                        activeGapPair?.vbm ?? activeSpinGap.vbm,
                        workspace.resolvedFermi.eFermi,
                      )}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="shrink-0 text-[var(--color-text-muted)]">CBM</span>
                    <span className="truncate font-mono text-[var(--color-text)] tabular-nums">
                      {formatExtremumLocation(
                        activeGapPair?.cbm ?? activeSpinGap.cbm,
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

              {/* Single cycling button for degenerate VBM/CBM pairs (1/N -> ... -> N/N -> Off) */}
              <div className="flex items-center justify-between gap-2 border-t border-[var(--color-border)] pt-2">
                <span className="text-[var(--color-text)]">
                  {t('electronic.showGapMarkersLabel')}
                </span>
                <Button
                  variant={workspace.plotSettings.showGapMarkers ? 'secondary' : 'ghost'}
                  size="sm"
                  disabled={activeSpinGap.isMetal}
                  aria-pressed={workspace.plotSettings.showGapMarkers}
                  onClick={workspace.cycleGapMarkerPair}
                  className="min-h-7! px-2.5!"
                >
                  <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="font-mono tabular-nums">
                    {workspace.plotSettings.showGapMarkers
                      ? `${activeGapPairIdx + 1} / ${totalGapPairs}`
                      : t('electronic.gapMarkersOff')}
                  </span>
                </Button>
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

        {/* Section 4: Data Source & Reference Fermi Level (collapsed when loaded, expanded when empty) */}
        <CollapsibleSection
          title={t('electronic.sourceAndFermiSection')}
          summary={sourceSummaryText}
          expanded={sourceOpen}
          onToggle={() => setSourceOpen((prev) => !prev)}
        >
          <div className="space-y-3">
            {workspace.groupName && switchableGroups.length === 0 && (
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

            {/* Collapsible Manual Pairing Override Sub-Section */}
            {activeGroup && projectIndex && onSetGroupOverride && (
              <div className="border-y border-[var(--color-border)] py-2">
                <button
                  type="button"
                  onClick={() => setOverrideOpen((prev) => !prev)}
                  aria-expanded={overrideOpen}
                  data-testid="electronic-override-pairing-toggle"
                  className="flex w-full items-center justify-between gap-2 text-left text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)] transition-[color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:text-[var(--color-accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                >
                  <span className="min-w-0 truncate">{t('electronic.overrideToggle')}</span>
                  <span className="inline-flex shrink-0 items-center gap-1.5">
                    {hasActiveOverride && (
                      <span className="text-[var(--color-accent)]">
                        {t('projectTree.manualOverrideMarker')}
                      </span>
                    )}
                    {overrideOpen ? (
                      <ChevronUp className="h-3.5 w-3.5 text-[var(--color-text-muted)]" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 text-[var(--color-text-muted)]" aria-hidden="true" />
                    )}
                  </span>
                </button>

                {overrideOpen && (
                  <div className="mt-2.5 space-y-2.5">
                    {/* Band Source */}
                    <div className="space-y-1">
                      <label
                        htmlFor="override-band-select"
                        className="block text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
                      >
                        {t('electronic.overrideBandLabel')}
                      </label>
                      <select
                        id="override-band-select"
                        value={bandSelectValue}
                        onChange={(e) => handleOverrideFieldChange('bandNodeId', e.target.value)}
                        className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 font-mono text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
                      >
                        <option value={OVERRIDE_AUTO_VALUE}>
                          {resolveAutoNodeLabel(baseAutoGroup?.bandNodeId)}
                        </option>
                        <option value={OVERRIDE_NONE_VALUE}>
                          {t('electronic.overrideDisableOption')}
                        </option>
                        {overrideCandidates.bandSame.length > 0 && (
                          <optgroup label={t('electronic.overrideGroupSameMaterial')}>
                            {overrideCandidates.bandSame.map((node) => (
                              <option key={node.id} value={node.id}>
                                {formatNodeOptionLabel(node)}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {overrideCandidates.bandOther.length > 0 && (
                          <optgroup label={t('electronic.overrideGroupOtherProject')}>
                            {overrideCandidates.bandOther.map((node) => (
                              <option key={node.id} value={node.id}>
                                {formatNodeOptionLabel(node)}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                    </div>

                    {/* DOS Source */}
                    <div className="space-y-1">
                      <label
                        htmlFor="override-dos-select"
                        className="block text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
                      >
                        {t('electronic.overrideDosLabel')}
                      </label>
                      <select
                        id="override-dos-select"
                        value={dosSelectValue}
                        onChange={(e) => handleOverrideFieldChange('dosNodeId', e.target.value)}
                        className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 font-mono text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
                      >
                        <option value={OVERRIDE_AUTO_VALUE}>
                          {resolveAutoNodeLabel(baseAutoGroup?.dosNodeId)}
                        </option>
                        <option value={OVERRIDE_NONE_VALUE}>
                          {t('electronic.overrideDisableOption')}
                        </option>
                        {overrideCandidates.dosSame.length > 0 && (
                          <optgroup label={t('electronic.overrideGroupSameMaterial')}>
                            {overrideCandidates.dosSame.map((node) => (
                              <option key={node.id} value={node.id}>
                                {formatNodeOptionLabel(node)}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {overrideCandidates.dosOther.length > 0 && (
                          <optgroup label={t('electronic.overrideGroupOtherProject')}>
                            {overrideCandidates.dosOther.map((node) => (
                              <option key={node.id} value={node.id}>
                                {formatNodeOptionLabel(node)}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                    </div>

                    {/* Fermi Level Source */}
                    <div className="space-y-1">
                      <label
                        htmlFor="override-fermi-select"
                        className="block text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
                      >
                        {t('electronic.overrideFermiLabel')}
                      </label>
                      <select
                        id="override-fermi-select"
                        value={fermiSelectValue}
                        onChange={(e) => handleOverrideFieldChange('fermiNodeId', e.target.value)}
                        className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 font-mono text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
                      >
                        <option value={OVERRIDE_AUTO_VALUE}>
                          {resolveAutoNodeLabel(baseAutoGroup?.fermiNodeId)}
                        </option>
                        <option value={OVERRIDE_NONE_VALUE}>
                          {t('electronic.overrideDisableOption')}
                        </option>
                        {overrideCandidates.fermiSame.length > 0 && (
                          <optgroup label={t('electronic.overrideGroupSameMaterial')}>
                            {overrideCandidates.fermiSame.map((node) => (
                              <option key={node.id} value={node.id}>
                                {formatNodeOptionLabel(node)}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {overrideCandidates.fermiOther.length > 0 && (
                          <optgroup label={t('electronic.overrideGroupOtherProject')}>
                            {overrideCandidates.fermiOther.map((node) => (
                              <option key={node.id} value={node.id}>
                                {formatNodeOptionLabel(node)}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                    </div>

                    {onResetGroupOverride && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={!hasActiveOverride}
                        onClick={() => onResetGroupOverride(activeGroup.id)}
                        className="w-full justify-center"
                      >
                        <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{t('electronic.overrideReset')}</span>
                      </Button>
                    )}
                  </div>
                )}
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
      </div>
    </div>
  );

  // 1. Docked right rail (344px, asymmetric 220ms/150ms width + GPU translate3d/opacity slide; zero md: visibility overrides)
  if (isDockedMode) {
    const dockedDurationClass = reducedMotion
      ? 'duration-0'
      : open
        ? 'duration-[220ms]'
        : 'duration-[150ms]';

    return (
      <div
        data-testid="electronic-control-panel"
        data-inspector-mode="docked"
        data-open={open ? 'true' : 'false'}
        aria-hidden={!open || undefined}
        inert={!open}
        className={`h-full shrink-0 overflow-hidden transition-[width] ${dockedDurationClass} [transition-timing-function:var(--ease-instrument)] ${
          open ? 'w-[344px]' : 'w-0'
        }`}
      >
        <aside
          aria-label={t('electronic.panelAria')}
          className={`flex h-full w-[344px] flex-col bg-[var(--color-surface)] will-change-[transform,opacity] transition-[transform,opacity] ${dockedDurationClass} [transition-timing-function:var(--ease-instrument)] ${
            open
              ? 'border-l border-[var(--color-border)] [transform:translate3d(0,0,0)] opacity-100'
              : 'pointer-events-none border-l border-transparent [transform:translate3d(100%,0,0)] opacity-0'
          }`}
        >
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--color-border)] px-3.5 py-2.5">
            <h2 className="truncate text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
              {t('electronic.panelTitle')}
            </h2>
            {structureFormula && (
              <span
                data-testid="electronic-panel-formula"
                className="shrink-0 font-mono text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-text)] tabular-nums"
              >
                {structureFormula}
              </span>
            )}
          </div>
          <div className="min-h-0 flex-1">{panelBody}</div>
        </aside>
      </div>
    );
  }

  // 2. Right overlay slide-over drawer (narrow desktop & tablet split-screen)
  if (isOverlayMode) {
    if (!overlayDrawerPresent) return null;

    const drawerVisible = open && overlayEntered;
    const durationClass = reducedMotion
      ? 'duration-0'
      : drawerVisible
        ? 'duration-[220ms]'
        : 'duration-[150ms]';

    return (
      <div
        className="fixed inset-0 z-50 flex justify-end"
        role="dialog"
        aria-modal="true"
        aria-label={t('electronic.overlayDrawerAria')}
        data-testid="electronic-overlay-drawer"
        data-inspector-mode="overlay-drawer"
        onPointerDown={swipeDrawer.onPointerDown}
        onPointerMove={swipeDrawer.onPointerMove}
        onPointerUp={swipeDrawer.onPointerUp}
        onPointerCancel={swipeDrawer.onPointerCancel}
        onClickCapture={swipeDrawer.onClickCapture}
      >
        <div
          ref={swipeDrawer.scrimRef}
          aria-hidden="true"
          onClick={handleOverlayScrimClick}
          className={`fixed inset-0 touch-none bg-black/40 transition-[opacity] ${durationClass} [transition-timing-function:var(--ease-instrument)] ${
            drawerVisible ? 'opacity-100' : 'pointer-events-none opacity-0'
          }`}
        />

        <aside
          ref={swipeDrawer.drawerRef}
          className={`relative z-10 flex h-full w-[min(88vw,344px)] max-w-full touch-pan-y flex-col border-l border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] shadow-2xl will-change-transform transition-[transform] ${durationClass} [transition-timing-function:var(--ease-instrument)] ${
            drawerVisible
              ? '[transform:translate3d(0,0,0)]'
              : '[transform:translate3d(100%,0,0)]'
          }`}
        >
          <div className="flex h-10 shrink-0 touch-none items-center justify-between gap-2 border-b border-[var(--color-border)] px-3">
            <div className="flex min-w-0 flex-1 items-baseline gap-2">
              <h2 className="truncate text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
                {t('electronic.panelTitle')}
              </h2>
              {structureFormula && (
                <span
                  data-testid="electronic-panel-formula"
                  className="shrink-0 font-mono text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-text-muted)] tabular-nums"
                >
                  {structureFormula}
                </span>
              )}
            </div>
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={onCloseOverlay}
              aria-label={t('electronic.closeOverlayAria')}
              title={t('electronic.closeOverlayAria')}
              data-testid="electronic-overlay-close-btn"
              className="h-8! w-8! shrink-0"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
          <div className="min-h-0 flex-1">{panelBody}</div>
        </aside>
      </div>
    );
  }

  // 3. Compact landscape phone guard (docked side drawer + floating reopen button)
  if (isCompactLandscapeMode) {
    return mobileSheetSnap !== 'collapsed' ? (
      <aside
        aria-label={t('electronic.panelAria')}
        data-inspector-mode="compact-landscape"
        className="flex h-full w-[min(320px,48vw)] shrink-0 flex-col border-l border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
      >
        <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[var(--color-border)] px-2.5">
          <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
            <span
              className={`${
                structureFormula ? 'shrink-0' : 'min-w-0 truncate'
              } text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-text)] tabular-nums`}
            >
              {structureFormula ?? groupDisplayTitle}
            </span>
            {showSecondaryGroupName && (
              <>
                <span
                  aria-hidden="true"
                  className="shrink-0 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
                >
                  ·
                </span>
                <span className="min-w-0 truncate text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                  {workspace.groupName}
                </span>
              </>
            )}
          </div>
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
      <div
        data-inspector-mode="compact-landscape"
        className="pointer-events-none fixed bottom-2 right-2 z-30"
      >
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
    );
  }

  // 4. Portrait touch bottom sheet (phones and portrait tablets, zero md:hidden)
  return (
    <aside
      ref={magneticSheet.sheetRef}
      aria-label={t('electronic.panelAria')}
      data-mobile-sheet-snap={mobileSheetSnap}
      data-inspector-mode="bottom-sheet"
      className={`fixed inset-x-0 bottom-0 z-30 flex flex-col overflow-hidden border-t border-[var(--color-border)] bg-[var(--color-surface)] pb-[env(safe-area-inset-bottom)] text-[var(--color-text)] ${
        mobileSheetSnap === 'full'
          ? 'h-[78dvh] rounded-t-xl shadow-2xl'
          : mobileSheetSnap === 'half'
            ? 'h-[min(48dvh,440px)] rounded-t-xl shadow-lg'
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
          <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
            <span
              data-testid="electronic-mobile-sheet-title"
              className={`${
                structureFormula ? 'shrink-0' : 'min-w-0 truncate'
              } text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)] tabular-nums`}
            >
              {structureFormula ?? groupDisplayTitle}
            </span>
            {showSecondaryGroupName && (
              <>
                <span
                  aria-hidden="true"
                  className="shrink-0 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
                >
                  ·
                </span>
                <span className="min-w-0 truncate text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                  {workspace.groupName}
                </span>
              </>
            )}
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
  );
});
