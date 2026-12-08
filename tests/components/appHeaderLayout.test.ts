import { describe, expect, it } from 'vitest';
import {
  formatLeafGroupName,
  formatLeafStructureFolder,
  resolveAppHeaderLayout,
} from '../../src/components/AppHeader';
import {
  resolveDeviceProfile,
  type DeviceEnvironmentSignals,
} from '../../src/hooks/deviceProfile';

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

describe('resolveAppHeaderLayout', () => {
  it('allocates compact header without right-panel toggle for phone portrait bottom-sheet', () => {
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
      showInlineSnapshot: false,
      showInlineUtilities: false,
      showMoreMenu: true,
      showInteractionModeInMore: true,
      showInlineInspectorToggle: false,
      useShortElectronicLabel: true,
      showImportLabel: false,
    });
  });

  it('allocates compact header without inspector toggle for phone compact landscape', () => {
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
  });

  it('uses medium header without inspector toggle and avoids duplicate Inspect/Measure in More on Xiaomi Pad 7 portrait (712x1068)', () => {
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
      showInlineSnapshot: false,
      showInlineUtilities: false,
      showMoreMenu: true,
      showInteractionModeInMore: false,
      showInlineInspectorToggle: false,
      useShortElectronicLabel: false,
      showImportLabel: true,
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
      showInlineSnapshot: false,
      showInlineUtilities: false,
      showMoreMenu: true,
      showInteractionModeInMore: false,
      showInlineInspectorToggle: true,
      useShortElectronicLabel: false,
      showImportLabel: true,
    });
  });

  it('shows full wide inline controls and docked inspector toggle on Xiaomi Pad 7 landscape (1068x712) and desktop (1280x800)', () => {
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
        showImportLabel: true,
      });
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
