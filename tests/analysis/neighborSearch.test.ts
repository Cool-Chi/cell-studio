import { describe, expect, it } from 'vitest';
import { parsePoscar } from '../../src/core/poscarParser';
import { norm3, vecMat3 } from '../../src/core/math';
import type { Mat3, StructureState, Vec3 } from '../../src/core/types';
import {
  MAX_ANALYSIS_SHELL_HALF_WIDTH,
  computeShellBounds,
  computeShellLatticeInfo,
  findAllPeriodicNeighbors,
  findPeriodicNeighbors,
} from '../../src/analysis/structure';
import { expectClose, loadFixture, makeState } from '../core/helpers';

function makeCubicCsPbBr3(a = 6.0): StructureState {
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
    { comment: 'Ideal cubic CsPbBr3' },
  );
}

function bruteForcePeriodicDistances(
  state: StructureState,
  centerIdx: number,
  cutoff: number,
  range = 3,
): number[] {
  const center = state.atoms[centerIdx]!.frac;
  const distances: number[] = [];
  for (let j = 0; j < state.atoms.length; j++) {
    const target = state.atoms[j]!.frac;
    for (let n0 = -range; n0 <= range; n0++) {
      for (let n1 = -range; n1 <= range; n1++) {
        for (let n2 = -range; n2 <= range; n2++) {
          if (j === centerIdx && n0 === 0 && n1 === 0 && n2 === 0) continue;
          const df: Vec3 = [
            target[0] - center[0] + n0,
            target[1] - center[1] + n1,
            target[2] - center[2] + n2,
          ];
          const d = norm3(vecMat3(df, state.lattice));
          if (d <= cutoff + 1e-9) {
            distances.push(d);
          }
        }
      }
    }
  }
  return distances.sort((x, y) => x - y);
}

