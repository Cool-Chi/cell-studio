import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AppHeader,
  formatLeafGroupName,
  formatLeafStructureFolder,
  resolveAppHeaderLayout,
  type AppHeaderProps,
} from '../../src/components/AppHeader';
import { ElectronicCanvasTopBar } from '../../src/components/electronic/ElectronicCanvasTopBar';
import {
  resolveDeviceProfile,
  type DeviceEnvironmentSignals,
} from '../../src/hooks/deviceProfile';
import {
  act,
  installTestDomGlobals,
  renderReactTree,
  uninstallTestDomGlobals,
} from '../helpers/reactHookHarness';

function makeSignals(
  overrides: Partial<DeviceEnvironmentSignals> = {},
): DeviceEnvironmentSignals {
  return {
    viewportWidth: 1440,
    viewportHeight: 900,
    screenShortEdge: 900,
    anyFinePointer: true,
    anyHover: true,
    anyCoarsePointer: false,
    primaryCoarsePointer: false,
    primaryHover: true,
    maxTouchPoints: 0,
    lastPointerType: null,
    ...overrides,
  };
}

interface FakeNodeLike {
  readonly tagName?: string;
  readonly childNodes?: readonly FakeNodeLike[];
  readonly nodeValue?: string | null;
  readonly textContent?: string;
  readonly getAttribute?: (name: string) => string | null;
}

function getReactProps(node: FakeNodeLike): Record<string, unknown> | null {
  const record = node as unknown as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key.startsWith('__reactProps$')) {
      return (record[key] as Record<string, unknown>) ?? null;
    }
  }
  return null;
}

function collectElements(
  root: FakeNodeLike,
  predicate: (node: FakeNodeLike, props: Record<string, unknown> | null) => boolean,
): Array<{ readonly node: FakeNodeLike; readonly props: Record<string, unknown> | null }> {
  const found: Array<{ readonly node: FakeNodeLike; readonly props: Record<string, unknown> | null }> = [];
  const walk = (node: FakeNodeLike) => {
    const props = getReactProps(node);
    if (predicate(node, props)) {
      found.push({ node, props });
    }
    for (const child of node.childNodes ?? []) {
      walk(child);
    }
  };
  walk(root);
  return found;
}

function findByTestId(
  root: FakeNodeLike,
  testId: string,
): { readonly node: FakeNodeLike; readonly props: Record<string, unknown> | null } | null {
  return (
    collectElements(
      root,
      (node, props) =>
        props?.['data-testid'] === testId || node.getAttribute?.('data-testid') === testId,
    )[0] ?? null
  );
}

function readAllText(root: FakeNodeLike): string {
  const parts: string[] = [];
  const walk = (node: FakeNodeLike) => {
    if (typeof node.nodeValue === 'string') {
      parts.push(node.nodeValue);
    } else if (
      (!node.childNodes || node.childNodes.length === 0) &&
      typeof node.textContent === 'string' &&
      node.textContent.length > 0
    ) {
      parts.push(node.textContent);
    }
    for (const child of node.childNodes ?? []) {
      walk(child);
    }
  };
  walk(root);
  return parts.join('').trim();
}

function makeBaseHeaderProps(overrides: Partial<AppHeaderProps> = {}): AppHeaderProps {
  return {
    formula: 'CsPbBr3',
    sourceLabel: 'CsPbBr3 (Cubic Perovskite)',
    isDirty: false,
    mainView: '3d',
    electronicGroupName: 'CsPbBr3',
    electronicGapSummary: '2.10 eV',
    hasElectronicData: true,
    zenMode: false,
    interactionMode: 'inspect',
    theme: 'dark',
    headerTier: 'wide',
    inspectorMode: 'docked',
    useTouchTargetSizing: false,
    inspectorOpen: true,
    projectTreeOpen: false,
    hasActiveProject: true,
    onChangeMainView: vi.fn(),
    onToggleMode: vi.fn(),
    onToggleProjectTree: vi.fn(),
    onToggleZenMode: vi.fn(),
    onOpenShortcuts: vi.fn(),
    onOpenSnapshot: vi.fn(),
    onOpenExport: vi.fn(),
    onToggleTheme: vi.fn(),
    onToggleInspector: vi.fn(),
    ...overrides,
  };
}

