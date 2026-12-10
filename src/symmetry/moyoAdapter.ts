/**
 * WASM isolation adapter for `@spglib/moyo-wasm` (v0.22.3).
 *
 * Architecture & browser-bundling invariants:
 * - Zero `node:fs`, `node:url`, or other Node-only imports so Vite browser builds stay clean.
 * - Supports external `wasmBytes` injection via `init(wasmBytes)` for Vitest Node tests,
 *   and Vite `?url` asset loading via `init()` in browsers.
 * - Strictly groups Wyckoff orbits by `dataset.orbits[i]` (never merges distinct orbits
 *   that happen to share the same Wyckoff letter).
 */
import type { MoyoCell, MoyoDataset } from '@spglib/moyo-wasm';
import {
  getElement,
  getElementByZ,
  wrapFrac,
  type Mat3,
  type StructureState,
  type Vec3,
} from '../core';
import type {
  CrystalSystem,
  StandardizedCellAtom,
  StandardizedCellData,
  SymmetryAnalysisResult,
  SymmetryEngine,
  WyckoffOrbit,
} from './types';

export const DEFAULT_SYMPREC = 1e-3;
const UNKNOWN_SPECIES_BASE_NUMBER = 1001;

const VALID_CRYSTAL_SYSTEMS: Readonly<Record<string, CrystalSystem>> = {
  triclinic: 'Triclinic',
  monoclinic: 'Monoclinic',
  orthorhombic: 'Orthorhombic',
  tetragonal: 'Tetragonal',
  trigonal: 'Trigonal',
  hexagonal: 'Hexagonal',
  cubic: 'Cubic',
};

interface EncodedCellContext {
  readonly cell: MoyoCell;
  readonly numberToSpecies: ReadonlyMap<number, { readonly element: string; readonly rawLabel: string }>;
}

type MoyoWasmModule = typeof import('@spglib/moyo-wasm');

let cachedMoyoModule: MoyoWasmModule | null = null;
let pendingModulePromise: Promise<MoyoWasmModule> | null = null;
let wasmInitialized = false;
let pendingInitPromise: Promise<void> | null = null;

async function loadMoyoModule(): Promise<MoyoWasmModule> {
  if (cachedMoyoModule) {
    return cachedMoyoModule;
  }
  if (!pendingModulePromise) {
    pendingModulePromise = import('@spglib/moyo-wasm')
      .then((mod) => {
        cachedMoyoModule = mod;
        return mod;
      })
      .catch((err) => {
        pendingModulePromise = null;
        throw err;
      });
  }
  return pendingModulePromise;
}

function getLoadedMoyoModule(): MoyoWasmModule {
  if (!cachedMoyoModule || !wasmInitialized) {
    throw new Error('moyo-wasm symmetry module is not initialized.');
  }
  return cachedMoyoModule;
}

function normalizeCrystalSystem(raw: string): CrystalSystem {
  const key = raw.trim().toLowerCase();
  return VALID_CRYSTAL_SYSTEMS[key] ?? 'Triclinic';
}

function basisToMat3(
  basis: readonly [number, number, number, number, number, number, number, number, number],
): Mat3 {
  return [
    [basis[0], basis[1], basis[2]],
    [basis[3], basis[4], basis[5]],
    [basis[6], basis[7], basis[8]],
  ];
}

