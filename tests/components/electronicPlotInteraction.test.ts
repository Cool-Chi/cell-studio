import { describe, expect, it } from 'vitest';
import {
  DOS_MAX_SLIDER_MAX,
  DOS_MAX_SLIDER_MIN,
  DOS_MAX_SLIDER_STEP,
  resolveEnergyWindowActionMode,
} from '../../src/components/electronic/ElectronicControlPanel';
import {
  resolveLoupePointerConfig,
  shouldDismissTouchCrosshair,
} from '../../src/components/electronic/ElectronicPlotCanvas';
import {
  buildElectronicExportFilename,
  buildElectronicPlotInputsAndOptions,
} from '../../src/components/electronic/useElectronicPlotLayout';
import {
  collectProjectCalcNodes,
  inferPresetIdFromSymmetry,
} from '../../src/components/UnfoldingKpointsModal';
import {
  resolveUnfoldingSectionDefaultExpanded,
  resolveWavecarSourceStatus,
} from '../../src/components/electronic/sections/ElectronicUnfoldingSection';
import {
  computeElectronicDataBounds,
  computeElectronicPlotLayout,
  type UnfoldedBandData,
} from '../../src/analysis/electronic';
import {
  classifyUnfoldingErrorMessage,
  type ElectronicPlotSettings,
} from '../../src/hooks';
import type { ProjectIndex } from '../../src/project';
import type { SymmetryAnalysisResult } from '../../src/symmetry';

describe('ElectronicPlotCanvas pen vs touch interaction helpers', () => {
  describe('resolveLoupePointerConfig', () => {
    it('centers mouse Shift-loupe with desktop 176px diameter and zero Y offset', () => {
      expect(resolveLoupePointerConfig('mouse')).toEqual({
        diameter: 176,
        offsetY: 0,
        avoidFingerOcclusion: false,
      });
    });

    it('positions stylus pen loupe slightly above pen tip (-36px) without finger-occlusion jump', () => {
      expect(resolveLoupePointerConfig('pen')).toEqual({
        diameter: 156,
        offsetY: -36,
        avoidFingerOcclusion: false,
      });
    });

    it('offsets touch finger loupe to -104px with finger-occlusion avoidance enabled', () => {
      expect(resolveLoupePointerConfig('touch')).toEqual({
        diameter: 156,
        offsetY: -104,
        avoidFingerOcclusion: true,
      });
    });
  });

  describe('shouldDismissTouchCrosshair', () => {
    it('dismisses crosshair on short tap (< 8px) outside active plot frame without loupe', () => {
      expect(shouldDismissTouchCrosshair(0, false, false)).toBe(true);
      expect(shouldDismissTouchCrosshair(7.9, false, false)).toBe(true);
    });

    it('keeps crosshair when tapping inside the active plot frame', () => {
      expect(shouldDismissTouchCrosshair(0, true, false)).toBe(false);
      expect(shouldDismissTouchCrosshair(4, true, false)).toBe(false);
    });

    it('does not dismiss crosshair when pointer travel reaches or exceeds 8px', () => {
      expect(shouldDismissTouchCrosshair(8, false, false)).toBe(false);
      expect(shouldDismissTouchCrosshair(24, false, false)).toBe(false);
    });

    it('does not dismiss crosshair when long-press magnifier loupe was triggered', () => {
      expect(shouldDismissTouchCrosshair(0, false, true)).toBe(false);
      expect(shouldDismissTouchCrosshair(2, false, true)).toBe(false);
    });
  });
});

describe('ElectronicControlPanel M10.8.2 DOS axis & energy window single-toggle helpers', () => {
  it('locks DOS max slider track to fixed 10..200 with integer step 1', () => {
    expect(DOS_MAX_SLIDER_MIN).toBe(10);
    expect(DOS_MAX_SLIDER_MAX).toBe(200);
    expect(DOS_MAX_SLIDER_STEP).toBe(1);
  });

  it('toggles single energy window action button cleanly between Full range and Auto', () => {
    // Default Auto on fine track with wider dataset -> offers Full range expansion
    expect(resolveEnergyWindowActionMode(true, 'fine', true)).toBe('to-full');

    // Dataset already fits inside ±8 eV and still on default Auto -> idle Auto
    expect(resolveEnergyWindowActionMode(true, 'fine', false)).toBe('auto-idle');

    // Expanded to full track (even before dragging thumbs) -> offers Auto reset back to fine track
    expect(resolveEnergyWindowActionMode(true, 'full', true)).toBe('to-auto');

    // Manually adjusted window on fine track -> offers Auto reset
    expect(resolveEnergyWindowActionMode(false, 'fine', true)).toBe('to-auto');

    // Manually adjusted window on full track -> offers Auto reset back to fine track
    expect(resolveEnergyWindowActionMode(false, 'full', true)).toBe('to-auto');
  });
});

