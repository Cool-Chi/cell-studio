/**
 * Pure TypeScript XYZ and Extended XYZ writer.
 *
 * Outputs Cartesian coordinates via M1 `fracToCart`, cleans `-0.0`, and uses Unix LF without BOM.
 */
import { fracToCart } from '../core';
import type { StructureState } from '../core';
import type { XyzExportOptions } from './types';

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

function sanitizeComment(raw: string): string {
  return raw.replace(/[\r\n]+/g, ' ').trim();
}

/**
 * Serialize a `StructureState` to Extended XYZ (default) or plain XYZ text (Unix LF, no BOM).
 */
export function writeXyz(state: StructureState, options?: XyzExportOptions): string {
  const extended = options?.extended ?? true;
  const precision = clampPrecision(options?.precision);

  const lines: string[] = [String(state.atoms.length)];

  if (extended) {
    const flatLattice = [
      state.lattice[0][0],
      state.lattice[0][1],
      state.lattice[0][2],
      state.lattice[1][0],
      state.lattice[1][1],
      state.lattice[1][2],
      state.lattice[2][0],
      state.lattice[2][1],
      state.lattice[2][2],
    ]
      .map((v) => formatNumber(v, precision))
      .join(' ');
    const baseHeader = `Lattice="${flatLattice}" Properties=species:S:1:pos:R:3`;
    const extraComment = options?.comment ? sanitizeComment(options.comment) : '';
    lines.push(extraComment.length > 0 ? `${baseHeader} ${extraComment}` : baseHeader);
  } else {
    const comment = sanitizeComment(options?.comment ?? state.comment ?? 'CellStudio structure');
    lines.push(comment);
  }

  for (const atom of state.atoms) {
    const cart = fracToCart(atom.frac, state.lattice);
    lines.push(
      `${atom.element.padEnd(3)} ${formatNumber(cart[0], precision)} ${formatNumber(cart[1], precision)} ${formatNumber(cart[2], precision)}`,
    );
  }

  return `${lines.join('\n')}\n`;
}
