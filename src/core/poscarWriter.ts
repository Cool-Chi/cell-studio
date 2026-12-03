/**
 * VASP POSCAR exporter.
 *
 * Pure headless TypeScript (zero DOM/Node dependencies).
 * Always outputs Unix LF (\n), no BOM, normalized scaling factor 1.0,
 * and cleans -0.000… formatting artifacts.
 */
import { StructureOperationError } from './errors';
import { fracToCart } from './math';
import type { AtomSite, ExportOptions, ExportResult, StructureState, Vec3 } from './types';

function formatNumber(value: number, precision: number): string {
  if (!Number.isFinite(value)) {
    throw new StructureOperationError('INVALID_ARGUMENT', `Cannot format non-finite number: ${value}`);
  }
  let formatted = value.toFixed(precision);
  if (Number(formatted) === 0 && formatted.startsWith('-')) {
    formatted = formatted.slice(1);
  }
  return formatted.padStart(precision + 6);
}

function formatVec3(v: Vec3, precision: number): string {
  return `${formatNumber(v[0], precision)} ${formatNumber(v[1], precision)} ${formatNumber(v[2], precision)}`;
}

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** Export a `StructureState` to a VASP 5 POSCAR string. */
export function writePoscar(state: StructureState, options: ExportOptions = {}): ExportResult {
  if (state.atoms.length === 0) {
    throw new StructureOperationError('EMPTY_STRUCTURE', 'Cannot export a structure with zero atoms');
  }

  const coordMode = options.coordMode ?? 'Direct';
  const mergeSpecies = options.mergeSpecies ?? true;
  const precision = options.precision ?? 12;
  const includeSelectiveDynamics = options.includeSelectiveDynamics ?? state.hasSelectiveDynamics;
  const speciesLabel = options.speciesLabel ?? 'rawLabel';

  if (!Number.isInteger(precision) || precision < 10 || precision > 16) {
    throw new StructureOperationError(
      'INVALID_ARGUMENT',
      `Precision must be an integer between 10 and 16, got ${precision}`,
    );
  }

  const labelOf = (atom: AtomSite): string =>
    speciesLabel === 'element' ? atom.element : atom.rawLabel;

  // Contiguous runs in current atom array order
  const currentRunsOrder: string[] = [];
  const currentRunsCounts: number[] = [];
  for (const atom of state.atoms) {
    const lbl = labelOf(atom);
    if (currentRunsOrder.length > 0 && currentRunsOrder[currentRunsOrder.length - 1] === lbl) {
      currentRunsCounts[currentRunsCounts.length - 1] =
        (currentRunsCounts[currentRunsCounts.length - 1] ?? 0) + 1;
    } else {
      currentRunsOrder.push(lbl);
      currentRunsCounts.push(1);
    }
  }

  let orderedAtoms: readonly AtomSite[];
  let speciesOrder: string[];
  let speciesCounts: number[];

  if (mergeSpecies) {
    const buckets = new Map<string, AtomSite[]>();
    for (const atom of state.atoms) {
      const lbl = labelOf(atom);
      let list = buckets.get(lbl);
      if (!list) {
        list = [];
        buckets.set(lbl, list);
      }
      list.push(atom);
    }
    speciesOrder = [];
    speciesCounts = [];
    const merged: AtomSite[] = [];
    for (const [lbl, list] of buckets.entries()) {
      speciesOrder.push(lbl);
      speciesCounts.push(list.length);
      for (const atom of list) merged.push(atom);
    }
    orderedAtoms = merged;
  } else {
    orderedAtoms = state.atoms;
    speciesOrder = currentRunsOrder;
    speciesCounts = currentRunsCounts;
  }

  const baselineOrder = state.sourceSpeciesOrder ?? currentRunsOrder;
  const speciesOrderChanged = !arraysEqual(speciesOrder, baselineOrder);

  const lines: string[] = [
    state.comment.replace(/\r?\n/g, ' '),
    '1.0000000000000000',
    formatVec3(state.lattice[0], precision),
    formatVec3(state.lattice[1], precision),
    formatVec3(state.lattice[2], precision),
    speciesOrder.join(' '),
    speciesCounts.join(' '),
  ];

  if (includeSelectiveDynamics) {
    lines.push('Selective dynamics');
  }
  lines.push(coordMode);

  for (const atom of orderedAtoms) {
    const coords =
      coordMode === 'Cartesian' ? fracToCart(atom.frac, state.lattice) : atom.frac;
    let line = formatVec3(coords, precision);
    if (includeSelectiveDynamics) {
      const sd = atom.selectiveDynamics ?? { x: true, y: true, z: true };
      line += `   ${sd.x ? 'T' : 'F'} ${sd.y ? 'T' : 'F'} ${sd.z ? 'T' : 'F'}`;
    }
    lines.push(line);
  }

  return {
    content: lines.join('\n') + '\n',
    speciesOrder,
    speciesCounts,
    speciesOrderChanged,
  };
}
