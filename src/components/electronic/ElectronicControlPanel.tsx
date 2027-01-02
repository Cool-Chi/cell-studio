import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type MutableRefObject,
} from 'react';
import {
  computeAutoDosMax,
  computeElectronicDataBounds,
  prepareElectronicPlotDataCache,
  resolveEnergySliderTrack,
  type EnergySliderTrackMode,
  type PlotLayoutMode,
} from '../../analysis/electronic';
import {
  usePersistedSectionState,
  type ElectronicColorOverrides,
  type ElectronicPlotSettings,
  type InspectorMode,
  type LoadNodeStructureResult,
  type UseElectronicWorkspaceReturn,
} from '../../hooks';
import type { Mat3 } from '../../core';
import { useI18n } from '../../i18n';
import type { SheetAnchorMetrics } from '../../motion';
import type {
  ElectronicGroup,
  ElectronicGroupOverride,
  ProjectIndex,
} from '../../project';
import { RightPanelShell, type MobileSheetSnap } from '../RightPanelShell';
import {
  DOS_MAX_SLIDER_MAX,
  DOS_MAX_SLIDER_MIN,
  DOS_MAX_SLIDER_STEP,
  ElectronicAxesSection,
  resolveEnergyWindowActionMode,
  type EnergyWindowActionMode,
} from './sections/ElectronicAxesSection';
import { ElectronicBandGapSection } from './sections/ElectronicBandGapSection';
import { ElectronicProjectionSection } from './sections/ElectronicProjectionSection';
import { ElectronicSourceFermiSection } from './sections/ElectronicSourceFermiSection';
import {
  ElectronicUnfoldingSection,
  resolveUnfoldingSectionDefaultExpanded,
  resolveWavecarSourceStatus,
} from './sections/ElectronicUnfoldingSection';
import { hasElectronicLegendItems } from './legendDragMath';

export {
  DOS_MAX_SLIDER_MIN,
  DOS_MAX_SLIDER_MAX,
  DOS_MAX_SLIDER_STEP,
  resolveEnergyWindowActionMode,
  type EnergyWindowActionMode,
};

export interface ElectronicControlPanelProps {
  readonly workspace: UseElectronicWorkspaceReturn;
  readonly projectIndex?: ProjectIndex | null;
  readonly electronicGroups?: readonly ElectronicGroup[];
  readonly groupOverrides?: Readonly<Record<string, ElectronicGroupOverride>>;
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
  readonly activeStructureLattice?: Mat3 | null;
  readonly loadNodeStructure?: (
    nodeId: string,
    overrideFilePath?: string,
  ) => Promise<LoadNodeStructureResult>;
  readonly onOpenUnfoldingKpoints?: (initialMatrix?: Mat3 | null) => void;
}

type ElectronicSectionKey = 'axes' | 'unfolding' | 'projection' | 'gap' | 'source';

const ELECTRONIC_SECTION_KEYS: readonly ElectronicSectionKey[] = [
  'axes',
  'unfolding',
  'projection',
  'gap',
  'source',
];

