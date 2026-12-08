import { describe, expect, it } from 'vitest';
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
