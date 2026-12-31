import { createElement } from 'react';
import { Activity, BarChart2, Columns2 } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CameraControlBar } from '../../src/components/CameraControlBar';
import {
  ELECTRONIC_TOPBAR_FULL_WIDTH_PX,
  ElectronicCanvasTopBar,
  resolveElectronicTopBarFullLabelMode,
  type ElectronicCanvasTopBarProps,
} from '../../src/components/electronic/ElectronicCanvasTopBar';
import { ElectronicPlotCanvas } from '../../src/components/electronic/ElectronicPlotCanvas';
import {
  INSPECTOR_TABS_ICON_ONLY_WIDTH_PX,
  InspectorTabBar,
} from '../../src/components/InspectorPanel';
import { RightPanelShell } from '../../src/components/RightPanelShell';
import { SegmentedControl, type SegmentedControlOption } from '../../src/components/ui';
import {
  DEFAULT_ELECTRONIC_PLOT_SETTINGS,
  type UseElectronicWorkspaceReturn,
} from '../../src/hooks';
import {
  act,
  createTestEvent,
  installTestDomGlobals,
  renderReactTree,
  uninstallTestDomGlobals,
} from '../helpers/reactHookHarness';

interface FakeNodeLike {
  readonly tagName?: string;
  readonly childNodes?: readonly FakeNodeLike[];
  readonly nodeValue?: string | null;
  readonly textContent?: string;
  readonly getAttribute?: (name: string) => string | null;
  readonly dispatchEvent?: (event: ReturnType<typeof createTestEvent>) => boolean;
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

function getAttr(
  el: { readonly node: FakeNodeLike; readonly props: Record<string, unknown> | null },
  name: string,
): unknown {
  return el.props?.[name] ?? el.node.getAttribute?.(name) ?? null;
}

interface ResizeObserverController {
  readonly triggerAll: (width: number) => void;
  readonly getDisconnectCount: () => number;
  readonly restore: () => void;
}

function installControlledResizeObserver(): ResizeObserverController {
  const globalRecord = globalThis as Record<string, unknown>;
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalRecord, 'ResizeObserver');
  const instances: Array<{
    readonly callback: ResizeObserverCallback;
    readonly targets: Set<Element>;
  }> = [];
  let disconnectCount = 0;

  class ControlledResizeObserver {
    private readonly record: {
      readonly callback: ResizeObserverCallback;
      readonly targets: Set<Element>;
    };

    constructor(callback: ResizeObserverCallback) {
      this.record = { callback, targets: new Set() };
      instances.push(this.record);
    }

    observe(target: Element): void {
      this.record.targets.add(target);
    }

    unobserve(target: Element): void {
      this.record.targets.delete(target);
    }

    disconnect(): void {
      disconnectCount += 1;
      this.record.targets.clear();
    }
  }

  Object.defineProperty(globalRecord, 'ResizeObserver', {
    value: ControlledResizeObserver,
    configurable: true,
    writable: true,
    enumerable: true,
  });

  return {
    triggerAll(width: number): void {
      for (const inst of instances) {
        for (const target of inst.targets) {
          const entry = {
            target,
            contentRect: {
              width,
              height: 40,
              x: 0,
              y: 0,
              top: 0,
              left: 0,
              right: width,
              bottom: 40,
              toJSON: () => ({}),
            },
          } as unknown as ResizeObserverEntry;
          inst.callback([entry], inst as unknown as ResizeObserver);
        }
      }
    },
    getDisconnectCount: () => disconnectCount,
    restore(): void {
      if (prevDescriptor) {
        Object.defineProperty(globalRecord, 'ResizeObserver', prevDescriptor);
      } else {
        delete globalRecord.ResizeObserver;
      }
    },
  };
}

