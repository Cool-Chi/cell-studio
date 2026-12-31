import { describe, expect, it } from 'vitest';
import {
  reconcilePrimaryPointerDown,
  resolveClampedPixelRatio,
} from '../../src/renderer/CrystalViewport';

describe('CrystalViewport pointer resilience and dynamic DPR helpers', () => {
  describe('reconcilePrimaryPointerDown', () => {
    it('clears stale pointer IDs when a new primary pointer begins', () => {
      const activeIds = new Set<number>([101, 102]);
      const healed = reconcilePrimaryPointerDown(activeIds, 205, true);

      expect(healed).toBe(true);
      expect(activeIds.size).toBe(0);
    });

    it('preserves existing active pointers for secondary (non-primary) multi-touch fingers', () => {
      const activeIds = new Set<number>([101]);
      const healed = reconcilePrimaryPointerDown(activeIds, 102, false);

      expect(healed).toBe(false);
      expect(Array.from(activeIds)).toEqual([101]);
    });

    it('does not report healing when active pointer set is already empty', () => {
      const activeIds = new Set<number>();
      const healed = reconcilePrimaryPointerDown(activeIds, 101, true);

      expect(healed).toBe(false);
      expect(activeIds.size).toBe(0);
    });

    it('does not clear when the primary pointerId is already tracked', () => {
      const activeIds = new Set<number>([101]);
      const healed = reconcilePrimaryPointerDown(activeIds, 101, true);

      expect(healed).toBe(false);
      expect(Array.from(activeIds)).toEqual([101]);
    });
  });

  describe('resolveClampedPixelRatio', () => {
    it('locks pixel ratio to 1 on software WebGL regardless of high display DPR', () => {
      expect(resolveClampedPixelRatio(3, true)).toBe(1);
      expect(resolveClampedPixelRatio(2, true)).toBe(1);
      expect(resolveClampedPixelRatio(1.5, true)).toBe(1);
    });

    it('clamps hardware WebGL pixel ratio to a maximum of 2', () => {
      expect(resolveClampedPixelRatio(1, false)).toBe(1);
      expect(resolveClampedPixelRatio(1.25, false)).toBe(1.25);
      expect(resolveClampedPixelRatio(2, false)).toBe(2);
      expect(resolveClampedPixelRatio(3, false)).toBe(2);
    });

    it('falls back safely to 1 for undefined, zero, negative, or non-finite DPR values', () => {
      expect(resolveClampedPixelRatio(undefined, false)).toBe(1);
      expect(resolveClampedPixelRatio(0, false)).toBe(1);
      expect(resolveClampedPixelRatio(-2, false)).toBe(1);
      expect(resolveClampedPixelRatio(Number.NaN, false)).toBe(1);
      expect(resolveClampedPixelRatio(Number.POSITIVE_INFINITY, false)).toBe(1);
    });
  });

  describe('stale primary pointer self-healing with active box-select (ADR-053)', () => {
    it('heals leaked multi-touch pointer IDs cleanly before a subsequent single-finger box drag begins', () => {
      const activeIds = new Set<number>([10, 11]);
      // OS drops pointerup for secondary finger 11; new primary pointer 20 arrives
      const healed = reconcilePrimaryPointerDown(activeIds, 20, true);
      expect(healed).toBe(true);
      expect(activeIds.size).toBe(0);

      // Adding new primary pointer yields single-finger state (size === 1) eligible for box-select
      activeIds.add(20);
      expect(activeIds.size).toBe(1);
    });
  });
});
