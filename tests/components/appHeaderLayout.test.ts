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
import { I18nProvider } from '../../src/i18n';
import {
  act,
  createTestEvent,
  installTestDomGlobals,
  renderReactTree,
  uninstallTestDomGlobals,
  type InstalledTestDom,
} from '../helpers/reactHookHarness';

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
  it('allocates compact header with inline icon-only interaction mode, icon-only export, 4-item More menu, and no standalone snapshot flag', () => {
    const flags = resolveAppHeaderLayout('compact', 'bottom-sheet');

    expect(flags).toEqual({
      showLeftContext: false,
      showLeftSourcePath: false,
      showElectronicGapSummary: false,
      showInlineInteractionMode: true,
      showInteractionModeLabels: false,
      showInlineZen: false,
      showInlineShortcuts: false,
      showInlineLocale: false,
      showInlineTheme: false,
      showInlineUtilities: false,
      showMoreMenu: true,
      showInteractionModeInMore: false,
      showInlineInspectorToggle: false,
      showMainViewLabels: false,
      showExportLabel: false,
    });
  });

  it('allocates narrow header exposing context, inline mode, theme, and overlay inspector toggle', () => {
    const flags = resolveAppHeaderLayout('narrow', 'overlay-drawer');

    expect(flags).toEqual({
      showLeftContext: true,
      showLeftSourcePath: true,
      showElectronicGapSummary: false,
      showInlineInteractionMode: true,
      showInteractionModeLabels: false,
      showInlineZen: false,
      showInlineShortcuts: false,
      showInlineLocale: false,
      showInlineTheme: true,
      showInlineUtilities: false,
      showMoreMenu: true,
      showInteractionModeInMore: false,
      showInlineInspectorToggle: true,
      showMainViewLabels: false,
      showExportLabel: false,
    });
  });

  it('allocates medium header exposing context and all inline utilities with no More menu across inspector modes', () => {
    const overlayFlags = resolveAppHeaderLayout('medium', 'overlay-drawer');
    expect(overlayFlags).toEqual({
      showLeftContext: true,
      showLeftSourcePath: true,
      showElectronicGapSummary: false,
      showInlineInteractionMode: true,
      showInteractionModeLabels: false,
      showInlineZen: true,
      showInlineShortcuts: true,
      showInlineLocale: true,
      showInlineTheme: true,
      showInlineUtilities: true,
      showMoreMenu: false,
      showInteractionModeInMore: false,
      showInlineInspectorToggle: true,
      showMainViewLabels: false,
      showExportLabel: false,
    });

    for (const inspectorMode of ['bottom-sheet', 'compact-landscape'] as const) {
      expect(resolveAppHeaderLayout('medium', inspectorMode)).toEqual({
        ...overlayFlags,
        showInlineInspectorToggle: false,
      });
    }
  });

  it('allocates wide header with full inline controls, labels, gap summary, and docked inspector toggle', () => {
    const flags = resolveAppHeaderLayout('wide', 'docked');

    expect(flags).toEqual({
      showLeftContext: true,
      showLeftSourcePath: true,
      showElectronicGapSummary: true,
      showInlineInteractionMode: true,
      showInteractionModeLabels: true,
      showInlineZen: true,
      showInlineShortcuts: true,
      showInlineLocale: true,
      showInlineTheme: true,
      showInlineUtilities: true,
      showMoreMenu: false,
      showInteractionModeInMore: false,
      showInlineInspectorToggle: true,
      showMainViewLabels: true,
      showExportLabel: true,
    });
  });
});

