import { readFileSync } from 'node:fs';
import { expect } from 'vitest';
import type { AtomSite, Mat3, StructureState, Vec3 } from '../../src/core/types';
import { normalizeElementSymbol } from '../../src/core/elements';
import { norm3, vecMat3 } from '../../src/core/math';

export function loadFixture(name: string): string {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
}

export function deepFreeze<T>(obj: T): T {
  if (obj !== null && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const value of Object.values(obj as Record<string, unknown>)) deepFreeze(value);
  }
  return obj;
}

export function expectClose(actual: number, expected: number, tol: number): void {
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThan(tol);
}

export function expectVecClose(actual: Vec3, expected: Vec3, tol: number): void {
  for (let i = 0; i < 3; i++) expectClose(actual[i]!, expected[i]!, tol);
}

export function expectMatClose(actual: Mat3, expected: Mat3, tol: number): void {
  for (let i = 0; i < 3; i++) expectVecClose(actual[i]!, expected[i]!, tol);
}

/** Build a StructureState from [label, frac] pairs (ids a1, a2, …). */
export function makeState(
  lattice: Mat3,
  sites: ReadonlyArray<readonly [string, Vec3]>,
  extra: Partial<StructureState> = {},
): StructureState {
  const atoms: AtomSite[] = sites.map(([label, frac], i) => ({
    id: `a${i + 1}`,
    element: normalizeElementSymbol(label).element,
    rawLabel: label,
    frac,
  }));
  return {
    comment: 'test',
    lattice,
    atoms,
    hasSelectiveDynamics: false,
    originalCoordMode: 'Direct',
    warnings: [],
    ...extra,
  };
}

/** Reference MIC by exhaustive search over n ∈ [-range, range]³. */
export function bruteForceMic(f1: Vec3, f2: Vec3, lattice: Mat3, range = 4): number {
  let best = Infinity;
  for (let a = -range; a <= range; a++)
    for (let b = -range; b <= range; b++)
      for (let c = -range; c <= range; c++) {
        const d = norm3(vecMat3([f2[0] - f1[0] + a, f2[1] - f1[1] + b, f2[2] - f1[2] + c], lattice));
        if (d < best) best = d;
      }
  return best;
}
