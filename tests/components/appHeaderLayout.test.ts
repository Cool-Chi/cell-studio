import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AppHeader,
  formatLeafGroupName,
  formatLeafStructureFolder,
  resolveAppHeaderLayout,
  type AppHeaderProps,
} from '../../src/components/AppHeader';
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
  it('allocates compact header with always-inline 3D snapshot and icon-only export for phone portrait bottom-sheet', () => {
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
      showInlineInteractionMode: false,
      showInteractionModeLabels: false,
      showInlineSnapshot: true,
      showInlineUtilities: false,
      showMoreMenu: true,
      showInteractionModeInMore: true,
      showInlineInspectorToggle: false,
      useShortElectronicLabel: true,
      showExportLabel: false,
    });
  });

  it('allocates medium header without inspector toggle for phone compact landscape', () => {
    const profile = resolveDeviceProfile(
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
    const flags = resolveAppHeaderLayout(profile.headerTier, profile.inspectorMode);

    expect(profile.headerTier).toBe('medium');
    expect(profile.inspectorMode).toBe('compact-landscape');
    expect(flags.showInlineInspectorToggle).toBe(false);
    expect(flags.showMoreMenu).toBe(true);
    expect(flags.showInlineInteractionMode).toBe(true);
    expect(flags.showInteractionModeInMore).toBe(false);
    expect(flags.showInlineSnapshot).toBe(true);
    expect(flags.showExportLabel).toBe(false);
  });

  it('keeps right-panel toggle visible on narrow desktop (600x900) overlay-drawer', () => {
    const profile = resolveDeviceProfile(
      makeSignals({
        viewportWidth: 600,
        viewportHeight: 900,
        screenShortEdge: 1080,
      }),
    );
    const flags = resolveAppHeaderLayout(profile.headerTier, profile.inspectorMode);

    expect(profile.headerTier).toBe('compact');
    expect(profile.inspectorMode).toBe('overlay-drawer');
    expect(flags.showInlineInspectorToggle).toBe(true);
    expect(flags.showMoreMenu).toBe(true);
    expect(flags.showInteractionModeInMore).toBe(true);
    expect(flags.showLeftContext).toBe(false);
    expect(flags.showInlineSnapshot).toBe(true);
    expect(flags.showExportLabel).toBe(false);
  });

  it('uses medium header with inline snapshot and icon-only export on Xiaomi Pad 7 portrait (712x1068)', () => {
    const profile = resolveDeviceProfile(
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
    const flags = resolveAppHeaderLayout(profile.headerTier, profile.inspectorMode);

    expect(profile.headerTier).toBe('medium');
    expect(profile.inspectorMode).toBe('bottom-sheet');
    expect(flags).toEqual({
      showLeftContext: false,
      showInlineInteractionMode: true,
      showInteractionModeLabels: false,
      showInlineSnapshot: true,
      showInlineUtilities: false,
      showMoreMenu: true,
      showInteractionModeInMore: false,
      showInlineInspectorToggle: false,
      useShortElectronicLabel: false,
      showExportLabel: false,
    });
  });

  it('keeps right-panel toggle visible on medium desktop (800x900) overlay-drawer', () => {
    const profile = resolveDeviceProfile(
      makeSignals({
        viewportWidth: 800,
        viewportHeight: 900,
        screenShortEdge: 1080,
      }),
    );
    const flags = resolveAppHeaderLayout(profile.headerTier, profile.inspectorMode);

    expect(profile.headerTier).toBe('medium');
    expect(profile.inspectorMode).toBe('overlay-drawer');
    expect(flags).toEqual({
      showLeftContext: false,
      showInlineInteractionMode: true,
      showInteractionModeLabels: false,
      showInlineSnapshot: true,
      showInlineUtilities: false,
      showMoreMenu: true,
      showInteractionModeInMore: false,
      showInlineInspectorToggle: true,
      useShortElectronicLabel: false,
      showExportLabel: false,
    });
  });

  it('shows full wide inline controls, labels, and docked inspector toggle on Xiaomi Pad 7 landscape (1068x712) and desktop (1280x800)', () => {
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
    const desktopWide = resolveDeviceProfile(
      makeSignals({
        viewportWidth: 1280,
        viewportHeight: 800,
        screenShortEdge: 1080,
      }),
    );

    for (const profile of [tabletLandscape, desktopWide]) {
      const flags = resolveAppHeaderLayout(profile.headerTier, profile.inspectorMode);
      expect(profile.headerTier).toBe('wide');
      expect(profile.inspectorMode).toBe('docked');
      expect(flags).toEqual({
        showLeftContext: true,
        showInlineInteractionMode: true,
        showInteractionModeLabels: true,
        showInlineSnapshot: true,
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

describe('AppHeader rendered DOM contracts across headerTier and dual mainView', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });

  it('keeps Snapshot inline inside center 3D tools across all tiers, hides it in Band & DOS, and never duplicates it in More', async () => {
    const tiers: Array<{
      readonly headerTier: AppHeaderProps['headerTier'];
      readonly inspectorMode: AppHeaderProps['inspectorMode'];
      readonly touch: boolean;
    }> = [
      { headerTier: 'compact', inspectorMode: 'bottom-sheet', touch: true },
      { headerTier: 'medium', inspectorMode: 'bottom-sheet', touch: true },
      { headerTier: 'wide', inspectorMode: 'docked', touch: false },
    ];

    for (const cfg of tiers) {
      const mounted = await renderReactTree(
        createElement(
          AppHeader,
          makeBaseHeaderProps({
            headerTier: cfg.headerTier,
            inspectorMode: cfg.inspectorMode,
            useTouchTargetSizing: cfg.touch,
            mainView: '3d',
          }),
        ),
      );

      // 3D view: Snapshot is always inside header-center-3d-tools (left of view switcher & right actions)
      const center3d = findByTestId(mounted.container, 'header-center-3d-tools');
      const rightActions = findByTestId(mounted.container, 'header-right-actions');
      expect(center3d).not.toBeNull();
      expect(rightActions).not.toBeNull();

      const snapshotInCenter = findByTestId(center3d!.node, 'header-snapshot-btn');
      const snapshotInRight = findByTestId(rightActions!.node, 'header-snapshot-btn');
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

      // [3D | Band & DOS] (child 0) sits immediately beside Export (child 1) inside header-right-actions
      const rightChildren = rightActions!.node.childNodes ?? [];
      expect(rightChildren[1]).toBe(exportBtn!.node);

      const exportClass = String(exportBtn!.props?.className ?? '');
      expect(exportClass).toContain('bg-[var(--color-accent)]');

      if (cfg.headerTier === 'wide') {
        expect(readAllText(exportBtn!.node)).toBe('Export');
      } else {
        expect(readAllText(exportBtn!.node)).toBe('');
        expect(readAllText(snapshotInCenter!.node)).toBe('');
        // Touch-sized icon buttons maintain >= 36px (h-9! min-w-9! w-9!)
        if (cfg.touch) {
          expect(exportClass).toContain('h-9! min-w-9! w-9!');
          expect(String(snapshotInCenter!.props?.className ?? '')).toContain('h-9! min-w-9! w-9!');
        }

        // Open More menu and assert neither Snapshot nor Import is duplicated inside it
        const moreBtn = findByTestId(mounted.container, 'header-more-btn');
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
        expect(menuLabels.some((label) => /snapshot/i.test(label))).toBe(false);
        expect(menuLabels.some((label) => /import/i.test(label))).toBe(false);
      }

      // Switch to Band & DOS (electronic): Snapshot & center 3D tools must hide cleanly (ADR-45 & ADR-57)
      await mounted.rerender(
        createElement(
          AppHeader,
          makeBaseHeaderProps({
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
      expect(rightActionsElectronic!.node.childNodes?.[1]).toBe(
        findByTestId(mounted.container, 'header-export-btn')!.node,
      );

      await mounted.unmount();
    }
  });
});

describe('AppHeader leaf name formatters (M10.8.2 Q3)', () => {
  it('extracts the final leaf segment for multi-level electronic group labels', () => {
    expect(formatLeafGroupName('Mn / ISPIN2')).toBe('ISPIN2');
    expect(formatLeafGroupName('Vanilla/CsPbBr3_222')).toBe('CsPbBr3_222');
    expect(formatLeafGroupName('Project / Dopant / Sn_ISPIN2')).toBe('Sn_ISPIN2');
    expect(formatLeafGroupName('SingleGroup')).toBe('SingleGroup');
    expect(formatLeafGroupName('  Nested \\ SubGroup  ')).toBe('SubGroup');
    expect(formatLeafGroupName('   ')).toBeNull();
    expect(formatLeafGroupName(null)).toBeNull();
  });

  it('extracts only the leaf folder name for multi-segment 3D structure paths while preserving standalone labels', () => {
    expect(formatLeafStructureFolder('Vanilla/relax/CONTCAR')).toBe('relax');
    expect(formatLeafStructureFolder('Study/Sn_doped/scf/POSCAR')).toBe('scf');
    expect(formatLeafStructureFolder('relax/CONTCAR')).toBe('relax');
    expect(formatLeafStructureFolder('POSCAR')).toBe('POSCAR');
    expect(formatLeafStructureFolder('CsPbBr3 (Cubic Perovskite)')).toBe(
      'CsPbBr3 (Cubic Perovskite)',
    );
    expect(formatLeafStructureFolder('Vanilla\\opt\\CONTCAR')).toBe('opt');
  });
});
