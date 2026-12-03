import { describe, expect, it } from 'vitest';
import { PoscarParseError, StructureOperationError } from '../../src/core/errors';
import { cellVolume, fracToCart } from '../../src/core/math';
import { parsePoscar } from '../../src/core/poscarParser';
import { writePoscar } from '../../src/core/poscarWriter';
import { expectClose, expectMatClose, expectVecClose, loadFixture, makeState } from './helpers';

describe('parsePoscar', () => {
  it('parses standard VASP 5 Direct POSCAR', () => {
    const state = parsePoscar(loadFixture('vasp5_direct.vasp'));
    expect(state.comment).toBe('Cubic CsPbBr3 VASP 5 Direct');
    expect(state.originalCoordMode).toBe('Direct');
    expect(state.hasSelectiveDynamics).toBe(false);
    expect(state.warnings).toEqual([]);
    expect(state.sourceSpeciesOrder).toEqual(['Cs', 'Pb', 'Br']);
    expect(state.atoms).toHaveLength(5);
    expect(state.atoms.map((a) => a.id)).toEqual(['a1', 'a2', 'a3', 'a4', 'a5']);
    expect(state.atoms.map((a) => a.element)).toEqual(['Cs', 'Pb', 'Br', 'Br', 'Br']);
    expectClose(cellVolume(state.lattice), 5.87 ** 3, 1e-10);
    expectVecClose(state.atoms[1]!.frac, [0.5, 0.5, 0.5], 1e-15);
  });

  it('parses VASP 5 Cartesian with positive scaling factor', () => {
    const direct = parsePoscar(loadFixture('vasp5_direct.vasp'));
    const cart = parsePoscar(loadFixture('vasp5_cartesian_scaled.vasp'));
    expect(cart.originalCoordMode).toBe('Cartesian');
    expect(cart.warnings).toEqual([]);
    expectMatClose(cart.lattice, direct.lattice, 1e-12);
    expect(cart.atoms).toHaveLength(direct.atoms.length);
    cart.atoms.forEach((atom, i) => {
      expectVecClose(atom.frac, direct.atoms[i]!.frac, 1e-12);
    });
  });

  it('handles negative volume scaling and emits NEGATIVE_VOLUME_SCALING', () => {
    const state = parsePoscar(loadFixture('negative_volume.vasp'));
    expectClose(cellVolume(state.lattice), 200, 1e-10);
    expect(state.warnings.map((w) => w.code)).toContain('NEGATIVE_VOLUME_SCALING');
    // Unscaled Cartesian [1,1,1] in [2,2,2] box → fractional [0.5,0.5,0.5] after uniform scaling
    expectVecClose(state.atoms[1]!.frac, [0.5, 0.5, 0.5], 1e-12);
  });

  it('handles three independent axis scaling factors for lattice and Cartesian coords', () => {
    const state = parsePoscar(loadFixture('triple_scale.vasp'));
    expectMatClose(
      state.lattice,
      [
        [4, 0, 0],
        [0, 6, 0],
        [0, 0, 8],
      ],
      1e-12,
    );
    expectVecClose(state.atoms[1]!.frac, [0.5, 0.5, 0.5], 1e-12);
    expectVecClose(fracToCart(state.atoms[1]!.frac, state.lattice), [2, 3, 4], 1e-12);
  });

  it('detects VASP 4 format, assigns X1/X2/X3, and emits VASP4_NO_SPECIES', () => {
    const state = parsePoscar(loadFixture('vasp4_no_species.vasp'));
    expect(state.warnings.map((w) => w.code)).toContain('VASP4_NO_SPECIES');
    expect(state.sourceSpeciesOrder).toEqual(['X1', 'X2', 'X3']);
    expect(state.atoms.map((a) => a.element)).toEqual(['X1', 'X2', 'X3', 'X3', 'X3']);
    expect(state.atoms.map((a) => a.rawLabel)).toEqual(['X1', 'X2', 'X3', 'X3', 'X3']);
  });

  it('handles Selective dynamics, trailing comments, Fortran D notation, CRLF, BOM, and out-of-bounds coords', () => {
    const rawLf = loadFixture('selective_comments_fortran.vasp');
    const rawCrlfBom = '\uFEFF' + rawLf.replace(/\r?\n/g, '\r\n');
    const state = parsePoscar(rawCrlfBom);
    expect(state.hasSelectiveDynamics).toBe(true);
    expect(state.warnings).toEqual([]);
    expect(state.atoms).toHaveLength(3);
    // Out-of-bounds fractional coordinates preserved as-is
    expectVecClose(state.atoms[0]!.frac, [-1.2e-4, 1.23e-5, 0], 1e-15);
    expectVecClose(state.atoms[1]!.frac, [0.5, 0.5, 0.5], 1e-15);
    expectVecClose(state.atoms[2]!.frac, [1.00045, 0.25, 0.75], 1e-15);
    expect(state.atoms[0]!.selectiveDynamics).toEqual({ x: false, y: false, z: false });
    expect(state.atoms[1]!.selectiveDynamics).toEqual({ x: true, y: true, z: false });
    expect(state.atoms[2]!.selectiveDynamics).toEqual({ x: true, y: false, z: true });
  });

  it('preserves non-consecutive species and POTCAR suffixes without merging', () => {
    const state = parsePoscar(loadFixture('noncontiguous_potcar.vasp'));
    expect(state.warnings.map((w) => w.code)).toContain('NON_CONSECUTIVE_SPECIES');
    expect(state.sourceSpeciesOrder).toEqual(['Cs_sv', 'Pb_d', 'Sn', 'Pb_d', 'Br']);
    expect(state.atoms.map((a) => a.rawLabel)).toEqual([
      'Cs_sv',
      'Pb_d',
      'Sn',
      'Pb_d',
      'Br',
      'Br',
      'Br',
    ]);
    expect(state.atoms.map((a) => a.element)).toEqual(['Cs', 'Pb', 'Sn', 'Pb', 'Br', 'Br', 'Br']);
  });

  it('truncates CONTCAR tail blocks and emits VELOCITY_BLOCK_STRIPPED', () => {
    const state = parsePoscar(loadFixture('contcar_full_tail.vasp'));
    expect(state.atoms).toHaveLength(5);
    expect(state.warnings.map((w) => w.code)).toContain('VELOCITY_BLOCK_STRIPPED');
  });

  it('detects left-handed lattice and emits LEFT_HANDED_LATTICE without flipping', () => {
    const state = parsePoscar(loadFixture('left_handed.vasp'));
    expect(cellVolume(state.lattice)).toBeLessThan(0);
    expect(state.warnings.map((w) => w.code)).toContain('LEFT_HANDED_LATTICE');
  });

  it('truncates comments longer than 256 characters and emits COMMENT_TRUNCATED', () => {
    const longComment = 'A'.repeat(300);
    const raw = loadFixture('vasp5_direct.vasp').replace(/^[^\n]*/, longComment);
    const state = parsePoscar(raw);
    expect(state.comment).toHaveLength(256);
    expect(state.warnings.map((w) => w.code)).toContain('COMMENT_TRUNCATED');
  });

  it('throws PoscarParseError with accurate 1-based lineNumber on malformed input', () => {
    const base = loadFixture('vasp5_direct.vasp').split('\n');

    // Zero scaling factor on line 2
    const zeroScale = [...base];
    zeroScale[1] = '0.0';
    expect(() => parsePoscar(zeroScale.join('\n'))).toThrowError(PoscarParseError);
    try {
      parsePoscar(zeroScale.join('\n'));
    } catch (e) {
      expect((e as PoscarParseError).lineNumber).toBe(2);
    }

    // Species count mismatch on line 7
    const badCounts = [...base];
    badCounts[6] = '1 1';
    try {
      parsePoscar(badCounts.join('\n'));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(PoscarParseError);
      expect((e as PoscarParseError).lineNumber).toBe(7);
    }

    // Invalid coordinate on line 10 (atom 2)
    const badCoord = [...base];
    badCoord[9] = '0.5 not_a_num 0.5';
    try {
      parsePoscar(badCoord.join('\n'));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(PoscarParseError);
      expect((e as PoscarParseError).lineNumber).toBe(10);
    }

    // Missing atom line (truncated at line 12)
    const truncated = base.slice(0, 11).join('\n');
    try {
      parsePoscar(truncated);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(PoscarParseError);
      expect((e as PoscarParseError).lineNumber).toBe(12);
    }
  });
});

