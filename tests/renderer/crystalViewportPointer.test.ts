import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CrystalViewport,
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

  describe('software WebGL fenceSync lifecycle cleanup', () => {
    const originalWebGL2 = globalThis.WebGL2RenderingContext;
    const originalWindow = globalThis.window;

    afterEach(() => {
      vi.useRealTimers();
      if (originalWebGL2 === undefined) {
        delete (globalThis as Record<string, unknown>).WebGL2RenderingContext;
      } else {
        Object.defineProperty(globalThis, 'WebGL2RenderingContext', {
          value: originalWebGL2,
          configurable: true,
          writable: true,
        });
      }
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        Object.defineProperty(globalThis, 'window', {
          value: originalWindow,
          configurable: true,
          writable: true,
        });
      }
    });

    function createFenceHarness() {
      vi.useFakeTimers();

      class FakeWebGL2RenderingContext {
        readonly SYNC_GPU_COMMANDS_COMPLETE = 0x9117;
        readonly SYNC_STATUS = 0x9114;
        readonly UNSIGNALED = 0x9118;
        readonly SIGNALED = 0x9119;
        readonly syncToken = { id: 'sync-1' } as unknown as WebGLSync;
        readonly fenceSync = vi.fn(() => this.syncToken);
        readonly flush = vi.fn();
        readonly getSyncParameter = vi.fn(() => this.UNSIGNALED);
        readonly deleteSync = vi.fn();
        readonly isContextLost = vi.fn(() => false);
      }

      Object.defineProperty(globalThis, 'WebGL2RenderingContext', {
        value: FakeWebGL2RenderingContext,
        configurable: true,
        writable: true,
      });

      const fakeWindow = {
        setTimeout: (cb: () => void, ms: number) => globalThis.setTimeout(cb, ms),
        clearTimeout: (id: number) => globalThis.clearTimeout(id),
        cancelAnimationFrame: vi.fn(),
        removeEventListener: vi.fn(),
      };
      Object.defineProperty(globalThis, 'window', {
        value: fakeWindow,
        configurable: true,
        writable: true,
      });

      interface ViewportFenceTestTarget {
        disposed: boolean;
        contextLost: boolean;
        renderBusy: boolean;
        renderDirty: boolean;
        frameHandle: number;
        timeoutHandle: number;
        activeFenceSync: WebGLSync | null;
        activeFenceGl: WebGL2RenderingContext | null;
        afterDraw: (cb: () => void) => void;
        onContextLost: (event: Event) => void;
        dispose: () => void;
        callbacks: { onContextLostChange?: (lost: boolean) => void };
        renderer: { getContext: () => unknown; domElement: unknown; dispose: () => void };
        resizeObserver: { disconnect: () => void };
        controls: { removeEventListener: () => void; dispose: () => void };
        scene: { remove: () => void };
        atomGeometry: { dispose: () => void };
        bondGeometry: { dispose: () => void };
        highlightGeometry: { dispose: () => void };
        atomMaterials: Record<string, { dispose: () => void }>;
        bondMaterials: Record<string, { dispose: () => void }>;
        silhouetteMaterial: { dispose: () => void };
        selectedHighlightMaterial: { dispose: () => void };
        measureHighlightMaterial: { dispose: () => void };
        unitCellEdgeMaterial: { dispose: () => void };
        selectiveDynamicsMaterial: { dispose: () => void };
        polyhedraLayer: { dispose: () => void };
        latticePlaneLayer: { dispose: () => void };
        vectorFieldLayer: { dispose: () => void };
        unitCellGroup: { children: unknown[] };
        highlightGroup: { children: unknown[] };
        container: { contains: () => boolean; removeChild: () => void };
      }

      const gl = new FakeWebGL2RenderingContext();
      const noopDispose = { dispose: vi.fn() };
      const fakeDom = { removeEventListener: vi.fn() };
      const viewport = Object.create(
        CrystalViewport.prototype,
      ) as ViewportFenceTestTarget;

      viewport.disposed = false;
      viewport.contextLost = false;
      viewport.renderBusy = true;
      viewport.renderDirty = false;
      viewport.frameHandle = 0;
      viewport.timeoutHandle = 0;
      viewport.activeFenceSync = null;
      viewport.activeFenceGl = null;
      viewport.callbacks = { onContextLostChange: vi.fn() };
      viewport.renderer = {
        getContext: () => gl,
        domElement: fakeDom,
        dispose: vi.fn(),
      };
      viewport.resizeObserver = { disconnect: vi.fn() };
      viewport.controls = { removeEventListener: vi.fn(), dispose: vi.fn() };
      viewport.scene = { remove: vi.fn() };
      viewport.atomGeometry = noopDispose;
      viewport.bondGeometry = noopDispose;
      viewport.highlightGeometry = noopDispose;
      viewport.atomMaterials = {
        standard: noopDispose,
        glossy: noopDispose,
        matte: noopDispose,
        toon: noopDispose,
      };
      viewport.bondMaterials = {
        standard: noopDispose,
        glossy: noopDispose,
        matte: noopDispose,
        toon: noopDispose,
      };
      viewport.silhouetteMaterial = noopDispose;
      viewport.selectedHighlightMaterial = noopDispose;
      viewport.measureHighlightMaterial = noopDispose;
      viewport.unitCellEdgeMaterial = noopDispose;
      viewport.selectiveDynamicsMaterial = noopDispose;
      viewport.polyhedraLayer = noopDispose;
      viewport.latticePlaneLayer = noopDispose;
      viewport.vectorFieldLayer = noopDispose;
      viewport.unitCellGroup = { children: [] };
      viewport.highlightGroup = { children: [] };
      viewport.container = { contains: () => false, removeChild: vi.fn() };

      return { viewport, gl };
    }

    it('deletes an in-flight WebGLSync and clears references when dispose() interrupts polling', () => {
      const { viewport, gl } = createFenceHarness();
      const finishCb = vi.fn();

      viewport.afterDraw(finishCb);
      expect(gl.fenceSync).toHaveBeenCalledTimes(1);
      expect(viewport.activeFenceSync).toBe(gl.syncToken);
      expect(gl.deleteSync).not.toHaveBeenCalled();

      viewport.dispose();

      expect(gl.deleteSync).toHaveBeenCalledTimes(1);
      expect(gl.deleteSync).toHaveBeenCalledWith(gl.syncToken);
      expect(viewport.activeFenceSync).toBeNull();
      expect(viewport.activeFenceGl).toBeNull();

      // Repeated dispose or advancing timers must not double-delete or invoke finishCb
      viewport.dispose();
      vi.advanceTimersByTime(500);
      expect(gl.deleteSync).toHaveBeenCalledTimes(1);
      expect(finishCb).not.toHaveBeenCalled();
    });

    it('deletes an in-flight WebGLSync and clears references on webglcontextlost', () => {
      const { viewport, gl } = createFenceHarness();
      const finishCb = vi.fn();

      viewport.afterDraw(finishCb);
      expect(viewport.activeFenceSync).toBe(gl.syncToken);

      const preventDefault = vi.fn();
      viewport.onContextLost({ preventDefault } as unknown as Event);

      expect(preventDefault).toHaveBeenCalledTimes(1);
      expect(gl.deleteSync).toHaveBeenCalledTimes(1);
      expect(gl.deleteSync).toHaveBeenCalledWith(gl.syncToken);
      expect(viewport.activeFenceSync).toBeNull();
      expect(viewport.activeFenceGl).toBeNull();

      // Subsequent dispose must not call deleteSync a second time
      viewport.dispose();
      expect(gl.deleteSync).toHaveBeenCalledTimes(1);
    });
  });
});
