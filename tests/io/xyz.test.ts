import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fracToCart, micDistance, norm3, sub3 } from '../../src/core';
import { IoParseError, parseXyz, writeXyz } from '../../src/io';

const loadFixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf-8');

describe('XYZ & Extended XYZ parser and writer', () => {
  it('wraps non-periodic H2O molecule in centered auto-bbox preserving bond lengths', () => {
    const result = parseXyz(loadFixture('h2o_molecule.xyz'), {
      vacuumPadding: 5.0,
      minBoxEdge: 10.0,
    });

    expect(result.format).toBe('xyz');
    expect(result.metadata?.totalFrames).toBe(1);
    expect(result.warnings.some((w) => w.code === 'XYZ_GENERATED_BBOX')).toBe(true);

    const { structure } = result;
    expect(structure.atoms).toHaveLength(3);

    // X span = 0 -> max(0 + 10, 10) = 10
    // Y span = 1.5144 -> max(1.5144 + 10, 10) = 11.5144
    // Z span = 0.5865 -> max(0.5865 + 10, 10) = 10.5865
    expect(structure.lattice[0][0]).toBeCloseTo(10.0, 6);
    expect(structure.lattice[1][1]).toBeCloseTo(11.5144, 6);
    expect(structure.lattice[2][2]).toBeCloseTo(10.5865, 6);

    // Bounding box center must align to (Lx/2, Ly/2, Lz/2)
    const carts = structure.atoms.map((a) => fracToCart(a.frac, structure.lattice));
    const minY = Math.min(...carts.map((c) => c[1]));
    const maxY = Math.max(...carts.map((c) => c[1]));
    expect(0.5 * (minY + maxY)).toBeCloseTo(0.5 * structure.lattice[1][1], 8);

    // O-H bond lengths must match original Euclidean distance exactly
    const expectedOH = Math.hypot(0.7572, 0.1173 - -0.4692);
    const oh1 = norm3(sub3(carts[1]!, carts[0]!));
    const oh2 = norm3(sub3(carts[2]!, carts[0]!));
    expect(oh1).toBeCloseTo(expectedOH, 8);
    expect(oh2).toBeCloseTo(expectedOH, 8);
  });

  it('truncates multi-frame XYZ to the first frame with XYZ_MULTIFRAME_FIRST_ONLY warning', () => {
    const result = parseXyz(loadFixture('multiframe_h2o.xyz'));
    expect(result.structure.atoms).toHaveLength(3);
    expect(result.metadata?.totalFrames).toBe(3);
    expect(result.warnings.some((w) => w.code === 'XYZ_MULTIFRAME_FIRST_ONLY')).toBe(true);
    expect(result.structure.comment).toContain('Frame 1');
  });

  it('parses Extended XYZ Lattice="..." accurately and round-trips within 1e-6 Å', () => {
    const result = parseXyz(loadFixture('cspbbr3_extxyz.xyz'));
    expect(result.warnings).toHaveLength(0);
    expect(result.structure.atoms).toHaveLength(5);
    expect(result.structure.lattice[0]).toEqual([5.87, 0, 0]);
    expect(result.structure.lattice[1]).toEqual([0, 5.87, 0]);
    expect(result.structure.lattice[2]).toEqual([0, 0, 5.87]);

    const extXyz = writeXyz(result.structure, { extended: true, precision: 8 });
    expect(extXyz).toContain('Lattice="');
    expect(extXyz).toContain('Properties=species:S:1:pos:R:3');
    expect(extXyz).not.toContain('\r');

    const reloaded = parseXyz(extXyz);
    expect(reloaded.warnings).toHaveLength(0);
    for (let i = 0; i < result.structure.atoms.length; i++) {
      const d = micDistance(
        result.structure.atoms[i]!.frac,
        reloaded.structure.atoms[i]!.frac,
        result.structure.lattice,
      ).distance;
      expect(d).toBeLessThan(1e-6);
    }

    // Plain XYZ writer omits Lattice attribute
    const plainXyz = writeXyz(result.structure, { extended: false, comment: 'Plain export' });
    expect(plainXyz).not.toContain('Lattice=');
    expect(plainXyz.split('\n')[1]).toBe('Plain export');
  });

  it('emits XYZ_LEFT_HANDED_LATTICE when Extended XYZ lattice determinant is negative', () => {
    const leftHanded = [
      '1',
      'Lattice="-5.0 0 0 0 5.0 0 0 0 5.0" Properties=species:S:1:pos:R:3',
      'Fe 0.0 0.0 0.0',
    ].join('\n');
    const result = parseXyz(leftHanded);
    expect(result.warnings.some((w) => w.code === 'XYZ_LEFT_HANDED_LATTICE')).toBe(true);
  });

  it('throws IoParseError on malformed XYZ headers or missing atom lines', () => {
    expect(() => parseXyz('abc\ncomment\nH 0 0 0\n')).toThrow(IoParseError);
    expect(() => parseXyz('3\ncomment\nH 0 0 0\n')).toThrow(IoParseError);
    expect(() => parseXyz('1\nLattice="1 2 3"\nH 0 0 0\n')).toThrow(IoParseError);
  });
});
