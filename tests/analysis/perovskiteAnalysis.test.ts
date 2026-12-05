import { describe, expect, it } from 'vitest';
import { parsePoscar } from '../../src/core/poscarParser';
import type { Mat3, StructureState, Vec3 } from '../../src/core/types';
import { analyzeStructure, compareLatticeToReference } from '../../src/analysis';
import { deepFreeze, expectClose, loadFixture, makeState } from '../core/helpers';

function makeIdealPerovskite1x1x1(
  aEl: string,
  bEl: string,
  xEl: string,
  a: number,
  comment = `${aEl}${bEl}${xEl}3`,
): StructureState {
  const lattice: Mat3 = [
    [a, 0, 0],
    [0, a, 0],
    [0, 0, a],
  ];
  return makeState(
    lattice,
    [
      [aEl, [0.0, 0.0, 0.0]],
      [bEl, [0.5, 0.5, 0.5]],
      [xEl, [0.5, 0.5, 0.0]],
      [xEl, [0.5, 0.0, 0.5]],
      [xEl, [0.0, 0.5, 0.5]],
    ],
    { comment },
  );
}

interface Supercell2x2x2Options {
  readonly a?: number;
  readonly b?: number;
  readonly c?: number;
  readonly bDopant?: { readonly index: number; readonly element: string };
  readonly xDopant?: { readonly index: number; readonly element: string };
  readonly removeXIndex?: number;
  readonly xDisplacementsFrac?: Readonly<Record<number, Vec3>>;
  readonly comment?: string;
}

/**
 * Build a 2x2x2 perovskite supercell (8 A, 8 B, 24 X = 40 atoms before optional vacancy).
 * B sites are indexed 0..7 in (ix, iy, iz) order; X sites are indexed 0..23:
 *   0..7:   z-bridging X at ((ix+0.5)/2, (iy+0.5)/2, iz/2)
 *   8..15:  y-bridging X at ((ix+0.5)/2, iy/2, (iz+0.5)/2)
 *   16..23: x-bridging X at (ix/2, (iy+0.5)/2, (iz+0.5)/2)
 */
function makeCsPbBr3Supercell2x2x2(opts: Supercell2x2x2Options = {}): StructureState {
  const a = opts.a ?? 12.0;
  const b = opts.b ?? 12.0;
  const c = opts.c ?? 12.0;
  const lattice: Mat3 = [
    [a, 0, 0],
    [0, b, 0],
    [0, 0, c],
  ];

  const sites: Array<readonly [string, Vec3]> = [];

  for (let ix = 0; ix < 2; ix++) {
    for (let iy = 0; iy < 2; iy++) {
      for (let iz = 0; iz < 2; iz++) {
        sites.push(['Cs', [ix / 2, iy / 2, iz / 2]]);
      }
    }
  }

  let bIdx = 0;
  for (let ix = 0; ix < 2; ix++) {
    for (let iy = 0; iy < 2; iy++) {
      for (let iz = 0; iz < 2; iz++) {
        const el = opts.bDopant && opts.bDopant.index === bIdx ? opts.bDopant.element : 'Pb';
        sites.push([el, [(ix + 0.5) / 2, (iy + 0.5) / 2, (iz + 0.5) / 2]]);
        bIdx++;
      }
    }
  }

  const xCoords: Vec3[] = [];
  for (let ix = 0; ix < 2; ix++) {
    for (let iy = 0; iy < 2; iy++) {
      for (let iz = 0; iz < 2; iz++) {
        xCoords.push([(ix + 0.5) / 2, (iy + 0.5) / 2, iz / 2]);
      }
    }
  }
  for (let ix = 0; ix < 2; ix++) {
    for (let iy = 0; iy < 2; iy++) {
      for (let iz = 0; iz < 2; iz++) {
        xCoords.push([(ix + 0.5) / 2, iy / 2, (iz + 0.5) / 2]);
      }
    }
  }
  for (let ix = 0; ix < 2; ix++) {
    for (let iy = 0; iy < 2; iy++) {
      for (let iz = 0; iz < 2; iz++) {
        xCoords.push([ix / 2, (iy + 0.5) / 2, (iz + 0.5) / 2]);
      }
    }
  }

  for (let xIdx = 0; xIdx < xCoords.length; xIdx++) {
    if (opts.removeXIndex === xIdx) continue;
    const base = xCoords[xIdx]!;
    const disp = opts.xDisplacementsFrac?.[xIdx];
    const frac: Vec3 = disp
      ? [base[0] + disp[0], base[1] + disp[1], base[2] + disp[2]]
      : base;
    const el = opts.xDopant && opts.xDopant.index === xIdx ? opts.xDopant.element : 'Br';
    sites.push([el, frac]);
  }

  return makeState(lattice, sites, { comment: opts.comment ?? 'CsPbBr3 2x2x2' });
}