function makeTopBarProps(
  overrides: Partial<ElectronicCanvasTopBarProps> = {},
): ElectronicCanvasTopBarProps {
  return {
    headerTier: 'wide',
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
    groupName: 'vasp-project/CsPbBr3/band',
    activeSpinGap: {
      isMetal: false,
      isDirect: true,
      gapEv: 1.752,
      vbm: null,
      cbm: null,
      vbmCandidates: [],
      cbmCandidates: [],
      degeneratePairs: [],
    },
    hasBand: true,
    hasDos: true,
    hasProjectedBand: true,
    resolvedLayout: 'linked',
    projectionStyle: 'colorline',
    showGapMarkers: true,
    activeGapPairIdx: 0,
    totalGapPairs: 2,
    onCancelLoad: vi.fn(),
    onChangeLayoutMode: vi.fn(),
    onChangeProjectionStyle: vi.fn(),
    onCycleGapMarkerPair: vi.fn(),
    ...overrides,
  };
}

describe('Phase 1: SegmentedControl icon & iconOnly mode', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });

  it('preserves text-only backward compatibility with role="radio" and selection', async () => {
    const onChange = vi.fn();
    const options: readonly SegmentedControlOption<'a' | 'b'>[] = [
      { value: 'a', label: 'Alpha' },
      { value: 'b', label: 'Beta' },
    ];

    const mounted = await renderReactTree(
      createElement(SegmentedControl<'a' | 'b'>, {
        options,
        value: 'a',
        onChange,
        ariaLabel: 'Mode selector',
      }),
    );

    const group = collectElements(mounted.container, (_n, p) => p?.role === 'radiogroup')[0];
    expect(group).toBeDefined();
    expect(getAttr(group!, 'data-icon-only')).toBe('false');

    const radios = collectElements(mounted.container, (_n, p) => p?.role === 'radio');
    expect(radios).toHaveLength(2);
    expect(getAttr(radios[0]!, 'aria-checked')).toBe(true);
    expect(getAttr(radios[1]!, 'aria-checked')).toBe(false);
    expect(readAllText(radios[0]!.node)).toBe('Alpha');
    expect(readAllText(radios[1]!.node)).toBe('Beta');

    await act(async () => {
      (radios[1]!.props?.onClick as () => void)();
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0]).toBe('b');

    await mounted.unmount();
  });

  it('renders icon + label when iconOnly is false and icon-only with accessible title/aria-label when iconOnly is true', async () => {
    const onChange = vi.fn();
    const options: readonly SegmentedControlOption<'linked' | 'band' | 'dos'>[] = [
      {
        value: 'linked',
        label: 'Band + DOS',
        icon: createElement(Columns2, { 'aria-hidden': 'true' }),
      },
      {
        value: 'band',
        label: 'Band',
        title: 'Band Structure Only',
        icon: createElement(Activity, { 'aria-hidden': 'true' }),
      },
      {
        value: 'dos',
        label: 'DOS',
        ariaLabel: 'Density of States',
        icon: createElement(BarChart2, { 'aria-hidden': 'true' }),
      },
    ];

    const mounted = await renderReactTree(
      createElement(SegmentedControl<'linked' | 'band' | 'dos'>, {
        options,
        value: 'linked',
        onChange,
        ariaLabel: 'Layout mode',
        iconOnly: false,
      }),
    );

    const radiosFull = collectElements(mounted.container, (_n, p) => p?.role === 'radio');
    expect(radiosFull).toHaveLength(3);
    expect(readAllText(radiosFull[0]!.node)).toBe('Band + DOS');
    expect(getAttr(radiosFull[0]!, 'data-icon-only')).toBe('false');
    expect(collectElements(radiosFull[0]!.node, (n) => n.tagName === 'SVG').length).toBe(1);

    await mounted.rerender(
      createElement(SegmentedControl<'linked' | 'band' | 'dos'>, {
        options,
        value: 'linked',
        onChange,
        ariaLabel: 'Layout mode',
        iconOnly: true,
      }),
    );

    const group = collectElements(mounted.container, (_n, p) => p?.role === 'radiogroup')[0]!;
    expect(getAttr(group, 'data-icon-only')).toBe('true');

    const radiosIcon = collectElements(mounted.container, (_n, p) => p?.role === 'radio');
    expect(radiosIcon).toHaveLength(3);
    expect(getAttr(radiosIcon[0]!, 'data-icon-only')).toBe('true');
    expect(readAllText(radiosIcon[0]!.node)).toBe('');
    expect(getAttr(radiosIcon[0]!, 'title')).toBe('Band + DOS');
    expect(getAttr(radiosIcon[0]!, 'aria-label')).toBe('Band + DOS');
    expect(getAttr(radiosIcon[1]!, 'title')).toBe('Band Structure Only');
    expect(getAttr(radiosIcon[1]!, 'aria-label')).toBe('Band Structure Only');
    expect(getAttr(radiosIcon[2]!, 'title')).toBe('DOS');
    expect(getAttr(radiosIcon[2]!, 'aria-label')).toBe('Density of States');
    expect(collectElements(radiosIcon[0]!.node, (n) => n.tagName === 'SVG').length).toBe(1);

    await act(async () => {
      (radiosIcon[2]!.props?.onClick as () => void)();
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0]).toBe('dos');

    await mounted.unmount();
  });
});

