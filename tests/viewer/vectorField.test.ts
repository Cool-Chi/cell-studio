import { describe, expect, it } from 'vitest';
import type { AtomSite, StructureState } from '../../src/core';
import {
  DEFAULT_VECTOR_OVERLAY_SETTINGS,
  DEFAULT_VIEWER_SETTINGS,
  buildRenderScene,
  buildVectorField,
  computeRelaxationDiff,
  formatMagmomString,
  loadSampleStructure,
  parseMagmomString,
  parseVectorTable,
} from '../../src/viewer';

function makeDummyAtoms(count: number): AtomSite[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `a${i + 1}`,
    element: 'Fe',
    rawLabel: 'Fe',
    frac: [0, 0, 0],
  }));
}

describe('vectorField pure engine', () => {
  it('parses compressed collinear MAGMOM strings and round-trips via formatMagmomString', () => {
    const atoms = makeDummyAtoms(40);
    const raw = 'MAGMOM = 8*0 4*5.0 4*-5.0 24*0';
    const field = parseMagmomString(raw, atoms);

    expect(field.label).toBe('MAGMOM');
    expect(field.unit).toBe('μB');
    expect(Object.keys(field.vectorsByAtomId)).toHaveLength(40);
    expect(field.vectorsByAtomId['a1']).toEqual([0, 0, 0]);
    expect(field.vectorsByAtomId['a9']).toEqual([0, 0, 5]);
    expect(field.vectorsByAtomId['a13']).toEqual([0, 0, -5]);
    expect(field.vectorsByAtomId['a40']).toEqual([0, 0, 0]);

    const formatted = formatMagmomString(atoms, field, false);
    expect(formatted).toBe('MAGMOM = 8*0 4*5 4*-5 24*0');

    // Round-trip re-parse matches identically
    const reparsed = parseMagmomString(formatted, atoms);
    expect(reparsed.vectorsByAtomId).toEqual(field.vectorsByAtomId);
  });

  it('parses 3N non-collinear MAGMOM strings and throws clear errors on count mismatch', () => {
    const atoms = makeDummyAtoms(2);
    const field = parseMagmomString('magmom = 1.5D0 0 -2.5 3*0', atoms, { nonCollinear: true });
    expect(field.vectorsByAtomId['a1']).toEqual([1.5, 0, -2.5]);
    expect(field.vectorsByAtomId['a2']).toEqual([0, 0, 0]);

    const formatted = formatMagmomString(atoms, field, true);
    expect(formatted).toBe('MAGMOM = 1.5 0 -2.5 3*0');

    expect(() => parseMagmomString('2*5.0', makeDummyAtoms(3))).toThrow(/expected 3.*got 2/i);
    expect(() =>
      parseMagmomString('1 2 3 4', makeDummyAtoms(2), { nonCollinear: true }),
    ).toThrow(/expected 6.*got 4/i);
  });

  it('parses 3-column vector tables with scientific notation and comments', () => {
    const atoms = makeDummyAtoms(3);
    const table = `
      # force vectors (eV/Å)
      1.2e-2 -0.5 3.0

      ! second atom
      0.0 0.0 -1.5D0
      0.25 0.5 0.75 # inline comment
    `;
    const field = parseVectorTable(table, atoms, { label: 'Forces', unit: 'eV/Å' });
    expect(field.label).toBe('Forces');
    expect(field.unit).toBe('eV/Å');
    expect(field.vectorsByAtomId['a1']).toEqual([0.012, -0.5, 3]);
    expect(field.vectorsByAtomId['a2']).toEqual([0, 0, -1.5]);
    expect(field.vectorsByAtomId['a3']).toEqual([0.25, 0.5, 0.75]);

    expect(() => parseVectorTable('1 2\n3 4 5\n6 7 8', atoms)).toThrow(/3 numeric columns/i);
  });

  it('computes MIC relaxation diff accurately across the 0.0 / 1.0 periodic boundary and detects lattice changes', () => {
    const initial: StructureState = {
      comment: 'initial',
      lattice: [
        [10, 0, 0],
        [0, 10, 0],
        [0, 0, 10],
      ],
      atoms: [
        { id: 'a1', element: 'Fe', rawLabel: 'Fe', frac: [0.998, 0.5, 0.5] },
        { id: 'a2', element: 'O', rawLabel: 'O', frac: [0.001, 0.5, 0.5] },
      ],
      hasSelectiveDynamics: false,
      originalCoordMode: 'Direct',
      warnings: [],
    };

    const finalSameLattice: StructureState = {
      ...initial,
      atoms: [
        // Crossed 1.0 -> 0.0 boundary by +0.004 frac = +0.04 Å (NOT -9.96 Å)
        { id: 'b1', element: 'Fe', rawLabel: 'Fe', frac: [0.002, 0.5, 0.5] },
        // Crossed 0.0 -> 1.0 boundary by -0.003 frac = -0.03 Å
        { id: 'b2', element: 'O', rawLabel: 'O', frac: [0.998, 0.5, 0.5] },
      ],
    };

    const diff = computeRelaxationDiff(initial, finalSameLattice);
    expect(diff.latticeChanged).toBe(false);
    expect(diff.field.vectorsByAtomId['a1']![0]).toBeCloseTo(0.04, 10);
    expect(diff.field.vectorsByAtomId['a1']![1]).toBeCloseTo(0, 10);
    expect(diff.field.vectorsByAtomId['a2']![0]).toBeCloseTo(-0.03, 10);
    expect(diff.maxDisplacement).toBeCloseTo(0.04, 10);
    expect(diff.rmsDisplacement).toBeCloseTo(Math.sqrt((0.04 ** 2 + 0.03 ** 2) / 2), 10);

    const finalChangedLattice: StructureState = {
      ...finalSameLattice,
      lattice: [
        [10.05, 0, 0],
        [0, 10, 0],
        [0, 0, 10],
      ],
    };
    expect(computeRelaxationDiff(initial, finalChangedLattice).latticeChanged).toBe(true);
  });

  it('projects vectors onto PBC boundary atoms, filters < minMagnitude, and applies sign-z / magnitude / originMode', () => {
    const csPbBr3 = loadSampleStructure('cspbbr3');
    // a1=Cs (at 0,0,0 -> expands to 8 corner boundary images!), a2=Pb (+4 μB), a3..a5=Br (tiny/negative)
    const field = parseMagmomString('0.0001 4.0 -2.0 0 0', csPbBr3.atoms);

    const scene = buildRenderScene(
      csPbBr3,
      {
        ...DEFAULT_VIEWER_SETTINGS,
        showBoundaryAtoms: true,
        vectorOverlay: {
          ...DEFAULT_VECTOR_OVERLAY_SETTINGS,
          enabled: true,
          scale: 0.5,
          minMagnitude: 0.01,
          originMode: 'centered',
          colorMode: 'sign-z',
        },
      },
      undefined,
      field,
    );

    // a1 has mag 0.0001 < 0.01 so filtered out; a2 has 1 instance (+4); a3 at (0.5, 0.5, 0) expands to 2 boundary instances (-2)
    expect(scene.vectorField.maxMagnitude).toBeCloseTo(4.0, 10);
    const pbVecs = scene.vectorField.vectors.filter((v) => v.atomId === 'a2');
    const brVecs = scene.vectorField.vectors.filter((v) => v.atomId === 'a3');
    const csVecs = scene.vectorField.vectors.filter((v) => v.atomId === 'a1');

    expect(csVecs).toHaveLength(0);
    expect(pbVecs).toHaveLength(1);
    expect(pbVecs[0]!.displayLength).toBeCloseTo(2.0, 10);
    expect(pbVecs[0]!.colorHex).toBe(DEFAULT_VECTOR_OVERLAY_SETTINGS.positiveColorHex);
    // Centered around Pb at (2.935, 2.935, 2.935): start z = 2.935 - 1.0, end z = 2.935 + 1.0
    expect(pbVecs[0]!.start[2]).toBeCloseTo(1.935, 8);
    expect(pbVecs[0]!.end[2]).toBeCloseTo(3.935, 8);

    expect(brVecs.length).toBeGreaterThanOrEqual(2);
    for (const v of brVecs) {
      expect(v.colorHex).toBe(DEFAULT_VECTOR_OVERLAY_SETTINGS.negativeColorHex);
    }

    // Check 'atom' originMode and 'magnitude' coloring
    const atomOriginData = buildVectorField(scene.atoms, field, {
      ...DEFAULT_VECTOR_OVERLAY_SETTINGS,
      enabled: true,
      scale: 0.5,
      minMagnitude: 0.01,
      originMode: 'atom',
      colorMode: 'magnitude',
    });
    const pbAtomVec = atomOriginData.vectors.find((v) => v.atomId === 'a2')!;
    expect(pbAtomVec.start[2]).toBeCloseTo(2.935, 8);
    expect(pbAtomVec.end[2]).toBeCloseTo(4.935, 8);
    expect(pbAtomVec.colorHex).toBe('#EF4444'); // max magnitude -> red
  });
});
