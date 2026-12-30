import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ORBITAL_LABELS_LORBIT10,
  ORBITAL_LABELS_LORBIT10_F,
  ORBITAL_LABELS_LORBIT11,
} from '../../src/analysis/electronic';
import {
  computeColorPopoverCoords,
  ElectronicColorPopover,
  normalizeHexColor,
} from '../../src/components/electronic/sections/ElectronicColorPopover';
import {
  ElectronicProjectionSection,
  groupProjectionChannelsBySpecies,
  type ElectronicProjectionSectionProps,
} from '../../src/components/electronic/sections/ElectronicProjectionSection';
import {
  buildFullCandidateChannels,
  DEFAULT_ELECTRONIC_PLOT_SETTINGS,
  EMPTY_ELECTRONIC_COLOR_OVERRIDES,
  UNIVERSAL_ELECTRONIC_PALETTE,
  type ResolvedElectronicProjectionChannel,
} from '../../src/hooks';
import { resolveProjectionChannelsWithColors } from '../../src/hooks/electronic/electronicPlotPrefs';
import {
  act,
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
  const found: Array<{ readonly node: FakeNodeLike; readonly props: Record<string, unknown> | null }> =
    [];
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

const SPECIES_COLORS: Readonly<Record<string, string>> = {
  Cs: '#7C3AED',
  Pb: '#2563EB',
  Br: '#DC2626',
  Ce: '#0D9488',
  O: '#EA580C',
};

function createResolvedChannels(
  species: readonly string[],
  orbitals: readonly string[],
): readonly ResolvedElectronicProjectionChannel[] {
  const raw = buildFullCandidateChannels(species, orbitals);
  return resolveProjectionChannelsWithColors(
    raw,
    EMPTY_ELECTRONIC_COLOR_OVERRIDES,
    (sp) => SPECIES_COLORS[sp] ?? '#059669',
  );
}

function createSectionProps(
  overrides: Partial<ElectronicProjectionSectionProps> = {},
): ElectronicProjectionSectionProps {
  const availableSpecies = overrides.availableSpecies ?? ['Cs', 'Pb', 'Br'];
  const availableOrbitals = overrides.availableOrbitals ?? ORBITAL_LABELS_LORBIT10;
  const projectionChannels =
    overrides.projectionChannels ?? createResolvedChannels(availableSpecies, availableOrbitals);

  return {
    expanded: true,
    onToggle: vi.fn(),
    activeTabKey: 'tab-1',
    hasProjectedBand: true,
    hasPdos: true,
    isSpinPolarized: false,
    useTouchTargetSizing: false,
    plotSettings: DEFAULT_ELECTRONIC_PLOT_SETTINGS,
    activeFatbandScale: 1,
    activeDosFillOpacity: 0.22,
    availableSpecies,
    availableOrbitals,
    projectionChannels,
    activeProjectionPresetMode: 'by-element',
    colorDrafts: {},
    onSchedulePlotSettingsPatch: vi.fn(),
    onUpdatePlotSettings: vi.fn(),
    onApplyProjectionPreset: vi.fn(),
    onResetProjectionChannelColors: vi.fn(),
    onSetLockProjectionColors: vi.fn(),
    onToggleProjectionChannel: vi.fn(),
    onScheduleChannelColorChange: vi.fn(),
    ...overrides,
  };
}

describe('ElectronicColorPopover (Portal, 12-color universal palette, native picker guard, Escape)', () => {
  let dom: InstalledTestDom;

  beforeEach(() => {
    dom = installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
    vi.restoreAllMocks();
  });

  it('clamps popover coordinates across all four viewport edges and normalizes hex inputs', () => {
    // Normal placement below anchor, right-aligned to anchor.right
    const below = computeColorPopoverCoords(
      { left: 300, right: 332, top: 100, bottom: 132, width: 32, height: 32 },
      180,
      190,
      1024,
      768,
    );
    expect(below.left).toBe(152);
    expect(below.top).toBe(136);

    // Near bottom edge flips above anchor
    const flipped = computeColorPopoverCoords(
      { left: 300, right: 332, top: 650, bottom: 682, width: 32, height: 32 },
      180,
      190,
      1024,
      768,
    );
    expect(flipped.top).toBe(456);

    // Near left and top edges clamps to 8px margin
    const clampedLT = computeColorPopoverCoords(
      { left: 4, right: 32, top: 4, bottom: 32, width: 28, height: 28 },
      180,
      190,
      1024,
      768,
    );
    expect(clampedLT.left).toBe(8);
    expect(clampedLT.top).toBe(36);

    // Near right edge clamps inside viewportWidth - width - 8
    const clampedRight = computeColorPopoverCoords(
      { left: 1000, right: 1030, top: 120, bottom: 150, width: 30, height: 30 },
      180,
      190,
      1024,
      768,
    );
    expect(clampedRight.left).toBe(836);

    expect(normalizeHexColor('#2563EB')).toBe('#2563eb');
    expect(normalizeHexColor('#abc')).toBe('#aabbcc');
    expect(normalizeHexColor('invalid')).toBe('#2563eb');
  });

  it('mounts into document.body via Portal, keeps open on swatch select, protects native color input, and restores focus on Escape', async () => {
    const onSelectColor = vi.fn();
    const onClose = vi.fn();
    const triggerEl = dom.document.createElement('button');
    dom.document.body.appendChild(triggerEl);

    const mounted = await renderReactTree(
      createElement(ElectronicColorPopover, {
        channelId: 'Pb:tot',
        channelLabel: 'Pb',
        currentColor: UNIVERSAL_ELECTRONIC_PALETTE[0],
        anchor: { left: 260, right: 292, top: 120, bottom: 152, width: 32, height: 32 },
        triggerEl: triggerEl as unknown as HTMLElement,
        useTouchTargetSizing: true,
        onSelectColor,
        onClose,
      }),
    );

    // Rendered via createPortal into document.body, NOT inside mounted.container
    expect(findByTestId(mounted.container, 'electronic-color-popover')).toBeNull();
    const portalPopover = findByTestId(dom.document.body, 'electronic-color-popover')!;
    expect(portalPopover).not.toBeNull();
    expect(getAttr(portalPopover, 'role')).toBe('dialog');

    // Renders all 12 universal palette swatches with touch target attribute and aria-pressed
    const swatchButtons = collectElements(
      portalPopover.node,
      (_n, p) => typeof p?.['data-swatch-hex'] === 'string',
    );
    expect(swatchButtons).toHaveLength(12);
    expect(getAttr(swatchButtons[0]!, 'aria-pressed')).toBe(true);
    expect(getAttr(swatchButtons[1]!, 'aria-pressed')).toBe(false);
    for (const sw of swatchButtons) {
      expect(getAttr(sw, 'data-touch-target')).toBe('true');
    }

    // Clicking a swatch triggers onSelectColor and keeps popover open for live comparison
    await act(async () => {
      (swatchButtons[3]!.props?.onClick as () => void)();
    });
    expect(onSelectColor).toHaveBeenCalledWith('Pb:tot', UNIVERSAL_ELECTRONIC_PALETTE[3]);
    expect(onClose).not.toHaveBeenCalled();

    // Custom color row shows uppercase HEX readout and native color input triggers change
    const readout = findByTestId(portalPopover.node, 'electronic-color-hex-readout')!;
    expect(readAllText(readout.node)).toBe(UNIVERSAL_ELECTRONIC_PALETTE[0].toUpperCase());

    const customRow = findByTestId(portalPopover.node, 'electronic-color-custom-row')!;
    expect(getAttr(customRow, 'data-touch-target')).toBe('true');

    const customInput = findByTestId(portalPopover.node, 'electronic-color-custom-input')!;
    expect(getAttr(customInput, 'type')).toBe('color');

    // Native picker lifecycle protection: activating input + window blur prevents premature close on outside pointerdown
    await act(async () => {
      (customInput.props?.onClick as () => void)();
      (customInput.props?.onFocus as () => void)();
      dom.document.activeElement = customInput.node as unknown as typeof dom.document.activeElement;
      dom.window.dispatchEvent({
        type: 'blur',
        defaultPrevented: false,
        returnValue: undefined,
        preventDefault() {},
      });
      dom.window.dispatchEvent({
        type: 'pointerdown',
        target: dom.document.body,
        defaultPrevented: false,
        returnValue: undefined,
        preventDefault() {},
      } as unknown as Parameters<typeof dom.window.dispatchEvent>[0]);
    });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      (customInput.props?.onChange as (e: { target: { value: string } }) => void)({
        target: { value: '#123456' },
      });
    });
    expect(onSelectColor).toHaveBeenCalledWith('Pb:tot', '#123456');

    // Pressing Escape closes popover and restores focus to triggerEl
    let escPrevented = false;
    let escStopped = false;
    await act(async () => {
      dom.window.dispatchEvent({
        type: 'keydown',
        key: 'Escape',
        defaultPrevented: false,
        returnValue: undefined,
        preventDefault() {
          escPrevented = true;
        },
        stopPropagation() {
          escStopped = true;
        },
      } as unknown as Parameters<typeof dom.window.dispatchEvent>[0]);
    });
    expect(escPrevented).toBe(true);
    expect(escStopped).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dom.document.activeElement).toBe(triggerEl);

    await mounted.unmount();
  });
});