describe('writePoscar & round-trip', () => {
  const ALL_FIXTURES = [
    'vasp5_direct.vasp',
    'vasp5_cartesian_scaled.vasp',
    'negative_volume.vasp',
    'triple_scale.vasp',
    'vasp4_no_species.vasp',
    'selective_comments_fortran.vasp',
    'noncontiguous_potcar.vasp',
    'contcar_full_tail.vasp',
    'left_handed.vasp',
    'hexagonal_hcp.vasp',
    'triclinic_perovskite.vasp',
  ];

  it('outputs Unix LF only, no BOM, normalized 1.0 scale, and cleans -0.0', () => {
    const state = makeState(
      [
        [5, 0, 0],
        [0, 5, 0],
        [0, 0, 5],
      ],
      [['Pb', [-0, -1e-16, 0.5]]],
      { hasSelectiveDynamics: true },
    );
    const res = writePoscar(state);
    expect(res.content.startsWith('\uFEFF')).toBe(false);
    expect(res.content).not.toContain('\r');
    expect(res.content.endsWith('\n')).toBe(true);
    expect(res.content).not.toContain('-0.000000000000');
    const lines = res.content.split('\n');
    expect(lines[1]).toBe('1.0000000000000000');
    expect(lines[7]).toBe('Selective dynamics');
    // Missing selectiveDynamics defaults to T T T
    expect(lines[9]).toMatch(/T T T$/);
  });

  it('merges non-consecutive species by default and reports speciesOrderChanged', () => {
    const state = parsePoscar(loadFixture('noncontiguous_potcar.vasp'));
    const merged = writePoscar(state, { mergeSpecies: true });
    expect(merged.speciesOrder).toEqual(['Cs_sv', 'Pb_d', 'Sn', 'Br']);
    expect(merged.speciesCounts).toEqual([1, 2, 1, 3]);
    expect(merged.speciesOrderChanged).toBe(true);

    const preserved = writePoscar(state, { mergeSpecies: false });
    expect(preserved.speciesOrder).toEqual(['Cs_sv', 'Pb_d', 'Sn', 'Pb_d', 'Br']);
    expect(preserved.speciesCounts).toEqual([1, 1, 1, 1, 3]);
    expect(preserved.speciesOrderChanged).toBe(false);

    const byElement = writePoscar(state, { mergeSpecies: true, speciesLabel: 'element' });
    expect(byElement.speciesOrder).toEqual(['Cs', 'Pb', 'Sn', 'Br']);
    expect(byElement.speciesCounts).toEqual([1, 2, 1, 3]);
    expect(byElement.speciesOrderChanged).toBe(true);
  });

  it('validates empty structure and precision range', () => {
    const empty = makeState(
      [
        [5, 0, 0],
        [0, 5, 0],
        [0, 0, 5],
      ],
      [],
    );
    expect(() => writePoscar(empty)).toThrowError(StructureOperationError);

    const state = parsePoscar(loadFixture('vasp5_direct.vasp'));
    expect(() => writePoscar(state, { precision: 9 })).toThrowError(StructureOperationError);
    expect(() => writePoscar(state, { precision: 17 })).toThrowError(StructureOperationError);
  });

  it.each(ALL_FIXTURES)(
    'round-trips %s in both Direct and Cartesian modes within 1e-10 Å',
    (fixtureName) => {
      const original = parsePoscar(loadFixture(fixtureName));
      for (const coordMode of ['Direct', 'Cartesian'] as const) {
        const exported = writePoscar(original, { coordMode, mergeSpecies: false });
        const reparsed = parsePoscar(exported.content);

        expectMatClose(reparsed.lattice, original.lattice, 1e-10);
        expect(reparsed.atoms).toHaveLength(original.atoms.length);
        original.atoms.forEach((origAtom, i) => {
          const newAtom = reparsed.atoms[i]!;
          expect(newAtom.rawLabel).toBe(origAtom.rawLabel);
          expect(newAtom.element).toBe(origAtom.element);
          const origCart = fracToCart(origAtom.frac, original.lattice);
          const newCart = fracToCart(newAtom.frac, reparsed.lattice);
          expectVecClose(newCart, origCart, 1e-10);
          if (original.hasSelectiveDynamics) {
            expect(newAtom.selectiveDynamics).toEqual(origAtom.selectiveDynamics);
          }
        });
      }
    },
  );
});
