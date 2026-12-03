import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cellVolume, det3, latticeParameters, micDistance, writePoscar } from '../../src/core';
import { IoParseError, parseCif, parseSymOp, writeCif } from '../../src/io';

const loadFixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf-8');

describe('CIF 1.1 parser & P1 writer', () => {
  it('expands cubic CsPbBr3 Pm-3m (48 symops) into 5 atoms with silent Wyckoff dedup', () => {
    const result = parseCif(loadFixture('cspbbr3_pm3m.cif'));

    expect(result.format).toBe('cif');
    expect(result.metadata?.dataBlockName).toBe('CsPbBr3_Pm3m');
    expect(result.metadata?.spaceGroupHint).toBe('P m -3 m');
    expect(result.warnings).toHaveLength(0);

    const { structure } = result;
    expect(structure.atoms).toHaveLength(5);
    expect(structure.atoms.filter((a) => a.element === 'Cs')).toHaveLength(1);
    expect(structure.atoms.filter((a) => a.element === 'Pb')).toHaveLength(1);
    expect(structure.atoms.filter((a) => a.element === 'Br')).toHaveLength(3);
    expect(structure.sourceSpeciesOrder).toEqual(['Cs', 'Pb', 'Br']);

    const expectedVol = 5.87 ** 3;
    expect(Math.abs(cellVolume(structure.lattice) - expectedVol)).toBeLessThan(1e-8);
    expect(det3(structure.lattice)).toBeGreaterThan(0);

    // Ensure clean VASP POSCAR export uses normalized element symbols (no ion charges)
    const poscar = writePoscar(structure);
    expect(poscar.speciesOrder).toEqual(['Cs', 'Pb', 'Br']);
    expect(poscar.speciesCounts).toEqual([1, 1, 3]);
    expect(poscar.content).not.toContain('Pb2+');
  });

  it('handles non-orthogonal hexagonal CIF with multiline ;...; block, quotes, and fractional symops', () => {
    const result = parseCif(loadFixture('hexagonal_multiline.cif'));
    const { structure } = result;

    expect(det3(structure.lattice)).toBeGreaterThan(0);
    const params = latticeParameters(structure.lattice);
    expect(params.a).toBeCloseTo(4.913, 6);
    expect(params.b).toBeCloseTo(4.913, 6);
    expect(params.c).toBeCloseTo(5.405, 6);
    expect(params.alpha).toBeCloseTo(90, 6);
    expect(params.beta).toBeCloseTo(90, 6);
    expect(params.gamma).toBeCloseTo(120, 6);

    // P61 has 6 symmetry ops; Si and O sit on general positions -> 6 Si + 6 O = 12 atoms
    expect(structure.atoms).toHaveLength(12);
    expect(structure.atoms.filter((a) => a.element === 'Si')).toHaveLength(6);
    expect(structure.atoms.filter((a) => a.element === 'O')).toHaveLength(6);
    expect(result.warnings).toHaveLength(0);
  });

  it('handles disordered Pb/Sn partial occupancy and warns on cross-row duplicate sites', () => {
    const result = parseCif(loadFixture('disordered_and_dup.cif'));
    const { structure, warnings } = result;

    // 7 input rows -> Sn(0.30) overwritten by Pb(0.70); Br1_dup merged into Br1 -> 5 atoms total
    expect(structure.atoms).toHaveLength(5);
    expect(structure.atoms.some((a) => a.element === 'Pb')).toBe(true);
    expect(structure.atoms.some((a) => a.element === 'Sn')).toBe(false);

    expect(warnings.some((w) => w.code === 'CIF_PARTIAL_OCCUPANCY')).toBe(true);
    expect(warnings.some((w) => w.code === 'CIF_DUPLICATE_SITE_MERGED')).toBe(true);

    // No zero-distance overlaps remain
    for (let i = 0; i < structure.atoms.length; i++) {
      for (let j = i + 1; j < structure.atoms.length; j++) {
        const d = micDistance(
          structure.atoms[i]!.frac,
          structure.atoms[j]!.frac,
          structure.lattice,
        ).distance;
        expect(d).toBeGreaterThan(0.5);
      }
    }
  });

  it('falls back to _atom_site_Cartn_x/y/z when fractional coordinates are absent', () => {
    const result = parseCif(loadFixture('cartn_only.cif'));
    expect(result.structure.atoms).toHaveLength(2);
    const na = result.structure.atoms.find((a) => a.element === 'Na')!;
    const cl = result.structure.atoms.find((a) => a.element === 'Cl')!;
    expect(na.frac[0]).toBeCloseTo(0, 8);
    expect(cl.frac[0]).toBeCloseTo(0.5, 8);
    expect(cl.frac[1]).toBeCloseTo(0.5, 8);
    expect(cl.frac[2]).toBeCloseTo(0.5, 8);
  });

  it('emits CIF_MISSING_SYMOPS_ASSUMED_P1 when non-P1 CIF omits symmetry operations', () => {
    const result = parseCif(loadFixture('missing_symops_fm3m.cif'));
    expect(result.structure.atoms).toHaveLength(2);
    expect(result.warnings.some((w) => w.code === 'CIF_MISSING_SYMOPS_ASSUMED_P1')).toBe(true);
  });

  it('emits CIF_MULTIPLE_DATA_BLOCKS when multiple valid structure blocks exist', () => {
    const combined = `${loadFixture('cartn_only.cif')}\n\n${loadFixture('cspbbr3_pm3m.cif')}`;
    const result = parseCif(combined);
    expect(result.metadata?.dataBlockName).toBe('cartn_rocksalt');
    expect(result.warnings.some((w) => w.code === 'CIF_MULTIPLE_DATA_BLOCKS')).toBe(true);
  });

  it('round-trips non-orthogonal structure through writeCif -> parseCif within 1e-6 Å', () => {
    const original = parseCif(loadFixture('hexagonal_multiline.cif')).structure;
    const cifText = writeCif(original, { dataBlockName: 'hex_roundtrip', precision: 8 });

    expect(cifText).not.toContain('\r');
    expect(cifText.charCodeAt(0)).not.toBe(0xfeff);
    expect(cifText).not.toContain('-0.00000000');

    const reloaded = parseCif(cifText).structure;
    expect(reloaded.atoms).toHaveLength(original.atoms.length);

    const p1 = latticeParameters(original.lattice);
    const p2 = latticeParameters(reloaded.lattice);
    expect(Math.abs(p1.a - p2.a)).toBeLessThan(1e-6);
    expect(Math.abs(p1.b - p2.b)).toBeLessThan(1e-6);
    expect(Math.abs(p1.c - p2.c)).toBeLessThan(1e-6);
    expect(Math.abs(p1.gamma - p2.gamma)).toBeLessThan(1e-6);

    for (let i = 0; i < original.atoms.length; i++) {
      const d = micDistance(
        original.atoms[i]!.frac,
        reloaded.atoms[i]!.frac,
        original.lattice,
      ).distance;
      expect(d).toBeLessThan(1e-6);
    }
  });

  it('parses complex affine symmetry operations and rejects injection / divide-by-zero', () => {
    const op = parseSymOp('+y, -x+y, z+5/6');
    expect(op.matrix).toEqual([
      [0, 1, 0],
      [-1, 1, 0],
      [0, 0, 1],
    ]);
    expect(op.translation[2]).toBeCloseTo(5 / 6, 12);

    const op2 = parseSymOp('-0.5+x, 1/2-y, -z+0.25');
    expect(op2.translation[0]).toBeCloseTo(-0.5, 12);
    expect(op2.translation[1]).toBeCloseTo(0.5, 12);
    expect(op2.translation[2]).toBeCloseTo(0.25, 12);

    expect(() => parseSymOp('x, y, z+1/0')).toThrow(IoParseError);
    expect(() => parseSymOp('process.exit(1), y, z')).toThrow(IoParseError);
  });

  it('throws IoParseError with lineNumber on missing/invalid coordinates or cell params', () => {
    const broken = [
      'data_broken',
      '_cell_length_a 5.0',
      '_cell_length_b 5.0',
      '_cell_length_c 5.0',
      '_cell_angle_alpha 90',
      '_cell_angle_beta 90',
      '_cell_angle_gamma 90',
      'loop_',
      '_atom_site_label',
      '_atom_site_fract_x',
      '_atom_site_fract_y',
      '_atom_site_fract_z',
      'O1 0.0 ? 0.0',
    ].join('\n');

    try {
      parseCif(broken);
      expect.fail('Expected IoParseError');
    } catch (err) {
      expect(err).toBeInstanceOf(IoParseError);
      const parseErr = err as IoParseError;
      expect(parseErr.format).toBe('cif');
      expect(parseErr.lineNumber).toBe(13);
    }
  });
});