describe('resolveAppHeaderLayout', () => {
  it('allocates compact header with always-inline 3D snapshot and icon-only export for phone portrait bottom-sheet (390x844)', () => {
    const profile = resolveDeviceProfile(
      makeSignals({
        viewportWidth: 390,
        viewportHeight: 844,
        screenShortEdge: 390,
        anyFinePointer: false,
        anyHover: false,
        anyCoarsePointer: true,
        primaryCoarsePointer: true,
        primaryHover: false,
        maxTouchPoints: 5,
      }),
    );
    const flags = resolveAppHeaderLayout(profile.headerTier, profile.inspectorMode);

    expect(profile.headerTier).toBe('compact');
    expect(profile.inspectorMode).toBe('bottom-sheet');
    expect(flags).toEqual({
      showLeftContext: false,
      showLeftSourcePath: false,
      showElectronicGapSummary: false,
      showInlineInteractionMode: false,
      showInteractionModeLabels: false,
      showInlineSnapshot: true,
      showInlineZen: false,
      showInlineShortcuts: false,
      showInlineLocale: false,
      showInlineTheme: false,
      showInlineUtilities: false,
      showMoreMenu: true,
      showInteractionModeInMore: true,
      showInlineInspectorToggle: false,
      useShortElectronicLabel: true,
      showExportLabel: false,
    });
  });

  it('allocates narrow header exposing context, inline mode, snapshot, theme, and inspector toggle on narrow desktop (600x900)', () => {
    const profile = resolveDeviceProfile(
      makeSignals({
        viewportWidth: 600,
        viewportHeight: 900,
        screenShortEdge: 1080,
      }),
    );
    const flags = resolveAppHeaderLayout(profile.headerTier, profile.inspectorMode);

    expect(profile.headerTier).toBe('narrow');
    expect(profile.inspectorMode).toBe('overlay-drawer');
    expect(flags).toEqual({
      showLeftContext: true,
      showLeftSourcePath: true,
      showElectronicGapSummary: false,
      showInlineInteractionMode: true,
      showInteractionModeLabels: false,
      showInlineSnapshot: true,
      showInlineZen: false,
      showInlineShortcuts: false,
      showInlineLocale: false,
      showInlineTheme: true,
      showInlineUtilities: false,
      showMoreMenu: true,
      showInteractionModeInMore: false,
      showInlineInspectorToggle: true,
      useShortElectronicLabel: true,
      showExportLabel: false,
    });
  });

  it('exposes left context, last-two-level path, and all inline utilities with no More menu on desktop portrait (720x1280)', () => {
    const profile = resolveDeviceProfile(
      makeSignals({
        viewportWidth: 720,
        viewportHeight: 1280,
        screenShortEdge: 1080,
      }),
    );
    const flags = resolveAppHeaderLayout(profile.headerTier, profile.inspectorMode);

    expect(profile.deviceClass).toBe('desktop');
    expect(profile.headerTier).toBe('medium');
    expect(profile.inspectorMode).toBe('overlay-drawer');
    expect(flags).toEqual({
      showLeftContext: true,
      showLeftSourcePath: true,
      showElectronicGapSummary: false,
      showInlineInteractionMode: true,
      showInteractionModeLabels: false,
      showInlineSnapshot: true,
      showInlineZen: true,
      showInlineShortcuts: true,
      showInlineLocale: true,
      showInlineTheme: true,
      showInlineUtilities: true,
      showMoreMenu: false,
      showInteractionModeInMore: false,
      showInlineInspectorToggle: true,
      useShortElectronicLabel: true,
      showExportLabel: false,
    });
  });

  it('exposes context and all inline utilities without inspector toggle on Xiaomi Pad 7 portrait (712x1068) and phone landscape (844x390)', () => {
    const padPortrait = resolveDeviceProfile(
      makeSignals({
        viewportWidth: 712,
        viewportHeight: 1068,
        screenShortEdge: 712,
        anyFinePointer: false,
        anyHover: false,
        anyCoarsePointer: true,
        primaryCoarsePointer: true,
        primaryHover: false,
        maxTouchPoints: 10,
      }),
    );
    const phoneLandscape = resolveDeviceProfile(
      makeSignals({
        viewportWidth: 844,
        viewportHeight: 390,
        screenShortEdge: 390,
        anyFinePointer: false,
        anyHover: false,
        anyCoarsePointer: true,
        primaryCoarsePointer: true,
        primaryHover: false,
        maxTouchPoints: 5,
      }),
    );

    expect(padPortrait.inspectorMode).toBe('bottom-sheet');
    expect(phoneLandscape.inspectorMode).toBe('compact-landscape');

    for (const profile of [padPortrait, phoneLandscape]) {
      const flags = resolveAppHeaderLayout(profile.headerTier, profile.inspectorMode);
      expect(profile.headerTier).toBe('medium');
      expect(flags).toEqual({
        showLeftContext: true,
        showLeftSourcePath: true,
        showElectronicGapSummary: false,
        showInlineInteractionMode: true,
        showInteractionModeLabels: false,
        showInlineSnapshot: true,
        showInlineZen: true,
        showInlineShortcuts: true,
        showInlineLocale: true,
        showInlineTheme: true,
        showInlineUtilities: true,
        showMoreMenu: false,
        showInteractionModeInMore: false,
        showInlineInspectorToggle: false,
        useShortElectronicLabel: true,
        showExportLabel: false,
      });
    }
  });

  it('shows full wide inline controls, labels, context, and docked inspector toggle on tablet landscape (1068x712), desktop portrait (1080x1920), and desktop (1280x800)', () => {
    const tabletLandscape = resolveDeviceProfile(
      makeSignals({
        viewportWidth: 1068,
        viewportHeight: 712,
        screenShortEdge: 712,
        anyFinePointer: false,
        anyHover: false,
        anyCoarsePointer: true,
        primaryCoarsePointer: true,
        primaryHover: false,
        maxTouchPoints: 10,
      }),
    );
    const desktopPortraitWide = resolveDeviceProfile(
      makeSignals({
        viewportWidth: 1080,
        viewportHeight: 1920,
        screenShortEdge: 1080,
      }),
    );
    const desktopWide = resolveDeviceProfile(
      makeSignals({
        viewportWidth: 1280,
        viewportHeight: 800,
        screenShortEdge: 1080,
      }),
    );

    for (const profile of [tabletLandscape, desktopPortraitWide, desktopWide]) {
      const flags = resolveAppHeaderLayout(profile.headerTier, profile.inspectorMode);
      expect(profile.headerTier).toBe('wide');
      expect(profile.inspectorMode).toBe('docked');
      expect(flags).toEqual({
        showLeftContext: true,
        showLeftSourcePath: true,
        showElectronicGapSummary: true,
        showInlineInteractionMode: true,
        showInteractionModeLabels: true,
        showInlineSnapshot: true,
        showInlineZen: true,
        showInlineShortcuts: true,
        showInlineLocale: true,
        showInlineTheme: true,
        showInlineUtilities: true,
        showMoreMenu: false,
        showInteractionModeInMore: false,
        showInlineInspectorToggle: true,
        useShortElectronicLabel: false,
        showExportLabel: true,
      });
    }
  });
});