describe('ElectronicProjectionSection (species grouping, LORBIT=11, merged preset, color lock, no add/delete)', () => {
  let dom: InstalledTestDom;

  beforeEach(() => {
    dom = installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
    vi.restoreAllMocks();
  });

  it('groups channels into tot, ordered main shells (s/p/d/f), and LORBIT=11 lm sub-orbitals', () => {
    const channels = createResolvedChannels(['Ce', 'O'], ORBITAL_LABELS_LORBIT11);
    const groups = groupProjectionChannelsBySpecies(['Ce', 'O'], channels);
    expect(groups).toHaveLength(2);
    expect(groups[0]!.species).toBe('Ce');
    expect(groups[0]!.totChannel?.id).toBe('Ce:tot');
    expect(groups[0]!.mainShellChannels.map((c) => c.orbital)).toEqual(['s', 'p', 'd']);
    expect(groups[0]!.lmSubChannels.map((c) => c.orbital)).toEqual([
      'py',
      'pz',
      'px',
      'dxy',
      'dyz',
      'dz2',
      'dxz',
      'dx2-y2',
    ]);
  });

  it('starts all species collapsed, toggles tot switch while collapsed, expands main shells and LORBIT=11 sub-orbitals, and resets on tab switch', async () => {
    const onToggleProjectionChannel = vi.fn();
    const onScheduleChannelColorChange = vi.fn();
    const props = createSectionProps({
      availableSpecies: ['Cs', 'Pb'],
      availableOrbitals: ORBITAL_LABELS_LORBIT11,
      onToggleProjectionChannel,
      onScheduleChannelColorChange,
    });

    const mounted = await renderReactTree(createElement(ElectronicProjectionSection, props));

    // Zero legacy <select>, add button, or delete/remove buttons
    expect(collectElements(mounted.container, (node) => node.tagName === 'SELECT')).toHaveLength(0);
    expect(findByTestId(mounted.container, 'electronic-add-channel-btn')).toBeNull();
    expect(
      collectElements(
        mounted.container,
        (_n, p) =>
          typeof p?.['aria-label'] === 'string' &&
          (p['aria-label'] as string).toLowerCase().includes('remove'),
      ),
    ).toHaveLength(0);

    // All species start collapsed
    const pbToggle = findByTestId(mounted.container, 'projection-species-toggle-Pb')!;
    expect(getAttr(pbToggle, 'aria-expanded')).toBe(false);
    expect(findByTestId(mounted.container, 'projection-species-panel-Pb')).toBeNull();

    // Toggling tot switch works directly in collapsed state
    const pbTotWrap = findByTestId(mounted.container, 'projection-channel-switch-wrap-Pb:tot')!;
    const pbTotSwitch = collectElements(pbTotWrap.node, (_n, p) => p?.role === 'switch')[0]!;
    expect(getAttr(pbTotSwitch, 'aria-checked')).toBe(true);
    await act(async () => {
      (pbTotSwitch.props?.onClick as () => void)();
    });
    expect(onToggleProjectionChannel).toHaveBeenCalledWith('Pb:tot');
    expect(findByTestId(mounted.container, 'projection-species-panel-Pb')).toBeNull();

    // Expanding Pb shows main shells (s, p, d) and default-collapsed LORBIT=11 secondary toggle
    await act(async () => {
      (pbToggle.props?.onClick as () => void)();
    });
    const pbPanel = findByTestId(mounted.container, 'projection-species-panel-Pb')!;
    expect(pbPanel).not.toBeNull();
    expect(findByTestId(pbPanel.node, 'projection-channel-row-Pb:s')).not.toBeNull();
    expect(findByTestId(pbPanel.node, 'projection-channel-row-Pb:p')).not.toBeNull();
    expect(findByTestId(pbPanel.node, 'projection-channel-row-Pb:d')).not.toBeNull();

    const lmToggle = findByTestId(pbPanel.node, 'projection-lm-toggle-Pb')!;
    expect(lmToggle).not.toBeNull();
    expect(getAttr(lmToggle, 'aria-expanded')).toBe(false);
    expect(findByTestId(pbPanel.node, 'projection-lm-panel-Pb')).toBeNull();

    // Expanding secondary lm toggle reveals all 8 non-s lm sub-orbitals with switches & color triggers
    await act(async () => {
      (lmToggle.props?.onClick as () => void)();
    });
    const lmPanel = findByTestId(mounted.container, 'projection-lm-panel-Pb')!;
    expect(lmPanel).not.toBeNull();
    expect(findByTestId(lmPanel.node, 'projection-channel-row-Pb:px')).not.toBeNull();
    expect(findByTestId(lmPanel.node, 'projection-channel-row-Pb:dx2-y2')).not.toBeNull();

    const pxSwitchWrap = findByTestId(lmPanel.node, 'projection-channel-switch-wrap-Pb:px')!;
    const pxSwitch = collectElements(pxSwitchWrap.node, (_n, p) => p?.role === 'switch')[0]!;
    await act(async () => {
      (pxSwitch.props?.onClick as () => void)();
    });
    expect(onToggleProjectionChannel).toHaveBeenCalledWith('Pb:px');

    // Clicking color trigger opens Portal popover and swatch click dispatches color update
    const pxColorTrigger = findByTestId(lmPanel.node, 'projection-color-trigger-Pb:px')!;
    await act(async () => {
      (pxColorTrigger.props?.onClick as (e: { currentTarget: unknown }) => void)({
        currentTarget: pxColorTrigger.node,
      });
    });
    const portalPopover = findByTestId(dom.document.body, 'electronic-color-popover')!;
    expect(portalPopover).not.toBeNull();
    expect(getAttr(portalPopover, 'data-channel-id')).toBe('Pb:px');

    const swatchBtn = collectElements(
      portalPopover.node,
      (_n, p) => typeof p?.['data-swatch-hex'] === 'string',
    )[5]!;
    await act(async () => {
      (swatchBtn.props?.onClick as () => void)();
    });
    expect(onScheduleChannelColorChange).toHaveBeenCalledWith(
      'Pb:px',
      UNIVERSAL_ELECTRONIC_PALETTE[5],
    );

    // Switching activeTabKey resets expanded species, lm sub-orbitals, and closes open popover
    await mounted.rerender(
      createElement(ElectronicProjectionSection, {
        ...props,
        activeTabKey: 'tab-2',
      }),
    );
    expect(findByTestId(mounted.container, 'projection-species-panel-Pb')).toBeNull();
    expect(findByTestId(dom.document.body, 'electronic-color-popover')).toBeNull();

    await mounted.unmount();
  });

  it('includes f shell when available without rendering LORBIT=11 toggle on LORBIT=10 datasets', async () => {
    const props = createSectionProps({
      availableSpecies: ['Ce'],
      availableOrbitals: ORBITAL_LABELS_LORBIT10_F,
    });
    const mounted = await renderReactTree(createElement(ElectronicProjectionSection, props));

    const ceToggle = findByTestId(mounted.container, 'projection-species-toggle-Ce')!;
    await act(async () => {
      (ceToggle.props?.onClick as () => void)();
    });

    const cePanel = findByTestId(mounted.container, 'projection-species-panel-Ce')!;
    expect(findByTestId(cePanel.node, 'projection-channel-row-Ce:s')).not.toBeNull();
    expect(findByTestId(cePanel.node, 'projection-channel-row-Ce:p')).not.toBeNull();
    expect(findByTestId(cePanel.node, 'projection-channel-row-Ce:d')).not.toBeNull();
    expect(findByTestId(cePanel.node, 'projection-channel-row-Ce:f')).not.toBeNull();
    expect(findByTestId(cePanel.node, 'projection-lm-toggle-Ce')).toBeNull();

    await mounted.unmount();
  });

  it('renders lock color assignments switch above species list, snapshots effective colors on enable, and marks touch targets', async () => {
    const onSetLockProjectionColors = vi.fn();
    const baseProps = createSectionProps({
      useTouchTargetSizing: true,
      colorDrafts: { 'Pb:tot': '#059669' },
      onSetLockProjectionColors,
    });
    const mounted = await renderReactTree(createElement(ElectronicProjectionSection, baseProps));

    // Lock switch row appears BEFORE species list in DOM traversal order
    const orderedTestIds = collectElements(
      mounted.container,
      (_n, p) =>
        p?.['data-testid'] === 'electronic-lock-colors-row' ||
        p?.['data-testid'] === 'projection-species-list',
    ).map((el) => getAttr(el, 'data-testid'));
    expect(orderedTestIds).toEqual(['electronic-lock-colors-row', 'projection-species-list']);

    // Hint hidden when unlocked
    expect(findByTestId(mounted.container, 'electronic-lock-colors-hint')).toBeNull();

    // Toggling lock ON snapshots current resolved species colors including active draft
    const lockRow = findByTestId(mounted.container, 'electronic-lock-colors-row')!;
    expect(getAttr(lockRow, 'data-touch-target')).toBe('true');
    const lockSwitch = collectElements(lockRow.node, (_n, p) => p?.role === 'switch')[0]!;
    await act(async () => {
      (lockSwitch.props?.onClick as () => void)();
    });
    expect(onSetLockProjectionColors).toHaveBeenCalledWith(true, {
      species: {
        Cs: '#7C3AED',
        Pb: '#059669',
        Br: '#DC2626',
      },
      channels: {},
    });

    // Touch mode marks species toggle, switch wrapper, and color trigger with data-touch-target="true"
    expect(
      getAttr(findByTestId(mounted.container, 'projection-species-toggle-Pb')!, 'data-touch-target'),
    ).toBe('true');
    expect(
      getAttr(
        findByTestId(mounted.container, 'projection-channel-switch-wrap-Pb:tot')!,
        'data-touch-target',
      ),
    ).toBe('true');
    expect(
      getAttr(findByTestId(mounted.container, 'projection-color-trigger-Pb:tot')!, 'data-touch-target'),
    ).toBe('true');

    // Rerender with lockProjectionColors: true reveals hint and toggling OFF disables lock
    await mounted.rerender(
      createElement(ElectronicProjectionSection, {
        ...baseProps,
        plotSettings: {
          ...DEFAULT_ELECTRONIC_PLOT_SETTINGS,
          lockProjectionColors: true,
        },
      }),
    );
    expect(findByTestId(mounted.container, 'electronic-lock-colors-hint')).not.toBeNull();

    const lockedRow = findByTestId(mounted.container, 'electronic-lock-colors-row')!;
    const lockedSwitch = collectElements(lockedRow.node, (_n, p) => p?.role === 'switch')[0]!;
    await act(async () => {
      (lockedSwitch.props?.onClick as () => void)();
    });
    expect(onSetLockProjectionColors).toHaveBeenLastCalledWith(false);

    await mounted.unmount();
  });
});