describe('Phase 1: ElectronicCanvasTopBar container-width iconification & scroll', () => {
  let ro: ResizeObserverController;

  beforeEach(() => {
    installTestDomGlobals();
    ro = installControlledResizeObserver();
  });

  afterEach(() => {
    ro.restore();
    uninstallTestDomGlobals();
  });

  it('resolves full-label mode strictly from measured barWidth >= 920 with headerTier fallback before measurement', () => {
    expect(resolveElectronicTopBarFullLabelMode(null, 'wide')).toBe(true);
    expect(resolveElectronicTopBarFullLabelMode(null, 'medium')).toBe(false);
    expect(resolveElectronicTopBarFullLabelMode(ELECTRONIC_TOPBAR_FULL_WIDTH_PX - 1, 'wide')).toBe(false);
    expect(resolveElectronicTopBarFullLabelMode(ELECTRONIC_TOPBAR_FULL_WIDTH_PX, 'compact')).toBe(true);
  });

  it('switches to icon-only controls and compact gap markers below 920px and restores full labels at >= 920px', async () => {
    const onCycleGapMarkerPair = vi.fn();
    const mounted = await renderReactTree(
      createElement(
        ElectronicCanvasTopBar,
        makeTopBarProps({ headerTier: 'wide', onCycleGapMarkerPair }),
      ),
    );

    // Trigger narrow desktop container width (< 920px) even though global headerTier is 'wide'
    await act(async () => {
      ro.triggerAll(760);
    });

    const bar = findByTestId(mounted.container, 'electronic-desktop-top-bar')!;
    expect(bar).not.toBeNull();
    expect(getAttr(bar, 'data-bar-density')).toBe('compact');

    const radioGroups = collectElements(mounted.container, (_n, p) => p?.role === 'radiogroup');
    expect(radioGroups).toHaveLength(2);
    for (const group of radioGroups) {
      expect(getAttr(group, 'data-icon-only')).toBe('true');
    }

    const radios = collectElements(mounted.container, (_n, p) => p?.role === 'radio');
    expect(radios.length).toBe(6);
    for (const radio of radios) {
      expect(typeof getAttr(radio, 'aria-label')).toBe('string');
      expect((getAttr(radio, 'aria-label') as string).length).toBeGreaterThan(0);
      expect(typeof getAttr(radio, 'title')).toBe('string');
      expect((getAttr(radio, 'title') as string).length).toBeGreaterThan(0);
    }

    // Top bar omits redundant add-files button and left gap summary text (Q2, Q3)
    expect(findByTestId(mounted.container, 'electronic-add-files-btn')).toBeNull();
    expect(readAllText(bar.node)).not.toContain('eV');
    expect(readAllText(bar.node)).not.toContain('Direct');

    const compactGapBtn = findByTestId(mounted.container, 'electronic-compact-gap-markers-btn')!;
    expect(compactGapBtn).not.toBeNull();
    expect(getAttr(compactGapBtn, 'data-gap-markers-mode')).toBe('compact');
    expect(readAllText(compactGapBtn.node)).toBe('1/2');
    expect(typeof getAttr(compactGapBtn, 'aria-label')).toBe('string');
    expect(typeof getAttr(compactGapBtn, 'title')).toBe('string');

    await act(async () => {
      (compactGapBtn.props?.onClick as () => void)();
    });
    expect(onCycleGapMarkerPair).toHaveBeenCalledTimes(1);

    // When showGapMarkers is false in compact density, button renders 'Off'
    await mounted.rerender(
      createElement(
        ElectronicCanvasTopBar,
        makeTopBarProps({ headerTier: 'wide', showGapMarkers: false, onCycleGapMarkerPair }),
      ),
    );
    const compactGapOffBtn = findByTestId(mounted.container, 'electronic-compact-gap-markers-btn')!;
    expect(readAllText(compactGapOffBtn.node)).toBe('Off');

    // Resize container to full desktop width (>= 920px)
    await mounted.rerender(
      createElement(
        ElectronicCanvasTopBar,
        makeTopBarProps({ headerTier: 'wide', showGapMarkers: true, onCycleGapMarkerPair }),
      ),
    );
    await act(async () => {
      ro.triggerAll(1040);
    });

    const fullBar = findByTestId(mounted.container, 'electronic-desktop-top-bar')!;
    expect(getAttr(fullBar, 'data-bar-density')).toBe('full');
    expect(findByTestId(mounted.container, 'electronic-add-files-btn')).toBeNull();
    expect(readAllText(fullBar.node)).not.toContain('eV');
    const fullGroups = collectElements(mounted.container, (_n, p) => p?.role === 'radiogroup');
    for (const group of fullGroups) {
      expect(getAttr(group, 'data-icon-only')).toBe('false');
    }
    const fullGapBtn = findByTestId(mounted.container, 'electronic-gap-markers-btn')!;
    expect(fullGapBtn).not.toBeNull();
    expect(getAttr(fullGapBtn, 'data-gap-markers-mode')).toBe('full');
    expect(readAllText(fullGapBtn.node)).toContain('1/2');
    expect(readAllText(fullGapBtn.node).length).toBeGreaterThan(3);

    await mounted.unmount();
    expect(ro.getDisconnectCount()).toBeGreaterThanOrEqual(1);
  });

  it('switches cancel button to icon-only with accessible tooltip below 920px during loading', async () => {
    const onCancelLoad = vi.fn();
    const mounted = await renderReactTree(
      createElement(
        ElectronicCanvasTopBar,
        makeTopBarProps({
          isLoading: true,
          progress: {
            active: true,
            phase: 'procar',
            fileName: 'PROCAR',
            bytesRead: 512,
            totalBytes: 1024,
            percent: 50,
          },
          onCancelLoad,
        }),
      ),
    );

    await act(async () => {
      ro.triggerAll(760);
    });

    const cancelBtn = findByTestId(mounted.container, 'electronic-inline-cancel-btn')!;
    expect(cancelBtn).not.toBeNull();
    expect(getAttr(cancelBtn, 'data-icon-only')).toBe('true');
    expect(typeof getAttr(cancelBtn, 'aria-label')).toBe('string');
    expect(typeof getAttr(cancelBtn, 'title')).toBe('string');

    await act(async () => {
      (cancelBtn.props?.onClick as () => void)();
    });
    expect(onCancelLoad).toHaveBeenCalledTimes(1);

    await mounted.unmount();
  });

  it('converts vertical wheel deltas to horizontal scrollLeft on overflowing top-bar scroll track', async () => {
    const mounted = await renderReactTree(
      createElement(ElectronicCanvasTopBar, makeTopBarProps()),
    );

    const track = findByTestId(mounted.container, 'electronic-top-bar-scroll')!;
    expect(track).not.toBeNull();

    const scrollNode = track.node as unknown as {
      scrollLeft: number;
      clientWidth: number;
      scrollWidth: number;
      dispatchEvent: (event: ReturnType<typeof createTestEvent>) => boolean;
    };
    scrollNode.scrollLeft = 0;
    scrollNode.clientWidth = 320;
    scrollNode.scrollWidth = 640;

    const stopPropagation = vi.fn();
    const wheelEvent = Object.assign(createTestEvent('wheel'), {
      deltaY: 60,
      deltaX: 0,
      deltaMode: 0,
      stopPropagation,
    });

    await act(async () => {
      scrollNode.dispatchEvent(wheelEvent);
    });

    expect(wheelEvent.defaultPrevented).toBe(true);
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(scrollNode.scrollLeft).toBe(60);

    await mounted.unmount();
  });

  it('preserves ElectronicEmptyState file input trigger inside ElectronicPlotCanvas with zero accept attribute', async () => {
    const emptyWorkspace = {
      activeElectronicTabId: 'e-tab-1',
      status: 'idle',
      errorMessage: null,
      needsHandleReconnect: false,
      groupId: null,
      groupName: null,
      bandData: null,
      dosData: null,
      projectedBand: null,
      bandGap: null,
      loadedFiles: [],
      uncachedFiles: [],
      progress: {
        active: false,
        phase: 'reading',
        fileName: null,
        bytesRead: 0,
        totalBytes: null,
        percent: null,
      },
      plotSettings: DEFAULT_ELECTRONIC_PLOT_SETTINGS,
      projectionChannels: [],
      resolvedFermi: { eFermi: 0, source: 'none' },
      previewContainerSize: { width: 800, height: 480 },
      unfoldedBand: null,
      unfoldingStatus: 'idle',
      setPreviewContainerSize: vi.fn(),
      updatePlotSettings: vi.fn(),
      cycleGapMarkerPair: vi.fn(),
      cancelElectronicLoad: vi.fn(),
      cancelBandUnfolding: vi.fn(),
      loadStandaloneElectronicFiles: vi.fn(),
      loadElectronicFromGroup: vi.fn(),
    } as unknown as UseElectronicWorkspaceReturn;

    const mounted = await renderReactTree(
      createElement(ElectronicPlotCanvas, {
        workspace: emptyWorkspace,
        projectIndex: null,
        theme: 'dark',
        headerTier: 'wide',
      }),
    );

    const fileInputs = collectElements(
      mounted.container,
      (n, p) => n.tagName === 'INPUT' && p?.type === 'file',
    );
    expect(fileInputs).toHaveLength(1);
    expect(fileInputs[0]!.props?.multiple).toBe(true);
    expect(fileInputs[0]!.props?.accept).toBeUndefined();

    const clickSpy = vi.fn();
    (fileInputs[0]!.node as unknown as { click?: () => void }).click = clickSpy;

    const selectFilesBtn = collectElements(
      mounted.container,
      (n) => n.tagName === 'BUTTON' && readAllText(n).includes('Select VASP files'),
    )[0];
    expect(selectFilesBtn).toBeDefined();

    await act(async () => {
      (selectFilesBtn!.props?.onClick as () => void)();
    });
    expect(clickSpy).toHaveBeenCalledTimes(1);

    await mounted.unmount();
  });
});