describe('AppHeader rendered DOM contracts across all four headerTiers and dual mainView', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });

  it('preserves ADR-057 zero-shift right actions, progressive exposure, zero empty More button, and touch target sizing across all tiers', async () => {
    const tiers: Array<{
      readonly headerTier: AppHeaderProps['headerTier'];
      readonly inspectorMode: AppHeaderProps['inspectorMode'];
      readonly touch: boolean;
      readonly expectMore: boolean;
      readonly expectLeftContext: boolean;
    }> = [
      {
        headerTier: 'compact',
        inspectorMode: 'bottom-sheet',
        touch: true,
        expectMore: true,
        expectLeftContext: false,
      },
      {
        headerTier: 'narrow',
        inspectorMode: 'overlay-drawer',
        touch: false,
        expectMore: true,
        expectLeftContext: true,
      },
      {
        headerTier: 'medium',
        inspectorMode: 'overlay-drawer',
        touch: false,
        expectMore: false,
        expectLeftContext: true,
      },
      {
        headerTier: 'medium',
        inspectorMode: 'bottom-sheet',
        touch: true,
        expectMore: false,
        expectLeftContext: true,
      },
      {
        headerTier: 'wide',
        inspectorMode: 'docked',
        touch: false,
        expectMore: false,
        expectLeftContext: true,
      },
    ];

    for (const cfg of tiers) {
      const mounted = await renderReactTree(
        createElement(
          AppHeader,
          makeBaseHeaderProps({
            formula: 'Cs8Pb7SnBr24',
            sourceLabel: 'vasp-project/VASP_CsPbBr3/Sn/relax/CONTCAR',
            electronicGroupName: 'Project / Dopant / Sn_ISPIN2',
            headerTier: cfg.headerTier,
            inspectorMode: cfg.inspectorMode,
            useTouchTargetSizing: cfg.touch,
            mainView: '3d',
          }),
        ),
      );

      // Left context: visible on narrow/medium/wide with formula + last-two-level path and full title
      const formulaEl = findByTestId(mounted.container, 'header-formula');
      const sourceLabelEl = findByTestId(mounted.container, 'header-source-label');
      if (cfg.expectLeftContext) {
        expect(formulaEl).not.toBeNull();
        expect(readAllText(formulaEl!.node)).toBe('Cs8Pb7SnBr24');
        expect(sourceLabelEl).not.toBeNull();
        expect(readAllText(sourceLabelEl!.node)).toBe('Sn/relax');
        expect(sourceLabelEl!.props?.title).toBe('vasp-project/VASP_CsPbBr3/Sn/relax/CONTCAR');
        // Never hidden behind xl:inline on medium/narrow/wide desktop portrait windows
        expect(String(sourceLabelEl!.props?.className ?? '')).not.toContain('hidden');
        expect(String(sourceLabelEl!.props?.className ?? '')).toContain('truncate');
      } else {
        expect(formulaEl).toBeNull();
        expect(sourceLabelEl).toBeNull();
      }

      // 3D view: Snapshot is always inside header-center-3d-tools (left of view switcher & right actions)
      const center3d = findByTestId(mounted.container, 'header-center-3d-tools');
      const rightActions3d = findByTestId(mounted.container, 'header-right-actions');
      expect(center3d).not.toBeNull();
      expect(rightActions3d).not.toBeNull();

      const snapshotInCenter = findByTestId(center3d!.node, 'header-snapshot-btn');
      const snapshotInRight = findByTestId(rightActions3d!.node, 'header-snapshot-btn');
      expect(snapshotInCenter).not.toBeNull();
      expect(snapshotInRight).toBeNull();
      expect(snapshotInCenter!.props?.['aria-label']).toBeTruthy();
      expect(snapshotInCenter!.props?.title).toBeTruthy();

      // Verify duplicate top-right Import button is removed across all tiers, and Export sits directly beside [3D | Band & DOS]
      expect(findByTestId(mounted.container, 'header-import-btn')).toBeNull();
      const exportBtn = findByTestId(mounted.container, 'header-export-btn');
      expect(exportBtn).not.toBeNull();
      expect(exportBtn!.props?.['aria-label']).toBeTruthy();
      expect(exportBtn!.props?.title).toBeTruthy();

      const rightChildren3dCount = rightActions3d!.node.childNodes?.length ?? 0;
      expect(rightActions3d!.node.childNodes?.[1]).toBe(exportBtn!.node);

      const exportClass = String(exportBtn!.props?.className ?? '');
      expect(exportClass).toContain('bg-[var(--color-accent)]');

      if (cfg.headerTier === 'wide') {
        expect(readAllText(exportBtn!.node)).toBe('Export');
      } else {
        expect(readAllText(exportBtn!.node)).toBe('');
        expect(readAllText(snapshotInCenter!.node)).toBe('');
        if (cfg.touch) {
          expect(exportClass).toContain('h-9! min-w-9! w-9!');
          expect(String(snapshotInCenter!.props?.className ?? '')).toContain('h-9! min-w-9! w-9!');
        }
      }

      const moreBtn = findByTestId(mounted.container, 'header-more-btn');
      if (cfg.expectMore) {
        expect(moreBtn).not.toBeNull();
        const onClickMore = moreBtn!.props?.onClick as ((e: unknown) => void) | undefined;
        await act(async () => {
          onClickMore?.({ preventDefault: vi.fn(), stopPropagation: vi.fn() });
        });
        const menuItems = collectElements(
          mounted.container,
          (_, props) => props?.role === 'menuitem',
        );
        const menuLabels = menuItems.map((item) => readAllText(item.node));
        expect(menuLabels.length).toBeGreaterThan(0);
        expect(menuLabels.some((label) => /snapshot/i.test(label))).toBe(false);
        expect(menuLabels.some((label) => /import/i.test(label))).toBe(false);

        if (cfg.headerTier === 'narrow') {
          // Theme is inline in narrow tier and must not be duplicated inside More
          expect(findByTestId(mounted.container, 'theme-toggle')).not.toBeNull();
          expect(menuLabels.some((label) => /theme/i.test(label))).toBe(false);
          expect(menuLabels.some((label) => /measure|inspect/i.test(label))).toBe(false);
        } else {
          // Compact tier keeps Theme & interaction mode inside More
          expect(findByTestId(mounted.container, 'theme-toggle')).toBeNull();
          expect(menuLabels.some((label) => /theme/i.test(label))).toBe(true);
          expect(menuLabels.some((label) => /measure/i.test(label))).toBe(true);
        }
      } else {
        // Medium & Wide tiers expose all 4 utilities inline and omit More completely
        expect(moreBtn).toBeNull();
        expect(findByTestId(mounted.container, 'zen-mode-toggle')).not.toBeNull();
        expect(findByTestId(mounted.container, 'shortcuts-modal-trigger')).not.toBeNull();
        expect(findByTestId(mounted.container, 'locale-toggle')).not.toBeNull();
        expect(findByTestId(mounted.container, 'theme-toggle')).not.toBeNull();
        if (cfg.touch) {
          expect(
            String(findByTestId(mounted.container, 'zen-mode-toggle')!.props?.className ?? ''),
          ).toContain('h-9! min-w-9! w-9!');
          expect(
            String(findByTestId(mounted.container, 'theme-toggle')!.props?.className ?? ''),
          ).toContain('h-9! min-w-9! w-9!');
        }
      }

      // Switch to Band & DOS (electronic): Snapshot & center 3D tools hide cleanly while right cluster keeps identical slot count (ADR-057)
      await mounted.rerender(
        createElement(
          AppHeader,
          makeBaseHeaderProps({
            formula: 'Cs8Pb7SnBr24',
            sourceLabel: 'vasp-project/VASP_CsPbBr3/Sn/relax/CONTCAR',
            electronicGroupName: 'Project / Dopant / Sn_ISPIN2',
            headerTier: cfg.headerTier,
            inspectorMode: cfg.inspectorMode,
            useTouchTargetSizing: cfg.touch,
            mainView: 'electronic',
          }),
        ),
      );
      expect(findByTestId(mounted.container, 'header-center-3d-tools')).toBeNull();
      expect(findByTestId(mounted.container, 'header-snapshot-btn')).toBeNull();
      expect(findByTestId(mounted.container, 'header-import-btn')).toBeNull();
      const rightActionsElectronic = findByTestId(mounted.container, 'header-right-actions');
      expect(rightActionsElectronic).not.toBeNull();
      expect(rightActionsElectronic!.node.childNodes?.length ?? 0).toBe(rightChildren3dCount);
      expect(rightActionsElectronic!.node.childNodes?.[1]).toBe(
        findByTestId(mounted.container, 'header-export-btn')!.node,
      );

      const electronicGroupEl = findByTestId(mounted.container, 'header-electronic-group-name');
      if (cfg.expectLeftContext) {
        expect(electronicGroupEl).not.toBeNull();
        expect(readAllText(electronicGroupEl!.node)).toBe('Dopant/Sn_ISPIN2');
        expect(electronicGroupEl!.props?.title).toBe('Project / Dopant / Sn_ISPIN2');
      } else {
        expect(electronicGroupEl).toBeNull();
      }

      await mounted.unmount();
    }
  });

  it('renders last-two-level electronic group path with full title in ElectronicCanvasTopBar across wide and medium tiers', async () => {
    for (const tier of ['wide', 'medium'] as const) {
      const mounted = await renderReactTree(
        createElement(ElectronicCanvasTopBar, {
          headerTier: tier,
          hasData: true,
          isLoading: false,
          zenMode: false,
          progress: {
            active: false,
            phase: 'reading',
            fileName: null,
            bytesRead: 0,
            totalBytes: null,
            percent: null,
          },
          groupName: 'vasp-project/VASP_CsPbBr3/Sn/band',
          bandGap: null,
          activeSpinGap: null,
          hasBand: true,
          hasDos: true,
          hasProjectedBand: false,
          resolvedLayout: 'linked',
          projectionStyle: 'plain',
          showGapMarkers: false,
          activeGapPairIdx: 0,
          totalGapPairs: 0,
          onCancelLoad: vi.fn(),
          onChangeLayoutMode: vi.fn(),
          onChangeProjectionStyle: vi.fn(),
          onCycleGapMarkerPair: vi.fn(),
          onTriggerAddFiles: vi.fn(),
        }),
      );

      const titleTestId =
        tier === 'wide' ? 'electronic-desktop-group-title' : 'electronic-mobile-group-title';
      const titleEl = findByTestId(mounted.container, titleTestId);
      expect(titleEl).not.toBeNull();
      expect(readAllText(titleEl!.node)).toBe('Sn/band');
      expect(titleEl!.props?.title).toBe('vasp-project/VASP_CsPbBr3/Sn/band');

      await mounted.unmount();
    }
  });
});

