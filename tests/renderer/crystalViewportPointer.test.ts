import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  reconcilePrimaryPointerDown,
  resolveClampedPixelRatio,
} from '../../src/renderer/CrystalViewport';
import { ViewportRenderLoop } from '../../src/renderer/ViewportRenderLoop';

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

  describe('ViewportRenderLoop software WebGL fenceSync and context lifecycle', () => {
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

    function createRenderLoopHarness() {
      vi.useFakeTimers();

      class FakeWebGL2RenderingContext {
        readonly SYNC_GPU_COMMANDS_COMPLETE = 0x9117;
        readonly SYNC_STATUS = 0x9114;
        readonly UNSIGNALED = 0x9118;
        readonly SIGNALED = 0x9119;
        readonly NO_ERROR = 0;
        readonly syncToken = { id: 'sync-1' } as unknown as WebGLSync;
        readonly fenceSync = vi.fn(() => this.syncToken);
        readonly flush = vi.fn();
        readonly getSyncParameter = vi.fn(() => this.UNSIGNALED);
        readonly deleteSync = vi.fn();
        readonly isContextLost = vi.fn(() => false);
        readonly getExtension = vi.fn(() => null);
        readonly getError = vi.fn(() => this.NO_ERROR);
      }

      Object.defineProperty(globalThis, 'WebGL2RenderingContext', {
        value: FakeWebGL2RenderingContext,
        configurable: true,
        writable: true,
      });

      const fakeWindow = {
        setTimeout: (cb: () => void, ms: number) => globalThis.setTimeout(cb, ms),
        clearTimeout: (id: number) => globalThis.clearTimeout(id),
        requestAnimationFrame: vi.fn(() => 1),
        cancelAnimationFrame: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };
      Object.defineProperty(globalThis, 'window', {
        value: fakeWindow,
        configurable: true,
        writable: true,
      });

      const gl = new FakeWebGL2RenderingContext();
      const fakeDom = {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };
      const fakeRenderer = {
        getContext: () => gl,
        domElement: fakeDom,
        toneMapping: THREE.NoToneMapping,
        toneMappingExposure: 1,
        render: vi.fn(),
      } as unknown as THREE.WebGLRenderer;

      const scene = new THREE.Scene();
      const camera = new THREE.OrthographicCamera(-8, 8, 8, -8, -500, 500);
      const target = new THREE.Vector3();
      const onMaterialsDirty = vi.fn();
      const onContextLostChange = vi.fn();
      const onContextRestoredResources = vi.fn();

      const loop = new ViewportRenderLoop({
        renderer: fakeRenderer,
        scene,
        isSoftwareGl: true,
        getShadingStyle: () => 'standard',
        getActiveCamera: () => camera,
        getControlsTarget: () => target,
        stepCameraTransition: () => false,
        updateControls: () => false,
        isDampingEnabled: () => false,
        syncDynamicVisuals: vi.fn(),
        onMaterialsDirty,
        onFrameRendered: vi.fn(),
        onDocumentHidden: vi.fn(),
        onContextLostChange,
        onContextRestoredResources,
      });

      return {
        loop,
        gl,
        fakeDom,
        fakeWindow,
        onMaterialsDirty,
        onContextLostChange,
        onContextRestoredResources,
      };
    }

    it('deletes an in-flight WebGLSync and clears references when dispose() interrupts polling', () => {
      const { loop, gl } = createRenderLoopHarness();
      const finishCb = vi.fn();

      loop.afterDraw(finishCb);
      expect(gl.fenceSync).toHaveBeenCalledTimes(1);
      expect(loop.getActiveFenceSync()).toBe(gl.syncToken);
      expect(gl.deleteSync).not.toHaveBeenCalled();

      loop.dispose();

      expect(gl.deleteSync).toHaveBeenCalledTimes(1);
      expect(gl.deleteSync).toHaveBeenCalledWith(gl.syncToken);
      expect(loop.getActiveFenceSync()).toBeNull();
      expect(loop.getActiveFenceGl()).toBeNull();

      // Repeated dispose or advancing timers must not double-delete or invoke finishCb
      loop.dispose();
      vi.advanceTimersByTime(500);
      expect(gl.deleteSync).toHaveBeenCalledTimes(1);
      expect(finishCb).not.toHaveBeenCalled();
    });

    it('deletes an in-flight WebGLSync and clears references on webglcontextlost', () => {
      const { loop, gl, onContextLostChange } = createRenderLoopHarness();
      const finishCb = vi.fn();

      loop.afterDraw(finishCb);
      expect(loop.getActiveFenceSync()).toBe(gl.syncToken);

      const preventDefault = vi.fn();
      loop.handleContextLost({ preventDefault } as unknown as Event);

      expect(preventDefault).toHaveBeenCalledTimes(1);
      expect(onContextLostChange).toHaveBeenCalledWith(true);
      expect(gl.deleteSync).toHaveBeenCalledTimes(1);
      expect(gl.deleteSync).toHaveBeenCalledWith(gl.syncToken);
      expect(loop.getActiveFenceSync()).toBeNull();
      expect(loop.getActiveFenceGl()).toBeNull();

      // Subsequent dispose must not call deleteSync a second time
      loop.dispose();
      expect(gl.deleteSync).toHaveBeenCalledTimes(1);
    });

    it('rebuilds resources, marks materials dirty, and resumes rendering on webglcontextrestored', () => {
      const {
        loop,
        fakeWindow,
        onMaterialsDirty,
        onContextLostChange,
        onContextRestoredResources,
      } = createRenderLoopHarness();

      onMaterialsDirty.mockClear();
      loop.handleContextLost({ preventDefault: vi.fn() } as unknown as Event);
      loop.handleContextRestored();

      expect(onContextLostChange).toHaveBeenLastCalledWith(false);
      expect(onContextRestoredResources).toHaveBeenCalledTimes(1);
      expect(onMaterialsDirty).toHaveBeenCalled();
      expect(fakeWindow.requestAnimationFrame).toHaveBeenCalledTimes(1);

      loop.dispose();
    });
  });
});
