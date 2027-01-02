import { memo, useCallback, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, Crosshair } from 'lucide-react';
import type {
  BandEdgeAnalysisResult,
  BandEdgeOrbitalCharacterResult,
  BandGapResult,
  CarrierEffectiveMassResult,
  EffectiveMassStatus,
  FermiSource,
  OrbitalCharacterStatus,
  SpinGapInfo,
} from '../../../analysis/electronic';
import { useCopyFeedback } from '../../../hooks/useCopyFeedback';
import { useI18n, type TranslationKey } from '../../../i18n';
import { Button, CollapsibleSection } from '../../ui';

const GLOBAL_MASS_DEGRADED_STATUSES: ReadonlySet<EffectiveMassStatus> = new Set([
  'metallic',
  'unfolded-unsupported',
  'uncorrected-k-axis',
  'no-extremum',
]);

function formatExtremumLocation(
  extremum: SpinGapInfo['vbm'],
  eFermi: number | null,
): string {
  if (!extremum) return 'N/A';
  const rel = eFermi !== null ? extremum.energy - eFermi : extremum.energy;
  const kPart = extremum.kLabel ? ` @ ${extremum.kLabel}` : ` @ k#${extremum.kIndex + 1}`;
  return `${rel.toFixed(3)} eV${kPart}`;
}

function resolveEffectiveMassStatusKey(status: EffectiveMassStatus): TranslationKey {
  switch (status) {
    case 'metallic':
      return 'electronic.effectiveMassStatusMetallic';
    case 'unfolded-unsupported':
      return 'electronic.effectiveMassStatusUnfolded';
    case 'uncorrected-k-axis':
      return 'electronic.effectiveMassStatusUncorrected';
    case 'insufficient-points':
      return 'electronic.effectiveMassStatusInsufficient';
    case 'flat-band':
      return 'electronic.effectiveMassStatusFlatBand';
    case 'invalid-curvature':
      return 'electronic.effectiveMassStatusInvalidCurvature';
    case 'no-extremum':
    case 'ok':
      return 'electronic.effectiveMassStatusNoExtremum';
  }
}

function resolveOrbitalStatusKey(status: OrbitalCharacterStatus): TranslationKey {
  switch (status) {
    case 'no-procar':
      return 'electronic.orbitalStatusNoProcar';
    case 'procar-mismatch':
      return 'electronic.orbitalStatusProcarMismatch';
    case 'spin-channel-missing':
      return 'electronic.orbitalStatusSpinMissing';
    case 'zero-weight':
      return 'electronic.orbitalStatusZeroWeight';
    case 'no-extremum':
    case 'ok':
      return 'electronic.orbitalStatusNoExtremum';
  }
}

function formatTopOrbitals(
  items: readonly { readonly label: string; readonly percent: number }[],
  maxItems: number,
  separator: string,
): string {
  return items
    .slice(0, maxItems)
    .map((item) => `${item.label} ${item.percent.toFixed(1)}%`)
    .join(separator);
}

function formatEffectiveMassClipboardRow(
  prefix: string,
  result: CarrierEffectiveMassResult,
): string | null {
  if (result.status !== 'ok') return null;
  const validBranches = result.branches.filter(
    (br) => br.status === 'ok' && br.massRatio !== null,
  );
  if (validBranches.length === 0) return null;
  const degTag =
    result.degenerateBandCount > 1 ? ` (${result.degenerateBandCount}-fold)` : '';
  const parts = validBranches.map((br) => {
    const qualityTag = br.quality === 'poor' ? ', non-parabolic' : '';
    return `${br.directionLabel} ${br.massRatio!.toFixed(2)} (R^2=${br.rSquared.toFixed(3)}${qualityTag})`;
  });
  return `${prefix}${degTag} (m*/m_e): ${parts.join(', ')}`;
}

function formatOrbitalClipboardRow(
  prefix: string,
  result: BandEdgeOrbitalCharacterResult,
): string | null {
  if (result.status !== 'ok' || result.bySpeciesShell.length === 0) return null;
  const degTag =
    result.degenerateBandCount > 1 ? ` (${result.degenerateBandCount}-fold)` : '';
  const shellText = formatTopOrbitals(result.bySpeciesShell, 3, ', ');
  const lmText =
    result.lorbit === 11 && result.bySpeciesOrbital.length > 0
      ? ` | lm: ${formatTopOrbitals(result.bySpeciesOrbital, 5, ', ')}`
      : '';
  return `${prefix} Orbitals${degTag}: ${shellText}${lmText}`;
}

