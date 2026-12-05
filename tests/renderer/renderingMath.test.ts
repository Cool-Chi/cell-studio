import { describe, expect, it } from 'vitest';
import type { RenderAtomInstance } from '../../src/viewer';
import {
  buildToonGradientBytes,
  computeDepthCueingFogRange,
  computeSnapshotResolutionScale,
  computeWorldOutlineDelta,
  DARK_CELL_EDGE_COLOR,
  DARK_CELL_EDGE_OPACITY,
  DARK_VIEWPORT_BG,
  getOutlineThemeColors,
  getShadingOpticalProfile,
  getUnitCellEdgeStyle,
  LIGHT_CELL_EDGE_COLOR,
  LIGHT_CELL_EDGE_OPACITY,
  LIGHT_VIEWPORT_BG,
  OUTLINE_MAX_RATIO,
  OUTLINE_MIN_DELTA,
  OUTLINE_TARGET_PX,
  partitionHighlightAtoms,
  resolveSnapshotFogColor,
  STUDIO_KEY_LIGHT_LOCAL_DIR,
  TOON_GRADIENT_LEVELS,
  VESTA_KEY_LIGHT_LOCAL_DIR,
  WHITE_SNAPSHOT_BG,
} from '../../src/renderer/renderingMath';

function makeAtom(overrides: Partial<RenderAtomInstance> & { instanceKey: string }): RenderAtomInstance {
  return {
    instanceKey: overrides.instanceKey,
    atomIndex: overrides.atomIndex ?? 0,
    atomId: overrides.atomId ?? overrides.instanceKey,
    element: overrides.element ?? 'Pb',
    rawLabel: overrides.rawLabel ?? 'Pb',
    cart: overrides.cart ?? [0, 0, 0],
    frac: overrides.frac ?? [0, 0, 0],
    imageShift: overrides.imageShift ?? [0, 0, 0],
    radius: overrides.radius ?? 0.72,
    colorHex: overrides.colorHex ?? '#575961',
    isBoundaryImage: overrides.isBoundaryImage ?? false,
    isSelected: overrides.isSelected ?? false,
    isFixed: overrides.isFixed ?? false,
  };
}