describe('analysis/structure golden benchmarks', () => {
  it('matches exact analytical benchmarks for 5-atom ideal cubic CsPbBr3 (a = 6.00 A)', () => {
    const state = deepFreeze(makeIdealPerovskite1x1x1('Cs', 'Pb', 'Br', 6.0));
    const report = analyzeStructure(state);

    // Lattice & smart Z
    expectClose(report.lattice.a, 6.0, 1e-12);
    expectClose(report.lattice.volume, 216.0, 1e-12);
    expect(report.lattice.formulaUnitsZ).toBe(1);
    expect(report.lattice.zSource).toBe('abx3-nb');
    expectClose(report.lattice.pseudocubicA, 6.0, 1e-12);

    // Perovskite tolerance & octahedral factors
    expect(report.perovskite.isPerovskite).toBe(true);
    expect(report.perovskite.isHalidePerovskite).toBe(true);
    const expectedT = (1.88 + 1.96) / (Math.SQRT2 * (1.19 + 1.96));
    const expectedMu = 1.19 / 1.96;
    expectClose(report.perovskite.toleranceFactor!, expectedT, 1e-6);
    expectClose(report.perovskite.octahedralFactor!, expectedMu, 1e-6);

    // Bond analysis (halide-fixed default, undirected homonuclear pairCount)
    expect(report.bonds.effectiveCutoffMode).toBe('halide-fixed');
    expect(report.bonds.hasCnAnomaly).toBe(false);

    const byKey = new Map(report.bonds.pairs.map((p) => [p.pairKey, p]));
    const pbBr = byKey.get('Pb-Br')!;
    expect(pbBr.category).toBe('bond');
    expect(pbBr.avgCN).toBe(6);
    expect(pbBr.pairCount).toBe(6);
    expectClose(pbBr.mean!, 3.0, 1e-12);
    expectClose(pbBr.stdDev!, 0, 1e-12);

    const csBr = byKey.get('Cs-Br')!;
    expect(csBr.category).toBe('bond');
    expect(csBr.avgCN).toBe(12);
    expect(csBr.pairCount).toBe(12);
    expectClose(csBr.mean!, 3 * Math.SQRT2, 1e-6);

    const csPb = byKey.get('Cs-Pb')!;
    expect(csPb.category).toBe('cation-distance');
    expect(csPb.avgCN).toBe(8);
    expect(csPb.pairCount).toBe(8);
    expectClose(csPb.mean!, 3 * Math.sqrt(3), 1e-6);

    const pbPb = byKey.get('Pb-Pb')!;
    expect(pbPb.category).toBe('cation-distance');
    expect(pbPb.avgCN).toBe(6);
    // Confirmed Q2: undirected unique pairs = N * CN / 2 = 1 * 6 / 2 = 3
    expect(pbPb.pairCount).toBe(3);
    expectClose(pbPb.mean!, 6.0, 1e-12);

    const csCs = byKey.get('Cs-Cs')!;
    expect(csCs.category).toBe('cation-distance');
    expect(csCs.avgCN).toBe(6);
    expect(csCs.pairCount).toBe(3);
    expectClose(csCs.mean!, 6.0, 1e-12);

    // Octahedral metrics & self-image bridges
    expect(report.octahedral.octahedra).toHaveLength(1);
    expect(report.octahedral.octahedra[0]!.valid).toBe(true);
    expect(report.octahedral.octahedra[0]!.centerAtomId).toBe('a2');
    expect(report.octahedral.octahedra[0]!.highlightAtomIds).toContain('a2');
    expectClose(report.octahedral.overall.meanD!, 0, 1e-12);
    expectClose(report.octahedral.overall.meanSigma2!, 0, 1e-12);

    expect(report.octahedral.bridges).toHaveLength(3);
    expectClose(report.octahedral.tiltOverall.meanTiltDeg!, 0, 1e-12);
    expect(report.octahedral.tiltByAxis.a.count).toBe(1);
    expect(report.octahedral.tiltByAxis.b.count).toBe(1);
    expect(report.octahedral.tiltByAxis.c.count).toBe(1);
  });

  it('analyzes 2x2x2 Sn-doped supercell (Z=8, Sn/Mn preset switching, reference strain, analytical D/sigma2/phi)', () => {
    const pureRef = makeCsPbBr3Supercell2x2x2({ a: 12.0, b: 12.0, c: 12.0, comment: 'Pure CsPbBr3' });

    // 1. Sn-doped tetragonal cell: a=b=11.90, c=12.12
    const snDoped = makeCsPbBr3Supercell2x2x2({
      a: 11.9,
      b: 11.9,
      c: 12.12,
      bDopant: { index: 0, element: 'Sn' },
      comment: 'Sn-doped Cs8Pb7SnBr24',
    });

    const snReport = analyzeStructure(snDoped, pureRef);

    // Smart Z must be 8 (N_B), NOT GCD(8, 7, 1, 24) = 1
    expect(snReport.lattice.formulaUnitsZ).toBe(8);
    expect(snReport.lattice.zSource).toBe('abx3-nb');
    expectClose(snReport.lattice.pseudocubicA, Math.cbrt((11.9 * 11.9 * 12.12) / 8), 1e-6);

    // Default Sn2+ in halide perovskite = 1.10 A (Confirmed Q1)
    const expectedRBeff110 = (7 * 1.19 + 1 * 1.10) / 8;
    expectClose(snReport.perovskite.rBEff!, expectedRBeff110, 1e-6);
    const snRadiusEntry = snReport.perovskite.resolvedRadii.find((r) => r.element === 'Sn')!;
    expect(snRadiusEntry.presetId).toBe('Sn2+');
    expect(snRadiusEntry.source).toBe('auto-anion');

    // Switch Sn2+ preset to Travis 2016 (1.15 A)
    const snTravis = analyzeStructure(snDoped, pureRef, {
      shannonPresetOverrides: { Sn: 'Sn2+_travis' },
    });
    expectClose(snTravis.perovskite.rBEff!, (7 * 1.19 + 1 * 1.15) / 8, 1e-6);
    expect(snTravis.perovskite.toleranceFactor!).toBeLessThan(snReport.perovskite.toleranceFactor!);

    // Reference comparison accuracy (< 1e-6)
    const refCmp = snReport.referenceComparison!;
    const vRef = 12.0 ** 3;
    const vCur = 11.9 * 11.9 * 12.12;
    expectClose(refCmp.deltaVolume, vCur - vRef, 1e-6);
    expectClose(refCmp.relativeVolumeChangePct, ((vCur - vRef) / vRef) * 100, 1e-6);
    expectClose(refCmp.deltaA, -0.1, 1e-6);
    expectClose(refCmp.deltaB, -0.1, 1e-6);
    expectClose(refCmp.deltaC, 0.12, 1e-6);
    expectClose(refCmp.deltaPseudocubicA, Math.cbrt(vCur / 8) - 6.0, 1e-6);

    // Host vs dopant bond grouping
    const pbBr = snReport.bonds.pairs.find((p) => p.pairKey === 'Pb-Br')!;
    const snBr = snReport.bonds.pairs.find((p) => p.pairKey === 'Sn-Br')!;
    const bxAvg = snReport.bonds.siteAverages.find((p) => p.sitePairType === 'B-X')!;
    expect(pbBr.roleGroup).toBe('host');
    expect(snBr.roleGroup).toBe('dopant');
    expect(bxAvg.roleGroup).toBe('site-average');
    expect(bxAvg.avgCN).toBe(6);

    // Direct tetragonal D analytical verification:
    // Each B has 4 equatorial bonds at 11.9/4 = 2.975 A and 2 axial bonds at 12.12/4 = 3.030 A.
    const lEq = 11.9 / 4;
    const lAx = 12.12 / 4;
    const lAvg = (4 * lEq + 2 * lAx) / 6;
    const expectedD = (4 * Math.abs(lEq - lAvg) + 2 * Math.abs(lAx - lAvg)) / (6 * lAvg);
    expectClose(snReport.octahedral.overall.meanD!, expectedD, 1e-6);
    expect(snReport.octahedral.hostSummary!.count).toBe(7);
    expect(snReport.octahedral.dopantSummary!.count).toBe(1);

    // 2. Analytical tilt phi and cis angle variance sigma^2 from known hand-placed Br displacement
    // Displace xIdx=0 (z-bridging Br at (0.25, 0.25, 0.0) between Sn(0.25,0.25,0.25) and Pb(0.25,0.25,-0.25))
    // by +0.30 A along x (+0.30 / 12.0 = +0.025 in frac_x) on an ideal 12 A cube.
    const deltaX = 0.30;
    const halfSpan = 3.0;
    const tiltedSupercell = makeCsPbBr3Supercell2x2x2({
      a: 12.0,
      b: 12.0,
      c: 12.0,
      bDopant: { index: 0, element: 'Sn' },
      xDisplacementsFrac: { 0: [deltaX / 12.0, 0, 0] },
    });
    const tiltedReport = analyzeStructure(tiltedSupercell);

    // Expected bridge tilt: phi = atan(deltaX / halfSpan) in degrees
    const expectedPhiDeg = (Math.atan2(deltaX, halfSpan) * 180) / Math.PI;
    const x0AtomId = tiltedSupercell.atoms[16]!.id; // 8 Cs + 8 B = index 16 is xIdx=0
    const tiltedBridge = tiltedReport.octahedral.bridges.find((b) => b.xAtomId === x0AtomId)!;
    expect(tiltedBridge.axis).toBe('c');
    expect(tiltedBridge.involvesDopant).toBe(true);
    expectClose(tiltedBridge.tiltAngleDeg, expectedPhiDeg, 1e-6);
    expectClose(tiltedBridge.bridgeAngleDeg, 180 - 2 * expectedPhiDeg, 1e-6);

    // Dopant-adjacent vs remote-host bridge comparison: 6 bridges touch Sn, 18 are remote host
    expect(tiltedReport.octahedral.tiltDopantAdjacent!.count).toBe(6);
    expect(tiltedReport.octahedral.tiltRemoteHost!.count).toBe(18);
    expectClose(tiltedReport.octahedral.tiltRemoteHost!.meanTiltDeg!, 0, 1e-12);

    // Analytical sigma^2 around Sn (index 8, center at (0.25, 0.25, 0.25)):
    // Only the -z ligand is displaced by +deltaX along +x, tilting its vector by alpha = atan(0.3/3) toward +x.
    // Among 12 cis angles:
    //   - angle with +x ligand = 90 - alpha
    //   - angle with -x ligand = 90 + alpha
    //   - angle with +y and -y ligands = 90 (exact orthogonality in xz vs y)
    //   - remaining 8 cis angles = 90
    // Therefore sigma^2 = (2 * alpha^2) / 11!
    const expectedSigma2 = (2 * expectedPhiDeg * expectedPhiDeg) / 11;
    const snOct = tiltedReport.octahedral.octahedra.find((o) => o.centerElement === 'Sn')!;
    expect(snOct.valid).toBe(true);
    expectClose(snOct.bondAngleVarianceSigma2!, expectedSigma2, 1e-6);

    // Verify compareLatticeToReference helper directly as well
    const directCmp = compareLatticeToReference(snReport.lattice, analyzeStructure(pureRef).lattice, 'Pure');
    expectClose(directCmp.relativeVolumeChangePct, refCmp.relativeVolumeChangePct, 1e-12);
  });

  it('supports Mn2+ HS/LS preset switching and X-site Cl doping without false CN anomalies', () => {
    const mnDoped = makeCsPbBr3Supercell2x2x2({
      bDopant: { index: 0, element: 'Mn' },
    });
    const mnHs = analyzeStructure(mnDoped);
    const mnLs = analyzeStructure(mnDoped, null, {
      shannonPresetOverrides: { Mn: 'Mn2+_LS' },
    });

    expectClose(mnHs.perovskite.rBEff!, (7 * 1.19 + 1 * 0.83) / 8, 1e-6);
    expectClose(mnLs.perovskite.rBEff!, (7 * 1.19 + 1 * 0.67) / 8, 1e-6);

    const clDoped = makeCsPbBr3Supercell2x2x2({
      a: 11.92,
      b: 11.92,
      c: 11.86,
      xDopant: { index: 0, element: 'Cl' },
    });
    const clReport = analyzeStructure(clDoped);
    expect(clReport.lattice.formulaUnitsZ).toBe(8);
    expect(clReport.bonds.hasCnAnomaly).toBe(false);
    expectClose(clReport.perovskite.rXEff!, (23 * 1.96 + 1 * 1.81) / 24, 1e-6);
    expect(clReport.octahedral.tiltDopantAdjacent!.count).toBe(1);
    expect(clReport.octahedral.tiltRemoteHost!.count).toBe(23);
  });

  it('auto-selects adaptive cutoffs for SrTiO3 and Sn4+ (0.69 A) for BaSnO3', () => {
    const sto = makeIdealPerovskite1x1x1('Sr', 'Ti', 'O', 3.91, 'SrTiO3');
    const stoReport = analyzeStructure(sto);

    expect(stoReport.perovskite.isPerovskite).toBe(true);
    expect(stoReport.perovskite.isHalidePerovskite).toBe(false);
    expect(stoReport.bonds.effectiveCutoffMode).toBe('adaptive');
    expect(stoReport.bonds.hasCnAnomaly).toBe(false);

    const tiO = stoReport.bonds.pairs.find((p) => p.pairKey === 'Ti-O')!;
    const srO = stoReport.bonds.pairs.find((p) => p.pairKey === 'Sr-O')!;
    expect(tiO.avgCN).toBe(6);
    expectClose(tiO.mean!, 1.955, 1e-6);
    expect(srO.avgCN).toBe(12);
    expectClose(srO.mean!, (3.91 * Math.SQRT2) / 2, 1e-6);

    // Confirmed Q1: oxide perovskite BaSnO3 auto-selects Sn4+ = 0.69 A
    const bso = makeIdealPerovskite1x1x1('Ba', 'Sn', 'O', 4.12, 'BaSnO3');
    const bsoReport = analyzeStructure(bso);
    const snEntry = bsoReport.perovskite.resolvedRadii.find((r) => r.element === 'Sn')!;
    expect(snEntry.presetId).toBe('Sn4+');
    expect(snEntry.radius).toBe(0.69);
    expect(snEntry.source).toBe('auto-anion');
    expectClose(
      bsoReport.perovskite.toleranceFactor!,
      (1.61 + 1.40) / (Math.SQRT2 * (0.69 + 1.40)),
      1e-6,
    );
  });

  it('handles triclinic_perovskite.vasp, hexagonal_hcp.vasp, and 5-coordinated Br vacancy cleanly', () => {
    // 1. Triclinic distorted CaTiO3 fixture
    const triclinic = parsePoscar(loadFixture('triclinic_perovskite.vasp'));
    const triReport = analyzeStructure(triclinic);
    expect(triReport.perovskite.isPerovskite).toBe(true);
    expect(triReport.bonds.effectiveCutoffMode).toBe('adaptive');
    expect(triReport.octahedral.octahedra).toHaveLength(1);
    expect(triReport.octahedral.bridges.length).toBeGreaterThan(0);

    // 2. Hexagonal HCP Mg fixture (general crystal -> covalent fallback, GCD Z)
    const hcp = parsePoscar(loadFixture('hexagonal_hcp.vasp'));
    const hcpReport = analyzeStructure(hcp);
    expect(hcpReport.perovskite.isPerovskite).toBe(false);
    expect(hcpReport.bonds.effectiveCutoffMode).toBe('covalent');
    expect(hcpReport.lattice.formulaUnitsZ).toBe(2);
    expect(hcpReport.lattice.zSource).toBe('gcd');
    const mgMg = hcpReport.bonds.pairs.find((p) => p.pairKey === 'Mg-Mg')!;
    expect(mgMg.avgCN).toBe(12);
    // Undirected unique pairs = 2 * 12 / 2 = 12
    expect(mgMg.pairCount).toBe(12);

    // 3. 5-coordinated Br vacancy in 2x2x2 CsPbBr3 (remove 1 Br -> 2 adjacent Pb have CN=5)
    const vacancyCell = makeCsPbBr3Supercell2x2x2({
      removeXIndex: 0,
      comment: 'Cs8Pb8Br23 Br vacancy',
    });
    const vacReport = analyzeStructure(vacancyCell);
    expect(vacReport.octahedral.octahedra).toHaveLength(8);
    const invalidOcts = vacReport.octahedral.octahedra.filter((o) => !o.valid);
    const validOcts = vacReport.octahedral.octahedra.filter((o) => o.valid);
    expect(invalidOcts).toHaveLength(2);
    expect(validOcts).toHaveLength(6);
    for (const inv of invalidOcts) {
      expect(inv.cn).toBe(5);
      expect(inv.distortionIndexD).toBeNull();
      expect(inv.bondAngleVarianceSigma2).toBeNull();
    }
    expect(vacReport.octahedral.overall.validCount).toBe(6);
    expect(vacReport.octahedral.overall.count).toBe(8);
  });

  it('supports manual Z override, manual site assignments, and custom Shannon radius overrides', () => {
    const state = makeIdealPerovskite1x1x1('Cs', 'Pb', 'Br', 6.0);
    const overridden = analyzeStructure(state, null, {
      formulaUnitsZ: 2,
      shannonRadiusOverrides: { Pb: 1.25 },
      pairCutoffOverrides: { 'Pb-Br': 3.5 },
    });

    expect(overridden.lattice.formulaUnitsZ).toBe(2);
    expect(overridden.lattice.zSource).toBe('manual');
    expectClose(overridden.lattice.pseudocubicA, Math.cbrt(216 / 2), 1e-6);
    expectClose(overridden.perovskite.rBEff!, 1.25, 1e-6);
    expect(overridden.bonds.pairCutoffs['Pb-Br']).toBe(3.5);
  });
});
