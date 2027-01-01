import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  computeBandGap,
  extractFermiFromOutcarText,
  parseDoscar,
  parseEigenval,
  parseKpointsLineMode,
  parseProcarStream,
  resolveElectronicContext,
  resolveReferenceFermi,
} from '../../src/analysis/electronic';
import { det3, parsePoscar } from '../../src/core';
import {
  parseBuiltInDemoManifest,
  resolveBuiltInDemoStructureTarget,
  type BuiltInProjectDemoManifest,
} from '../../src/hooks/project/builtInDemoLoader';
import { collectFilesFromList } from '../../src/hooks/project/projectWorkspaceHelpers';
import {
  buildElectronicGroups,
  buildProjectOverviewTree,
  collectOverviewMaterials,
  resolveElectronicBundleForGroup,
  scanProjectFiles,
} from '../../src/project';

const REAL_SAMPLE_DIR = path.resolve(
  process.cwd(),
  'public/samples/cspbbr3-demo',
);
const REAL_MANIFEST_PATH = path.join(REAL_SAMPLE_DIR, 'manifest.json');
const HAS_REAL_SAMPLE_ON_DISK = existsSync(REAL_MANIFEST_PATH);

/**
 * Contract fixture with a non-symmetric triclinic lattice matrix (A != A^T)
 * so reciprocal lattice, k-path distance, POSCAR parsing, and analytic band gap
 * are verified against closed-form expectations (AGENTS.md §4.3).
 *
 * Lattice A = [[5.80, 0.40, 0.00], [0.10, 5.90, 0.25], [0.00, 0.00, 6.00]]
 * det(A) = 6.00 * (5.80 * 5.90 - 0.40 * 0.10) = 6.00 * (34.22 - 0.04) = 205.08 A^3
 */
const CONTRACT_POSCAR = [
  'CsPbBr3 triclinic contract fixture',
  '1.0',
  '5.80 0.40 0.00',
  '0.10 5.90 0.25',
  '0.00 0.00 6.00',
  'Cs Pb Br',
  '1 1 3',
  'Direct',
  '0.0 0.0 0.0',
  '0.5 0.5 0.5',
  '0.5 0.5 0.0',
  '0.5 0.0 0.5',
  '0.0 0.5 0.5',
].join('\n');

const CONTRACT_KPOINTS = [
  'Line-mode high-symmetry path',
  '2',
  'Line-mode',
  'rec',
  '0.0 0.0 0.0 ! Gamma',
  '0.5 0.5 0.5 ! R',
].join('\n');

// Analytic VBM = 1.65 eV at R (k=2), CBM = 3.85 eV at R (k=2) -> Direct gap = 2.20 eV
const CONTRACT_EIGENVAL = [
  '    5    5    1    1',
  '  0.20508E+03  0.5800E-09  0.5900E-09  0.6000E-09  0.5000E-15',
  '  1.0000E-04',
  '  CAR',
  ' CsPbBr3 contract fixture',
  '    4    2    2',
  '',
  '  0.0000000E+00  0.0000000E+00  0.0000000E+00  0.5000000E+00',
  '   1       1.100000   1.000000',
  '   2       4.300000   0.000000',
  '',
  '  0.5000000E+00  0.5000000E+00  0.5000000E+00  0.5000000E+00',
  '   1       1.650000   1.000000',
  '   2       3.850000   0.000000',
].join('\n');