describe('Electronic plot single-source builder & unfolded export filename helpers', () => {
  const basePlotSettings: ElectronicPlotSettings = {
    layoutMode: 'auto',
    dosOrientation: 'horizontal',
    energyWindow: [-4, 4],
    lockEnergyWindow: false,
    lockProjectionColors: false,
    dosMax: null,
    dosSmearing: 0.05,
    dosFillOpacity: 0.22,
    projectionStyle: 'colorline',
    fatbandScale: 1,
    lineWidth: 1.8,
    spinDisplay: 'both',
    spinDownDashed: true,
    aspectRatioPreset: 'auto',
    showGapMarkers: true,
    activeGapPairIndex: 0,
    skipBandGap: false,
    showLegend: true,
    fontScale: 1,
    showUnfolded: false,
    unfoldMinWeight: 0.03,
    unfoldPointScale: 1.0,
    unfoldColorMode: 'projected',
    energyAxisTitleOverride: '',
    legendPosition: null,
  };

  const minimalUnfoldedBand: UnfoldedBandData = {
    spinMode: 1,
    isSpinorSoc: false,
    isGammaOnly: false,
    nPrimKpoints: 3,
    nSuperBands: 2,
    transformMatrix: [
      [2, 0, 0],
      [0, 2, 0],
      [0, 0, 1],
    ],
    kDistances: new Float64Array([0, 0.5, 1.0]),
    kPointsPrimFrac: new Float64Array([0, 0, 0, 0.25, 0, 0, 0.5, 0, 0]),
    segmentBreaks: [],
    ticks: [
      { kDist: 0, label: 'Γ', isDiscontinuity: false },
      { kDist: 1.0, label: 'X', isDiscontinuity: false },
    ],
    primToSuperKIndex: new Int32Array([0, 1, 2]),
    energiesUp: new Float64Array([1.0, 3.0, 1.2, 2.8, 1.4, 2.6]),
    energiesDown: null,
    weightsUp: new Float32Array([0.9, 0.8, 0.7, 0.6, 0.95, 0.85]),
    weightsDown: null,
    eFermiFromWavecar: 2.0,
    computedEnergyWindowRel: [-12, 12],
  };

  const labels = {
    energyAxisTitle: 'E - E_F (eV)',
    dosAxisTitle: 'DOS (states/eV)',
    totalDosLabel: 'Total DOS',
    spinUpLabel: 'Spin Up',
    spinDownLabel: 'Spin Down',
    directLabel: 'Direct',
    indirectLabel: 'Indirect',
  };

  it('builds identical plot inputs/options for live canvas and publication export while gating containerSize on auto aspect preset', () => {
    const autoBuilt = buildElectronicPlotInputsAndOptions({
      workspace: {
        bandData: null,
        projectedBand: null,
        dosData: null,
        bandGap: null,
        resolvedFermi: {
          eFermi: 2.0,
          source: 'local-doscar',
          sourceLabel: 'DOSCAR',
          nonScfWarning: false,
        },
        plotSettings: basePlotSettings,
        previewContainerSize: { width: 820, height: 500 },
      },
      theme: 'publication-light',
      channels: [],
      labels,
      unfolding: {
        unfoldedBand: minimalUnfoldedBand,
        showUnfolded: true,
        unfoldMinWeight: 0.05,
        unfoldPointScale: 1.25,
        unfoldColorMode: 'weight-colormap',
      },
    });

    expect(autoBuilt.options.containerSize).toEqual({ width: 820, height: 500 });
    expect(autoBuilt.options.showUnfolded).toBe(true);
    expect(autoBuilt.options.unfoldMinWeight).toBe(0.05);
    expect(autoBuilt.options.unfoldPointScale).toBe(1.25);
    expect(autoBuilt.options.unfoldColorMode).toBe('weight-colormap');

    const layout = computeElectronicPlotLayout(autoBuilt.input, autoBuilt.options);
    expect(layout.bandPanel?.isUnfolded).toBe(true);
    expect((layout.bandPanel?.batchedUnfoldDots ?? []).length).toBeGreaterThan(0);

    // Monochrome mode preserves single-source scatter dot rendering with identical dot count
    const monoBuilt = buildElectronicPlotInputsAndOptions({
      workspace: {
        bandData: null,
        projectedBand: null,
        dosData: null,
        bandGap: null,
        resolvedFermi: {
          eFermi: 2.0,
          source: 'local-doscar',
          sourceLabel: 'DOSCAR',
          nonScfWarning: false,
        },
        plotSettings: { ...basePlotSettings, aspectRatioPreset: '16:9' },
        previewContainerSize: { width: 820, height: 500 },
      },
      theme: 'publication-light',
      channels: [],
      labels,
      unfolding: {
        unfoldedBand: minimalUnfoldedBand,
        showUnfolded: true,
        unfoldMinWeight: 0.05,
        unfoldPointScale: 1.5,
        unfoldColorMode: 'monochrome',
      },
    });
    const monoLayout = computeElectronicPlotLayout(monoBuilt.input, monoBuilt.options);
    expect(monoLayout.bandPanel?.isUnfolded).toBe(true);
    expect(monoLayout.bandPanel?.batchedUnfoldDots?.length).toBe(
      layout.bandPanel?.batchedUnfoldDots?.length,
    );

    // Fixed aspectRatioPreset ('16:9') clears containerSize so export and canvas stay locked to 16:9
    const fixedBuilt = buildElectronicPlotInputsAndOptions({
      workspace: {
        bandData: null,
        projectedBand: null,
        dosData: null,
        bandGap: null,
        resolvedFermi: {
          eFermi: 2.0,
          source: 'local-doscar',
          sourceLabel: 'DOSCAR',
          nonScfWarning: false,
        },
        plotSettings: { ...basePlotSettings, aspectRatioPreset: '16:9' },
        previewContainerSize: { width: 374, height: 618 },
      },
      theme: 'light',
      channels: [],
      labels,
    });
    expect(fixedBuilt.options.containerSize).toBeNull();
    expect(fixedBuilt.options.showUnfolded).toBe(false);
  });

  it('computes data energy bounds from unfoldedBand when bandData and dosData are null', () => {
    const wideUnfoldedBand: UnfoldedBandData = {
      ...minimalUnfoldedBand,
      // eFermi = 2.0 => relative energies span [-10.0, +14.0]
      energiesUp: new Float64Array([-8.0, 16.0, -4.0, 6.0, 0.0, 8.0]),
    };
    const bounds = computeElectronicDataBounds(null, null, 2.0, wideUnfoldedBand);
    expect(bounds.energyBounds[0]).toBeCloseTo(-10.0, 5);
    expect(bounds.energyBounds[1]).toBeCloseTo(14.0, 5);
  });

  it('resolves publication export filenames with _unfolded_band and _unfolded_band_dos suffixes', () => {
    expect(
      buildElectronicExportFilename({
        groupName: 'CsPbBr3 2x2x1',
        resolvedLayout: 'band',
        isUnfolded: true,
        format: 'svg',
      }),
    ).toBe('CsPbBr3_2x2x1_unfolded_band.svg');

    expect(
      buildElectronicExportFilename({
        groupName: 'CsPbBr3 2x2x1',
        resolvedLayout: 'linked',
        isUnfolded: true,
        format: 'png',
        dpiPreset: '600',
      }),
    ).toBe('CsPbBr3_2x2x1_unfolded_band_dos_600dpi.png');

    expect(
      buildElectronicExportFilename({
        groupName: 'Si.poscar',
        resolvedLayout: 'band',
        isUnfolded: false,
        format: 'svg',
      }),
    ).toBe('Si_band.svg');

    expect(
      buildElectronicExportFilename({
        groupName: 'Si',
        resolvedLayout: 'linked',
        isUnfolded: false,
        format: 'png',
        dpiPreset: '300',
      }),
    ).toBe('Si_band_dos_300dpi.png');

    expect(
      buildElectronicExportFilename({
        groupName: null,
        resolvedLayout: 'dos',
        isUnfolded: true,
        format: 'svg',
      }),
    ).toBe('electronic_dos.svg');
  });
});

