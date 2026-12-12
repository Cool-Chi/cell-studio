/**
 * Internal shared formatting and species-block helpers for `src/io/` parsers and writers.
 *
 * Architecture invariant:
 * - Zero React, Three.js, DOM, Node.js, or WASM dependencies; depends only on `../core` types.
 */
import type { AtomSite } from '../core';

/**
 * Extract consecutive raw species label blocks in order of appearance.
 */
export function extractSpeciesBlocks(atoms: readonly AtomSite[]): string[] {
  const blocks: string[] = [];
  for (const atom of atoms) {
    if (blocks.length === 0 || blocks[blocks.length - 1] !== atom.rawLabel) {
      blocks.push(atom.rawLabel);
    }
  }
  return blocks;
}

/**
 * Clamp requested export decimal precision into `[2, 16]` (default `8`).
 */
export function clampPrecision(raw?: number): number {
  if (raw === undefined || !Number.isFinite(raw)) return 8;
  return Math.max(2, Math.min(16, Math.round(raw)));
}

/**
 * Format a finite floating-point value to fixed decimal places while normalizing `-0.0` to `0.0`.
 */
export function formatNumber(value: number, precision: number): string {
  const threshold = 0.5 * Math.pow(10, -precision);
  const cleaned = Math.abs(value) < threshold || Object.is(value, -0) ? 0 : value;
  const formatted = cleaned.toFixed(precision);
  return formatted === `-0.${'0'.repeat(precision)}` || formatted === '-0'
    ? (0).toFixed(precision)
    : formatted;
}
