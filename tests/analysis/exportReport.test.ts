import { describe, expect, it } from 'vitest';
import type { Mat3, StructureState } from '../../src/core/types';
import {
  analyzeStructure,
  formatBatchBenchmarkCsv,
  formatBatchBenchmarkMarkdown,
  formatSingleReportCsv,
  formatSingleReportMarkdown,
  toBatchAnalysisRow,
} from '../../src/analysis';
import { makeState } from '../core/helpers';

function makeCubicCsPbBr3(a: number, comment: string): StructureState {
  const lattice: Mat3 = [
    [a, 0, 0],
    [0, a, 0],
    [0, 0, a],
  ];
  return makeState(
    lattice,
    [
      ['Cs', [0.0, 0.0, 0.0]],
      ['Pb', [0.5, 0.5, 0.5]],
      ['Br', [0.5, 0.5, 0.0]],
      ['Br', [0.5, 0.0, 0.5]],
      ['Br', [0.0, 0.5, 0.5]],
    ],
    { comment },
  );
}

describe('analysis/structure/exportReport', () => {
  it('formats single-structure Markdown in en and zh-TW without forbidden dashes', () => {
    const ref = makeCubicCsPbBr3(6.0, 'Pure CsPbBr3');
    const cur = makeCubicCsPbBr3(6.06, 'Expanded CsPbBr3');
    const report = analyzeStructure(cur, ref, {
      structureName: 'Expanded CsPbBr3',
      referenceName: 'Pure CsPbBr3',
    });

    const mdEn = formatSingleReportMarkdown(report, 'en');
    const mdZh = formatSingleReportMarkdown(report, 'zh-TW');

    expect(mdEn).toContain('# Structure Analysis Report: Expanded CsPbBr3');
    expect(mdEn).toContain('## Reference Comparison (Reference: Pure CsPbBr3)');
    expect(mdEn).toContain('| Pb-Br | Bond |');
    expect(mdEn).toContain('| Cs-Pb | Cation distance |');
    expect(mdEn).toContain('| t | 0.8620 |');
    expect(mdEn).toContain('| mu | 0.6071 |');
    expect(mdEn).toContain('| Mean D | 0.00000 |');

    expect(mdZh).toContain('# 結構分析報告: Expanded CsPbBr3');
    expect(mdZh).toContain('| Pb-Br | 鍵長 |');
    expect(mdZh).toContain('| Cs-Pb | 陽離子間距 |');

    // Design system hygiene: zero em-dash or spaced en-dash
    expect(mdEn).not.toMatch(/\u2014| \u2013 /);
    expect(mdZh).not.toMatch(/\u2014| \u2013 /);
  });

  it('formats single-structure CSV with pure ASCII headers, no BOM, Unix LF, and proper quoting', () => {
    const ref = makeCubicCsPbBr3(6.0, 'Pure, "Ref"');
    const report = analyzeStructure(ref, null, { structureName: 'Sample, "A"' });
    const csv = formatSingleReportCsv(report);

    // No UTF-8 BOM and Unix LF only
    expect(csv.startsWith('\uFEFF')).toBe(false);
    expect(csv.includes('\r')).toBe(false);
    expect(csv.endsWith('\n')).toBe(true);

    const lines = csv.trimEnd().split('\n');
    const header = lines[0]!;
    expect(header).toBe('section,metric,group,value,unit,extra');
    // Header must be strictly ASCII
    expect(/^[\x20-\x7E]+$/.test(header)).toBe(true);
    // RFC 4180 quoting of comma and double quotes
    expect(csv).toContain('lattice,structure_name,cell,"Sample, ""A""",');
    expect(csv).toContain('perovskite,tolerance_t,ABX3,0.8620,,');
    expect(csv).not.toMatch(/\u2014| \u2013 /);
  });

  it('formats batch benchmark Markdown and pure-ASCII CSV cleanly', () => {
    const refState = makeCubicCsPbBr3(6.0, 'Pure CsPbBr3');
    const strainedState = makeCubicCsPbBr3(6.12, 'Strained CsPbBr3');

    const refReport = analyzeStructure(refState, refState, {
      structureName: 'Pure CsPbBr3',
      referenceName: 'Pure CsPbBr3',
    });
    const strainedReport = analyzeStructure(strainedState, refState, {
      structureName: 'Strained CsPbBr3',
      referenceName: 'Pure CsPbBr3',
    });

    const rows = [
      toBatchAnalysisRow(refReport, 'tab-1', 'Pure CsPbBr3', true, 'CONTCAR'),
      toBatchAnalysisRow(strainedReport, 'tab-2', 'Strained CsPbBr3', false, 'CONTCAR'),
    ];

    const batchMdEn = formatBatchBenchmarkMarkdown(rows, 'Pure CsPbBr3', 'en');
    const batchMdZh = formatBatchBenchmarkMarkdown(rows, 'Pure CsPbBr3', 'zh-TW');
    const batchCsv = formatBatchBenchmarkCsv(rows, 'Pure CsPbBr3');

    expect(batchMdEn).toContain('Ref (0.00%)');
    expect(batchMdEn).toContain('+6.12%'); // (6.12/6.0)^3 - 1 = 0.061208 -> +6.12%
    expect(batchMdZh).toContain('批次結構分析對照表');
    expect(batchMdEn).not.toMatch(/\u2014| \u2013 /);
    expect(batchMdZh).not.toMatch(/\u2014| \u2013 /);

    expect(batchCsv.startsWith('\uFEFF')).toBe(false);
    expect(batchCsv.includes('\r')).toBe(false);
    const csvLines = batchCsv.trimEnd().split('\n');
    expect(csvLines).toHaveLength(3);
    expect(/^[\x20-\x7E]+$/.test(csvLines[0]!)).toBe(true);
    expect(csvLines[0]).toBe(
      'structure,source_tag,is_reference,reference_name,a_A,b_A,c_A,volume_A3,delta_volume_pct,a_pc_A,tolerance_t,octahedral_mu,mean_BX_A,mean_AX_A,mean_tilt_deg,mean_D,mean_sigma2_deg2',
    );
    expect(csvLines[1]).toContain('Pure CsPbBr3,CONTCAR,true,Pure CsPbBr3,6.0000,6.0000,6.0000,216.0000,0.00,6.0000,0.8620,0.6071,3.0000,4.2426,0.00,0.00000,0.00');
    expect(csvLines[2]).toContain('Strained CsPbBr3,CONTCAR,false,Pure CsPbBr3,6.1200,6.1200,6.1200,229.2209,6.12,6.1200');
    expect(batchCsv).not.toMatch(/\u2014| \u2013 /);
  });
});