describe('AppHeader rendered DOM contracts across all four headerTiers and dual mainView', () => {
  let dom: InstalledTestDom;

  beforeEach(() => {
    dom = installTestDomGlobals();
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
        expect(sourceLabelEl!.props?.hidden).toBeUndefined();
      } else {
        expect(formulaEl).toBeNull();
        expect(sourceLabelEl).toBeNull();
      }

      // Standalone camera button is completely removed across all tiers (ADR-081)
      // Inline Inspect/Measure is exposed across all tiers in 3D view with unified iconOnly semantics
      const center3d = findByTestId(mounted.container, 'header-center-3d-tools');
      const rightActions3d = findByTestId(mounted.container, 'header-right-actions');
      expect(rightActions3d).not.toBeNull();
      expect(findByTestId(mounted.container, 'header-snapshot-btn')).toBeNull();
      expect(center3d).not.toBeNull();
      const modeGroup = collectElements(center3d!.node, (_n, p) => p?.role === 'radiogroup')[0]!;
      expect(modeGroup).toBeDefined();
      const modeRadios = collectElements(modeGroup.node, (_n, p) => p?.role === 'radio');
      expect(modeRadios).toHaveLength(2);
      for (const radio of modeRadios) {
        expect(radio.props?.['aria-label']).toBeTruthy();
        expect(radio.props?.title).toBeTruthy();
        expect(collectElements(radio.node, (n) => n.tagName === 'SVG')).toHaveLength(1);
      }
      if (cfg.headerTier === 'wide') {
        expect(modeGroup.props?.['data-icon-only']).toBe('false');
        expect(modeRadios[0]!.props?.['data-icon-only']).toBe('false');
        expect(readAllText(modeRadios[0]!.node)).toBe('Inspect');
        expect(readAllText(modeRadios[1]!.node)).toBe('Measure');
      } else {
        expect(modeGroup.props?.['data-icon-only']).toBe('true');
        expect(modeRadios[0]!.props?.['data-icon-only']).toBe('true');
        expect(modeRadios[1]!.props?.['data-icon-only']).toBe('true');
        expect(readAllText(modeRadios[0]!.node)).toBe('');
        expect(readAllText(modeRadios[1]!.node)).toBe('');
      }

      // Verify duplicate top-right Import button is removed across all tiers, and Export container sits directly beside [3D | Band & DOS]
      expect(findByTestId(mounted.container, 'header-import-btn')).toBeNull();
      const exportContainer3d = findByTestId(mounted.container, 'header-export-container');
      const exportBtn = findByTestId(mounted.container, 'header-export-btn');
      expect(exportContainer3d).not.toBeNull();
      expect(exportBtn).not.toBeNull();
      expect(exportBtn!.props?.['aria-label']).toBeTruthy();
      expect(exportBtn!.props?.title).toBeTruthy();
      expect(exportBtn!.props?.['aria-haspopup']).toBe('menu');
      expect(exportBtn!.props?.['aria-expanded']).toBe(false);

      const rightChildren3dCount = rightActions3d!.node.childNodes?.length ?? 0;
      expect(rightActions3d!.node.childNodes?.[1]).toBe(exportContainer3d!.node);

      const expectedTouchTarget = cfg.touch ? 'true' : undefined;
      expect(exportBtn!.props?.['data-variant']).toBe('primary');
      expect(exportBtn!.props?.['data-touch-target']).toBe(expectedTouchTarget);

      if (cfg.headerTier === 'wide') {
        expect(readAllText(exportBtn!.node)).toBe('Export');
      } else {
        expect(readAllText(exportBtn!.node)).toBe('');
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
          // Compact tier keeps 4 utilities (Zen, Shortcuts, Locale, Theme) in More while Inspect/Measure stays inline
          expect(findByTestId(mounted.container, 'theme-toggle')).toBeNull();
          expect(menuLabels).toHaveLength(4);
          expect(menuLabels.some((label) => /theme/i.test(label))).toBe(true);
          expect(menuLabels.some((label) => /measure|inspect/i.test(label))).toBe(false);
        }
      } else {
        // Medium & Wide tiers expose all 4 utilities inline and omit More completely
        expect(moreBtn).toBeNull();
        const zenBtn = findByTestId(mounted.container, 'zen-mode-toggle');
        const themeBtn = findByTestId(mounted.container, 'theme-toggle');
        expect(zenBtn).not.toBeNull();
        expect(findByTestId(mounted.container, 'shortcuts-modal-trigger')).not.toBeNull();
        expect(findByTestId(mounted.container, 'locale-toggle')).not.toBeNull();
        expect(themeBtn).not.toBeNull();
        expect(zenBtn!.props?.['data-touch-target']).toBe(expectedTouchTarget);
        expect(themeBtn!.props?.['data-touch-target']).toBe(expectedTouchTarget);
      }

      // Switch to Band & DOS (electronic): center 3D tools hide cleanly while right cluster keeps identical slot count (ADR-057, ADR-081)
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
      const exportContainerElectronic = findByTestId(mounted.container, 'header-export-container');
      const exportBtnElectronic = findByTestId(mounted.container, 'header-export-btn');
      expect(rightActionsElectronic).not.toBeNull();
      expect(rightActionsElectronic!.node.childNodes?.length ?? 0).toBe(rightChildren3dCount);
      expect(rightActionsElectronic!.node.childNodes?.[1]).toBe(exportContainerElectronic!.node);
      expect(exportBtnElectronic!.props?.['aria-haspopup']).toBeUndefined();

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

  it('renders main view switcher with icon+text on wide and pure icon-only with full bilingual aria-label/title on compact, narrow, and medium', async () => {
    const locales: Array<{
      readonly locale: 'en' | 'zh-TW';
      readonly expected3d: string;
      readonly expectedElectronic: string;
    }> = [
      { locale: 'en', expected3d: '3D', expectedElectronic: 'Band & DOS' },
      { locale: 'zh-TW', expected3d: '3D', expectedElectronic: '能帶與 DOS' },
    ];

    const tiers: readonly AppHeaderProps['headerTier'][] = ['compact', 'narrow', 'medium', 'wide'];

    for (const localeCase of locales) {
      for (const tier of tiers) {
        const mounted = await renderReactTree(
          createElement(I18nProvider, {
            initialLocale: localeCase.locale,
            children: createElement(
              AppHeader,
              makeBaseHeaderProps({
                headerTier: tier,
                inspectorMode: tier === 'compact' ? 'bottom-sheet' : 'docked',
                useTouchTargetSizing: tier === 'compact',
                mainView: '3d',
              }),
            ),
          }),
        );

        const rightActions = findByTestId(mounted.container, 'header-right-actions');
        expect(rightActions).not.toBeNull();
        const viewSwitchGroup = rightActions!.node.childNodes?.[0];
        expect(viewSwitchGroup).toBeDefined();

        const groupProps = getReactProps(viewSwitchGroup!);
        expect(groupProps?.role).toBe('radiogroup');

        const radios = collectElements(viewSwitchGroup!, (_node, props) => props?.role === 'radio');
        expect(radios).toHaveLength(2);

        const [radio3d, radioElectronic] = radios;
        expect(radio3d!.props?.['aria-label']).toBe(localeCase.expected3d);
        expect(radio3d!.props?.title).toBe(localeCase.expected3d);
        expect(radioElectronic!.props?.['aria-label']).toBe(localeCase.expectedElectronic);
        expect(radioElectronic!.props?.title).toBe(localeCase.expectedElectronic);

        // Stable data-testid must bind uniquely to the interactive radio buttons (never duplicated on contrast overlay)
        const view3dMatches = collectElements(
          mounted.container,
          (node, props) =>
            props?.['data-testid'] === 'main-view-3d' ||
            node.getAttribute?.('data-testid') === 'main-view-3d',
        );
        const viewElectronicMatches = collectElements(
          mounted.container,
          (node, props) =>
            props?.['data-testid'] === 'main-view-electronic' ||
            node.getAttribute?.('data-testid') === 'main-view-electronic',
        );
        expect(view3dMatches).toHaveLength(1);
        expect(viewElectronicMatches).toHaveLength(1);
        expect(view3dMatches[0]!.node).toBe(radio3d!.node);
        expect(viewElectronicMatches[0]!.node).toBe(radioElectronic!.node);

        // Both options always render an icon SVG (Box / Activity)
        expect(collectElements(radio3d!.node, (n) => n.tagName === 'SVG')).toHaveLength(1);
        expect(collectElements(radioElectronic!.node, (n) => n.tagName === 'SVG')).toHaveLength(1);

        if (tier === 'wide') {
          expect(groupProps?.['data-icon-only']).toBe('false');
          expect(radio3d!.props?.['data-icon-only']).toBe('false');
          expect(radioElectronic!.props?.['data-icon-only']).toBe('false');
          expect(readAllText(radio3d!.node)).toBe(localeCase.expected3d);
          expect(readAllText(radioElectronic!.node)).toBe(localeCase.expectedElectronic);
        } else {
          expect(groupProps?.['data-icon-only']).toBe('true');
          expect(radio3d!.props?.['data-icon-only']).toBe('true');
          expect(radioElectronic!.props?.['data-icon-only']).toBe('true');
          expect(readAllText(radio3d!.node)).toBe('');
          expect(readAllText(radioElectronic!.node)).toBe('');
          // Ensure neither buttons nor contrast overlay leak residual short labels (3D / Band / 能帶)
          expect(readAllText(viewSwitchGroup!)).toBe('');
        }

        await mounted.unmount();
      }
    }

    // Verify clicking main-view-electronic and main-view-3d triggers onChangeMainView
    const onChangeMainView = vi.fn();
    const mountedSwitch = await renderReactTree(
      createElement(
        AppHeader,
        makeBaseHeaderProps({
          headerTier: 'wide',
          mainView: '3d',
          onChangeMainView,
        }),
      ),
    );
    const electronicBtn = findByTestId(mountedSwitch.container, 'main-view-electronic');
    expect(electronicBtn).not.toBeNull();
    await act(async () => {
      (electronicBtn!.props?.onClick as (e: unknown) => void)?.({});
    });
    expect(onChangeMainView).toHaveBeenCalledTimes(1);
    expect(onChangeMainView.mock.calls[0]?.[0]).toBe('electronic');

    await mountedSwitch.rerender(
      createElement(
        AppHeader,
        makeBaseHeaderProps({
          headerTier: 'wide',
          mainView: 'electronic',
          onChangeMainView,
        }),
      ),
    );
    const view3dBtn = findByTestId(mountedSwitch.container, 'main-view-3d');
    expect(view3dBtn).not.toBeNull();
    await act(async () => {
      (view3dBtn!.props?.onClick as (e: unknown) => void)?.({});
    });
    expect(onChangeMainView).toHaveBeenCalledTimes(2);
    expect(onChangeMainView.mock.calls[1]?.[0]).toBe('3d');
    await mountedSwitch.unmount();
  });

  it('expands 3D export dropdown with Structure Export and 3D Snapshot actions, supports Escape/outside dismiss, and invokes direct export in electronic view', async () => {
    const onOpenExport = vi.fn();
    const onOpenSnapshot = vi.fn();

    const mounted = await renderReactTree(
      createElement(
        AppHeader,
        makeBaseHeaderProps({
          mainView: '3d',
          headerTier: 'wide',
          onOpenExport,
          onOpenSnapshot,
        }),
      ),
    );

    const exportBtn = findByTestId(mounted.container, 'header-export-btn')!;
    expect(findByTestId(mounted.container, 'header-export-menu')).toBeNull();

    // 1. Click header-export-btn in 3D view opens dropdown without directly triggering callbacks
    await act(async () => {
      (exportBtn.props?.onClick as () => void)();
    });
    expect(onOpenExport).not.toHaveBeenCalled();
    expect(onOpenSnapshot).not.toHaveBeenCalled();
    expect(findByTestId(mounted.container, 'header-export-btn')!.props?.['aria-expanded']).toBe(
      true,
    );
    expect(findByTestId(mounted.container, 'header-export-menu')).not.toBeNull();

    // 2. Clicking Structure Export triggers onOpenExport and closes menu
    const structureItem = findByTestId(mounted.container, 'header-export-structure-item')!;
    expect(structureItem.props?.role).toBe('menuitem');
    await act(async () => {
      (structureItem.props?.onClick as () => void)();
    });
    expect(onOpenExport).toHaveBeenCalledTimes(1);
    expect(onOpenSnapshot).not.toHaveBeenCalled();
    expect(findByTestId(mounted.container, 'header-export-btn')!.props?.['aria-expanded']).toBe(
      false,
    );

    // 3. Re-open and click 3D Snapshot triggers onOpenSnapshot and closes menu
    await act(async () => {
      (findByTestId(mounted.container, 'header-export-btn')!.props?.onClick as () => void)();
    });
    const snapshotItem = findByTestId(mounted.container, 'header-export-snapshot-item')!;
    expect(snapshotItem.props?.role).toBe('menuitem');
    await act(async () => {
      (snapshotItem.props?.onClick as () => void)();
    });
    expect(onOpenSnapshot).toHaveBeenCalledTimes(1);
    expect(findByTestId(mounted.container, 'header-export-btn')!.props?.['aria-expanded']).toBe(
      false,
    );

    // 4. Escape dismisses open dropdown cleanly
    await act(async () => {
      (findByTestId(mounted.container, 'header-export-btn')!.props?.onClick as () => void)();
    });
    expect(findByTestId(mounted.container, 'header-export-btn')!.props?.['aria-expanded']).toBe(
      true,
    );
    await act(async () => {
      const stopPropagation = vi.fn();
      const escEvent = Object.assign(createTestEvent('keydown'), {
        key: 'Escape',
        stopPropagation,
      });
      dom.window.dispatchEvent(escEvent);
      expect(stopPropagation).toHaveBeenCalledTimes(1);
    });
    expect(findByTestId(mounted.container, 'header-export-btn')!.props?.['aria-expanded']).toBe(
      false,
    );

    // 5. Outside pointerdown dismisses open dropdown cleanly
    await act(async () => {
      (findByTestId(mounted.container, 'header-export-btn')!.props?.onClick as () => void)();
    });
    expect(findByTestId(mounted.container, 'header-export-btn')!.props?.['aria-expanded']).toBe(
      true,
    );
    await act(async () => {
      const outsideTarget = dom.document.createElement('div');
      const pointerEvent = Object.assign(createTestEvent('pointerdown'), {
        target: outsideTarget,
      });
      dom.window.dispatchEvent(pointerEvent);
    });
    expect(findByTestId(mounted.container, 'header-export-btn')!.props?.['aria-expanded']).toBe(
      false,
    );

    // 6. Electronic view invokes onOpenExport directly with a single click and renders no dropdown
    await mounted.rerender(
      createElement(
        AppHeader,
        makeBaseHeaderProps({
          mainView: 'electronic',
          headerTier: 'wide',
          onOpenExport,
          onOpenSnapshot,
        }),
      ),
    );
    await act(async () => {
      (findByTestId(mounted.container, 'header-export-btn')!.props?.onClick as () => void)();
    });
    expect(onOpenExport).toHaveBeenCalledTimes(2);
    expect(findByTestId(mounted.container, 'header-export-menu')).toBeNull();

    await mounted.unmount();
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
        }),
      );

      const titleTestId =
        tier === 'wide' ? 'electronic-desktop-group-title' : 'electronic-mobile-group-title';
      const titleEl = findByTestId(mounted.container, titleTestId);
      expect(titleEl).not.toBeNull();
      expect(readAllText(titleEl!.node)).toBe('Sn/band');
      expect(titleEl!.props?.title).toBe('vasp-project/VASP_CsPbBr3/Sn/band');
      expect(findByTestId(mounted.container, 'electronic-add-files-btn')).toBeNull();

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
