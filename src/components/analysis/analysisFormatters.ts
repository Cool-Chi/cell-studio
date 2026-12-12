import type { PairBondStats, StructureAnalysisReport } from '../../analysis';
import type { WorkspaceTabAnalysisSource } from '../../hooks/useStructureAnalysis';
import { downloadTextFile } from '../../platform';

export function formatNumber(value: number | null, digits: number): string {
  if (value === null || !Number.isFinite(value)) return '-';
  return value.toFixed(digits);
}

export function formatSigned(value: number, digits: number): string {
  const sign = value >= 0 ? '+' : '';
  return `${sign}${value.toFixed(digits)}`;
}

export function formatSignedPct(value: number | null, digits = 2): string {
  if (value === null || !Number.isFinite(value)) return '-';
  const sign = value >= 0 ? '+' : '';
  return `${sign}${value.toFixed(digits)}%`;
}

export function formatTabOptionLabel(tab: WorkspaceTabAnalysisSource): string {
  const label = tab.sourceLabel.trim();
  if (!label || label === tab.formula) {
    return tab.formula;
  }
  return `${tab.formula} · ${label}`;
}

export function isExactAtomIdSelection(
  selectedAtomIds: ReadonlySet<string>,
  targetIds: readonly string[],
): boolean {
  if (targetIds.length === 0) return false;
  const uniqueTarget = new Set(targetIds);
  if (selectedAtomIds.size !== uniqueTarget.size) return false;
  for (const id of uniqueTarget) {
    if (!selectedAtomIds.has(id)) return false;
  }
  return true;
}

export function sanitizeFilenameBase(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned || 'structure';
}

export function triggerCsvDownload(csvText: string, filenameBase: string): void {
  downloadTextFile(
    csvText,
    `${sanitizeFilenameBase(filenameBase)}_analysis.csv`,
    'text/csv;charset=utf-8',
  );
}

export interface PartitionedAnalysisBondRows {
  readonly bondRows: readonly PairBondStats[];
  readonly cationDistanceRows: readonly PairBondStats[];
  readonly generalPairRows: readonly PairBondStats[];
}

export function partitionAnalysisBondRows(
  report: StructureAnalysisReport | null,
): PartitionedAnalysisBondRows {
  if (!report) {
    return { bondRows: [], cationDistanceRows: [], generalPairRows: [] };
  }
  const bondRows = [
    ...report.bonds.pairs.filter((p) => p.category === 'bond'),
    ...report.bonds.siteAverages.filter((p) => p.category === 'bond'),
  ];
  const cationDistanceRows = [
    ...report.bonds.pairs.filter((p) => p.category === 'cation-distance'),
    ...report.bonds.siteAverages.filter((p) => p.category === 'cation-distance'),
  ];
  const generalPairRows = report.bonds.pairs.filter((p) => p.category === 'general');
  return { bondRows, cationDistanceRows, generalPairRows };
}

export interface AnalysisSectionSummaries {
  readonly reference: string | undefined;
  readonly lattice: string;
  readonly perovskite: string;
  readonly bonds: string | undefined;
  readonly octahedral: string | undefined;
}

export function formatAnalysisSectionSummaries(
  report: StructureAnalysisReport,
  rows: PartitionedAnalysisBondRows,
  isSelfReference: boolean,
  labels: {
    readonly referenceSelf: string;
    readonly pairCount: (count: number) => string;
  },
): AnalysisSectionSummaries {
  const { lattice, referenceComparison, perovskite, octahedral } = report;

  const reference = referenceComparison
    ? `ΔV ${formatSignedPct(referenceComparison.relativeVolumeChangePct, 2)}`
    : isSelfReference
      ? labels.referenceSelf
      : undefined;

  const latticeSummary = `a_pc ${lattice.pseudocubicA.toFixed(3)} Å · Z=${lattice.formulaUnitsZ}`;

  const perovskiteSummary = perovskite.isPerovskite
    ? `t ${formatNumber(perovskite.toleranceFactor, 3)} · μ ${formatNumber(
        perovskite.octahedralFactor,
        3,
      )}`
    : '-';

  const totalPairRowCount =
    rows.bondRows.length + rows.cationDistanceRows.length + rows.generalPairRows.length;
  const primaryBondRow =
    rows.bondRows.find((row) => row.mean !== null) ??
    rows.generalPairRows.find((row) => row.mean !== null) ??
    null;
  const bonds =
    primaryBondRow && primaryBondRow.mean !== null
      ? `${primaryBondRow.pairKey} ${primaryBondRow.mean.toFixed(2)} Å`
      : totalPairRowCount > 0
        ? labels.pairCount(totalPairRowCount)
        : undefined;

  const octahedralParts: string[] = [];
  if (octahedral.octahedra.length > 0) {
    if (octahedral.overall.meanD !== null) {
      octahedralParts.push(`D ${octahedral.overall.meanD.toFixed(3)}`);
    }
    if (octahedral.tiltOverall.meanTiltDeg !== null) {
      octahedralParts.push(`φ ${octahedral.tiltOverall.meanTiltDeg.toFixed(1)}°`);
    }
  }

  return {
    reference,
    lattice: latticeSummary,
    perovskite: perovskiteSummary,
    bonds,
    octahedral: octahedralParts.length > 0 ? octahedralParts.join(' · ') : undefined,
  };
}

