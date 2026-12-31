import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Mat3 } from '../../src/core';
import { ViewportCameraController } from '../../src/renderer/ViewportCameraController';
import { collectAtomsInScreenRect } from '../../src/renderer/ViewportPicking';
import {
  orthoHalfHeightFromPerspective,
  perspectiveDistanceFromOrtho,
  type RenderAtomInstance,
} from '../../src/viewer';

function createCameraHarness(options?: {
  width?: number;
  height?: number;
  isSoftwareGl?: boolean;
}) {
  let width = options?.width ?? 800;
  let height = options?.height ?? 600;
  const isSoftwareGl = options?.isSoftwareGl ?? false;

  const containerListeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  const domListeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  const rootListeners = new Map<string, Set<EventListenerOrEventListenerObject>>();

  const makeRegistry = (map: Map<string, Set<EventListenerOrEventListenerObject>>) => ({
    addEventListener: vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
      let set = map.get(type);
      if (!set) {
        set = new Set();
        map.set(type, set);
      }
      set.add(listener);
    }),
    removeEventListener: vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
      map.get(type)?.delete(listener);
    }),
  });

  const rootNode = makeRegistry(rootListeners);
  const domRegistry = makeRegistry(domListeners);
  const containerRegistry = makeRegistry(containerListeners);

  const container = {
    get clientWidth() {
      return width;
    },
    get clientHeight() {
      return height;
    },
    ...containerRegistry,
  } as unknown as HTMLElement;

  const domElement = {
    get clientWidth() {
      return width;
    },
    get clientHeight() {
      return height;
    },
    style: { touchAction: '' },
    getRootNode: () => rootNode,
    ...domRegistry,
  } as unknown as HTMLElement;

  const onRequestRender = vi.fn();
  const controller = new ViewportCameraController(
    container,
    domElement,
    isSoftwareGl,
    onRequestRender,
  );

  return {
    controller,
    onRequestRender,
    domElement,
    domListeners,
    setSize: (w: number, h: number) => {
      width = w;
      height = h;
    },
  };
}