describe('Phase 1: InspectorTabBar, CameraControlBar & RightPanelShell narrow safeguards', () => {
  let ro: ResizeObserverController;

  beforeEach(() => {
    installTestDomGlobals();
    ro = installControlledResizeObserver();
  });

  afterEach(() => {
    ro.restore();
    uninstallTestDomGlobals();
  });

  it('switches InspectorTabBar to icon-only with accessible labels in compact-landscape and < 300px panes', async () => {
    const onChangeTab = vi.fn();
    const mounted = await renderReactTree(
      createElement(InspectorTabBar, {
        activeTab: 'inspect',
        inspectorMode: 'docked',
        onChangeTab,
      }),
    );

    const tabBar = findByTestId(mounted.container, 'inspector-tab-bar')!;
    expect(tabBar).not.toBeNull();
    expect(getAttr(tabBar, 'data-icon-only')).toBe('false');

    // Narrow docked pane (< 300px) triggers icon-only mode
    await act(async () => {
      ro.triggerAll(INSPECTOR_TABS_ICON_ONLY_WIDTH_PX - 40);
    });

    expect(getAttr(findByTestId(mounted.container, 'inspector-tab-bar')!, 'data-icon-only')).toBe(
      'true',
    );
    const narrowTabs = collectElements(mounted.container, (_n, p) => p?.role === 'tab');
    expect(narrowTabs).toHaveLength(4);
    for (const tab of narrowTabs) {
      expect(readAllText(tab.node)).toBe('');
      expect(typeof getAttr(tab, 'aria-label')).toBe('string');
      expect((getAttr(tab, 'aria-label') as string).length).toBeGreaterThan(0);
      expect(typeof getAttr(tab, 'title')).toBe('string');
      expect((getAttr(tab, 'title') as string).length).toBeGreaterThan(0);
    }

    // Wide docked pane (>= 300px) restores tab labels
    await act(async () => {
      ro.triggerAll(INSPECTOR_TABS_ICON_ONLY_WIDTH_PX + 40);
    });
    expect(getAttr(findByTestId(mounted.container, 'inspector-tab-bar')!, 'data-icon-only')).toBe(
      'false',
    );
    const wideTabs = collectElements(mounted.container, (_n, p) => p?.role === 'tab');
    expect(readAllText(wideTabs[0]!.node).length).toBeGreaterThan(0);

    // compact-landscape always enforces icon-only regardless of measured width
    await mounted.rerender(
      createElement(InspectorTabBar, {
        activeTab: 'display',
        inspectorMode: 'compact-landscape',
        onChangeTab,
      }),
    );
    expect(getAttr(findByTestId(mounted.container, 'inspector-tab-bar')!, 'data-icon-only')).toBe(
      'true',
    );

    await mounted.unmount();
  });

  it('iconifies Ortho/Persp in compact bar, preserves full projection labels on desktop, and keeps Axis3d toggle a11y & wheel scroll in CameraControlBar', async () => {
    const mounted = await renderReactTree(
      createElement(CameraControlBar, {
        projection: 'orthographic',
        activeAxisPreset: null,
        isCompactAxisBar: true,
        useTouchTargetSizing: true,
        onChangeProjection: vi.fn(),
        onAxisClick: vi.fn(),
        onResetView: vi.fn(),
      }),
    );

    // Compact bar: Ortho/Persp uses iconOnly with accessible aria-label/title and SVG icons
    const compactProjGroup = collectElements(
      mounted.container,
      (_n, p) => p?.role === 'radiogroup',
    )[0]!;
    expect(compactProjGroup).toBeDefined();
    expect(getAttr(compactProjGroup, 'data-icon-only')).toBe('true');
    const compactProjRadios = collectElements(
      compactProjGroup.node,
      (_n, p) => p?.role === 'radio',
    );
    expect(compactProjRadios).toHaveLength(2);
    for (const radio of compactProjRadios) {
      expect(getAttr(radio, 'data-icon-only')).toBe('true');
      expect(readAllText(radio.node)).toBe('');
      expect(typeof getAttr(radio, 'aria-label')).toBe('string');
      expect((getAttr(radio, 'aria-label') as string).length).toBeGreaterThan(0);
      expect(typeof getAttr(radio, 'title')).toBe('string');
      expect((getAttr(radio, 'title') as string).length).toBeGreaterThan(0);
      expect(collectElements(radio.node, (n) => n.tagName === 'SVG')).toHaveLength(1);
    }

    const axesBtn = findByTestId(mounted.container, 'camera-axes-toggle-btn')!;
    expect(axesBtn).not.toBeNull();
    expect(getAttr(axesBtn, 'aria-expanded')).toBe(false);
    expect(typeof getAttr(axesBtn, 'aria-label')).toBe('string');
    expect(typeof getAttr(axesBtn, 'title')).toBe('string');
    expect(collectElements(axesBtn.node, (n) => n.tagName === 'SVG').length).toBeGreaterThanOrEqual(
      2,
    );

    await act(async () => {
      (axesBtn.props?.onClick as () => void)();
    });
    expect(getAttr(findByTestId(mounted.container, 'camera-axes-toggle-btn')!, 'aria-expanded')).toBe(
      true,
    );

    // Switch to non-compact horizontal bar and verify non-iconOnly Ortho/Persp, wheel-to-scrollLeft, and reset a11y
    await mounted.rerender(
      createElement(CameraControlBar, {
        projection: 'orthographic',
        activeAxisPreset: null,
        isCompactAxisBar: false,
        useTouchTargetSizing: false,
        onChangeProjection: vi.fn(),
        onAxisClick: vi.fn(),
        onResetView: vi.fn(),
      }),
    );

    const desktopProjGroup = collectElements(
      mounted.container,
      (_n, p) => p?.role === 'radiogroup',
    )[0]!;
    expect(getAttr(desktopProjGroup, 'data-icon-only')).toBe('false');
    const desktopProjRadios = collectElements(
      desktopProjGroup.node,
      (_n, p) => p?.role === 'radio',
    );
    expect(desktopProjRadios).toHaveLength(2);
    expect(readAllText(desktopProjRadios[0]!.node)).toBe('Ortho');
    expect(readAllText(desktopProjRadios[1]!.node)).toBe('Persp');

    const resetBtn = findByTestId(mounted.container, 'camera-reset-btn')!;
    expect(resetBtn).not.toBeNull();
    expect(typeof getAttr(resetBtn, 'aria-label')).toBe('string');
    expect(typeof getAttr(resetBtn, 'title')).toBe('string');

    const scrollTrack = findByTestId(mounted.container, 'camera-bar-scroll')!;
    expect(scrollTrack).not.toBeNull();
    const trackNode = scrollTrack.node as unknown as {
      scrollLeft: number;
      clientWidth: number;
      scrollWidth: number;
      dispatchEvent: (event: ReturnType<typeof createTestEvent>) => boolean;
    };
    trackNode.scrollLeft = 0;
    trackNode.clientWidth = 300;
    trackNode.scrollWidth = 520;

    const stopPropagation = vi.fn();
    const wheelEvent = Object.assign(createTestEvent('wheel'), {
      deltaY: 48,
      deltaX: 0,
      deltaMode: 0,
      stopPropagation,
    });
    await act(async () => {
      trackNode.dispatchEvent(wheelEvent);
    });
    expect(wheelEvent.defaultPrevented).toBe(true);
    expect(trackNode.scrollLeft).toBe(48);

    await mounted.unmount();
  });

  it('provides accessible title and aria-label on RightPanelShell bottom-sheet collapse/expand buttons', async () => {
    const onChangeMobileSheetSnap = vi.fn();
    const mounted = await renderReactTree(
      createElement(RightPanelShell, {
        inspectorMode: 'bottom-sheet',
        open: true,
        onCloseOverlay: vi.fn(),
        mobileSheetSnap: 'half',
        onChangeMobileSheetSnap,
        dockedTestId: 'docked',
        overlayTestId: 'overlay',
        overlayCloseTestId: 'overlay-close',
        desktopAsideAriaLabel: 'Inspector',
        overlayDrawerAriaLabel: 'Inspector drawer',
        overlayCloseAriaLabel: 'Close',
        mobileAsideAriaLabel: 'Mobile inspector',
        compactOpenButtonLabel: 'Open',
        overlayHeaderContent: createElement('span', null, 'Overlay'),
        compactHeaderContent: createElement('span', null, 'Compact'),
        bottomSheetHeaderContent: createElement('span', null, 'Sheet status'),
        children: createElement('div', null, 'Body'),
      }),
    );

    const expandBtn = findByTestId(mounted.container, 'bottom-sheet-expand-toggle-btn')!;
    const collapseBtn = findByTestId(mounted.container, 'bottom-sheet-collapse-btn')!;
    expect(expandBtn).not.toBeNull();
    expect(collapseBtn).not.toBeNull();
    expect(typeof getAttr(expandBtn, 'aria-label')).toBe('string');
    expect(typeof getAttr(expandBtn, 'title')).toBe('string');
    expect(typeof getAttr(collapseBtn, 'aria-label')).toBe('string');
    expect(typeof getAttr(collapseBtn, 'title')).toBe('string');

    await act(async () => {
      (expandBtn.props?.onClick as () => void)();
    });
    expect(onChangeMobileSheetSnap).toHaveBeenCalledWith('full');

    await act(async () => {
      (collapseBtn.props?.onClick as () => void)();
    });
    expect(onChangeMobileSheetSnap).toHaveBeenCalledWith('collapsed');

    await mounted.unmount();
  });
});