describe('AppHeader last-two-level path formatters', () => {
  it('extracts up to the last two segments for electronic group names', () => {
    expect(formatLeafGroupName('Project / Dopant / Sn_ISPIN2')).toBe('Dopant/Sn_ISPIN2');
    expect(formatLeafGroupName('vasp-project/VASP_CsPbBr3/Sn/band')).toBe('Sn/band');
    expect(formatLeafGroupName('Mn / ISPIN2')).toBe('Mn/ISPIN2');
    expect(formatLeafGroupName('Vanilla/CsPbBr3_222')).toBe('Vanilla/CsPbBr3_222');
    expect(formatLeafGroupName('SingleGroup')).toBe('SingleGroup');
    expect(formatLeafGroupName('  Nested \\ SubGroup  ')).toBe('Nested/SubGroup');
    expect(formatLeafGroupName('Root \\ Dopant \\ Sn_HSE')).toBe('Dopant/Sn_HSE');
    expect(formatLeafGroupName('   ')).toBeNull();
    expect(formatLeafGroupName(null)).toBeNull();
  });

  it('extracts up to the last two folder segments for 3D structure paths while stripping trailing structure filenames', () => {
    expect(formatLeafStructureFolder('vasp-project/VASP_CsPbBr3/Sn/relax/CONTCAR')).toBe('Sn/relax');
    expect(formatLeafStructureFolder('vasp-project/VASP_CsPbBr3/Sn/relax')).toBe('Sn/relax');
    expect(formatLeafStructureFolder('vasp-project\\VASP_CsPbBr3\\Sn\\relax')).toBe('Sn/relax');
    expect(formatLeafStructureFolder('Vanilla/relax/CONTCAR')).toBe('Vanilla/relax');
    expect(formatLeafStructureFolder('Study/Sn_doped/scf/POSCAR')).toBe('Sn_doped/scf');
    expect(formatLeafStructureFolder('Study/Sn_doped/scf/CsPbBr3.cif')).toBe('Sn_doped/scf');
    expect(formatLeafStructureFolder('Study/Sn_doped/scf/POSCAR_final')).toBe('Sn_doped/scf');
    expect(formatLeafStructureFolder('Vanilla\\opt\\CONTCAR')).toBe('Vanilla/opt');
    expect(formatLeafStructureFolder('relax/CONTCAR')).toBe('relax');
    expect(formatLeafStructureFolder('Sn/relax')).toBe('Sn/relax');
    expect(formatLeafStructureFolder('POSCAR')).toBe('POSCAR');
    expect(formatLeafStructureFolder('CsPbBr3 (Cubic Perovskite)')).toBe(
      'CsPbBr3 (Cubic Perovskite)',
    );
  });
});
