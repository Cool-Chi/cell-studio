/**
 * Pure TypeScript P1 standard CIF 1.1 writer.
 *
 * Outputs Unix LF without BOM, cleans `-0.0`, and wraps fractional coordinates into [0, 1).
 */
import { cellVolume, latticeParameters, wrapFrac } from '../core';
import type { StructureState } from '../core';
import type { CifExportOptions } from './types';

function clampPrecision(raw?: number): number {
  if (raw === undefined || !Number.isFinite(raw)) return 8;
  return Math.max(2, Math.min(16, Math.round(raw)));
}

function formatNumber(value: number, precision: number): string {
  const threshold = 0.5 * Math.pow(10, -precision);
  const cleaned = Math.abs(value) < threshold || Object.is(value, -0) ? 0 : value;
  const formatted = cleaned.toFixed(precision);
  return formatted === `-0.${'0'.repeat(precision)}` || formatted === '-0'
    ? (0).toFixed(precision)
    : formatted;
}

function sanitizeBlockName(raw?: string): string {
  const trimmed = (raw ?? 'cellstudio_structure').trim();
  const safe = trimmed.replace(/[^A-Za-z0-9_.-]/g, '_').replace(/^_+/, '');
  return safe.length > 0 ? safe : 'cellstudio_structure';
}

/**
 * Serialize a `StructureState` to standard P1 CIF 1.1 text (Unix LF, no BOM).
 */
export function writeCif(state: StructureState, options?: CifExportOptions): string {
  const precision = clampPrecision(options?.precision);
  const blockName = sanitizeBlockName(options?.dataBlockName);
  const params = latticeParameters(state.lattice);
  const volume = Math.abs(cellVolume(state.lattice));

  const lines: string[] = [
    `data_${blockName}`,
    "_audit_creation_method            'CellStudio'",
    `_cell_length_a                    ${formatNumber(params.a, precision)}`,
    `_cell_length_b                    ${formatNumber(params.b, precision)}`,
    `_cell_length_c                    ${formatNumber(params.c, precision)}`,
    `_cell_angle_alpha                 ${formatNumber(params.alpha, precision)}`,
    `_cell_angle_beta                  ${formatNumber(params.beta, precision)}`,
    `_cell_angle_gamma                 ${formatNumber(params.gamma, precision)}`,
    `_cell_volume                      ${formatNumber(volume, precision)}`,
    "_space_group_name_H-M_alt         'P 1'",
    '_space_group_IT_number            1',
    'loop_',
    ' _space_group_symop_operation_xyz',
    " 'x, y, z'",
    'loop_',
    ' _atom_site_label',
    ' _atom_site_type_symbol',
    ' _atom_site_fract_x',
    ' _atom_site_fract_y',
    ' _atom_site_fract_z',
    ' _atom_site_occupancy',
  ];

  const elementCounts = new Map<string, number>();
  for (const atom of state.atoms) {
    const symbol = atom.element;
    const count = (elementCounts.get(symbol) ?? 0) + 1;
    elementCounts.set(symbol, count);
    const label = `${symbol}${count}`;
    const wrapped = wrapFrac(atom.frac);
    lines.push(
      ` ${label.padEnd(8)} ${symbol.padEnd(4)} ${formatNumber(wrapped[0], precision)} ${formatNumber(wrapped[1], precision)} ${formatNumber(wrapped[2], precision)} 1.000000`,
    );
  }

  return `${lines.join('\n')}\n`;
}