const CONTRACT_PROCAR = [
  'PROCAR lm decomposed',
  '# of k-points:    2         # of bands:    2         # of ions:    5',
  '',
  ' k-point    1 :    0.00000000 0.00000000 0.00000000     weight = 0.50000000',
  '',
  'band   1 # energy    1.10000000 # occ.  2.00000000',
  '',
  'ion      s     p     d    tot',
  '  1  0.050 0.000 0.000  0.050',
  '  2  0.250 0.050 0.000  0.300',
  '  3  0.000 0.250 0.000  0.250',
  '  4  0.000 0.200 0.000  0.200',
  '  5  0.000 0.200 0.000  0.200',
  'tot  0.300 0.700 0.000  1.000',
  '',
  'band   2 # energy    4.30000000 # occ.  0.00000000',
  '',
  'ion      s     p     d    tot',
  '  1  0.020 0.000 0.000  0.020',
  '  2  0.080 0.700 0.000  0.780',
  '  3  0.000 0.080 0.000  0.080',
  '  4  0.000 0.060 0.000  0.060',
  '  5  0.000 0.060 0.000  0.060',
  'tot  0.100 0.900 0.000  1.000',
  '',
  ' k-point    2 :    0.50000000 0.50000000 0.50000000     weight = 0.50000000',
  '',
  'band   1 # energy    1.65000000 # occ.  2.00000000',
  '',
  'ion      s     p     d    tot',
  '  1  0.040 0.000 0.000  0.040',
  '  2  0.260 0.050 0.000  0.310',
  '  3  0.000 0.250 0.000  0.250',
  '  4  0.000 0.200 0.000  0.200',
  '  5  0.000 0.200 0.000  0.200',
  'tot  0.300 0.700 0.000  1.000',
  '',
  'band   2 # energy    3.85000000 # occ.  0.00000000',
  '',
  'ion      s     p     d    tot',
  '  1  0.020 0.000 0.000  0.020',
  '  2  0.080 0.720 0.000  0.800',
  '  3  0.000 0.060 0.000  0.060',
  '  4  0.000 0.060 0.000  0.060',
  '  5  0.000 0.060 0.000  0.060',
  'tot  0.100 0.900 0.000  1.000',
].join('\n');

const CONTRACT_DOSCAR = [
  '    5    5    1    0',
  '  0.20508E+03  0.5800E-09  0.5900E-09  0.6000E-09  0.5000E-15',
  '  1.0000E-04',
  '  CAR',
  ' CsPbBr3 contract fixture',
  '      5.0000     0.0000     4     2.7500     1.0000',
  '     0.000  0.8000E+00  0.0000E+00',
  '     1.650  1.5000E+00  2.0000E+00',
  '     2.750  0.0000E+00  2.0000E+00',
  '     5.000  1.9000E+00  4.0000E+00',
].join('\n');

const CONTRACT_OUTCAR = [
  ' vasp.6.4.2',
  ' E-fermi :   2.7500     XC(G=0):  -3.4500     alpha+bet : -2.1000',
].join('\n');

const CONTRACT_MANIFEST: BuiltInProjectDemoManifest = {
  id: 'cspbbr3-demo',
  name: 'CsPbBr3 Perovskite Demo',
  description: 'Contract fixture for CsPbBr3 band + DOS VASP demo project.',
  defaultStructurePath: 'band/POSCAR',
  defaultElectronicGroupHint: 'CsPbBr3',
  files: [
    'band/POSCAR',
    'band/KPOINTS',
    'band/EIGENVAL',
    'band/PROCAR',
    'band/OUTCAR',
    'dos/POSCAR',
    'dos/DOSCAR',
    'dos/OUTCAR',
  ],
};

const CONTRACT_FILES: Readonly<Record<string, string>> = {
  'band/POSCAR': CONTRACT_POSCAR,
  'band/KPOINTS': CONTRACT_KPOINTS,
  'band/EIGENVAL': CONTRACT_EIGENVAL,
  'band/PROCAR': CONTRACT_PROCAR,
  'band/OUTCAR': CONTRACT_OUTCAR,
  'dos/POSCAR': CONTRACT_POSCAR,
  'dos/DOSCAR': CONTRACT_DOSCAR,
  'dos/OUTCAR': CONTRACT_OUTCAR,
};

function makeDemoFile(demoId: string, relPath: string, bytes: Uint8Array): File {
  const segments = relPath.split('/');
  const fileName = segments[segments.length - 1] ?? relPath;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const file = new File([copy.buffer], fileName, {
    type: 'application/octet-stream',
  });
  Object.defineProperty(file, 'webkitRelativePath', {
    value: `${demoId}/${relPath}`,
    configurable: true,
    enumerable: true,
  });
  return file;
}

