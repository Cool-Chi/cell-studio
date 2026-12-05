import type {
  AnalysisLocale,
  BatchAnalysisRow,
  StructureAnalysisReport,
} from './types';

function fmtFixed(value: number | null | undefined, decimals: number, fallback = '-'): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return fallback;
  return value.toFixed(decimals);
}

function fmtSignedPct(value: number | null | undefined, fallback = '-'): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return fallback;
  const sign = value >= 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

function fmtDistortionD(value: number | null | undefined, fallback = '-'): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return fallback;
  if (value === 0) return '0.00000';
  if (Math.abs(value) < 1e-4) return value.toExponential(3);
  return value.toFixed(5);
}

function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function csvRow(values: readonly (string | number | null | undefined)[]): string {
  return values.map(csvCell).join(',');
}

/**
 * Convert a StructureAnalysisReport into a compact BatchAnalysisRow for multi-tab comparison.
 */
export function toBatchAnalysisRow(
  report: StructureAnalysisReport,
  id: string,
  label?: string,
  isReference = false,
  sourceTag?: string,
): BatchAnalysisRow {
  const bxSite = report.bonds.siteAverages.find((s) => s.sitePairType === 'B-X');
  const axSite = report.bonds.siteAverages.find((s) => s.sitePairType === 'A-X');

  return {
    id,
    label: label ?? report.structureName,
    sourceTag,
    isReference,
    a: report.lattice.a,
    b: report.lattice.b,
    c: report.lattice.c,
    volume: report.lattice.volume,
    relativeVolumeChangePct: isReference
      ? 0
      : (report.referenceComparison?.relativeVolumeChangePct ?? null),
    pseudocubicA: report.lattice.pseudocubicA,
    toleranceFactor: report.perovskite.toleranceFactor,
    octahedralFactor: report.perovskite.octahedralFactor,
    meanBX: bxSite?.mean ?? report.octahedral.overall.meanBondLength ?? null,
    meanAX: axSite?.mean ?? null,
    meanTiltDeg: report.octahedral.tiltOverall.meanTiltDeg,
    meanD: report.octahedral.overall.meanD,
    meanSigma2: report.octahedral.overall.meanSigma2,
  };
}

/**
 * Format a single-structure analysis report as bilingual GitHub-flavored Markdown.
 */
