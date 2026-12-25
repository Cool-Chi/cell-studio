import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ViewportRenderLoop } from '../../src/renderer/ViewportRenderLoop';
import type { ShadingStyle } from '../../src/viewer';

function createFakeDomTarget() {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  return {
    addEventListener: vi.fn((type: string, cb: (event: unknown) => void) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(cb);
    }),
    removeEventListener: vi.fn((type: string, cb: (event: unknown) => void) => {
      listeners.get(type)?.delete(cb);
    }),
    emit: (type: string, event: unknown = {}) => {
      for (const cb of listeners.get(type) ?? []) {
        cb(event);
      }
    },
    listenerCount: (type: string) => listeners.get(type)?.size ?? 0,
  };
}

function setupRenderLoopTestEnv(options?: {
  isSoftwareGl?: boolean;
  useWebGL2?: boolean;
  initialVisibility?: 'visible' | 'hidden';
  shadingStyle?: ShadingStyle;
}) {
  vi.useFakeTimers();

  const isSoftwareGl = options?.isSoftwareGl ?? true;
  const useWebGL2 = options?.useWebGL2 ?? true;
  let shadingStyle: ShadingStyle = options?.shadingStyle ?? 'standard';
  let contextLostFlag = false;

  class FakeWebGL2RenderingContext {
    readonly SYNC_GPU_COMMANDS_COMPLETE = 0x9117;
    readonly SYNC_STATUS = 0x9114;
    readonly UNSIGNALED = 0x9118;
    readonly SIGNALED = 0x9119;
    readonly NO_ERROR = 0;
    readonly syncToken = { id: 'sync-token' } as unknown as WebGLSync;
    syncStatus = this.UNSIGNALED;
    readonly fenceSync = vi.fn(() => this.syncToken);
    readonly flush = vi.fn();
    readonly getSyncParameter = vi.fn(() => this.syncStatus);
    readonly deleteSync = vi.fn();
    readonly isContextLost = vi.fn(() => contextLostFlag);
    readonly getExtension = vi.fn(() => null);
    readonly getError = vi.fn(() => this.NO_ERROR);
  }

  if (useWebGL2) {
    Object.defineProperty(globalThis, 'WebGL2RenderingContext', {
      value: FakeWebGL2RenderingContext,
      configurable: true,
      writable: true,
    });
  } else {
    delete (globalThis as Record<string, unknown>).WebGL2RenderingContext;
  }

  let rafSeq = 0;
  const rafQueue = new Map<number, FrameRequestCallback>();
  const winTarget = createFakeDomTarget();
  const docTarget = createFakeDomTarget();

  let visibilityState: 'visible' | 'hidden' = options?.initialVisibility ?? 'visible';
  Object.defineProperty(globalThis, 'document', {
    value: {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: docTarget.addEventListener,
      removeEventListener: docTarget.removeEventListener,
    },
    configurable: true,
    writable: true,
  });

  const fakeWindow = {
    setTimeout: (cb: () => void, ms: number) => globalThis.setTimeout(cb, ms),
    clearTimeout: (id: number) => globalThis.clearTimeout(id),
    requestAnimationFrame: vi.fn((cb: FrameRequestCallback) => {
      rafSeq += 1;
      rafQueue.set(rafSeq, cb);
      return rafSeq;
    }),
    cancelAnimationFrame: vi.fn((id: number) => {
      rafQueue.delete(id);
    }),
    addEventListener: winTarget.addEventListener,
    removeEventListener: winTarget.removeEventListener,
  };
  Object.defineProperty(globalThis, 'window', {
    value: fakeWindow,
    configurable: true,
    writable: true,
  });

  const gl = new FakeWebGL2RenderingContext();
  const gl1 = {
    isContextLost: vi.fn(() => contextLostFlag),
    getExtension: vi.fn(() => null),
    getError: vi.fn(() => 0),
  };

  const dom = createFakeDomTarget();
  const renderer = {
    getContext: () => (useWebGL2 ? gl : gl1),
    domElement: dom,
    toneMapping: THREE.NoToneMapping,
    toneMappingExposure: 1,
    render: vi.fn(),
  } as unknown as THREE.WebGLRenderer;

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-8, 8, 8, -8, -500, 500);
  const target = new THREE.Vector3(1, 2, 3);

  let transitioning = false;
  let damped = false;
  let dampingEnabled = !isSoftwareGl;

  const syncDynamicVisuals = vi.fn();
  const onMaterialsDirty = vi.fn();
  const onCameraQuaternionChange = vi.fn();
  const onFrameRendered = vi.fn();
  const onDocumentHidden = vi.fn();
  const onContextLostChange = vi.fn();
  const onContextRestoredResources = vi.fn();

  const loop = new ViewportRenderLoop({
    renderer,
    scene,
    isSoftwareGl,
    getShadingStyle: () => shadingStyle,
    getActiveCamera: () => camera,
    getControlsTarget: () => target,
    stepCameraTransition: () => transitioning,
    updateControls: () => damped,
    isDampingEnabled: () => dampingEnabled,
    syncDynamicVisuals,
    onMaterialsDirty,
    onCameraQuaternionChange,
    onFrameRendered,
    onDocumentHidden,
    onContextLostChange,
    onContextRestoredResources,
  });

  const flushNextRaf = (now = 16) => {
    const first = rafQueue.entries().next();
    if (first.done) return false;
    const [id, cb] = first.value;
    rafQueue.delete(id);
    cb(now);
    return true;
  };

  return {
    loop,
    gl,
    dom,
    docTarget,
    winTarget,
    fakeWindow,
    renderer,
    scene,
    camera,
    target,
    flushNextRaf,
    pendingRafCount: () => rafQueue.size,
    setVisibility: (next: 'visible' | 'hidden') => {
      visibilityState = next;
    },
    setContextLostFlag: (lost: boolean) => {
      contextLostFlag = lost;
    },
    setShadingStyle: (next: ShadingStyle) => {
      shadingStyle = next;
    },
    setFrameLoopFlags: (opts: { transitioning?: boolean; damped?: boolean; dampingEnabled?: boolean }) => {
      if (opts.transitioning !== undefined) transitioning = opts.transitioning;
      if (opts.damped !== undefined) damped = opts.damped;
      if (opts.dampingEnabled !== undefined) dampingEnabled = opts.dampingEnabled;
    },
    syncDynamicVisuals,
    onMaterialsDirty,
    onCameraQuaternionChange,
    onFrameRendered,
    onDocumentHidden,
    onContextLostChange,
    onContextRestoredResources,
  };
}