export function buildGapClipboardSummary(
  groupName: string | null,
  bandGap: BandGapResult,
  eFermi: number | null,
  fermiSourceLabel: string | null,
  activeGapPairIndex: number,
  labels: {
    readonly direct: string;
    readonly indirect: string;
    readonly metal: string;
    readonly spinUp: string;
    readonly spinDown: string;
    readonly overall: string;
  },
  fermiSource?: FermiSource | null,
  bandEdgeAnalysis?: BandEdgeAnalysisResult | null,
): string {
  const lines: string[] = [];
  if (groupName) {
    lines.push(`Structure: ${groupName}`);
  }
  if (eFermi !== null) {
    const src = fermiSourceLabel ? ` (${fermiSourceLabel})` : '';
    const refPrefix = fermiSource === 'vbm' ? 'E_VBM' : 'E_F';
    lines.push(`${refPrefix} = ${eFermi.toFixed(4)} eV${src}`);
  }

  const formatRow = (prefix: string, info: SpinGapInfo) => {
    if (info.isMetal) {
      return `${prefix}: ${labels.metal} (0.000 eV)`;
    }
    const totalPairs = Math.max(1, info.degeneratePairs.length);
    const pairIdx = ((activeGapPairIndex % totalPairs) + totalPairs) % totalPairs;
    const pair = info.degeneratePairs[pairIdx];
    const isDirect = pair ? pair.isDirect : info.isDirect;
    const vbm = pair ? pair.vbm : info.vbm;
    const cbm = pair ? pair.cbm : info.cbm;
    const kind = isDirect ? labels.direct : labels.indirect;
    return `${prefix}: ${info.gapEv.toFixed(3)} eV (${kind}) | VBM ${formatExtremumLocation(
      vbm,
      eFermi,
    )} | CBM ${formatExtremumLocation(cbm, eFermi)}`;
  };

  if (bandGap.spinUp && bandGap.spinDown) {
    lines.push(formatRow(labels.overall, bandGap.overall));
    lines.push(formatRow(labels.spinUp, bandGap.spinUp));
    lines.push(formatRow(labels.spinDown, bandGap.spinDown));
  } else {
    lines.push(formatRow('Band Gap', bandGap.overall));
  }

  if (bandEdgeAnalysis) {
    const holeLine = formatEffectiveMassClipboardRow('m_h*', bandEdgeAnalysis.holeMass);
    if (holeLine) lines.push(holeLine);
    const electronLine = formatEffectiveMassClipboardRow('m_e*', bandEdgeAnalysis.electronMass);
    if (electronLine) lines.push(electronLine);
    const vbmOrbLine = formatOrbitalClipboardRow('VBM', bandEdgeAnalysis.vbmOrbital);
    if (vbmOrbLine) lines.push(vbmOrbLine);
    const cbmOrbLine = formatOrbitalClipboardRow('CBM', bandEdgeAnalysis.cbmOrbital);
    if (cbmOrbLine) lines.push(cbmOrbLine);
  }

  return lines.join('\n');
}

export interface ElectronicBandGapSectionProps {
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly groupName: string | null;
  readonly bandGap: BandGapResult;
  readonly activeSpinGap: SpinGapInfo;
  readonly bandEdgeAnalysis?: BandEdgeAnalysisResult | null;
  readonly activeGapPairIndex: number;
  readonly showGapMarkers: boolean;
  readonly eFermi: number | null;
  readonly fermiSource?: FermiSource | null;
  readonly fermiSourceLabel: string | null;
  readonly onCycleGapMarkerPair: () => void;
}