describe('analysis/structure/neighborSearch', () => {
  it('finds all periodic neighbors including self-images in 5-atom cubic CsPbBr3 with cutoff > a/2', () => {
    const state = makeCubicCsPbBr3(6.0);
    const info = computeShellLatticeInfo(state.lattice);
    expect(info.valid).toBe(true);
    expectClose(info.volume, 216, 1e-12);
    expect(computeShellBounds(info, 6.5)).toEqual([2, 2, 2]);

    // Center Pb (index 1) within 6.5 A
    const pbNbs = findPeriodicNeighbors(state, 1, 6.5, info);
    const pbBr = pbNbs.filter((n) => n.element === 'Br');
    const pbCs = pbNbs.filter((n) => n.element === 'Cs');
    const pbPb = pbNbs.filter((n) => n.element === 'Pb');

    expect(pbBr).toHaveLength(6);
    for (const n of pbBr) expectClose(n.distance, 3.0, 1e-12);

    expect(pbCs).toHaveLength(8);
    for (const n of pbCs) expectClose(n.distance, 3 * Math.sqrt(3), 1e-12);

    // Periodic self-images of Pb along +/-a, +/-b, +/-c must be retained
    expect(pbPb).toHaveLength(6);
    for (const n of pbPb) {
      expect(n.atomIndex).toBe(1);
      expect(n.imageShift).not.toEqual([0, 0, 0]);
      expectClose(n.distance, 6.0, 1e-12);
    }

    // Center Cs (index 0) within 6.5 A
    const csNbs = findPeriodicNeighbors(state, 0, 6.5, info);
    const csBr = csNbs.filter((n) => n.element === 'Br');
    const csPb = csNbs.filter((n) => n.element === 'Pb');
    const csCs = csNbs.filter((n) => n.element === 'Cs');

    expect(csBr).toHaveLength(12);
    for (const n of csBr) expectClose(n.distance, 3 * Math.sqrt(2), 1e-12);
    expect(csPb).toHaveLength(8);
    expect(csCs).toHaveLength(6);
  });

  it('handles unwrapped fractional coordinates with consistent distances and imageShift', () => {
    const wrapped = makeCubicCsPbBr3(6.0);
    const unwrapped = makeState(wrapped.lattice, [
      ['Cs', [2.0, -3.0, 1.0]],
      ['Pb', [-1.5, 4.5, 0.5]],
      ['Br', [0.5, 0.5, -2.0]],
      ['Br', [3.5, 0.0, 0.5]],
      ['Br', [0.0, -1.5, 2.5]],
    ]);

    const wrappedNbs = findPeriodicNeighbors(wrapped, 1, 6.2);
    const unwrappedNbs = findPeriodicNeighbors(unwrapped, 1, 6.2);

    expect(unwrappedNbs).toHaveLength(wrappedNbs.length);
    for (let i = 0; i < wrappedNbs.length; i++) {
      expectClose(unwrappedNbs[i]!.distance, wrappedNbs[i]!.distance, 1e-12);
      // Verify frac[j] + imageShift - frac[center] reproduces deltaCart
      const centerFrac = unwrapped.atoms[1]!.frac;
      const nb = unwrappedNbs[i]!;
      const targetFrac = unwrapped.atoms[nb.atomIndex]!.frac;
      const reconstructed = vecMat3(
        [
          targetFrac[0] + nb.imageShift[0] - centerFrac[0],
          targetFrac[1] + nb.imageShift[1] - centerFrac[1],
          targetFrac[2] + nb.imageShift[2] - centerFrac[2],
        ],
        unwrapped.lattice,
      );
      expectClose(reconstructed[0], nb.deltaCart[0], 1e-12);
      expectClose(reconstructed[1], nb.deltaCart[1], 1e-12);
      expectClose(reconstructed[2], nb.deltaCart[2], 1e-12);
    }
  });

  it('matches brute-force multi-shell search on triclinic_perovskite.vasp', () => {
    const state = parsePoscar(loadFixture('triclinic_perovskite.vasp'));
    const cutoff = 6.5;
    const all = findAllPeriodicNeighbors(state, cutoff);
    expect(all).toHaveLength(state.atoms.length);

    for (let i = 0; i < state.atoms.length; i++) {
      const actual = all[i]!.map((n) => n.distance);
      const expected = bruteForcePeriodicDistances(state, i, cutoff, 3);
      expect(actual).toHaveLength(expected.length);
      for (let k = 0; k < expected.length; k++) {
        expectClose(actual[k]!, expected[k]!, 1e-12);
      }
    }
  });

  it('matches brute-force multi-shell search on hexagonal_hcp.vasp (CN=12 for Mg)', () => {
    const state = parsePoscar(loadFixture('hexagonal_hcp.vasp'));
    const cutoff = 3.2;
    const all = findAllPeriodicNeighbors(state, cutoff);
    expect(all).toHaveLength(2);
    expect(all[0]!).toHaveLength(12);
    expect(all[1]!).toHaveLength(12);

    for (let i = 0; i < state.atoms.length; i++) {
      const actual = all[i]!.map((n) => n.distance);
      const expected = bruteForcePeriodicDistances(state, i, cutoff, 3);
      expect(actual).toHaveLength(expected.length);
      for (let k = 0; k < expected.length; k++) {
        expectClose(actual[k]!, expected[k]!, 1e-12);
      }
    }
  });

  it('returns empty list gracefully on singular lattice or invalid arguments', () => {
    const singular = makeState(
      [
        [5, 0, 0],
        [5, 0, 0],
        [0, 0, 5],
      ],
      [['Pb', [0, 0, 0]]],
    );
    expect(findPeriodicNeighbors(singular, 0, 4.0)).toEqual([]);
    expect(findPeriodicNeighbors(makeCubicCsPbBr3(), -1, 4.0)).toEqual([]);
    expect(findPeriodicNeighbors(makeCubicCsPbBr3(), 0, 0)).toEqual([]);
  });

  it('clamps shell bounds to MAX_ANALYSIS_SHELL_HALF_WIDTH on nearly-planar degenerate cells', () => {
    // Extremely flat non-singular cell (h_i ~ 1e-3 A) that would otherwise produce huge shell bounds
    const flatCell = makeState(
      [
        [10, 0, 0],
        [10, 0.002, 0],
        [0, 0, 0.002],
      ],
      [['Pb', [0, 0, 0]]],
    );
    const info = computeShellLatticeInfo(flatCell.lattice);
    expect(info.valid).toBe(true);
    expect(computeShellBounds(info, 6.0)).toEqual([
      MAX_ANALYSIS_SHELL_HALF_WIDTH,
      MAX_ANALYSIS_SHELL_HALF_WIDTH,
      MAX_ANALYSIS_SHELL_HALF_WIDTH,
    ]);
    // Must complete swiftly without exponential blowup
    const neighbors = findPeriodicNeighbors(flatCell, 0, 0.01, info);
    expect(neighbors.length).toBeGreaterThan(0);
  });
});