function encodeStructureToMoyoCell(state: StructureState): EncodedCellContext {
  if (state.atoms.length === 0) {
    throw new Error('Cannot analyze symmetry of an empty structure (0 atoms).');
  }

  const [a1, a2, a3] = state.lattice;
  const basis: [number, number, number, number, number, number, number, number, number] = [
    a1[0], a1[1], a1[2],
    a2[0], a2[1], a2[2],
    a3[0], a3[1], a3[2],
  ];

  const positions: [number, number, number][] = [];
  const numbers: number[] = [];
  const unknownLabelToNumber = new Map<string, number>();
  const numberToSpecies = new Map<number, { readonly element: string; readonly rawLabel: string }>();
  let nextUnknownNum = UNKNOWN_SPECIES_BASE_NUMBER;

  for (const atom of state.atoms) {
    const wrapped = wrapFrac(atom.frac);
    positions.push([wrapped[0], wrapped[1], wrapped[2]]);

    const info = getElement(atom.element);
    if (info !== undefined) {
      numbers.push(info.z);
      if (!numberToSpecies.has(info.z)) {
        numberToSpecies.set(info.z, { element: atom.element, rawLabel: atom.rawLabel });
      }
    } else {
      const labelKey = atom.element || atom.rawLabel;
      let syntheticNum = unknownLabelToNumber.get(labelKey);
      if (syntheticNum === undefined) {
        syntheticNum = nextUnknownNum++;
        unknownLabelToNumber.set(labelKey, syntheticNum);
        numberToSpecies.set(syntheticNum, { element: atom.element, rawLabel: atom.rawLabel });
      }
      numbers.push(syntheticNum);
    }
  }

  return {
    cell: {
      lattice: { basis },
      positions,
      numbers,
    },
    numberToSpecies,
  };
}

function validateSymprec(symprec: number): number {
  if (!Number.isFinite(symprec) || symprec <= 0) {
    throw new Error(`Invalid symmetry tolerance (symprec): ${symprec}. Must be a positive finite number.`);
  }
  return symprec;
}

function buildWyckoffOrbits(state: StructureState, dataset: MoyoDataset): WyckoffOrbit[] {
  const indicesByOrbit = new Map<number, number[]>();

  for (let i = 0; i < state.atoms.length; i++) {
    const orbitId = dataset.orbits[i];
    if (orbitId === undefined) continue;
    let group = indicesByOrbit.get(orbitId);
    if (!group) {
      group = [];
      indicesByOrbit.set(orbitId, group);
    }
    group.push(i);
  }

  const orbits: WyckoffOrbit[] = [];
  for (const [orbitId, atomIndices] of indicesByOrbit.entries()) {
    const repIdx = atomIndices[0]!;
    const repAtom = state.atoms[repIdx]!;
    const wyckoffLetter = dataset.wyckoffs[repIdx] ?? '?';
    const siteSymmetry = dataset.site_symmetry_symbols[repIdx] ?? '';
    const multiplicity = atomIndices.length;

    orbits.push({
      orbitId,
      wyckoffLetter,
      multiplicity,
      label: `${multiplicity}${wyckoffLetter}`,
      siteSymmetry,
      element: repAtom.element,
      rawLabel: repAtom.rawLabel,
      atomIndices,
      atomIds: atomIndices.map((idx) => state.atoms[idx]!.id),
      representativeFrac: wrapFrac(repAtom.frac),
    });
  }

  return orbits;
}

function decodeMoyoCellAtoms(
  moyoCell: MoyoCell,
  numberToSpecies: ReadonlyMap<number, { readonly element: string; readonly rawLabel: string }>,
): StandardizedCellAtom[] {
  const atoms: StandardizedCellAtom[] = [];
  const count = Math.min(moyoCell.positions.length, moyoCell.numbers.length);

  for (let i = 0; i < count; i++) {
    const pos = moyoCell.positions[i]!;
    const num = moyoCell.numbers[i]!;
    const mapped = numberToSpecies.get(num);

    let element: string;
    let rawLabel: string;
    if (mapped) {
      element = mapped.element;
      rawLabel = mapped.rawLabel;
    } else {
      const info = getElementByZ(num);
      element = info ? info.symbol : `X${num}`;
      rawLabel = element;
    }

    const frac: Vec3 = wrapFrac([pos[0], pos[1], pos[2]]);
    atoms.push({ element, rawLabel, frac });
  }

  return atoms;
}

/**
 * Concrete `SymmetryEngine` backed by `@spglib/moyo-wasm`.
 */