describe('ViewportRenderLoop lifecycle, deduplication, and fenceSync', () => {
  const originalWebGL2 = globalThis.WebGL2RenderingContext;
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;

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
    if (originalDocument === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    } else {
      Object.defineProperty(globalThis, 'document', {
        value: originalDocument,
        configurable: true,
        writable: true,
      });
    }
  });

  it('deduplicates same-frame requestRender calls and schedules a single follow-up when dirtied mid-frame', () => {
    const env = setupRenderLoopTestEnv({ isSoftwareGl: false });

    // 3 rapid calls before RAF fires must collapse into a single RAF + single render
    env.loop.requestRender();
    env.loop.requestRender();
    env.loop.requestRender();

    expect(env.fakeWindow.requestAnimationFrame).toHaveBeenCalledTimes(1);
    expect(env.pendingRafCount()).toBe(1);

    expect(env.flushNextRaf(16)).toBe(true);
    expect(env.renderer.render).toHaveBeenCalledTimes(1);
    expect(env.onFrameRendered).toHaveBeenCalledTimes(1);
    expect(env.fakeWindow.requestAnimationFrame).toHaveBeenCalledTimes(1);
    expect(env.pendingRafCount()).toBe(0);

    // Calling requestRender() mid-frame (during onFrameRendered) sets renderDirty -> queues 1 follow-up RAF
    env.onFrameRendered.mockImplementationOnce(() => {
      env.loop.requestRender();
      env.loop.requestRender();
    });
    env.loop.requestRender();
    expect(env.fakeWindow.requestAnimationFrame).toHaveBeenCalledTimes(2);
    expect(env.flushNextRaf(32)).toBe(true);
    expect(env.renderer.render).toHaveBeenCalledTimes(2);
    expect(env.fakeWindow.requestAnimationFrame).toHaveBeenCalledTimes(3);

    // Follow-up RAF completes cleanly with no further dirty flag -> stops requesting frames
    expect(env.flushNextRaf(48)).toBe(true);
    expect(env.renderer.render).toHaveBeenCalledTimes(3);
    expect(env.fakeWindow.requestAnimationFrame).toHaveBeenCalledTimes(3);

    // Camera transition or active damping continues requesting frames until settled
    env.setFrameLoopFlags({ transitioning: true });
    env.loop.requestRender();
    env.flushNextRaf(64);
    expect(env.fakeWindow.requestAnimationFrame).toHaveBeenCalledTimes(5);

    env.setFrameLoopFlags({ transitioning: false, damped: true, dampingEnabled: true });
    env.flushNextRaf(80);
    expect(env.fakeWindow.requestAnimationFrame).toHaveBeenCalledTimes(6);

    env.setFrameLoopFlags({ damped: false });
    env.flushNextRaf(96);
    expect(env.fakeWindow.requestAnimationFrame).toHaveBeenCalledTimes(6);

    env.loop.dispose();
  });

  it('throttles software-GL render loop via afterDraw and supports WebGL1 fallback without fenceSync', () => {
    // 1. Software WebGL2: requestRender arriving while fenceSync is in-flight queues one follow-up frame
    const sw2 = setupRenderLoopTestEnv({ isSoftwareGl: true, useWebGL2: true });
    sw2.loop.requestRender();
    expect(sw2.flushNextRaf(16)).toBe(true);
    expect(sw2.gl.fenceSync).toHaveBeenCalledTimes(1);

    // Extra requestRender while busy waiting for fenceSync sets renderDirty
    sw2.loop.requestRender();
    sw2.loop.requestRender();
    expect(sw2.fakeWindow.requestAnimationFrame).toHaveBeenCalledTimes(1);

    // Signal fence and complete 40ms pacing delay -> queues exactly one follow-up RAF
    sw2.gl.syncStatus = sw2.gl.SIGNALED;
    vi.advanceTimersByTime(8);
    vi.advanceTimersByTime(40);
    expect(sw2.fakeWindow.requestAnimationFrame).toHaveBeenCalledTimes(2);
    sw2.loop.dispose();

    // 2. Software WebGL1 fallback (no WebGL2RenderingContext) uses 40ms timer without fenceSync
    const sw1 = setupRenderLoopTestEnv({ isSoftwareGl: true, useWebGL2: false });
    const done = vi.fn();
    sw1.loop.afterDraw(done);
    expect(sw1.loop.getActiveFenceSync()).toBeNull();
    vi.advanceTimersByTime(39);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalledTimes(1);
    sw1.loop.dispose();
  });

  it('polls WebGLSync until SIGNALED or timeout, deletes sync once, and invokes callback', () => {
    const env = setupRenderLoopTestEnv({ isSoftwareGl: true, useWebGL2: true });
    const done = vi.fn();

    env.loop.afterDraw(done);
    expect(env.gl.fenceSync).toHaveBeenCalledTimes(1);
    expect(env.gl.flush).toHaveBeenCalledTimes(1);
    expect(env.loop.getActiveFenceSync()).toBe(env.gl.syncToken);

    // First poll at 8ms: still UNSIGNALED -> keeps polling
    vi.advanceTimersByTime(8);
    expect(env.gl.getSyncParameter).toHaveBeenCalledTimes(1);
    expect(env.gl.deleteSync).not.toHaveBeenCalled();
    expect(done).not.toHaveBeenCalled();

    // Signal fence and advance 8ms -> deletes sync once and schedules 40ms callback
    env.gl.syncStatus = env.gl.SIGNALED;
    vi.advanceTimersByTime(8);
    expect(env.gl.deleteSync).toHaveBeenCalledTimes(1);
    expect(env.gl.deleteSync).toHaveBeenCalledWith(env.gl.syncToken);
    expect(env.loop.getActiveFenceSync()).toBeNull();
    expect(done).not.toHaveBeenCalled();

    vi.advanceTimersByTime(40);
    expect(done).toHaveBeenCalledTimes(1);

    // Timeout fallback (200ms) releases sync even if GPU stays UNSIGNALED
    env.gl.syncStatus = env.gl.UNSIGNALED;
    const doneTimeout = vi.fn();
    env.loop.afterDraw(doneTimeout);
    vi.advanceTimersByTime(210);
    expect(env.gl.deleteSync).toHaveBeenCalledTimes(2);
    expect(env.loop.getActiveFenceSync()).toBeNull();
    vi.advanceTimersByTime(40);
    expect(doneTimeout).toHaveBeenCalledTimes(1);

    env.loop.dispose();
    // Dispose after already released must not call deleteSync again
    expect(env.gl.deleteSync).toHaveBeenCalledTimes(2);
  });

  it('deletes an in-flight WebGLSync and clears references when dispose() interrupts polling', () => {
    const env = setupRenderLoopTestEnv({ isSoftwareGl: true, useWebGL2: true });
    const finishCb = vi.fn();

    env.loop.afterDraw(finishCb);
    expect(env.gl.fenceSync).toHaveBeenCalledTimes(1);
    expect(env.loop.getActiveFenceSync()).toBe(env.gl.syncToken);
    expect(env.gl.deleteSync).not.toHaveBeenCalled();

    env.loop.dispose();

    expect(env.gl.deleteSync).toHaveBeenCalledTimes(1);
    expect(env.gl.deleteSync).toHaveBeenCalledWith(env.gl.syncToken);
    expect(env.loop.getActiveFenceSync()).toBeNull();
    expect(env.loop.getActiveFenceGl()).toBeNull();

    // Repeated dispose or advancing timers must not double-delete or invoke finishCb
    env.loop.dispose();
    vi.advanceTimersByTime(500);
    expect(env.gl.deleteSync).toHaveBeenCalledTimes(1);
    expect(finishCb).not.toHaveBeenCalled();
  });

  it('aborts fenceSync polling cleanly when WebGL context becomes lost mid-poll', () => {
    const env = setupRenderLoopTestEnv({ isSoftwareGl: true, useWebGL2: true });
    const done = vi.fn();

    env.loop.afterDraw(done);
    env.setContextLostFlag(true);
    vi.advanceTimersByTime(100);

    expect(env.gl.deleteSync).toHaveBeenCalledTimes(1);
    expect(env.loop.getActiveFenceSync()).toBeNull();
    expect(done).not.toHaveBeenCalled();

    env.loop.dispose();
    expect(env.gl.deleteSync).toHaveBeenCalledTimes(1);
  });

  it('locks rendering on webglcontextlost and unlocks + resumes on webglcontextrestored', () => {
    const env = setupRenderLoopTestEnv({ isSoftwareGl: false });
    env.onMaterialsDirty.mockClear();

    const preventDefault = vi.fn();
    env.dom.emit('webglcontextlost', { preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(env.loop.isContextUnavailable()).toBe(true);
    expect(env.onContextLostChange).toHaveBeenCalledWith(true);

    // Rendering & environment rebuild are blocked while context is lost
    env.loop.requestRender();
    env.loop.renderImmediate();
    expect(env.fakeWindow.requestAnimationFrame).not.toHaveBeenCalled();
    expect(env.renderer.render).not.toHaveBeenCalled();
    expect(env.loop.rebuildEnvironment()).toBe(false);

    // Context restored unlocks, marks materials dirty, and reschedules render
    env.dom.emit('webglcontextrestored');
    expect(env.loop.isContextUnavailable()).toBe(false);
    expect(env.onContextLostChange).toHaveBeenLastCalledWith(false);
    expect(env.onContextRestoredResources).toHaveBeenCalledTimes(1);
    expect(env.onMaterialsDirty).toHaveBeenCalledTimes(1);
    expect(env.fakeWindow.requestAnimationFrame).toHaveBeenCalledTimes(1);

    env.loop.dispose();
  });

  it('handles visibilitychange and pageshow PMREM rebuild scheduling and pointer cleanup', () => {
    const env = setupRenderLoopTestEnv({
      isSoftwareGl: false,
      initialVisibility: 'hidden',
    });
    const rebuildSpy = vi.spyOn(env.loop, 'rebuildEnvironment');

    // Initialized while hidden -> defers PMREM rebuild until visible
    expect(env.fakeWindow.requestAnimationFrame).not.toHaveBeenCalled();

    env.setVisibility('hidden');
    env.docTarget.emit('visibilitychange');
    expect(env.onDocumentHidden).toHaveBeenCalledTimes(1);
    expect(rebuildSpy).not.toHaveBeenCalled();

    env.setVisibility('visible');
    env.docTarget.emit('visibilitychange');
    expect(rebuildSpy).toHaveBeenCalledTimes(1);
    expect(env.fakeWindow.requestAnimationFrame).toHaveBeenCalledTimes(1);
    env.flushNextRaf(16);

    // pageshow with persisted=true triggers PMREM rebuild + requestRender
    env.winTarget.emit('pageshow', { persisted: true });
    expect(rebuildSpy).toHaveBeenCalledTimes(2);
    expect(env.fakeWindow.requestAnimationFrame).toHaveBeenCalledTimes(2);
    env.flushNextRaf(32);

    // If context is lost, visibilitychange/pageshow do not schedule render or rebuild
    env.dom.emit('webglcontextlost', { preventDefault: vi.fn() });
    env.setVisibility('hidden');
    env.docTarget.emit('visibilitychange');
    env.setVisibility('visible');
    env.docTarget.emit('visibilitychange');
    env.winTarget.emit('pageshow', { persisted: true });
    expect(rebuildSpy).toHaveBeenCalledTimes(2);
    expect(env.fakeWindow.requestAnimationFrame).toHaveBeenCalledTimes(2);

    env.loop.dispose();
    expect(env.dom.listenerCount('webglcontextlost')).toBe(0);
    expect(env.dom.listenerCount('webglcontextrestored')).toBe(0);
    expect(env.docTarget.listenerCount('visibilitychange')).toBe(0);
    expect(env.winTarget.listenerCount('pageshow')).toBe(0);
  });

  it('updates headlamp direction from camera quaternion and tone mapping on shading changes', () => {
    const env = setupRenderLoopTestEnv({ isSoftwareGl: false, shadingStyle: 'standard' });
    env.onMaterialsDirty.mockClear();

    // Rotate camera 90 deg around Y -> key light rotates with camera around controls target
    env.camera.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    env.loop.renderImmediate();
    expect(env.renderer.render).toHaveBeenCalledTimes(1);
    expect(env.onCameraQuaternionChange).toHaveBeenCalledWith(env.camera.quaternion);
    expect(env.syncDynamicVisuals).toHaveBeenCalledWith(true);

    // Switching from standard (NoToneMapping) to glossy (NeutralToneMapping) triggers onMaterialsDirty
    env.setShadingStyle('glossy');
    env.loop.syncLightingForShadingStyle();
    expect(env.renderer.toneMapping).toBe(THREE.NeutralToneMapping);
    expect(env.onMaterialsDirty).toHaveBeenCalledTimes(1);

    env.loop.dispose();
  });
});