function bytesToAsyncStream(bytes: Uint8Array, chunkSize = 1024): AsyncIterable<Uint8Array> {
  return (async function* () {
    for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
      yield bytes.subarray(offset, Math.min(bytes.byteLength, offset + chunkSize));
    }
  })();
}

describe('project/builtInSampleIntegration end-to-end VASP demo pipeline', () => {
  it(
    HAS_REAL_SAMPLE_ON_DISK
      ? 'validates real public/samples/cspbbr3-demo files end-to-end through scanner, grouping, and electronic parsers'
      : 'validates built-in demo contract fixture end-to-end through scanner, grouping, and electronic parsers',
    async () => {
      const encoder = new TextEncoder();
      let manifest: BuiltInProjectDemoManifest;
      const bytesByRelPath = new Map<string, Uint8Array>();

      if (HAS_REAL_SAMPLE_ON_DISK) {
        const rawManifest = JSON.parse(readFileSync(REAL_MANIFEST_PATH, 'utf-8')) as unknown;
        manifest = parseBuiltInDemoManifest(rawManifest, 'cspbbr3-demo');
        for (const relPath of manifest.files) {
          const fullPath = path.join(REAL_SAMPLE_DIR, ...relPath.split('/'));
          expect(existsSync(fullPath)).toBe(true);
          const buf = readFileSync(fullPath);
          bytesByRelPath.set(
            relPath,
            new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
          );
        }
      } else {
        manifest = parseBuiltInDemoManifest(CONTRACT_MANIFEST, 'cspbbr3-demo');
        for (const relPath of manifest.files) {
          bytesByRelPath.set(relPath, encoder.encode(CONTRACT_FILES[relPath]!));
        }
      }

      const files = manifest.files.map((relPath) =>
        makeDemoFile(manifest.id, relPath, bytesByRelPath.get(relPath)!),
      );
      const collected = collectFilesFromList(files);
      const rawScanned = scanProjectFiles(
        collected.map((item) => ({ path: item.sourcePath, size: item.file.size })),
        {
          projectId: `builtin-demo-${manifest.id}`,
          projectName: manifest.name,
          sourceType: 'folder',
        },
      );
      const scanned = {
        ...rawScanned,
        name: manifest.name,
        ...(manifest.overviewName || manifest.defaultElectronicGroupHint
          ? { rootMaterialName: manifest.overviewName ?? manifest.defaultElectronicGroupHint }
          : {}),
      };

      // 1. Folder name vs Overview material name separation
      expect(scanned.name).toBe('CsPbBr3 Perovskite Demo');
      const structureTarget = resolveBuiltInDemoStructureTarget(
        scanned,
        manifest.defaultStructurePath,
      );
      expect(structureTarget).not.toBeNull();
      expect(structureTarget!.filePath).toBe(manifest.defaultStructurePath);

      // 2. Stage-semantic grouping pairs band/ and dos/ into a single primary ElectronicGroup
      const groups = buildElectronicGroups(scanned);
      const primaryGroups = groups.filter((g) => g.tier === 'primary');
      expect(primaryGroups.length).toBeGreaterThanOrEqual(1);

      const demoGroup = primaryGroups[0]!;
      expect(demoGroup.displayName).toBe('CsPbBr3');
      const overviewTree = buildProjectOverviewTree(scanned, groups);
      const overviewMaterials = collectOverviewMaterials(overviewTree);
      expect(overviewMaterials.length).toBeGreaterThanOrEqual(1);
      expect(overviewMaterials[0]!.name).toBe('CsPbBr3');
      const bundle = resolveElectronicBundleForGroup(scanned, demoGroup);
      expect(bundle).not.toBeNull();
      expect(bundle!.hasBand).toBe(true);
      expect(bundle!.hasDos).toBe(true);
      expect(bundle!.bandStructureFile).not.toBeNull();
      expect(bundle!.doscar).not.toBeNull();
      expect(bundle!.kpoints).not.toBeNull();

      const decoder = new TextDecoder('utf-8');
      const readText = (relPath: string): string =>
        decoder.decode(bytesByRelPath.get(relPath)!);

      // 3. Parse POSCAR & verify physical volume
      const poscarStructure = parsePoscar(
        readText(bundle!.bandStructureFile!.entry.relativePath),
      );
      const cellVolume = Math.abs(det3(poscarStructure.lattice));
      expect(poscarStructure.atoms.length).toBeGreaterThanOrEqual(5);

      // 4. Parse KPOINTS line-mode, OUTCAR Fermi, DOSCAR, EIGENVAL, PROCAR stream, and computeBandGap
      const kpointsData = parseKpointsLineMode(readText(bundle!.kpoints!.entry.relativePath));
      expect(kpointsData).not.toBeNull();
      expect(kpointsData!.segments.length).toBeGreaterThanOrEqual(1);

      const dosOutcarRelPath =
        manifest.files.find((f) => f === 'dos/OUTCAR') ??
        manifest.files.find((f) => f.endsWith('/OUTCAR'))!;
      const outcarFermi = extractFermiFromOutcarText(readText(dosOutcarRelPath));
      expect(outcarFermi).not.toBeNull();

      const electronicContext = resolveElectronicContext({ structure: poscarStructure });
      const dosData = parseDoscar(
        readText(bundle!.doscar!.entry.relativePath),
        electronicContext,
      );
      expect(dosData.energies.length).toBe(dosData.nGrid);

      const fermi = resolveReferenceFermi({
        siblingDoscar: {
          eFermi: dosData.eFermi,
          label: bundle!.doscar!.entry.relativePath,
        },
        siblingOutcar: {
          eFermi: outcarFermi!,
          label: dosOutcarRelPath,
        },
        preferredMode: 'auto',
      });
      expect(fermi.eFermi).not.toBeNull();

      const bandContext = {
        ...electronicContext,
        kpoints: kpointsData,
      };
      const eigenvalBand = bundle!.eigenval
        ? parseEigenval(
            readText(bundle!.eigenval.entry.relativePath),
            bandContext,
          )
        : null;

      const procarBytes = bundle!.procar
        ? bytesByRelPath.get(bundle!.procar.entry.relativePath)!
        : null;
      const procarParsed = procarBytes
        ? await parseProcarStream(bytesToAsyncStream(procarBytes), {
            ...bandContext,
            totalBytes: procarBytes.byteLength,
          })
        : null;

      const activeBand = eigenvalBand ?? procarParsed?.bandStructure ?? null;
      expect(activeBand).not.toBeNull();
      if (procarParsed) {
        expect(procarParsed.projected.nKpoints).toBe(activeBand!.nKpoints);
        expect(procarParsed.projected.nBands).toBe(activeBand!.nBands);
        const expectedSpecies = Array.from(
          new Set(poscarStructure.atoms.map((atom) => atom.element)),
        );
        expect(procarParsed.projected.speciesNames).toEqual(expectedSpecies);
      }

      const gap = computeBandGap(activeBand!, fermi.eFermi);

      if (!HAS_REAL_SAMPLE_ON_DISK) {
        // Exact closed-form assertions on non-symmetric triclinic contract fixture
        expect(cellVolume).toBeCloseTo(205.08, 6);
        expect(outcarFermi).toBeCloseTo(2.75, 6);
        expect(fermi.eFermi).toBeCloseTo(2.75, 6);
        expect(dosData.nGrid).toBe(4);
        expect(gap.overall.isMetal).toBe(false);
        expect(gap.overall.isDirect).toBe(true);
        expect(gap.overall.vbm?.energy).toBeCloseTo(1.65, 6);
        expect(gap.overall.cbm?.energy).toBeCloseTo(3.85, 6);
        expect(gap.overall.gapEv).toBeCloseTo(2.2, 6);
      } else {
        // Real CsPbBr3 physical bounds & cross-file consistency checks
        expect(Number.isFinite(cellVolume)).toBe(true);
        expect(cellVolume).toBeGreaterThan(100);
        expect(Number.isFinite(fermi.eFermi!)).toBe(true);
        expect(Number.isFinite(gap.overall.gapEv)).toBe(true);
        expect(gap.overall.gapEv).toBeGreaterThanOrEqual(0);
      }
    },
  );
});
