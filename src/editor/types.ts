/**
 * Pure TypeScript data types and constants for the M3 interactive editor engine.
 *
 * Architecture invariant: zero Three.js, React, DOM, or Node.js dependencies;
 * depends exclusively on `../core`.
 */
import type { StructureState } from '../core';

export type InteractionMode = 'inspect' | 'measure';

export const MAX_HISTORY_DEPTH = 50;

export interface HistoryEntry {
  readonly state: StructureState;
  readonly actionLabel: string;
}

export interface EditorState {
  /** Initial structure as loaded (used by resetToBase). */
  readonly baseState: StructureState;
  /** Most recently exported/clean structure (initially equal to baseState). */
  readonly cleanState: StructureState;
  /** Active immutable structure state. */
  readonly current: StructureState;
  /** Undo stack (oldest -> newest, capped at MAX_HISTORY_DEPTH). */
  readonly past: readonly HistoryEntry[];
  /** Redo stack (oldest -> newest). */
  readonly future: readonly HistoryEntry[];
  /** True when `current !== cleanState`. */
  readonly isDirty: boolean;
  /** Currently selected physical atom IDs (`AtomSite.id`). */
  readonly selectedAtomIds: ReadonlySet<string>;
  /** Touch/mobile-friendly toggle for multi-selecting without Shift/Ctrl. */
  readonly multiSelectMode: boolean;
}

export interface SliceFilterParams {
  readonly axis: 'a' | 'b' | 'c';
  readonly min: number;
  readonly max: number;
  readonly wrapBeforeFilter: boolean;
}

export interface RadiusFilterParams {
  readonly centerAtomIndex: number;
  readonly radiusAngstrom: number;
  readonly includeCenter: boolean;
}

export type SelectionApplyMode = 'replace' | 'add' | 'remove';

export interface ExportDialogOptions {
  readonly filename: string;
  readonly comment: string;
  readonly coordMode: 'Direct' | 'Cartesian';
  readonly mergeSpecies: boolean;
  readonly precision: number;
  readonly includeSelectiveDynamics: boolean;
  readonly speciesLabel: 'rawLabel' | 'element';
}