describe('ViewportCameraController', () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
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

  describe('projection switching and camera state round-trip', () => {
    it('initializes in orthographic mode and switches seamlessly between ortho and perspective', () => {
      const { controller, onRequestRender } = createCameraHarness({
        width: 1000,
        height: 500,
        isSoftwareGl: false,
      });

      expect(controller.getActiveCamera()).toBe(controller.getOrthoCamera());
      expect(controller.isDampingEnabled()).toBe(true);

      controller.resetView([1, 2, 3], 4);
      onRequestRender.mockClear();

      const orthoHalfBefore = controller.getOrthoHalfHeight();
      const orthoPosBefore = controller.getOrthoCamera().position.clone();

      // Switch to perspective: preserves view direction & scales distance for matching framing
      controller.setProjection('perspective');
      expect(controller.getActiveCamera()).toBe(controller.getPerspCamera());
      expect(onRequestRender).toHaveBeenCalledTimes(1);

      const expectedDist = perspectiveDistanceFromOrtho(
        orthoHalfBefore,
        controller.getPerspCamera().fov,
      );
      const actualDist = controller
        .getPerspCamera()
        .position.distanceTo(controller.getControlsTarget());
      expect(actualDist).toBeCloseTo(expectedDist, 5);

      const expectedDir = orthoPosBefore.clone().sub(controller.getControlsTarget()).normalize();
      const actualDir = controller
        .getPerspCamera()
        .position.clone()
        .sub(controller.getControlsTarget())
        .normalize();
      expect(actualDir.distanceTo(expectedDir)).toBeLessThan(1e-5);

      // Duplicate call is a no-op
      controller.setProjection('perspective');
      expect(onRequestRender).toHaveBeenCalledTimes(1);

      // Switch back to orthographic: recovers matching orthoHalfHeight
      controller.setProjection('orthographic');
      expect(controller.getActiveCamera()).toBe(controller.getOrthoCamera());
      expect(onRequestRender).toHaveBeenCalledTimes(2);
      const expectedHalfH = orthoHalfHeightFromPerspective(
        actualDist,
        controller.getPerspCamera().fov,
      );
      expect(controller.getOrthoHalfHeight()).toBeCloseTo(expectedHalfH, 5);
      expect(controller.getOrthoCamera().zoom).toBe(1);

      controller.dispose();
    });

    it('round-trips CameraSnapshotState accurately for both projections and normalizes edge inputs', () => {
      const { controller } = createCameraHarness({ width: 800, height: 600 });

      const perspState = {
        position: [10, 12, 18] as const,
        target: [1, -2, 3] as const,
        up: [0, 0, 1] as const,
        projection: 'perspective' as const,
        orthoHalfHeight: 6.5,
        fov: 45,
      };
      controller.setCameraState(perspState);
      const restoredPersp = controller.getCameraState();
      expect(restoredPersp.projection).toBe('perspective');
      expect(restoredPersp.fov).toBeCloseTo(45, 6);
      expect(restoredPersp.orthoHalfHeight).toBeCloseTo(6.5, 6);
      expect(restoredPersp.position[0]).toBeCloseTo(10, 5);
      expect(restoredPersp.position[1]).toBeCloseTo(12, 5);
      expect(restoredPersp.position[2]).toBeCloseTo(18, 5);
      expect(restoredPersp.target).toEqual([1, -2, 3]);
      expect(Math.hypot(...restoredPersp.up)).toBeCloseTo(1, 5);

      // Test orthographic zoom incorporation and extreme value clamping
      controller.setCameraState({
        position: [0, 0, 20],
        target: [0, 0, 0],
        up: [0, 0, 0], // degenerate zero vector falls back to (0, 1, 0)
        projection: 'orthographic',
        orthoHalfHeight: 0.01, // clamped to >= 0.1
        fov: 300, // clamped to <= 175
      });

      const clampedState = controller.getCameraState();
      expect(clampedState.projection).toBe('orthographic');
      expect(clampedState.orthoHalfHeight).toBeCloseTo(0.1, 6);
      expect(clampedState.fov).toBe(175);
      expect(clampedState.up[0]).toBeCloseTo(0, 6);
      expect(clampedState.up[1]).toBeCloseTo(1, 6);
      expect(clampedState.up[2]).toBeCloseTo(0, 6);

      // Effective orthoHalfHeight scales inversely with orthoCamera.zoom
      controller.setCameraState({
        position: [0, 0, 20],
        target: [0, 0, 0],
        up: [0, 1, 0],
        projection: 'orthographic',
        orthoHalfHeight: 8,
        fov: 40,
      });
      controller.getOrthoCamera().zoom = 2;
      expect(controller.getCameraState().orthoHalfHeight).toBeCloseTo(4, 6);

      controller.dispose();
    });
  });

  describe('viewportBottomInset and zero-dimension projection safety', () => {
    it('computes effective visible height and applies/clears viewOffset cleanly', () => {
      const { controller, onRequestRender } = createCameraHarness({
        width: 400,
        height: 800,
      });
      onRequestRender.mockClear();

      expect(controller.getEffectiveVisibleHeight(800)).toBe(800);
      expect(controller.setViewportBottomInset(0)).toBe(false);
      expect(controller.setViewportBottomInset(-25)).toBe(false);
      expect(controller.setViewportBottomInset(Number.NaN)).toBe(false);

      // Apply 300px bottom sheet inset (returns true so CrystalViewport schedules render)
      expect(controller.setViewportBottomInset(300)).toBe(true);
      expect(onRequestRender).not.toHaveBeenCalled();
      expect(controller.getEffectiveVisibleHeight(800)).toBe(500);

      const persp = controller.getPerspCamera();
      const ortho = controller.getOrthoCamera();
      expect(persp.aspect).toBeCloseTo(400 / 500, 6);
      expect(persp.view?.enabled).toBe(true);
      expect(persp.view?.fullWidth).toBe(400);
      expect(persp.view?.fullHeight).toBe(500);
      expect(persp.view?.width).toBe(400);
      expect(persp.view?.height).toBe(800);
      expect(ortho.view?.enabled).toBe(true);
      expect(ortho.right - ortho.left).toBeCloseTo(2 * controller.getOrthoHalfHeight() * (400 / 500), 6);

      // Sub-0.25px jitter is ignored
      expect(controller.setViewportBottomInset(300.1)).toBe(false);

      // Oversized inset leaves at least 120px visible when totalHeight > 120
      expect(controller.getEffectiveVisibleHeight(200)).toBe(120);

      // Portrait framing via resetView expands orthoHalfHeight to fit horizontal span
      controller.resetView([0, 0, 0], 5);
      expect(controller.getOrthoHalfHeight()).toBeCloseTo((5 * 1.32) / (400 / 500), 5);
      expect(onRequestRender).toHaveBeenCalledTimes(2);

      // Clearing inset disables viewOffset
      expect(controller.setViewportBottomInset(0)).toBe(true);
      expect(persp.view?.enabled).toBe(false);
      expect(ortho.view?.enabled).toBe(false);
      expect(persp.aspect).toBeCloseTo(400 / 800, 6);

      controller.dispose();
    });

    it('guards against zero or negative container dimensions without NaN or Infinity', () => {
      const { controller, setSize } = createCameraHarness({ width: 0, height: 0 });

      expect(controller.getEffectiveVisibleHeight(0)).toBe(1);
      expect(controller.getEffectiveVisibleHeight(-50)).toBe(1);

      setSize(0, 0);
      controller.setViewportBottomInset(200);
      controller.applyCameraProjection(0, 0);

      const persp = controller.getPerspCamera();
      const ortho = controller.getOrthoCamera();
      expect(Number.isFinite(persp.aspect)).toBe(true);
      expect(persp.aspect).toBe(1);
      expect(ortho.projectionMatrix.elements.every(Number.isFinite)).toBe(true);
      expect(persp.projectionMatrix.elements.every(Number.isFinite)).toBe(true);

      controller.dispose();
    });

    it('toggles OrbitControls enabled state cleanly via setControlsEnabled and isControlsEnabled', () => {
      const { controller } = createCameraHarness({ width: 800, height: 600 });

      expect(controller.isControlsEnabled()).toBe(true);
      controller.setControlsEnabled(false);
      expect(controller.isControlsEnabled()).toBe(false);
      controller.setControlsEnabled(true);
      expect(controller.isControlsEnabled()).toBe(true);

      controller.dispose();
    });

    it('preserves collectAtomsInScreenRect accuracy under mobile setViewportBottomInset for both ortho and perspective cameras', () => {
      // Canvas 400x800 with 300px bottom sheet inset => visible area is top 400x500.
      // Camera setViewOffset(fullWidth=400, fullHeight=500, x=0, y=0, width=400, height=800)
      // maps camera center (0,0,0) to screen y = 500 / 2 = 250px (NOT 800 / 2 = 400px).
      const { controller } = createCameraHarness({ width: 400, height: 800 });
      controller.setCameraState({
        position: [0, 0, 20],
        target: [0, 0, 0],
        up: [0, 1, 0],
        projection: 'orthographic',
        orthoHalfHeight: 5,
        fov: 40,
      });
      controller.setViewportBottomInset(300);

      const centerAtom: RenderAtomInstance = {
        instanceKey: '0:0,0,0',
        atomIndex: 0,
        atomId: 'center-atom',
        element: 'Pb',
        rawLabel: 'Pb',
        cart: [0, 0, 0],
        frac: [0, 0, 0],
        imageShift: [0, 0, 0],
        radius: 0.5,
        colorHex: '#575961',
        isBoundaryImage: false,
        isSelected: false,
        isFixed: false,
      };
      const scratch = new THREE.Vector3();

      // Orthographic camera: hits shifted center around (200, 250), misses unshifted center (200, 400)
      expect(
        collectAtomsInScreenRect(
          [centerAtom],
          { minX: 180, minY: 230, maxX: 220, maxY: 270 },
          400,
          800,
          controller.getActiveCamera(),
          scratch,
        ),
      ).toEqual(['center-atom']);
      expect(
        collectAtomsInScreenRect(
          [centerAtom],
          { minX: 180, minY: 380, maxX: 220, maxY: 420 },
          400,
          800,
          controller.getActiveCamera(),
          scratch,
        ),
      ).toEqual([]);

      // Perspective camera with same 300px bottom sheet inset: also projects (0,0,0) to (200, 250)
      controller.setProjection('perspective');
      expect(
        collectAtomsInScreenRect(
          [centerAtom],
          { minX: 180, minY: 230, maxX: 220, maxY: 270 },
          400,
          800,
          controller.getActiveCamera(),
          scratch,
        ),
      ).toEqual(['center-atom']);
      expect(
        collectAtomsInScreenRect(
          [centerAtom],
          { minX: 180, minY: 380, maxX: 220, maxY: 420 },
          400,
          800,
          controller.getActiveCamera(),
          scratch,
        ),
      ).toEqual([]);

      controller.dispose();
    });
  });

  describe('alignToAxis and stepTransition', () => {
    const triclinicLattice: Mat3 = [
      [5.0, 0.0, 0.0],
      [1.2, 6.0, 0.0],
      [0.4, 0.8, 7.0],
    ];
    const center: readonly [number, number, number] = [2.0, 3.0, 3.5];

    it('transitions smoothly and converges to direct and reciprocal axis poses', () => {
      Object.defineProperty(globalThis, 'window', {
        value: {
          matchMedia: vi.fn(() => ({ matches: false })),
        },
        configurable: true,
        writable: true,
      });

      const { controller, onRequestRender } = createCameraHarness({ isSoftwareGl: false });
      controller.resetView(center, 5);
      const startDistance = controller
        .getActiveCamera()
        .position.distanceTo(controller.getControlsTarget());

      // Align along +a* (normal to a2 x a3)
      onRequestRender.mockClear();
      controller.alignToAxis('+a*', triclinicLattice, center);
      expect(onRequestRender).toHaveBeenCalledTimes(1);

      // Step transition iteratively until convergence
      const baseTime = performance.now();
      let stillRunning = true;
      let steps = 0;
      let prevDistToEnd = Infinity;

      // Cross product a2 x a3 for +a*
      const a2 = new THREE.Vector3(...triclinicLattice[1]);
      const a3 = new THREE.Vector3(...triclinicLattice[2]);
      const expectedDir = new THREE.Vector3().crossVectors(a2, a3).normalize();
      const expectedPos = new THREE.Vector3(...center).addScaledVector(expectedDir, startDistance);

      while (stillRunning && steps < 100) {
        steps += 1;
        stillRunning = controller.stepTransition(baseTime + steps * 50);
        const distToEnd = controller.getActiveCamera().position.distanceTo(expectedPos);
        expect(distToEnd).toBeLessThanOrEqual(prevDistToEnd + 1e-6);
        prevDistToEnd = distToEnd;
      }

      expect(stillRunning).toBe(false);
      expect(controller.getActiveCamera().position.distanceTo(expectedPos)).toBeLessThan(1e-6);
      expect(controller.getControlsTarget().distanceTo(new THREE.Vector3(...center))).toBeLessThan(
        1e-6,
      );
      // Subsequent step after convergence returns false
      expect(controller.stepTransition(baseTime + 9999)).toBe(false);

      // Verify +b uses fallback up = (0, 0, 1) when nearly collinear with Y, and aligns along a2
      const orthoLattice: Mat3 = [
        [5, 0, 0],
        [0, 6, 0],
        [0, 0, 7],
      ];
      controller.alignToAxis('+b', orthoLattice, [0, 0, 0]);
      let bSteps = 0;
      while (controller.stepTransition(baseTime + 10000 + ++bSteps * 50) && bSteps < 100) {
        // advance
      }
      expect(controller.getActiveCamera().up.z).toBeCloseTo(1, 5);
      expect(controller.getActiveCamera().position.y).toBeGreaterThan(0);

      controller.dispose();
    });

    it('snaps immediately on software WebGL or prefers-reduced-motion and cancels on user drag start', () => {
      // 1. Software WebGL immediate snap for a, b, c, a*, b*, c*
      const sw = createCameraHarness({ isSoftwareGl: true });
      expect(sw.controller.isDampingEnabled()).toBe(false);
      sw.controller.resetView(center, 4);

      for (const preset of ['+a', '-a', '+b', '-b', '+c', '-c', '+a*', '-b*', '+c*'] as const) {
        sw.controller.alignToAxis(preset, triclinicLattice, center);
        expect(sw.controller.stepTransition(performance.now() + 16)).toBe(false);
      }

      const camPosAfterC = sw.controller.getActiveCamera().position.clone();
      const dirC = camPosAfterC.sub(new THREE.Vector3(...center)).normalize();
      expect(dirC.z).toBeGreaterThan(0.99);
      sw.controller.dispose();

      // 2. Reduced motion immediate snap on hardware GL
      Object.defineProperty(globalThis, 'window', {
        value: {
          matchMedia: vi.fn(() => ({ matches: true })),
        },
        configurable: true,
        writable: true,
      });
      const reduced = createCameraHarness({ isSoftwareGl: false });
      reduced.controller.resetView(center, 4);
      reduced.controller.alignToAxis('+a', triclinicLattice, center);
      expect(reduced.controller.stepTransition(performance.now() + 16)).toBe(false);
      expect(reduced.controller.getActiveCamera().position.x).toBeGreaterThan(center[0]);
      reduced.controller.dispose();

      // 3. Hardware transition cancelled when OrbitControls emits 'start'
      Object.defineProperty(globalThis, 'window', {
        value: {
          matchMedia: vi.fn(() => ({ matches: false })),
        },
        configurable: true,
        writable: true,
      });
      const hw = createCameraHarness({ isSoftwareGl: false });
      hw.controller.resetView(center, 4);
      hw.controller.alignToAxis('+c', triclinicLattice, center);
      expect(hw.controller.stepTransition(performance.now() + 16)).toBe(true);
      // Simulate user pointer interaction starting OrbitControls drag via internal controls listener
      const controls = (hw.controller as unknown as { controls: THREE.EventDispatcher }).controls;
      controls.dispatchEvent({ type: 'start' } as never);
      expect(hw.controller.stepTransition(performance.now() + 32)).toBe(false);
      hw.controller.dispose();
    });

    it('aligns accurately to all direct (a, b, c) and reciprocal (a*, b*, c*) crystallographic axes', () => {
      const sw = createCameraHarness({ isSoftwareGl: true });
      sw.controller.resetView(center, 5);

      const a1 = new THREE.Vector3(...triclinicLattice[0]);
      const a2 = new THREE.Vector3(...triclinicLattice[1]);
      const a3 = new THREE.Vector3(...triclinicLattice[2]);
      const expectedDirs: Record<
        '+a' | '-a' | '+b' | '-b' | '+c' | '-c' | '+a*' | '-a*' | '+b*' | '-b*' | '+c*' | '-c*',
        THREE.Vector3
      > = {
        '+a': a1.clone().normalize(),
        '-a': a1.clone().negate().normalize(),
        '+b': a2.clone().normalize(),
        '-b': a2.clone().negate().normalize(),
        '+c': a3.clone().normalize(),
        '-c': a3.clone().negate().normalize(),
        '+a*': new THREE.Vector3().crossVectors(a2, a3).normalize(),
        '-a*': new THREE.Vector3().crossVectors(a2, a3).negate().normalize(),
        '+b*': new THREE.Vector3().crossVectors(a3, a1).normalize(),
        '-b*': new THREE.Vector3().crossVectors(a3, a1).negate().normalize(),
        '+c*': new THREE.Vector3().crossVectors(a1, a2).normalize(),
        '-c*': new THREE.Vector3().crossVectors(a1, a2).negate().normalize(),
      };

      const centerVec = new THREE.Vector3(...center);
      for (const [preset, expectedDir] of Object.entries(expectedDirs) as Array<
        [keyof typeof expectedDirs, THREE.Vector3]
      >) {
        sw.controller.alignToAxis(preset, triclinicLattice, center);
        const actualDir = sw.controller
          .getActiveCamera()
          .position.clone()
          .sub(centerVec)
          .normalize();
        expect(actualDir.distanceTo(expectedDir)).toBeLessThan(1e-5);
      }

      sw.controller.dispose();
    });
  });
});
