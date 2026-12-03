import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { detectImportFormat } from '../../src/io';

const loadFixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf-8');

const SAMPLE_POSCAR = [
  'CsPbBr3 cubic',
  '1.0',
  '  5.87 0.00 0.00',
  '  0.00 5.87 0.00',
  '  0.00 0.00 5.87',
  'Cs Pb Br',
  '1 1 3',
  'Direct',
  '  0.0 0.0 0.0',
  '  0.5 0.5 0.5',
  '  0.5 0.5 0.0',
  '  0.5 0.0 0.5',
  '  0.0 0.5 0.5',
].join('\n');

const SAMPLE_PROJECT_JSON = JSON.stringify({
  schemaVersion: 1,
  appName: 'CellStudio',
  savedAt: '2026-12-03T00:00:00.000Z',
  sourceLabel: 'CsPbBr3',
  structure: {},
});

describe('detectImportFormat', () => {
  it('detects formats accurately when filenames are provided', () => {
    expect(detectImportFormat(loadFixture('cspbbr3_pm3m.cif'), 'CsPbBr3.cif')).toBe('cif');
    expect(detectImportFormat(loadFixture('h2o_molecule.xyz'), 'water.xyz')).toBe('xyz');
    expect(detectImportFormat(loadFixture('cspbbr3_extxyz.xyz'), 'perovskite.extxyz')).toBe('xyz');
    expect(detectImportFormat(SAMPLE_PROJECT_JSON, 'workspace.cellstudio.json')).toBe('project');
    expect(detectImportFormat(SAMPLE_PROJECT_JSON, 'backup.json')).toBe('project');
    expect(detectImportFormat(SAMPLE_POSCAR, 'POSCAR')).toBe('poscar');
    expect(detectImportFormat(SAMPLE_POSCAR, 'CONTCAR')).toBe('poscar');
  });

  it('detects formats accurately via content sniffing without filenames', () => {
    expect(detectImportFormat(loadFixture('cspbbr3_pm3m.cif'))).toBe('cif');
    expect(detectImportFormat(loadFixture('hexagonal_multiline.cif'))).toBe('cif');
    expect(detectImportFormat(loadFixture('h2o_molecule.xyz'))).toBe('xyz');
    expect(detectImportFormat(loadFixture('cspbbr3_extxyz.xyz'))).toBe('xyz');
    expect(detectImportFormat(`\uFEFF${SAMPLE_PROJECT_JSON}`)).toBe('project');
    expect(detectImportFormat(SAMPLE_POSCAR)).toBe('poscar');
  });

  it('does not misclassify a POSCAR whose line 1 comment is an integer as XYZ', () => {
    const poscarWithIntegerComment = [
      '5',
      '1.0',
      '  5.87 0.00 0.00',
      '  0.00 5.87 0.00',
      '  0.00 0.00 5.87',
      'Cs Pb Br',
      '1 1 3',
      'Direct',
      '  0.0 0.0 0.0',
      '  0.5 0.5 0.5',
      '  0.5 0.5 0.0',
      '  0.5 0.0 0.5',
      '  0.0 0.5 0.5',
    ].join('\n');
    expect(detectImportFormat(poscarWithIntegerComment)).toBe('poscar');
  });

  it('detects headerless CIF snippets containing _cell_length_a and _atom_site_', () => {
    const headerlessCif = [
      '_cell_length_a 5.0',
      '_cell_length_b 5.0',
      '_cell_length_c 5.0',
      'loop_',
      '_atom_site_label',
      '_atom_site_fract_x',
      '_atom_site_fract_y',
      '_atom_site_fract_z',
      'Fe1 0 0 0',
    ].join('\n');
    expect(detectImportFormat(headerlessCif)).toBe('cif');
  });
});
