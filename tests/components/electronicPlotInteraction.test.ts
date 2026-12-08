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