const EMPTY_ELECTRONIC_GROUPS: readonly ElectronicGroup[] = [];
const EMPTY_GROUP_OVERRIDES: Readonly<Record<string, ElectronicGroupOverride>> = {};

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
  electronicGroups = EMPTY_ELECTRONIC_GROUPS,
  groupOverrides = EMPTY_GROUP_OVERRIDES,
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
  activeStructureLattice = null,
  loadNodeStructure,
  onOpenUnfoldingKpoints,
}: ElectronicControlPanelProps) {
  const { t } = useI18n();
  const { overrides: sectionOverrides, toggleSection } = usePersistedSectionState(
    'electronic',
    ELECTRONIC_SECTION_KEYS,
  );

  // Instant local drafts for continuous controls so sliders & swatches never feel sluggish
  const [sliderDrafts, setSliderDrafts] = useState<Partial<ElectronicPlotSettings>>({});
  const [colorDrafts, setColorDrafts] = useState<Readonly<Record<string, string>>>({});
  const [energyTrackMode, setEnergyTrackMode] = useState<EnergySliderTrackMode>('fine');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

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

  const hasWavecar = useMemo(
    () =>
      resolveWavecarSourceStatus(
        workspace.activeBundle,
        workspace.loadedFiles,
        workspace.unfoldingConfig,
      ).hasWavecar || workspace.unfoldedBand !== null,
    [
      workspace.activeBundle,
      workspace.loadedFiles,
      workspace.unfoldingConfig,
      workspace.unfoldedBand,
    ],
  );
  const hasUnfoldedBand = Boolean(
    workspace.plotSettings.showUnfolded &&
      workspace.unfoldedBand &&
      workspace.unfoldedBand.nPrimKpoints > 0 &&
      workspace.unfoldedBand.nSuperBands > 0,
  );
  const hasBand = workspace.bandData !== null || hasUnfoldedBand;
  const hasDos = workspace.dosData !== null;
  const hasData = hasBand || hasDos;
  const axesOpen = sectionOverrides.axes ?? true;
  const unfoldingOpen = resolveUnfoldingSectionDefaultExpanded(
    sectionOverrides.unfolding,
    hasWavecar,
  );
  const projectionOpen = sectionOverrides.projection ?? true;
  const gapOpen = sectionOverrides.gap ?? false;
  const sourceOpen = sectionOverrides.source ?? !hasData;

  const hasProjectedBand =
    (workspace.bandData !== null || workspace.unfoldedBand !== null) &&
    workspace.projectedBand !== null;
  const hasPdos = hasDos && Boolean(workspace.dosData?.hasPartial);
  const isSpinPolarized =
    workspace.bandData?.spinMode === 2 ||
    workspace.dosData?.spinMode === 2 ||
    workspace.unfoldedBand?.spinMode === 2;
  const showProjectionSection = hasProjectedBand || hasPdos || isSpinPolarized;
  const resolvedLayout = resolveCurrentLayout(
    workspace.plotSettings.layoutMode,
    hasBand,
    hasDos,
  );
  const hasLegendItems = useMemo(
    () =>
      hasElectronicLegendItems({
        resolvedLayout,
        hasDos,
        bandData: workspace.bandData,
        projectedBand: workspace.projectedBand,
        unfoldedBand: workspace.unfoldedBand,
        showUnfolded: workspace.plotSettings.showUnfolded,
        unfoldColorMode: workspace.plotSettings.unfoldColorMode,
        projectionStyle: workspace.plotSettings.projectionStyle,
        enabledChannelSpecies: workspace.projectionChannels
          .filter((ch) => ch.enabled)
          .map((ch) => ch.species),
      }),
    [
      hasDos,
      resolvedLayout,
      workspace.bandData,
      workspace.plotSettings.projectionStyle,
      workspace.plotSettings.showUnfolded,
      workspace.plotSettings.unfoldColorMode,
      workspace.projectedBand,
      workspace.projectionChannels,
      workspace.unfoldedBand,
    ],
  );
  const isHeavyColorline =
    hasProjectedBand && workspace.plotSettings.projectionStyle === 'colorline';

  // Cached dataset energy bounds & smeared Total DOS for fast DOS Max auto-range
  const activeUnfoldedForBounds = workspace.plotSettings.showUnfolded
    ? workspace.unfoldedBand
    : null;
  const dataBounds = useMemo(
    () =>
      computeElectronicDataBounds(
        workspace.bandData,
        workspace.dosData,
        workspace.resolvedFermi.eFermi,
        activeUnfoldedForBounds,
      ),
    [
      workspace.bandData,
      workspace.dosData,
      workspace.resolvedFermi.eFermi,
      activeUnfoldedForBounds,
    ],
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

  useEffect(() => {
    return () => {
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

  const handleSetLockProjectionColors = useCallback(
    (locked: boolean, snapshotColors?: ElectronicColorOverrides) => {
      if (locked) {
        if (colorTimeoutIdRef.current !== null) {
          window.clearTimeout(colorTimeoutIdRef.current);
          colorTimeoutIdRef.current = null;
        }
        if (colorRafIdRef.current !== null) {
          window.cancelAnimationFrame(colorRafIdRef.current);
          colorRafIdRef.current = null;
        }
        flushPendingColors();
      }
      workspace.setLockProjectionColors(locked, snapshotColors);
    },
    [flushPendingColors, workspace.setLockProjectionColors],
  );

  const handleFileChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const files = event.target.files;
      if (files && files.length > 0) {
        void workspace.loadStandaloneElectronicFiles(files);
      }
      event.target.value = '';
    },
    [workspace.loadStandaloneElectronicFiles],
  );

  const handleTriggerAddFiles = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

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
  const energyWindowActionMode = resolveEnergyWindowActionMode(
    isEnergyAuto,
    energySliderTrack.mode,
    energySliderTrack.canExpandFull,
  );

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

  const handleEnergyWindowAction = useCallback(() => {
    if (energyWindowActionMode === 'to-full') {
      setEnergyTrackMode('full');
      return;
    }
    setEnergyTrackMode('fine');
    clearPendingEnergyWindowDraft();
    workspace.updatePlotSettings({
      energyWindow: null,
      lockEnergyWindow: false,
    });
  }, [clearPendingEnergyWindowDraft, energyWindowActionMode, workspace.updatePlotSettings]);

  const handleResetAllPlotSettings = useCallback(() => {
    setEnergyTrackMode('fine');
    workspace.resetPlotSettings();
  }, [workspace.resetPlotSettings]);

  const activeDosMaxSetting =
    sliderDrafts.dosMax !== undefined ? sliderDrafts.dosMax : workspace.plotSettings.dosMax;
  const isDosMaxAuto = activeDosMaxSetting === null;
  const activeDosMaxValue = Math.max(
    DOS_MAX_SLIDER_MIN,
    Math.min(DOS_MAX_SLIDER_MAX, Math.round(activeDosMaxSetting ?? autoDosMax)),
  );

  const activeSmearing = sliderDrafts.dosSmearing ?? workspace.plotSettings.dosSmearing;
  const activeLineWidth = sliderDrafts.lineWidth ?? workspace.plotSettings.lineWidth;
  const activeDosFillOpacity =
    sliderDrafts.dosFillOpacity ?? workspace.plotSettings.dosFillOpacity;
  const activeFontScale = sliderDrafts.fontScale ?? workspace.plotSettings.fontScale;
  const activeFatbandScale =
    sliderDrafts.fatbandScale ?? workspace.plotSettings.fatbandScale;
  const activeUnfoldMinWeight =
    sliderDrafts.unfoldMinWeight ?? workspace.plotSettings.unfoldMinWeight;
  const activeUnfoldPointScale =
    sliderDrafts.unfoldPointScale ?? workspace.plotSettings.unfoldPointScale;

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

  const handleToggleAxes = useCallback(() => toggleSection('axes', true), [toggleSection]);
  const handleToggleUnfolding = useCallback(
    () => toggleSection('unfolding', hasWavecar),
    [hasWavecar, toggleSection],
  );
  const handleToggleProjection = useCallback(
    () => toggleSection('projection', true),
    [toggleSection],
  );
  const handleToggleGap = useCallback(() => toggleSection('gap', false), [toggleSection]);
  const handleToggleSource = useCallback(
    () => toggleSection('source', !hasData),
    [hasData, toggleSection],
  );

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

  const dockedHeader = (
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
  );

  const overlayHeaderContent = (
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
  );

  const compactHeaderContent = (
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
  );

  const bottomSheetHeaderContent = (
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
  );

  return (
    <RightPanelShell
      inspectorMode={inspectorMode}
      open={open}
      onCloseOverlay={onCloseOverlay}
      mobileSheetSnap={mobileSheetSnap}
      onChangeMobileSheetSnap={onChangeMobileSheetSnap}
      onMobileSheetVisualHeightChange={onMobileSheetVisualHeightChange}
      sheetAnimateToRef={sheetAnimateToRef}
      dockedTestId="electronic-control-panel"
      overlayTestId="electronic-overlay-drawer"
      overlayCloseTestId="electronic-overlay-close-btn"
      desktopAsideAriaLabel={t('electronic.panelAria')}
      overlayDrawerAriaLabel={t('electronic.overlayDrawerAria')}
      overlayCloseAriaLabel={t('electronic.closeOverlayAria')}
      mobileAsideAriaLabel={t('electronic.panelAria')}
      compactOpenButtonLabel={t('electronic.panelTitle')}
      compactHeaderPaddingClass="px-2.5"
      dockedHeader={dockedHeader}
      overlayHeaderContent={overlayHeaderContent}
      compactHeaderContent={compactHeaderContent}
      bottomSheetHeaderContent={bottomSheetHeaderContent}
    >
      <div className="flex h-full min-h-0 flex-col bg-[var(--color-surface)] text-[var(--color-text)]">
        {/* Intentionally omit file extension filter attribute across all file inputs */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          aria-label={t('electronic.fileInputAria')}
          onChange={handleFileChange}
          className="sr-only"
        />

        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-1 md:px-3.5 md:py-1.5">
          {hasData && (
            <ElectronicAxesSection
              expanded={axesOpen}
              onToggle={handleToggleAxes}
              resolvedLayout={resolvedLayout}
              hasDos={hasDos}
              hasBandGap={workspace.bandGap !== null}
              hasLegendItems={hasLegendItems}
              fermiSource={workspace.resolvedFermi.source}
              hasFermi={
                (workspace.resolvedFermi.eFermi !== null &&
                  Number.isFinite(workspace.resolvedFermi.eFermi)) ||
                (workspace.dosData !== null &&
                  Number.isFinite(workspace.dosData.eFermi)) ||
                (workspace.plotSettings.showUnfolded &&
                  workspace.unfoldedBand !== null &&
                  workspace.unfoldedBand.eFermiFromWavecar !== null &&
                  Number.isFinite(workspace.unfoldedBand.eFermiFromWavecar))
              }
              activeSpinGap={activeSpinGap}
              plotSettings={workspace.plotSettings}
              activeEnergyWindow={activeEnergyWindow}
              energySliderTrack={energySliderTrack}
              energyWindowActionMode={energyWindowActionMode}
              skipBandGapHint={skipBandGapHint}
              activeDosMaxValue={activeDosMaxValue}
              isDosMaxAuto={isDosMaxAuto}
              autoDosMax={autoDosMax}
              activeSmearing={activeSmearing}
              activeLineWidth={activeLineWidth}
              activeDosFillOpacity={activeDosFillOpacity}
              activeFontScale={activeFontScale}
              onEnergyWindowAction={handleEnergyWindowAction}
              onSchedulePlotSettingsPatch={schedulePlotSettingsPatch}
              onUpdatePlotSettings={workspace.updatePlotSettings}
              onResetAllPlotSettings={handleResetAllPlotSettings}
            />
          )}

          <ElectronicUnfoldingSection
            expanded={unfoldingOpen}
            onToggle={handleToggleUnfolding}
            activeBundle={workspace.activeBundle}
            loadedFiles={workspace.loadedFiles}
            projectIndex={projectIndex}
            activeStructureLattice={activeStructureLattice}
            hasProjectedBand={hasProjectedBand}
            unfoldedBand={workspace.unfoldedBand}
            unfoldingStatus={workspace.unfoldingStatus}
            unfoldingError={workspace.unfoldingError}
            unfoldingConfig={workspace.unfoldingConfig}
            unfoldingDiagnostics={workspace.unfoldingDiagnostics}
            progress={workspace.progress}
            plotSettings={workspace.plotSettings}
            activeUnfoldMinWeight={activeUnfoldMinWeight}
            activeUnfoldPointScale={activeUnfoldPointScale}
            loadNodeStructure={loadNodeStructure}
            onAttachWavecar={workspace.attachStandaloneWavecar}
            onSetUnfoldingConfig={workspace.setUnfoldingConfig}
            onSetGammaHalfAxis={workspace.setUnfoldingGammaHalfAxis}
            onRunUnfolding={workspace.runBandUnfolding}
            onCancelUnfolding={workspace.cancelBandUnfolding}
            onClearUnfolding={workspace.clearBandUnfolding}
            onSchedulePlotSettingsPatch={schedulePlotSettingsPatch}
            onUpdatePlotSettings={workspace.updatePlotSettings}
            onOpenUnfoldingKpoints={onOpenUnfoldingKpoints}
          />

          {showProjectionSection && (
            <ElectronicProjectionSection
              expanded={projectionOpen}
              onToggle={handleToggleProjection}
              activeTabKey={workspace.activeElectronicTabId ?? workspace.groupId ?? ''}
              hasProjectedBand={hasProjectedBand}
              hasPdos={hasPdos}
              isSpinPolarized={isSpinPolarized}
              useTouchTargetSizing={useTouchTargetSizing}
              plotSettings={workspace.plotSettings}
              activeFatbandScale={activeFatbandScale}
              activeDosFillOpacity={activeDosFillOpacity}
              availableSpecies={workspace.availableSpecies}
              availableOrbitals={workspace.availableOrbitals}
              projectionChannels={workspace.projectionChannels}
              activeProjectionPresetMode={workspace.activeProjectionPresetMode}
              colorDrafts={colorDrafts}
              onSchedulePlotSettingsPatch={schedulePlotSettingsPatch}
              onUpdatePlotSettings={workspace.updatePlotSettings}
              onApplyProjectionPreset={workspace.applyProjectionPreset}
              onResetProjectionChannelColors={workspace.resetProjectionChannelColors}
              onSetLockProjectionColors={handleSetLockProjectionColors}
              onToggleProjectionChannel={workspace.toggleProjectionChannel}
              onScheduleChannelColorChange={scheduleChannelColorChange}
            />
          )}

          {workspace.bandGap && activeSpinGap && (
            <ElectronicBandGapSection
              expanded={gapOpen}
              onToggle={handleToggleGap}
              groupName={workspace.groupName}
              bandGap={workspace.bandGap}
              activeSpinGap={activeSpinGap}
              activeGapPairIndex={workspace.plotSettings.activeGapPairIndex}
              showGapMarkers={workspace.plotSettings.showGapMarkers}
              eFermi={workspace.resolvedFermi.eFermi}
              fermiSource={workspace.resolvedFermi.source}
              fermiSourceLabel={workspace.resolvedFermi.sourceLabel}
              onCycleGapMarkerPair={workspace.cycleGapMarkerPair}
            />
          )}

          <ElectronicSourceFermiSection
            expanded={sourceOpen}
            onToggle={handleToggleSource}
            groupName={workspace.groupName}
            groupId={workspace.groupId}
            activeGroupProp={workspace.activeGroup}
            projectIndex={projectIndex}
            electronicGroups={electronicGroups}
            groupOverrides={groupOverrides}
            loadedFiles={workspace.loadedFiles}
            uncachedFiles={workspace.uncachedFiles}
            resolvedFermi={workspace.resolvedFermi}
            fermiMode={workspace.fermiMode}
            manualEFermi={workspace.manualEFermi}
            onSetFermiMode={workspace.setFermiMode}
            onSetManualEFermi={workspace.setManualEFermi}
            onSetGroupOverride={onSetGroupOverride}
            onResetGroupOverride={onResetGroupOverride}
            onTriggerAddFiles={handleTriggerAddFiles}
            onClearWorkspace={workspace.clearElectronicWorkspace}
          />
        </div>
      </div>
    </RightPanelShell>
  );
});
