import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Crosshair } from 'lucide-react';
import type { BandGapResult, SpinGapInfo } from '../../../analysis/electronic';
import { useI18n } from '../../../i18n';
import { copyTextToClipboard } from '../../../platform';
import { Button, CollapsibleSection } from '../../ui';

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
): string {
  const lines: string[] = [];
  if (groupName) {
    lines.push(`Structure: ${groupName}`);
  }
  if (eFermi !== null) {
    const src = fermiSourceLabel ? ` (${fermiSourceLabel})` : '';
    lines.push(`E_F = ${eFermi.toFixed(4)} eV${src}`);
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
  return lines.join('\n');
}

export interface ElectronicBandGapSectionProps {
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly groupName: string | null;
  readonly bandGap: BandGapResult;
  readonly activeSpinGap: SpinGapInfo;
  readonly activeGapPairIndex: number;
  readonly showGapMarkers: boolean;
  readonly eFermi: number | null;
  readonly fermiSourceLabel: string | null;
  readonly onCycleGapMarkerPair: () => void;
}

export const ElectronicBandGapSection = memo(function ElectronicBandGapSection({
  expanded,
  onToggle,
  groupName,
  bandGap,
  activeSpinGap,
  activeGapPairIndex,
  showGapMarkers,
  eFermi,
  fermiSourceLabel,
  onCycleGapMarkerPair,
}: ElectronicBandGapSectionProps) {
  const { t } = useI18n();
  const [copiedGap, setCopiedGap] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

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
    );
    if (!summaryText) return;
    const ok = await copyTextToClipboard(summaryText);
    if (ok) {
      setCopiedGap(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedGap(false);
        copyTimerRef.current = null;
      }, 1800);
    }
  }, [activeGapPairIndex, bandGap, eFermi, fermiSourceLabel, groupName, t]);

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