export function formatSingleReportMarkdown(
  report: StructureAnalysisReport,
  locale: AnalysisLocale = 'en',
): string {
  const isZh = locale === 'zh-TW';
  const lines: string[] = [];

  lines.push(
    isZh
      ? `# 結構分析報告: ${report.structureName}`
      : `# Structure Analysis Report: ${report.structureName}`,
  );
  lines.push('');

  // Lattice section
  lines.push(isZh ? '## 晶格與偽立方指標' : '## Lattice and Pseudocubic Metrics');
  lines.push('');
  lines.push(isZh ? '| 指標 | 數值 |' : '| Metric | Value |');
  lines.push('| --- | ---: |');
  lines.push(`| a (A) | ${fmtFixed(report.lattice.a, 4)} |`);
  lines.push(`| b (A) | ${fmtFixed(report.lattice.b, 4)} |`);
  lines.push(`| c (A) | ${fmtFixed(report.lattice.c, 4)} |`);
  lines.push(`| alpha / beta / gamma (deg) | ${fmtFixed(report.lattice.alpha, 2)} / ${fmtFixed(report.lattice.beta, 2)} / ${fmtFixed(report.lattice.gamma, 2)} |`);
  lines.push(`| V (A^3) | ${fmtFixed(report.lattice.volume, 4)} |`);
  lines.push(`| Z (${report.lattice.zSource}) | ${report.lattice.formulaUnitsZ} |`);
  lines.push(`| a_pc (A) | ${fmtFixed(report.lattice.pseudocubicA, 4)} |`);

  if (report.referenceComparison) {
    const ref = report.referenceComparison;
    lines.push('');
    lines.push(
      isZh
        ? `## 基準對照 (Reference: ${ref.referenceName})`
        : `## Reference Comparison (Reference: ${ref.referenceName})`,
    );
    lines.push('');
    lines.push(isZh ? '| 項目 | 絕對差值 | 相對變化 (%) |' : '| Metric | Delta | Relative (%) |');
    lines.push('| --- | ---: | ---: |');
    lines.push(
      `| V (A^3) | ${fmtFixed(ref.deltaVolume, 4)} | ${fmtSignedPct(ref.relativeVolumeChangePct)} |`,
    );
    lines.push(`| a (A) | ${fmtFixed(ref.deltaA, 4)} | ${fmtSignedPct(ref.relativeDeltaAPct)} |`);
    lines.push(`| b (A) | ${fmtFixed(ref.deltaB, 4)} | ${fmtSignedPct(ref.relativeDeltaBPct)} |`);
    lines.push(`| c (A) | ${fmtFixed(ref.deltaC, 4)} | ${fmtSignedPct(ref.relativeDeltaCPct)} |`);
    lines.push(
      `| a_pc (A) | ${fmtFixed(ref.deltaPseudocubicA, 4)} | ${fmtSignedPct(ref.relativeDeltaPseudocubicAPct)} |`,
    );
  }

  if (report.perovskite.isPerovskite) {
    lines.push('');
    lines.push(isZh ? '## 鈣鈦礦 ABX3 容忍與八面體因子' : '## Perovskite ABX3 Tolerance Factors');
    lines.push('');
    lines.push(isZh ? '| 指標 | 數值 |' : '| Metric | Value |');
    lines.push('| --- | ---: |');
    lines.push(`| r_A,eff (A) | ${fmtFixed(report.perovskite.rAEff, 4)} |`);
    lines.push(`| r_B,eff (A) | ${fmtFixed(report.perovskite.rBEff, 4)} |`);
    lines.push(`| r_X,eff (A) | ${fmtFixed(report.perovskite.rXEff, 4)} |`);
    lines.push(`| t | ${fmtFixed(report.perovskite.toleranceFactor, 4)} |`);
    lines.push(`| mu | ${fmtFixed(report.perovskite.octahedralFactor, 4)} |`);
  }

  // Pairwise bonds & cation distances
  const allBondRows = [...report.bonds.pairs, ...report.bonds.siteAverages];
  if (allBondRows.length > 0) {
    lines.push('');
    lines.push(
      isZh
        ? `## 成對鍵長與最近鄰陽離子間距 (模式: ${report.bonds.effectiveCutoffMode})`
        : `## Pairwise Bond Lengths and Cation Distances (mode: ${report.bonds.effectiveCutoffMode})`,
    );
    lines.push('');
    lines.push(
      isZh
        ? '| 元素對 | 類型 | 群組 | 截斷 (A) | 配對數 | 平均 (A) | 最小 (A) | 最大 (A) | 標準差 (A) | 平均 CN |'
        : '| Pair | Category | Group | Cutoff (A) | Count | Mean (A) | Min (A) | Max (A) | StdDev (A) | Avg CN |',
    );
    lines.push('| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const row of allBondRows) {
      const catLabel =
        row.category === 'bond'
          ? isZh
            ? '鍵長'
            : 'Bond'
          : row.category === 'cation-distance'
            ? isZh
              ? '陽離子間距'
              : 'Cation distance'
            : isZh
              ? '一般鍵結'
              : 'General';
      lines.push(
        `| ${row.pairKey} | ${catLabel} | ${row.roleGroup} | ${fmtFixed(row.cutoffUsed, 4)} | ${row.pairCount} | ${fmtFixed(row.mean, 4)} | ${fmtFixed(row.min, 4)} | ${fmtFixed(row.max, 4)} | ${fmtFixed(row.stdDev, 4)} | ${fmtFixed(row.avgCN, 2)} |`,
      );
    }
  }

  // Octahedral metrics
  if (report.octahedral.octahedra.length > 0 || report.octahedral.bridges.length > 0) {
    lines.push('');
    lines.push(isZh ? '## 八面體畸變與傾斜角' : '## Octahedral Distortion and Tilting');
    lines.push('');
    lines.push(isZh ? '| 指標 | 數值 |' : '| Metric | Value |');
    lines.push('| --- | ---: |');
    lines.push(
      `| ${isZh ? '有效八面體數' : 'Valid octahedra'} | ${report.octahedral.overall.validCount} / ${report.octahedral.overall.count} |`,
    );
    lines.push(`| Mean D | ${fmtDistortionD(report.octahedral.overall.meanD)} |`);
    lines.push(`| Max D | ${fmtDistortionD(report.octahedral.overall.maxD)} |`);
    lines.push(`| Mean sigma^2 (deg^2) | ${fmtFixed(report.octahedral.overall.meanSigma2, 2)} |`);
    lines.push(`| Max sigma^2 (deg^2) | ${fmtFixed(report.octahedral.overall.maxSigma2, 2)} |`);
    lines.push(`| Mean phi (deg) | ${fmtFixed(report.octahedral.tiltOverall.meanTiltDeg, 2)} |`);
    lines.push(
      `| phi a / b / c (deg) | ${fmtFixed(report.octahedral.tiltByAxis.a.meanTiltDeg, 2)} / ${fmtFixed(report.octahedral.tiltByAxis.b.meanTiltDeg, 2)} / ${fmtFixed(report.octahedral.tiltByAxis.c.meanTiltDeg, 2)} |`,
    );
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Format a single-structure analysis report as pure-ASCII UTF-8 CSV (no BOM, Unix LF).
 */
export function formatSingleReportCsv(report: StructureAnalysisReport): string {
  const lines: string[] = [];
  lines.push(csvRow(['section', 'metric', 'group', 'value', 'unit', 'extra']));

  lines.push(csvRow(['lattice', 'structure_name', 'cell', report.structureName, '', '']));
  lines.push(csvRow(['lattice', 'a', 'cell', fmtFixed(report.lattice.a, 4, ''), 'A', '']));
  lines.push(csvRow(['lattice', 'b', 'cell', fmtFixed(report.lattice.b, 4, ''), 'A', '']));
  lines.push(csvRow(['lattice', 'c', 'cell', fmtFixed(report.lattice.c, 4, ''), 'A', '']));
  lines.push(csvRow(['lattice', 'alpha', 'cell', fmtFixed(report.lattice.alpha, 2, ''), 'deg', '']));
  lines.push(csvRow(['lattice', 'beta', 'cell', fmtFixed(report.lattice.beta, 2, ''), 'deg', '']));
  lines.push(csvRow(['lattice', 'gamma', 'cell', fmtFixed(report.lattice.gamma, 2, ''), 'deg', '']));
  lines.push(csvRow(['lattice', 'volume', 'cell', fmtFixed(report.lattice.volume, 4, ''), 'A^3', '']));
  lines.push(csvRow(['lattice', 'formula_units_z', report.lattice.zSource, report.lattice.formulaUnitsZ, '', '']));
  lines.push(csvRow(['lattice', 'a_pc', 'cell', fmtFixed(report.lattice.pseudocubicA, 4, ''), 'A', '']));

  if (report.referenceComparison) {
    const ref = report.referenceComparison;
    lines.push(csvRow(['reference', 'delta_volume', ref.referenceName, fmtFixed(ref.deltaVolume, 4, ''), 'A^3', '']));
    lines.push(csvRow(['reference', 'delta_volume_pct', ref.referenceName, fmtFixed(ref.relativeVolumeChangePct, 2, ''), '%', '']));
    lines.push(csvRow(['reference', 'delta_a', ref.referenceName, fmtFixed(ref.deltaA, 4, ''), 'A', fmtFixed(ref.relativeDeltaAPct, 2, '')]));
    lines.push(csvRow(['reference', 'delta_b', ref.referenceName, fmtFixed(ref.deltaB, 4, ''), 'A', fmtFixed(ref.relativeDeltaBPct, 2, '')]));
    lines.push(csvRow(['reference', 'delta_c', ref.referenceName, fmtFixed(ref.deltaC, 4, ''), 'A', fmtFixed(ref.relativeDeltaCPct, 2, '')]));
    lines.push(csvRow(['reference', 'delta_a_pc', ref.referenceName, fmtFixed(ref.deltaPseudocubicA, 4, ''), 'A', fmtFixed(ref.relativeDeltaPseudocubicAPct, 2, '')]));
  }

  if (report.perovskite.isPerovskite) {
    lines.push(csvRow(['perovskite', 'r_A_eff', 'A', fmtFixed(report.perovskite.rAEff, 4, ''), 'A', '']));
    lines.push(csvRow(['perovskite', 'r_B_eff', 'B', fmtFixed(report.perovskite.rBEff, 4, ''), 'A', '']));
    lines.push(csvRow(['perovskite', 'r_X_eff', 'X', fmtFixed(report.perovskite.rXEff, 4, ''), 'A', '']));
    lines.push(csvRow(['perovskite', 'tolerance_t', 'ABX3', fmtFixed(report.perovskite.toleranceFactor, 4, ''), '', '']));
    lines.push(csvRow(['perovskite', 'octahedral_mu', 'ABX3', fmtFixed(report.perovskite.octahedralFactor, 4, ''), '', '']));
  }

  for (const row of [...report.bonds.pairs, ...report.bonds.siteAverages]) {
    lines.push(
      csvRow([
        row.category,
        row.pairKey,
        row.roleGroup,
        fmtFixed(row.mean, 4, ''),
        'A',
        `count=${row.pairCount};min=${fmtFixed(row.min, 4, '')};max=${fmtFixed(row.max, 4, '')};std=${fmtFixed(row.stdDev, 4, '')};cn=${fmtFixed(row.avgCN, 2, '')}`,
      ]),
    );
  }

  if (report.octahedral.octahedra.length > 0 || report.octahedral.bridges.length > 0) {
    lines.push(csvRow(['octahedral', 'valid_count', 'overall', `${report.octahedral.overall.validCount}/${report.octahedral.overall.count}`, '', '']));
    lines.push(csvRow(['octahedral', 'mean_D', 'overall', fmtDistortionD(report.octahedral.overall.meanD, ''), '', '']));
    lines.push(csvRow(['octahedral', 'mean_sigma2', 'overall', fmtFixed(report.octahedral.overall.meanSigma2, 2, ''), 'deg^2', '']));
    lines.push(csvRow(['octahedral', 'mean_tilt_phi', 'overall', fmtFixed(report.octahedral.tiltOverall.meanTiltDeg, 2, ''), 'deg', '']));
    lines.push(csvRow(['octahedral', 'mean_tilt_phi_a', 'axis_a', fmtFixed(report.octahedral.tiltByAxis.a.meanTiltDeg, 2, ''), 'deg', '']));
    lines.push(csvRow(['octahedral', 'mean_tilt_phi_b', 'axis_b', fmtFixed(report.octahedral.tiltByAxis.b.meanTiltDeg, 2, ''), 'deg', '']));
    lines.push(csvRow(['octahedral', 'mean_tilt_phi_c', 'axis_c', fmtFixed(report.octahedral.tiltByAxis.c.meanTiltDeg, 2, ''), 'deg', '']));
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Format multi-structure batch benchmark rows as bilingual GitHub-flavored Markdown.
 */
export function formatBatchBenchmarkMarkdown(
  rows: readonly BatchAnalysisRow[],
  referenceName: string | null,
  locale: AnalysisLocale = 'en',
): string {
  const isZh = locale === 'zh-TW';
  const lines: string[] = [];

  lines.push(
    isZh
      ? `# 批次結構分析對照表${referenceName ? ` (基準: ${referenceName})` : ''}`
      : `# Batch Structure Benchmark${referenceName ? ` (Reference: ${referenceName})` : ''}`,
  );
  lines.push('');
  lines.push(
    isZh
      ? '| 結構 | a / b / c (A) | V (A^3) | dV / V0 (%) | a_pc (A) | t | mu | 平均 B-X (A) | 平均 A-X (A) | 平均 phi (deg) | 平均 D | 平均 sigma^2 (deg^2) |'
      : '| Structure | a / b / c (A) | V (A^3) | dV / V0 (%) | a_pc (A) | t | mu | Mean B-X (A) | Mean A-X (A) | Mean phi (deg) | Mean D | Mean sigma^2 (deg^2) |',
  );
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');

  for (const row of rows) {
    const labelCell = row.sourceTag ? `${row.label} (${row.sourceTag})` : row.label;
    const abcCell = `${fmtFixed(row.a, 4)} / ${fmtFixed(row.b, 4)} / ${fmtFixed(row.c, 4)}`;
    const dvCell = row.isReference
      ? 'Ref (0.00%)'
      : fmtSignedPct(row.relativeVolumeChangePct);
    lines.push(
      `| ${labelCell} | ${abcCell} | ${fmtFixed(row.volume, 4)} | ${dvCell} | ${fmtFixed(row.pseudocubicA, 4)} | ${fmtFixed(row.toleranceFactor, 4)} | ${fmtFixed(row.octahedralFactor, 4)} | ${fmtFixed(row.meanBX, 4)} | ${fmtFixed(row.meanAX, 4)} | ${fmtFixed(row.meanTiltDeg, 2)} | ${fmtDistortionD(row.meanD)} | ${fmtFixed(row.meanSigma2, 2)} |`,
    );
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Format multi-structure batch benchmark rows as pure-ASCII UTF-8 CSV (no BOM, Unix LF).
 */
export function formatBatchBenchmarkCsv(
  rows: readonly BatchAnalysisRow[],
  referenceName: string | null,
): string {
  const lines: string[] = [];
  lines.push(
    csvRow([
      'structure',
      'source_tag',
      'is_reference',
      'reference_name',
      'a_A',
      'b_A',
      'c_A',
      'volume_A3',
      'delta_volume_pct',
      'a_pc_A',
      'tolerance_t',
      'octahedral_mu',
      'mean_BX_A',
      'mean_AX_A',
      'mean_tilt_deg',
      'mean_D',
      'mean_sigma2_deg2',
    ]),
  );

  for (const row of rows) {
    lines.push(
      csvRow([
        row.label,
        row.sourceTag ?? '',
        row.isReference ? 'true' : 'false',
        referenceName ?? '',
        fmtFixed(row.a, 4, ''),
        fmtFixed(row.b, 4, ''),
        fmtFixed(row.c, 4, ''),
        fmtFixed(row.volume, 4, ''),
        row.isReference ? '0.00' : fmtFixed(row.relativeVolumeChangePct, 2, ''),
        fmtFixed(row.pseudocubicA, 4, ''),
        fmtFixed(row.toleranceFactor, 4, ''),
        fmtFixed(row.octahedralFactor, 4, ''),
        fmtFixed(row.meanBX, 4, ''),
        fmtFixed(row.meanAX, 4, ''),
        fmtFixed(row.meanTiltDeg, 2, ''),
        fmtDistortionD(row.meanD, ''),
        fmtFixed(row.meanSigma2, 2, ''),
      ]),
    );
  }

  return `${lines.join('\n')}\n`;
}