export class MoyoSymmetryEngine implements SymmetryEngine {
  isReady(): boolean {
    return wasmInitialized && cachedMoyoModule !== null;
  }

  async init(wasmBytes?: BufferSource): Promise<void> {
    if (wasmInitialized && cachedMoyoModule !== null) return;

    if (typeof WebAssembly === 'undefined') {
      throw new Error(
        'WebAssembly is not supported in this environment; crystal symmetry analysis is unavailable.',
      );
    }

    if (wasmBytes !== undefined) {
      try {
        const mod = await loadMoyoModule();
        mod.initSync({ module: wasmBytes });
        wasmInitialized = true;
        return;
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        throw new Error(`Failed to initialize moyo-wasm from provided bytes: ${reason}`);
      }
    }

    if (!pendingInitPromise) {
      pendingInitPromise = (async () => {
        try {
          const [mod, wasmUrlMod] = await Promise.all([
            loadMoyoModule(),
            import('@spglib/moyo-wasm/moyo_wasm_bg.wasm?url'),
          ]);
          await mod.default({ module_or_path: wasmUrlMod.default });
          wasmInitialized = true;
        } catch (err) {
          pendingInitPromise = null;
          const reason = err instanceof Error ? err.message : String(err);
          throw new Error(`Failed to load moyo-wasm symmetry module: ${reason}`);
        }
      })();
    }

    await pendingInitPromise;
  }

  private async runDataset(
    state: StructureState,
    symprec: number,
  ): Promise<{
    readonly dataset: MoyoDataset;
    readonly context: EncodedCellContext;
    readonly mod: MoyoWasmModule;
  }> {
    const tol = validateSymprec(symprec);
    await this.init();
    const mod = getLoadedMoyoModule();

    const context = encodeStructureToMoyoCell(state);
    try {
      const dataset = mod.analyze_cell(JSON.stringify(context.cell), tol, 'Standard');
      return { dataset, context, mod };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(`Symmetry analysis failed (symprec=${tol}): ${reason}`);
    }
  }

  async analyze(
    state: StructureState,
    symprec: number = DEFAULT_SYMPREC,
  ): Promise<SymmetryAnalysisResult> {
    const tol = validateSymprec(symprec);
    const { dataset, mod } = await this.runDataset(state, tol);

    const sgType = mod.space_group_type(dataset.number);
    const hallEntry = mod.hall_symbol_entry(dataset.hall_number);
    const orbits = buildWyckoffOrbits(state, dataset);

    return {
      spaceGroupNumber: dataset.number,
      internationalSymbol: (sgType.hm_short || dataset.hm_symbol).replace(/\s+/g, ''),
      hallNumber: dataset.hall_number,
      hallSymbol: hallEntry.hall_symbol,
      crystalSystem: normalizeCrystalSystem(sgType.crystal_system),
      pearsonSymbol: dataset.pearson_symbol,
      symprec: tol,
      operationCount: dataset.operations.length,
      orbits,
      atomOrbitIds: dataset.orbits.slice(0, state.atoms.length),
    };
  }

  async standardize(
    state: StructureState,
    mode: 'conventional' | 'primitive',
    symprec: number = DEFAULT_SYMPREC,
  ): Promise<StandardizedCellData> {
    const tol = validateSymprec(symprec);
    const { dataset, context, mod } = await this.runDataset(state, tol);

    const targetCell = mode === 'conventional' ? dataset.std_cell : dataset.prim_std_cell;
    const sgType = mod.space_group_type(dataset.number);

    return {
      mode,
      lattice: basisToMat3(targetCell.lattice.basis),
      atoms: decodeMoyoCellAtoms(targetCell, context.numberToSpecies),
      spaceGroupNumber: dataset.number,
      internationalSymbol: (sgType.hm_short || dataset.hm_symbol).replace(/\s+/g, ''),
    };
  }
}

/** Shared singleton symmetry engine instance for application use. */
export const moyoSymmetryEngine = new MoyoSymmetryEngine();