export const ElectronicBandGapSection = memo(function ElectronicBandGapSection({
  expanded,
  onToggle,
  groupName,
  bandGap,
  activeSpinGap,
  bandEdgeAnalysis = null,
  activeGapPairIndex,
  showGapMarkers,
  eFermi,
  fermiSource = null,
  fermiSourceLabel,
  onCycleGapMarkerPair,
}: ElectronicBandGapSectionProps) {
  const { t } = useI18n();
  const { copied: copiedGap, copy: copyGapText } = useCopyFeedback();
  const [lmExpanded, setLmExpanded] = useState(false);

  const totalGapPairs = Math.max(1, activeSpinGap.degeneratePairs.length);
  const activeGapPairIdx =
    ((activeGapPairIndex % totalGapPairs) + totalGapPairs) % totalGapPairs;
  const activeGapPair = activeSpinGap.degeneratePairs[activeGapPairIdx] ?? null;

  const gapSummaryText = activeSpinGap.isMetal
    ? t('header.gapMetalShort')
    : `${activeSpinGap.gapEv.toFixed(3)} eV · ${
        (activeGapPair ? activeGapPair.isDirect : activeSpinGap.isDirect)
          ? t('header.gapDirectShort')
          : t('header.gapIndirectShort')
      }`;

  const handleCopyGapSummary = useCallback(async () => {
    const summaryText = buildGapClipboardSummary(
      groupName,
      bandGap,
      eFermi,
      fermiSourceLabel,
      activeGapPairIndex,
      {
        direct: t('electronic.gapDirect'),
        indirect: t('electronic.gapIndirect'),
        metal: t('electronic.gapMetal'),
        spinUp: t('electronic.gapSpinUp'),
        spinDown: t('electronic.gapSpinDown'),
        overall: t('electronic.gapOverall'),
      },
      fermiSource,
      bandEdgeAnalysis,
    );
    if (!summaryText) return;
    await copyGapText(summaryText);
  }, [
    activeGapPairIndex,
    bandEdgeAnalysis,
    bandGap,
    copyGapText,
    eFermi,
    fermiSource,
    fermiSourceLabel,
    groupName,
    t,
  ]);

  const holeMass = bandEdgeAnalysis?.holeMass ?? null;
  const electronMass = bandEdgeAnalysis?.electronMass ?? null;
  const sharedGlobalMassStatus =
    holeMass &&
    electronMass &&
    holeMass.status === electronMass.status &&
    GLOBAL_MASS_DEGRADED_STATUSES.has(holeMass.status)
      ? holeMass.status
      : null;
  const hasAnyValidMass = Boolean(
    holeMass?.status === 'ok' || electronMass?.status === 'ok',
  );

  const vbmOrbital = bandEdgeAnalysis?.vbmOrbital ?? null;
  const cbmOrbital = bandEdgeAnalysis?.cbmOrbital ?? null;
  const sharedOrbitalDegradedStatus =
    vbmOrbital &&
    cbmOrbital &&
    vbmOrbital.status !== 'ok' &&
    cbmOrbital.status !== 'ok' &&
    vbmOrbital.status === cbmOrbital.status
      ? vbmOrbital.status
      : null;
  const hasVbmLm = Boolean(
    vbmOrbital?.status === 'ok' &&
      vbmOrbital.lorbit === 11 &&
      vbmOrbital.bySpeciesOrbital.length > 0,
  );
  const hasCbmLm = Boolean(
    cbmOrbital?.status === 'ok' &&
      cbmOrbital.lorbit === 11 &&
      cbmOrbital.bySpeciesOrbital.length > 0,
  );
  const hasLmDetails = hasVbmLm || hasCbmLm;

  const renderCarrierMassBlock = (
    result: CarrierEffectiveMassResult,
    labelKey: 'electronic.effectiveMassHoleLabel' | 'electronic.effectiveMassElectronLabel',
    testId: string,
  ) => (
    <div data-testid={testId} className="space-y-1">
      <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 min-w-0">
        <span className="font-medium text-[var(--color-text)]">{t(labelKey)}</span>
        {result.degenerateBandCount > 1 && (
          <span
            data-testid={`${testId}-degenerate`}
            className="text-[var(--color-text-muted)]"
          >
            {t('electronic.bandEdgeDegenerateCount', {
              count: result.degenerateBandCount,
            })}
          </span>
        )}
      </div>

      {result.branches.length > 0 ? (
        <div className="space-y-1 pl-2">
          {result.branches.map((branch) => (
            <div
              key={`${result.carrier}-${branch.side}-${branch.directionLabel}`}
              data-testid={`effective-mass-branch-${result.carrier}-${branch.side}`}
              className="space-y-0.5 min-w-0"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 min-w-0">
                <span className="min-w-0 break-words font-mono text-[var(--color-text-muted)]">
                  {branch.directionLabel}
                </span>
                {branch.status === 'ok' && branch.massRatio !== null ? (
                  <span className="flex flex-wrap items-baseline gap-x-1.5 font-mono tabular-nums text-[var(--color-text)]">
                    <span>{branch.massRatio.toFixed(2)}</span>
                    <span aria-hidden="true" className="text-[var(--color-text-muted)]">
                      ·
                    </span>
                    <span className="text-[var(--color-text-muted)]">
                      {t('electronic.effectiveMassR2', {
                        value: branch.rSquared.toFixed(3),
                      })}
                    </span>
                  </span>
                ) : (
                  <span
                    data-testid={`effective-mass-branch-status-${result.carrier}-${branch.side}`}
                    data-status={branch.status}
                    className="min-w-0 break-words text-[var(--color-text-muted)]"
                  >
                    {t(resolveEffectiveMassStatusKey(branch.status))}
                  </span>
                )}
              </div>
              {branch.status === 'ok' && branch.quality === 'poor' && (
                <p
                  data-testid={`effective-mass-poor-hint-${result.carrier}-${branch.side}`}
                  className="min-w-0 break-words text-[var(--color-warning)]"
                >
                  {t('electronic.effectiveMassNonParabolic')}
                </p>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p
          data-testid={`effective-mass-carrier-status-${result.carrier}`}
          data-status={result.status}
          className="min-w-0 break-words pl-2 text-[var(--color-text-muted)]"
        >
          {t(resolveEffectiveMassStatusKey(result.status))}
        </p>
      )}
    </div>
  );

  const renderOrbitalEdgeRow = (
    edgeLabel: 'VBM' | 'CBM',
    result: BandEdgeOrbitalCharacterResult,
    testId: string,
  ) => (
    <div
      data-testid={testId}
      className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 min-w-0"
    >
      <span className="flex shrink-0 items-baseline gap-1 text-[var(--color-text-muted)]">
        <span>{edgeLabel}</span>
        {result.status === 'ok' && result.degenerateBandCount > 1 && (
          <span data-testid={`${testId}-degenerate`}>
            {t('electronic.bandEdgeDegenerateCount', {
              count: result.degenerateBandCount,
            })}
          </span>
        )}
      </span>
      {result.status === 'ok' ? (
        <span className="min-w-0 break-words font-mono text-[var(--color-text)] tabular-nums">
          {formatTopOrbitals(result.bySpeciesShell, 3, ' · ')}
        </span>
      ) : (
        <span
          data-testid={`${testId}-status`}
          data-status={result.status}
          className="min-w-0 break-words text-[var(--color-text-muted)]"
        >
          {t(resolveOrbitalStatusKey(result.status))}
        </span>
      )}
    </div>
  );

  return (
    <CollapsibleSection
      title={t('electronic.gapSection')}
      summary={gapSummaryText}
      expanded={expanded}
      onToggle={onToggle}
    >
      <div className="space-y-2.5 text-[length:var(--text-sm)] leading-[1.45]">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[var(--color-text-muted)]">{t('electronic.gapLabel')}</span>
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
                {formatExtremumLocation(activeGapPair?.vbm ?? activeSpinGap.vbm, eFermi)}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="shrink-0 text-[var(--color-text-muted)]">CBM</span>
              <span className="truncate font-mono text-[var(--color-text)] tabular-nums">
                {formatExtremumLocation(activeGapPair?.cbm ?? activeSpinGap.cbm, eFermi)}
              </span>
            </div>
          </div>
        )}

        {/* ISPIN=2 spin-resolved gap breakdown */}
        {bandGap.spinUp && bandGap.spinDown && (
          <div className="space-y-1 border-t border-[var(--color-border)] pt-2">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[var(--color-text-muted)]">
                {t('electronic.gapSpinUp')}
              </span>
              <span className="font-mono text-[var(--color-text)] tabular-nums">
                {bandGap.spinUp.isMetal
                  ? t('electronic.gapMetal')
                  : `${bandGap.spinUp.gapEv.toFixed(3)} eV (${
                      bandGap.spinUp.isDirect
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
                {bandGap.spinDown.isMetal
                  ? t('electronic.gapMetal')
                  : `${bandGap.spinDown.gapEv.toFixed(3)} eV (${
                      bandGap.spinDown.isDirect
                        ? t('electronic.gapDirect')
                        : t('electronic.gapIndirect')
                    })`}
              </span>
            </div>
          </div>
        )}

        {/* Carrier Effective Mass Flat Sub-Section */}
        {bandEdgeAnalysis && holeMass && electronMass && (
          <div
            data-testid="band-edge-effective-mass-section"
            className="space-y-1.5 border-t border-[var(--color-border)] pt-2"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 min-w-0">
              <span className="font-medium text-[var(--color-text)]">
                {t('electronic.effectiveMassTitle')}
              </span>
              {hasAnyValidMass && (
                <span className="shrink-0 font-mono text-[var(--color-text-muted)]">
                  {t('electronic.effectiveMassUnit')}
                </span>
              )}
            </div>

            {sharedGlobalMassStatus ? (
              <p
                data-testid="effective-mass-status-hint"
                data-status={sharedGlobalMassStatus}
                className="min-w-0 break-words text-[var(--color-text-muted)]"
              >
                {t(resolveEffectiveMassStatusKey(sharedGlobalMassStatus))}
              </p>
            ) : (
              <div className="space-y-2">
                {renderCarrierMassBlock(
                  holeMass,
                  'electronic.effectiveMassHoleLabel',
                  'effective-mass-hole-block',
                )}
                {renderCarrierMassBlock(
                  electronMass,
                  'electronic.effectiveMassElectronLabel',
                  'effective-mass-electron-block',
                )}
              </div>
            )}
          </div>
        )}

        {/* Band-Edge Orbital Character Flat Sub-Section */}
        {bandEdgeAnalysis && !activeSpinGap.isMetal && vbmOrbital && cbmOrbital && (
          <div
            data-testid="band-edge-orbital-section"
            className="space-y-1.5 border-t border-[var(--color-border)] pt-2"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 min-w-0">
              <span className="font-medium text-[var(--color-text)]">
                {t('electronic.bandEdgeOrbitalTitle')}
              </span>
            </div>

            {sharedOrbitalDegradedStatus ? (
              <p
                data-testid="band-edge-orbital-status-hint"
                data-status={sharedOrbitalDegradedStatus}
                className="min-w-0 break-words text-[var(--color-text-muted)]"
              >
                {t(resolveOrbitalStatusKey(sharedOrbitalDegradedStatus))}
              </p>
            ) : (
              <div className="space-y-1.5">
                {renderOrbitalEdgeRow('VBM', vbmOrbital, 'band-edge-orbital-vbm')}
                {renderOrbitalEdgeRow('CBM', cbmOrbital, 'band-edge-orbital-cbm')}

                {hasLmDetails && (
                  <div className="pt-0.5">
                    <button
                      type="button"
                      onClick={() => setLmExpanded((prev) => !prev)}
                      aria-expanded={lmExpanded}
                      data-testid="band-edge-lm-toggle"
                      className="flex w-full items-center justify-between gap-2 text-left text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)] transition-[color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:text-[var(--color-accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                    >
                      <span className="min-w-0 truncate">
                        {t('electronic.bandEdgeOrbitalLmToggle')}
                      </span>
                      {lmExpanded ? (
                        <ChevronUp
                          className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-muted)]"
                          aria-hidden="true"
                        />
                      ) : (
                        <ChevronDown
                          className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-muted)]"
                          aria-hidden="true"
                        />
                      )}
                    </button>

                    {lmExpanded && (
                      <div
                        data-testid="band-edge-lm-panel"
                        className="mt-1.5 space-y-1.5 border-l border-[var(--color-border)] pl-2.5"
                      >
                        {hasVbmLm && (
                          <div
                            data-testid="band-edge-lm-vbm"
                            className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 min-w-0"
                          >
                            <span className="shrink-0 text-[var(--color-text-muted)]">VBM</span>
                            <span className="min-w-0 break-words font-mono text-[var(--color-text)] tabular-nums">
                              {formatTopOrbitals(vbmOrbital.bySpeciesOrbital, 5, ' · ')}
                            </span>
                          </div>
                        )}
                        {hasCbmLm && (
                          <div
                            data-testid="band-edge-lm-cbm"
                            className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 min-w-0"
                          >
                            <span className="shrink-0 text-[var(--color-text-muted)]">CBM</span>
                            <span className="min-w-0 break-words font-mono text-[var(--color-text)] tabular-nums">
                              {formatTopOrbitals(cbmOrbital.bySpeciesOrbital, 5, ' · ')}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Single cycling button for degenerate VBM/CBM pairs (1/N -> ... -> N/N -> Off) */}
        <div className="flex items-center justify-between gap-2 border-t border-[var(--color-border)] pt-2">
          <span className="text-[var(--color-text)]">{t('electronic.showGapMarkersLabel')}</span>
          <Button
            variant={showGapMarkers ? 'secondary' : 'ghost'}
            size="sm"
            disabled={activeSpinGap.isMetal}
            aria-pressed={showGapMarkers}
            onClick={onCycleGapMarkerPair}
            className="min-h-7! px-2.5!"
          >
            <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="font-mono tabular-nums">
              {showGapMarkers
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
          <span>{copiedGap ? t('electronic.gapCopied') : t('electronic.copyGapSummary')}</span>
        </Button>
      </div>
    </CollapsibleSection>
  );
});