describe('renderingMath', () => {
  it('computes accurate orthographic screen-space outline deltaR and clamps on narrow mobile viewports', () => {
    const atomRadius = 0.7;
    const frustumHeight = 20;
    const viewportHeightPx = 500;
    const delta = computeWorldOutlineDelta(
      OUTLINE_TARGET_PX.selection,
      atomRadius,
      OUTLINE_MAX_RATIO.selection,
      OUTLINE_MIN_DELTA.selection,
      {
        mode: 'orthographic',
        viewportHeightPx,
        zoom: 1,
        orthoFrustumHeight: frustumHeight,
      },
    );

    const expectedUnclamped = OUTLINE_TARGET_PX.selection * (frustumHeight / viewportHeightPx);
    expect(delta).toBeCloseTo(expectedUnclamped, 6);

    // Extreme zoom-out on narrow mobile screen must be safely clamped to maxRatio * radius
    const clampedDelta = computeWorldOutlineDelta(
      OUTLINE_TARGET_PX.selection,
      atomRadius,
      OUTLINE_MAX_RATIO.selection,
      OUTLINE_MIN_DELTA.selection,
      {
        mode: 'orthographic',
        viewportHeightPx: 390,
        zoom: 0.2,
        orthoFrustumHeight: 40,
      },
    );
    expect(clampedDelta).toBeCloseTo(atomRadius * OUTLINE_MAX_RATIO.selection, 6);
  });

  it('computes depth-dependent perspective screen-space outline deltaR', () => {
    const atomRadius = 0.8;
    const nearDelta = computeWorldOutlineDelta(
      OUTLINE_TARGET_PX.selection,
      atomRadius,
      OUTLINE_MAX_RATIO.selection,
      OUTLINE_MIN_DELTA.selection,
      {
        mode: 'perspective',
        viewportHeightPx: 800,
        zoom: 1,
        perspFovDeg: 40,
        perspViewDepth: 15,
      },
    );
    const farDelta = computeWorldOutlineDelta(
      OUTLINE_TARGET_PX.selection,
      atomRadius,
      OUTLINE_MAX_RATIO.selection,
      OUTLINE_MIN_DELTA.selection,
      {
        mode: 'perspective',
        viewportHeightPx: 800,
        zoom: 1,
        perspFovDeg: 40,
        perspViewDepth: 30,
      },
    );

    // Twice the view depth requires twice the world deltaR to maintain constant pixel width
    expect(farDelta).toBeCloseTo(nearDelta * 2, 6);

    // Close camera depth respects minDelta floor without collapsing to zero
    const closeDelta = computeWorldOutlineDelta(
      OUTLINE_TARGET_PX.selection,
      atomRadius,
      OUTLINE_MAX_RATIO.selection,
      OUTLINE_MIN_DELTA.selection,
      {
        mode: 'perspective',
        viewportHeightPx: 800,
        zoom: 1,
        perspFovDeg: 40,
        perspViewDepth: 4,
      },
    );
    expect(closeDelta).toBeCloseTo(OUTLINE_MIN_DELTA.selection, 6);
  });

  it('preserves visual outline proportion during high-resolution 2K/4K PNG snapshots', () => {
    const liveHeight = 720;
    const snapshotHeight4k = 2160;
    const resolutionScale = computeSnapshotResolutionScale(snapshotHeight4k, liveHeight);
    expect(resolutionScale).toBeCloseTo(3, 6);

    const liveDelta = computeWorldOutlineDelta(
      OUTLINE_TARGET_PX.silhouetteAtom,
      0.75,
      OUTLINE_MAX_RATIO.silhouetteAtom,
      OUTLINE_MIN_DELTA.silhouetteAtom,
      {
        mode: 'orthographic',
        viewportHeightPx: liveHeight,
        resolutionScale: 1,
        zoom: 1.25,
        orthoFrustumHeight: 18,
      },
    );
    const snapshotDelta = computeWorldOutlineDelta(
      OUTLINE_TARGET_PX.silhouetteAtom,
      0.75,
      OUTLINE_MAX_RATIO.silhouetteAtom,
      OUTLINE_MIN_DELTA.silhouetteAtom,
      {
        mode: 'orthographic',
        viewportHeightPx: snapshotHeight4k,
        resolutionScale,
        zoom: 1.25,
        orthoFrustumHeight: 18,
      },
    );

    // World-space deltaR remains identical so 4K export keeps the exact visual border ratio
    expect(snapshotDelta).toBeCloseTo(liveDelta, 6);
  });

  it('never allows minDelta to exceed maxDelta on thin bond cylinders', () => {
    const thinBondRadius = 0.02;
    const delta = computeWorldOutlineDelta(
      OUTLINE_TARGET_PX.silhouetteBond,
      thinBondRadius,
      OUTLINE_MAX_RATIO.silhouetteBond,
      OUTLINE_MIN_DELTA.silhouetteBond,
      {
        mode: 'orthographic',
        viewportHeightPx: 1000,
        zoom: 10,
        orthoFrustumHeight: 4,
      },
    );
    expect(delta).toBeLessThanOrEqual(thinBondRadius * OUTLINE_MAX_RATIO.silhouetteBond + 1e-9);
    expect(delta).toBeGreaterThan(0);
  });

  it('computes well-ordered dynamic depth-cueing Fog near and far distances', () => {
    const normal = computeDepthCueingFogRange(22, 5, 0.05);
    expect(normal.near).toBeGreaterThan(0.1);
    expect(normal.far).toBeGreaterThan(normal.near + 5);
    // Front hemisphere remains crisp (near sits close to structure center)
    expect(normal.near).toBeCloseTo(22 - 5 * 0.15, 6);

    // Very close camera zoom still keeps valid near > cameraNear and far > near
    const closeZoom = computeDepthCueingFogRange(0.2, 0.5, 0.05);
    expect(closeZoom.near).toBeGreaterThanOrEqual(0.15);
    expect(closeZoom.far).toBeGreaterThan(closeZoom.near);
  });

  it('resolves snapshot fog isolation rules for transparent, white, and current backgrounds', () => {
    expect(resolveSnapshotFogColor(false, 'current', 'dark')).toBeNull();
    expect(resolveSnapshotFogColor(true, 'transparent', 'dark')).toBeNull();
    expect(resolveSnapshotFogColor(true, 'transparent', 'light')).toBeNull();
    expect(resolveSnapshotFogColor(true, 'white', 'dark')).toBe(WHITE_SNAPSHOT_BG);
    expect(resolveSnapshotFogColor(true, 'white', 'light')).toBe(WHITE_SNAPSHOT_BG);
    expect(resolveSnapshotFogColor(true, 'current', 'dark')).toBe(DARK_VIEWPORT_BG);
    expect(resolveSnapshotFogColor(true, 'current', 'light')).toBe(LIGHT_VIEWPORT_BG);
  });

  it('provides distinct high-contrast dual-theme outline color tokens', () => {
    const dark = getOutlineThemeColors('dark');
    const light = getOutlineThemeColors('light');
    expect(dark.silhouette).not.toBe(light.silhouette);
    expect(dark.selection).not.toBe(light.selection);
    expect(dark.measurement).not.toBe(light.measurement);
    expect(dark.fog).toBe(DARK_VIEWPORT_BG);
    expect(light.fog).toBe(LIGHT_VIEWPORT_BG);
  });

  it('generates monotonically increasing 4-step RGBA toon gradient bytes', () => {
    const bytes = buildToonGradientBytes();
    expect(bytes.length).toBe(TOON_GRADIENT_LEVELS.length * 4);
    for (let i = 0; i < TOON_GRADIENT_LEVELS.length; i += 1) {
      const offset = i * 4;
      const expected = TOON_GRADIENT_LEVELS[i]!;
      expect(bytes[offset]).toBe(expected);
      expect(bytes[offset + 1]).toBe(expected);
      expect(bytes[offset + 2]).toBe(expected);
      expect(bytes[offset + 3]).toBe(255);
      if (i > 0) {
        expect(bytes[offset]!).toBeGreaterThan(bytes[(i - 1) * 4]!);
      }
    }
  });

  it('prioritizes measurement outline over selection outline when atoms overlap', () => {
    const a1 = makeAtom({ instanceKey: 'a1', isSelected: true, cart: [0, 0, 0] });
    const a2 = makeAtom({ instanceKey: 'a2', isSelected: true, cart: [2, 0, 0] });
    const a3 = makeAtom({ instanceKey: 'a3', isSelected: false, cart: [4, 0, 0] });
    // Stale measurement copy of a2 with outdated coordinates should resolve to live a2
    const staleM2 = makeAtom({ instanceKey: 'a2', isSelected: true, cart: [99, 99, 99] });

    const { selectedOnly, measured } = partitionHighlightAtoms([a1, a2, a3], [staleM2, a3]);
    expect(selectedOnly.map((a) => a.instanceKey)).toEqual(['a1']);
    expect(measured.map((a) => a.instanceKey)).toEqual(['a2', 'a3']);
    expect(measured[0]!.cart).toEqual([2, 0, 0]);
  });

  it('provides crisp dual-theme unit cell edge styles and near-coaxial VESTA vs oblique studio headlamps', () => {
    const lightEdge = getUnitCellEdgeStyle('light');
    const darkEdge = getUnitCellEdgeStyle('dark');
    expect(lightEdge).toEqual({
      color: LIGHT_CELL_EDGE_COLOR,
      opacity: LIGHT_CELL_EDGE_OPACITY,
    });
    expect(lightEdge.color).toBe(0x111318);
    expect(lightEdge.opacity).toBe(1.0);
    expect(darkEdge).toEqual({
      color: DARK_CELL_EDGE_COLOR,
      opacity: DARK_CELL_EDGE_OPACITY,
    });
    expect(lightEdge.color).not.toBe(darkEdge.color);

    // Standard VESTA headlamp is near-coaxial (~5-8 deg upper-left of camera view axis)
    const [vx, vy, vz] = VESTA_KEY_LIGHT_LOCAL_DIR;
    const vestaAngleDeg = (Math.atan2(Math.hypot(vx, vy), vz) * 180) / Math.PI;
    expect(vx).toBeLessThan(0);
    expect(vy).toBeGreaterThan(0);
    expect(vz).toBeGreaterThan(0);
    expect(vestaAngleDeg).toBeGreaterThanOrEqual(5);
    expect(vestaAngleDeg).toBeLessThanOrEqual(8.5);

    // Studio headlamp for glossy/matte/toon stays oblique (~20-25 deg)
    const [sx, sy, sz] = STUDIO_KEY_LIGHT_LOCAL_DIR;
    const studioAngleDeg = (Math.atan2(Math.hypot(sx, sy), sz) * 180) / Math.PI;
    expect(studioAngleDeg).toBeGreaterThan(20);
  });

  it('calibrates style-aware optical profiles with NoToneMapping for standard/toon and Neutral + IBL fallback for PBR', () => {
    const stdWithEnv = getShadingOpticalProfile('standard', true);
    const stdNoEnv = getShadingOpticalProfile('standard', false);
    expect(stdWithEnv.toneMapping).toBe('none');
    expect(stdWithEnv.usesEnvironmentIbl).toBe(false);
    expect(stdWithEnv.keyLightLocalDir).toEqual(VESTA_KEY_LIGHT_LOCAL_DIR);
    expect(stdWithEnv.keyColor).toBe(0xffffff);
    expect(stdWithEnv.rimIntensity).toBe(0);
    // Standard Blinn-Phong is identical regardless of PMREM HalfFloat support
    expect(stdWithEnv).toEqual(stdNoEnv);

    const toon = getShadingOpticalProfile('toon', true);
    expect(toon.toneMapping).toBe('none');
    expect(toon.usesEnvironmentIbl).toBe(false);
    expect(toon.keyLightLocalDir).toEqual(STUDIO_KEY_LIGHT_LOCAL_DIR);

    const glossyEnv = getShadingOpticalProfile('glossy', true);
    const glossyFallback = getShadingOpticalProfile('glossy', false);
    expect(glossyEnv.toneMapping).toBe('neutral');
    expect(glossyEnv.usesEnvironmentIbl).toBe(true);
    expect(glossyEnv.keyLightLocalDir).toEqual(STUDIO_KEY_LIGHT_LOCAL_DIR);
    expect(glossyFallback.keyIntensity).toBeGreaterThan(glossyEnv.keyIntensity);
    expect(glossyFallback.hemiIntensity).toBeGreaterThan(glossyEnv.hemiIntensity);

    const matteEnv = getShadingOpticalProfile('matte', true);
    const matteFallback = getShadingOpticalProfile('matte', false);
    expect(matteEnv.toneMapping).toBe('neutral');
    expect(matteEnv.usesEnvironmentIbl).toBe(true);
    expect(matteEnv.keyLightLocalDir).toEqual(STUDIO_KEY_LIGHT_LOCAL_DIR);
    expect(matteFallback.hemiIntensity).toBeGreaterThan(matteEnv.hemiIntensity);
    // Matte has significantly stronger hemisphere fill than high-contrast standard
    expect(matteEnv.hemiIntensity).toBeGreaterThan(stdWithEnv.hemiIntensity * 2);
  });
});