describe('Phase 4B Band Unfolding modal & section pure helpers', () => {
  it('resolves ElectronicUnfoldingSection default expansion strictly from sectionOverrides.unfolding ?? hasWavecar', () => {
    expect(resolveUnfoldingSectionDefaultExpanded(undefined, false)).toBe(false);
    expect(resolveUnfoldingSectionDefaultExpanded(undefined, true)).toBe(true);
    expect(resolveUnfoldingSectionDefaultExpanded(true, false)).toBe(true);
    expect(resolveUnfoldingSectionDefaultExpanded(false, true)).toBe(false);
  });

  it('resolves WAVECAR source status from loaded files, active bundle, or persisted config', () => {
    expect(resolveWavecarSourceStatus(null, [], null)).toEqual({
      hasWavecar: false,
      name: null,
      sizeBytes: null,
    });

    expect(
      resolveWavecarSourceStatus(
        null,
        [
          {
            role: 'wavecar',
            name: 'WAVECAR',
            path: 'band/WAVECAR',
            size: 10 * 1024 * 1024,
            status: 'loaded',
          },
        ],
        null,
      ),
    ).toEqual({
      hasWavecar: true,
      name: 'WAVECAR',
      sizeBytes: 10 * 1024 * 1024,
    });

    expect(
      resolveWavecarSourceStatus(
        null,
        [],
        {
          enabled: false,
          matrix: [
            [2, 0, 0],
            [0, 2, 0],
            [0, 0, 1],
          ],
          kpathSpec: null,
          wavecarPath: 'calc/band/WAVECAR',
          unfoldedCacheKey: null,
        },
      ),
    ).toEqual({
      hasWavecar: true,
      name: 'WAVECAR',
      sizeBytes: null,
    });
  });

  it('classifies ZIP Deflate, ZIP64, and permission error messages across EN and zh-TW', () => {
    expect(classifyUnfoldingErrorMessage(null)).toBeNull();
    expect(classifyUnfoldingErrorMessage('ZIP entry uses Deflate compression')).toBe('zip-deflate');
    expect(classifyUnfoldingErrorMessage('請改用 Store 模式打包 (zip -0)')).toBe('zip-deflate');
    expect(classifyUnfoldingErrorMessage('ZIP64 archive unsupported for slicing')).toBe('zip64');
    expect(classifyUnfoldingErrorMessage('Permission required to read local WAVECAR')).toBe('permission');
    expect(classifyUnfoldingErrorMessage('本機磁碟存取權限已暫停')).toBe('permission');
    expect(classifyUnfoldingErrorMessage('Unexpected binary EOF')).toBe('generic');
  });

  it('maps SymmetryAnalysisResult to Bravais k-path preset without importing moyo-wasm', () => {
    const baseSymmetry: SymmetryAnalysisResult = {
      spaceGroupNumber: 227,
      internationalSymbol: 'Fd-3m',
      hallNumber: 525,
      hallSymbol: '-F 4vw 2vw 3',
      crystalSystem: 'Cubic',
      pearsonSymbol: 'cF8',
      symprec: 1e-3,
      operationCount: 48,
      orbits: [],
      atomOrbitIds: [],
    };
    expect(inferPresetIdFromSymmetry(baseSymmetry)).toBe('cubic-f');
    expect(
      inferPresetIdFromSymmetry({ ...baseSymmetry, internationalSymbol: 'Im-3m' }),
    ).toBe('cubic-i');
    expect(
      inferPresetIdFromSymmetry({ ...baseSymmetry, internationalSymbol: 'Pm-3m' }),
    ).toBe('cubic-p');
    expect(
      inferPresetIdFromSymmetry({
        ...baseSymmetry,
        crystalSystem: 'Hexagonal',
        internationalSymbol: 'P6_3/mmc',
      }),
    ).toBe('hexagonal');
    expect(
      inferPresetIdFromSymmetry({
        ...baseSymmetry,
        crystalSystem: 'Trigonal',
        internationalSymbol: 'R-3c',
      }),
    ).toBe('trigonal-r');
    expect(
      inferPresetIdFromSymmetry(null, [
        [3.18, 0, 0],
        [-1.59, 2.75396078, 0],
        [0, 0, 5.19],
      ]),
    ).toBe('hexagonal');
  });

  it('collects project calculation nodes along with structure and IBZKPT availability', () => {
    const poscarEntry = {
      id: 'scf/POSCAR',
      name: 'POSCAR',
      relativePath: 'scf/POSCAR',
      sourcePath: 'scf/POSCAR',
      size: 512,
      role: 'structure' as const,
      cached: true,
    };
    const ibzkptEntry = {
      id: 'scf/IBZKPT',
      name: 'IBZKPT',
      relativePath: 'scf/IBZKPT',
      sourcePath: 'scf/IBZKPT',
      size: 256,
      role: 'other' as const,
      cached: true,
    };
    const mockProject: ProjectIndex = {
      id: 'proj-1',
      name: 'demo',
      sourceType: 'folder',
      importedAt: 1,
      calculationCount: 1,
      ignoredLargeFileCount: 0,
      commonSubfolderNames: [],
      rootNodes: [
        {
          id: 'node-scf',
          name: 'scf',
          relativePath: 'scf',
          isCalculation: true,
          children: [],
          descendantCalculationCount: 1,
          calculation: {
            primaryStructurePath: 'scf/POSCAR',
            emptyContcarFallback: false,
            roleFlags: {
              hasContcar: false,
              hasPoscar: true,
              hasOtherStructure: false,
              hasDos: false,
              hasBand: false,
              hasEnergy: false,
              hasConfig: false,
            },
            structureFiles: [poscarEntry],
            wavecarFile: null,
            files: [poscarEntry, ibzkptEntry],
          },
        },
      ],
    };

    const collected = collectProjectCalcNodes(mockProject);
    expect(collected).toHaveLength(1);
    expect(collected[0]).toMatchObject({
      id: 'node-scf',
      label: 'scf',
      hasStructure: true,
      ibzkptPath: 'scf/IBZKPT',
    });
  });
});
