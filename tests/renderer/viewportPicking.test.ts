import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  collectAtomRaycastCandidates,
  collectAtomsInScreenRect,
  findTouchAssistCandidate,
  TOUCH_HIT_ASSIST_PX,
  ViewportPointerController,
  type BoxSelectCommitPayload,
  type BoxSelectPreviewRect,
} from '../../src/renderer/ViewportPicking';
import type { RenderAtomInstance } from '../../src/viewer';

function makeAtom(
  overrides: Partial<RenderAtomInstance> & { instanceKey: string },
): RenderAtomInstance {
  return {
    instanceKey: overrides.instanceKey,
    atomIndex: overrides.atomIndex ?? 0,
    atomId: overrides.atomId ?? overrides.instanceKey,
    element: overrides.element ?? 'Pb',
    rawLabel: overrides.rawLabel ?? 'Pb',
    cart: overrides.cart ?? [0, 0, 0],
    frac: overrides.frac ?? [0, 0, 0],
    imageShift: overrides.imageShift ?? [0, 0, 0],
    radius: overrides.radius ?? 0.5,
    colorHex: overrides.colorHex ?? '#575961',
    isBoundaryImage: overrides.isBoundaryImage ?? false,
    isBoundaryCompleted: overrides.isBoundaryCompleted,
    isSelected: overrides.isSelected ?? false,
    isFixed: overrides.isFixed ?? false,
  };
}

function buildInstancedAtomMesh(atoms: readonly RenderAtomInstance[]): THREE.InstancedMesh {
  const geo = new THREE.SphereGeometry(1, 16, 12);
  const mat = new THREE.MeshBasicMaterial();
  const mesh = new THREE.InstancedMesh(geo, mat, atoms.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();
  atoms.forEach((atom, i) => {
    pos.set(atom.cart[0], atom.cart[1], atom.cart[2]);
    scale.setScalar(atom.radius);
    m.compose(pos, q, scale);
    mesh.setMatrixAt(i, m);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  return mesh;
}

function createFakePointerEvent(
  overrides: Partial<{
    pointerId: number;
    pointerType: string;
    button: number;
    isPrimary: boolean;
    clientX: number;
    clientY: number;
    shiftKey: boolean;
    altKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
  }> = {},
): PointerEvent {
  return {
    pointerId: overrides.pointerId ?? 1,
    pointerType: overrides.pointerType ?? 'mouse',
    button: overrides.button ?? 0,
    isPrimary: overrides.isPrimary ?? true,
    clientX: overrides.clientX ?? 400,
    clientY: overrides.clientY ?? 300,
    shiftKey: overrides.shiftKey ?? false,
    altKey: overrides.altKey ?? false,
    ctrlKey: overrides.ctrlKey ?? false,
    metaKey: overrides.metaKey ?? false,
  } as unknown as PointerEvent;
}

describe('ViewportPicking', () => {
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

  it('deduplicates front/back sphere raycast hits per instanceId and sorts front-to-back', () => {
    const atoms: RenderAtomInstance[] = [
      makeAtom({ instanceKey: 'back', atomIndex: 0, cart: [0, 0, -4], radius: 0.8 }),
      makeAtom({ instanceKey: 'front', atomIndex: 1, cart: [0, 0, 2], radius: 0.8 }),
    ];
    const mesh = buildInstancedAtomMesh(atoms);
    const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, -100, 100);
    camera.position.set(0, 0, 20);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    const candidates = collectAtomRaycastCandidates(
      new THREE.Raycaster(),
      mesh,
      atoms,
      400,
      300,
      800,
      600,
      camera,
      new THREE.Vector2(),
    );

    expect(candidates).toHaveLength(2);
    expect(candidates[0]!.instanceKey).toBe('front');
    expect(candidates[1]!.instanceKey).toBe('back');
    expect(candidates[0]!.cameraDistance).toBeLessThan(candidates[1]!.cameraDistance);

    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
    mesh.dispose();
  });

  it('finds nearest atom within 10px touch proximity assist for both ortho and perspective cameras', () => {
    const atoms: RenderAtomInstance[] = [
      makeAtom({ instanceKey: 'near', atomIndex: 0, cart: [0, 0, 2], radius: 0.4 }),
      makeAtom({ instanceKey: 'far', atomIndex: 1, cart: [0, 0, -2], radius: 0.4 }),
      makeAtom({ instanceKey: 'behind', atomIndex: 2, cart: [0, 0, 150], radius: 0.4 }),
    ];

    const ortho = new THREE.OrthographicCamera(-10, 10, 10, -10, -100, 100);
    ortho.position.set(0, 0, 20);
    ortho.lookAt(0, 0, 0);
    ortho.updateMatrixWorld();

    const persp = new THREE.PerspectiveCamera(40, 800 / 600, 0.1, 100);
    persp.position.set(0, 0, 20);
    persp.lookAt(0, 0, 0);
    persp.updateMatrixWorld();

    // At ortho height 20 over 600px -> 30 px/unit, radius 0.4 = 12px. Offset 18px => edgeDist = 6px <= 10px
    const orthoHit = findTouchAssistCandidate({
      atoms,
      localX: 400 + 18,
      localY: 300,
      rectWidth: 800,
      rectHeight: 600,
      effectiveVisibleHeight: 600,
      activeCamera: ortho,
      perspCamera: persp,
      orthoCamera: ortho,
      scratchVecA: new THREE.Vector3(),
      scratchVecB: new THREE.Vector3(),
    });
    expect(orthoHit?.instanceKey).toBe('near');

    // Beyond edge radius + TOUCH_HIT_ASSIST_PX -> returns null
    const orthoMiss = findTouchAssistCandidate({
      atoms,
      localX: 400 + 12 + TOUCH_HIT_ASSIST_PX + 5,
      localY: 300,
      rectWidth: 800,
      rectHeight: 600,
      effectiveVisibleHeight: 600,
      activeCamera: ortho,
      perspCamera: persp,
      orthoCamera: ortho,
      scratchVecA: new THREE.Vector3(),
      scratchVecB: new THREE.Vector3(),
    });
    expect(orthoMiss).toBeNull();

    // Perspective camera assist ignores atom behind camera and picks nearest front atom
    const perspHit = findTouchAssistCandidate({
      atoms,
      localX: 405,
      localY: 300,
      rectWidth: 800,
      rectHeight: 600,
      effectiveVisibleHeight: 600,
      activeCamera: persp,
      perspCamera: persp,
      orthoCamera: ortho,
      scratchVecA: new THREE.Vector3(),
      scratchVecB: new THREE.Vector3(),
    });
    expect(perspHit?.instanceKey).toBe('near');
  });

  it('handles tap vs drag thresholds, touch assist, multi-touch suppression, stale pointer self-healing, and cleanup', () => {
    const domListeners = new Map<string, Set<(e: unknown) => void>>();
    const winListeners = new Map<string, Set<(e: unknown) => void>>();

    const makeDispatcher = (map: Map<string, Set<(e: unknown) => void>>) => ({
      addEventListener: vi.fn((type: string, cb: (e: unknown) => void) => {
        let set = map.get(type);
        if (!set) {
          set = new Set();
          map.set(type, set);
        }
        set.add(cb);
      }),
      removeEventListener: vi.fn((type: string, cb: (e: unknown) => void) => {
        map.get(type)?.delete(cb);
      }),
      emit: (type: string, ev: unknown = {}) => {
        for (const cb of map.get(type) ?? []) {
          cb(ev);
        }
      },
      count: (type: string) => map.get(type)?.size ?? 0,
    });

    const domDisp = makeDispatcher(domListeners);
    const winDisp = makeDispatcher(winListeners);

    Object.defineProperty(globalThis, 'window', {
      value: {
        addEventListener: winDisp.addEventListener,
        removeEventListener: winDisp.removeEventListener,
      },
      configurable: true,
      writable: true,
    });

    const domElement = {
      addEventListener: domDisp.addEventListener,
      removeEventListener: domDisp.removeEventListener,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    } as unknown as HTMLElement;

    const atoms: RenderAtomInstance[] = [
      makeAtom({ instanceKey: 'center', atomIndex: 0, cart: [0, 0, 0], radius: 0.4 }),
    ];
    const atomMesh = buildInstancedAtomMesh(atoms);
    const ortho = new THREE.OrthographicCamera(-10, 10, 10, -10, -100, 100);
    ortho.position.set(0, 0, 20);
    ortho.lookAt(0, 0, 0);
    ortho.updateMatrixWorld();
    const persp = new THREE.PerspectiveCamera(40, 800 / 600, 0.1, 100);

    const onPick = vi.fn();
    const controller = new ViewportPointerController({
      domElement,
      getAtomMesh: () => atomMesh,
      getAtoms: () => atoms,
      getActiveCamera: () => ortho,
      getPerspCamera: () => persp,
      getOrthoCamera: () => ortho,
      getEffectiveVisibleHeight: (h) => h,
      onPick,
    });

    // 1. Right-click mouse ignored
    domDisp.emit('pointerdown', createFakePointerEvent({ button: 2, pointerType: 'mouse' }));
    domDisp.emit('pointerup', createFakePointerEvent({ button: 2, pointerType: 'mouse' }));
    expect(onPick).not.toHaveBeenCalled();

    // 2. Mouse drag (> 6px) suppressed
    domDisp.emit('pointerdown', createFakePointerEvent({ clientX: 400, clientY: 300 }));
    domDisp.emit('pointerup', createFakePointerEvent({ clientX: 410, clientY: 300 }));
    expect(onPick).not.toHaveBeenCalled();

    // 3. Mouse miss at 18px offset does NOT trigger touch proximity assist
    domDisp.emit('pointerdown', createFakePointerEvent({ clientX: 418, clientY: 300, pointerType: 'mouse' }));
    domDisp.emit('pointerup', createFakePointerEvent({ clientX: 418, clientY: 300, pointerType: 'mouse' }));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick.mock.calls[0]![0]).toHaveLength(0);

    // 4. Touch tap at 18px offset DOES trigger 10px touch proximity assist
    domDisp.emit('pointerdown', createFakePointerEvent({ pointerId: 2, pointerType: 'touch', clientX: 418, clientY: 300 }));
    domDisp.emit('pointerup', createFakePointerEvent({ pointerId: 2, pointerType: 'touch', clientX: 422, clientY: 300 }));
    expect(onPick).toHaveBeenCalledTimes(2);
    expect(onPick.mock.calls[1]![0]).toHaveLength(1);
    expect(onPick.mock.calls[1]![0][0].instanceKey).toBe('center');

    // 5. Multi-touch pinch suppresses pick even if second finger drops silently, then new primary pointer self-heals (ADR-053)
    domDisp.emit('pointerdown', createFakePointerEvent({ pointerId: 10, pointerType: 'touch', isPrimary: true, clientX: 400, clientY: 300 }));
    domDisp.emit('pointerdown', createFakePointerEvent({ pointerId: 11, pointerType: 'touch', isPrimary: false, clientX: 450, clientY: 300 }));
    domDisp.emit('pointerup', createFakePointerEvent({ pointerId: 10, pointerType: 'touch', isPrimary: true, clientX: 400, clientY: 300 }));
    expect(onPick).toHaveBeenCalledTimes(2);

    // Pointer 11 leaked (OS swallowed pointerup); new primary touch pointerId 20 heals activePointerIds
    domDisp.emit('pointerdown', createFakePointerEvent({ pointerId: 20, pointerType: 'touch', isPrimary: true, clientX: 400, clientY: 300 }));
    domDisp.emit('pointerup', createFakePointerEvent({ pointerId: 20, pointerType: 'touch', isPrimary: true, clientX: 400, clientY: 300 }));
    expect(onPick).toHaveBeenCalledTimes(3);
    expect(onPick.mock.calls[2]![0][0].instanceKey).toBe('center');

    // 6. window.blur and pointercancel abort active gesture
    domDisp.emit('pointerdown', createFakePointerEvent({ pointerId: 30, clientX: 400, clientY: 300 }));
    winDisp.emit('blur');
    domDisp.emit('pointerup', createFakePointerEvent({ pointerId: 30, clientX: 400, clientY: 300 }));
    expect(onPick).toHaveBeenCalledTimes(3);

    domDisp.emit('pointerdown', createFakePointerEvent({ pointerId: 31, clientX: 400, clientY: 300 }));
    domDisp.emit('pointercancel', createFakePointerEvent({ pointerId: 31 }));
    domDisp.emit('pointerup', createFakePointerEvent({ pointerId: 31, clientX: 400, clientY: 300 }));
    expect(onPick).toHaveBeenCalledTimes(3);

    // 7. dispose removes all DOM & window listeners
    controller.dispose();
    expect(domDisp.count('pointerdown')).toBe(0);
    expect(domDisp.count('pointerup')).toBe(0);
    expect(domDisp.count('pointercancel')).toBe(0);
    expect(winDisp.count('blur')).toBe(0);

    atomMesh.geometry.dispose();
    (atomMesh.material as THREE.Material).dispose();
    atomMesh.dispose();
  });

  it('collectAtomsInScreenRect matches analytic ortho/perspective projection, clips NDC z, deduplicates atomIds, and handles reversed rects', () => {
    const scratch = new THREE.Vector3();

    // Orthographic camera: left=-10, right=10, top=5, bottom=-5, viewport 800x400
    // Analytic mapping: sx = ((x + 10) / 20) * 800 = 40 * (x + 10); sy = ((5 - y) / 10) * 400 = 40 * (5 - y)
    const ortho = new THREE.OrthographicCamera(-10, 10, 5, -5, 1, 50);
    ortho.position.set(0, 0, 20);
    ortho.lookAt(0, 0, 0);
    ortho.updateMatrixWorld();

    const orthoAtoms: RenderAtomInstance[] = [
      // Inside box [200..600] x [100..300] -> x in [-5..5], y in [-2.5..2.5]
      makeAtom({ instanceKey: '0:0,0,0', atomId: 'a1', cart: [0, 0, 0] }), // (400, 200)
      makeAtom({ instanceKey: '0:1,0,0', atomId: 'a1', cart: [2.5, 1, 0], isBoundaryImage: true }), // (500, 160), duplicate atomId
      makeAtom({ instanceKey: '1:0,0,0', atomId: 'a2', cart: [-4, -2, 5] }), // (240, 280), zDepth=15 in [1, 50]
      // Outside box in screen X
      makeAtom({ instanceKey: '2:0,0,0', atomId: 'a3', cart: [6, 0, 0] }), // (640, 200)
      // Behind near plane (zDepth = -5 < 1 -> NDC z < -1)
      makeAtom({ instanceKey: '3:0,0,0', atomId: 'a4', cart: [0, 0, 25] }),
      // Beyond far plane (zDepth = 60 > 50 -> NDC z > 1)
      makeAtom({ instanceKey: '4:0,0,0', atomId: 'a5', cart: [0, 0, -40] }),
    ];

    // Reversed rect (minX > maxX, minY > maxY) must normalize cleanly and deduplicate a1
    const orthoMatched = collectAtomsInScreenRect(
      orthoAtoms,
      { minX: 600, minY: 300, maxX: 200, maxY: 100 },
      800,
      400,
      ortho,
      scratch,
    );
    expect(orthoMatched).toEqual(['a1', 'a2']);

    // Zero viewport dimension returns empty safely
    expect(
      collectAtomsInScreenRect(
        orthoAtoms,
        { minX: 0, minY: 0, maxX: 800, maxY: 400 },
        0,
        400,
        ortho,
        scratch,
      ),
    ).toEqual([]);

    // Perspective camera: fov=90 deg (tan(45 deg)=1), aspect=2 (800x400), near=1, far=50, camera at (0,0,10)
    // For world point (x, y, z) with depth d = 10 - z:
    // x_ndc = x / (2 * d), y_ndc = y / d
    // sx = (x_ndc * 0.5 + 0.5) * 800, sy = (-y_ndc * 0.5 + 0.5) * 400
    const persp = new THREE.PerspectiveCamera(90, 2, 1, 50);
    persp.position.set(0, 0, 10);
    persp.lookAt(0, 0, 0);
    persp.updateMatrixWorld();

    // Point P1 = (5, 2.5, 0): d=10 -> x_ndc=0.25 -> sx=500; y_ndc=0.25 -> sy=150
    // Point P2 = (-2, -1, 6): d=4  -> x_ndc=-0.25 -> sx=300; y_ndc=-0.25 -> sy=250
    // Point P3 = (0, 0, 12): behind camera (d=-2) -> excluded
    const perspAtoms: RenderAtomInstance[] = [
      makeAtom({ instanceKey: 'p1', atomId: 'p1', cart: [5, 2.5, 0] }),
      makeAtom({ instanceKey: 'p2', atomId: 'p2', cart: [-2, -1, 6] }),
      makeAtom({ instanceKey: 'p3', atomId: 'p3', cart: [0, 0, 12] }),
    ];

    expect(
      collectAtomsInScreenRect(
        perspAtoms,
        { minX: 450, minY: 100, maxX: 550, maxY: 200 },
        800,
        400,
        persp,
        scratch,
      ),
    ).toEqual(['p1']);
    expect(
      collectAtomsInScreenRect(
        perspAtoms,
        { minX: 250, minY: 100, maxX: 550, maxY: 300 },
        800,
        400,
        persp,
        scratch,
      ),
    ).toEqual(['p1', 'p2']);
  });

  it('isolates Shift+Drag and explicit boxSelectMode gestures, enforces ADR-052 touch safety, and restores OrbitControls on all exit paths', () => {
    const domListeners = new Map<string, Set<(e: unknown) => void>>();
    const winListeners = new Map<string, Set<(e: unknown) => void>>();

    const makeDispatcher = (map: Map<string, Set<(e: unknown) => void>>) => ({
      addEventListener: vi.fn((type: string, cb: (e: unknown) => void) => {
        let set = map.get(type);
        if (!set) {
          set = new Set();
          map.set(type, set);
        }
        set.add(cb);
      }),
      removeEventListener: vi.fn((type: string, cb: (e: unknown) => void) => {
        map.get(type)?.delete(cb);
      }),
      emit: (type: string, ev: unknown = {}) => {
        for (const cb of Array.from(map.get(type) ?? [])) {
          cb(ev);
        }
      },
      count: (type: string) => map.get(type)?.size ?? 0,
    });

    const domDisp = makeDispatcher(domListeners);
    const winDisp = makeDispatcher(winListeners);

    Object.defineProperty(globalThis, 'window', {
      value: {
        addEventListener: winDisp.addEventListener,
        removeEventListener: winDisp.removeEventListener,
      },
      configurable: true,
      writable: true,
    });

    const setPointerCapture = vi.fn();
    const releasePointerCapture = vi.fn();
    const domElement = {
      addEventListener: domDisp.addEventListener,
      removeEventListener: domDisp.removeEventListener,
      setPointerCapture,
      releasePointerCapture,
      hasPointerCapture: () => true,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    } as unknown as HTMLElement;

    const atoms: RenderAtomInstance[] = [
      makeAtom({ instanceKey: '0:0,0,0', atomId: 'a-center', atomIndex: 0, cart: [0, 0, 0], radius: 0.4 }),
      makeAtom({ instanceKey: '1:0,0,0', atomId: 'a-right', atomIndex: 1, cart: [5, 0, 0], radius: 0.4 }),
    ];
    const atomMesh = buildInstancedAtomMesh(atoms);
    const ortho = new THREE.OrthographicCamera(-10, 10, 10, -10, -100, 100);
    ortho.position.set(0, 0, 20);
    ortho.lookAt(0, 0, 0);
    ortho.updateMatrixWorld();
    const persp = new THREE.PerspectiveCamera(40, 800 / 600, 0.1, 100);

    let interactionMode: 'inspect' | 'measure' = 'inspect';
    let boxSelectMode = false;
    let multiSelectMode = false;
    let controlsEnabled = true;

    const setControlsEnabled = vi.fn((enabled: boolean) => {
      controlsEnabled = enabled;
    });
    const onPick = vi.fn();
    const previews: Array<BoxSelectPreviewRect | null> = [];
    const commits: BoxSelectCommitPayload[] = [];

    const controller = new ViewportPointerController({
      domElement,
      getAtomMesh: () => atomMesh,
      getAtoms: () => atoms,
      getActiveCamera: () => ortho,
      getPerspCamera: () => persp,
      getOrthoCamera: () => ortho,
      getEffectiveVisibleHeight: (h) => h,
      getInteractionMode: () => interactionMode,
      isBoxSelectMode: () => boxSelectMode,
      isMultiSelectMode: () => multiSelectMode,
      setControlsEnabled,
      onPick,
      onBoxSelectPreview: (rect) => previews.push(rect),
      onBoxSelectCommit: (payload) => commits.push(payload),
    });

    // Verify pointerdown registered with capture: true to preempt OrbitControls
    expect(domDisp.addEventListener).toHaveBeenCalledWith(
      'pointerdown',
      expect.any(Function),
      { capture: true },
    );

    // 1. Desktop Shift+LeftDrag in inspect mode locks OrbitControls, emits preview, suppresses onPick, commits atomIds, and unlocks
    domDisp.emit(
      'pointerdown',
      createFakePointerEvent({ pointerId: 1, pointerType: 'mouse', shiftKey: true, clientX: 350, clientY: 250 }),
    );
    expect(controlsEnabled).toBe(false);
    expect(setPointerCapture).toHaveBeenCalledWith(1);

    winDisp.emit(
      'pointermove',
      createFakePointerEvent({ pointerId: 1, pointerType: 'mouse', shiftKey: true, clientX: 450, clientY: 350 }),
    );
    expect(previews.at(-1)).toEqual({ x: 350, y: 250, width: 100, height: 100, applyMode: 'add' });

    winDisp.emit(
      'pointerup',
      createFakePointerEvent({ pointerId: 1, pointerType: 'mouse', shiftKey: true, clientX: 450, clientY: 350 }),
    );
    domDisp.emit(
      'pointerup',
      createFakePointerEvent({ pointerId: 1, pointerType: 'mouse', shiftKey: true, clientX: 450, clientY: 350 }),
    );
    expect(controlsEnabled).toBe(true);
    expect(previews.at(-1)).toBeNull();
    expect(onPick).not.toHaveBeenCalled();
    expect(commits).toHaveLength(1);
    expect(commits[0]).toMatchObject({
      atomIds: ['a-center'],
      shiftKey: true,
      altKey: false,
      triggeredByExplicitMode: false,
    });
    expect(winDisp.count('pointermove')).toBe(0);

    // 2. Explicit boxSelectMode with touch pointer MUST NEVER call setPointerCapture (ADR-052)
    setPointerCapture.mockClear();
    boxSelectMode = true;
    domDisp.emit(
      'pointerdown',
      createFakePointerEvent({ pointerId: 2, pointerType: 'touch', isPrimary: true, clientX: 350, clientY: 250 }),
    );
    expect(controlsEnabled).toBe(false);
    expect(setPointerCapture).not.toHaveBeenCalled();

    // 2-finger touch interrupt immediately aborts box-select, hides preview, unlocks controls, and suppresses commit/pick (ADR-014/053)
    winDisp.emit(
      'pointermove',
      createFakePointerEvent({ pointerId: 2, pointerType: 'touch', isPrimary: true, clientX: 460, clientY: 360 }),
    );
    expect(previews.at(-1)?.width).toBe(110);

    domDisp.emit(
      'pointerdown',
      createFakePointerEvent({ pointerId: 3, pointerType: 'touch', isPrimary: false, clientX: 500, clientY: 300 }),
    );
    expect(controlsEnabled).toBe(true);
    expect(previews.at(-1)).toBeNull();
    expect(winDisp.count('pointermove')).toBe(0);

    domDisp.emit('pointerup', createFakePointerEvent({ pointerId: 2, pointerType: 'touch', isPrimary: true, clientX: 460, clientY: 360 }));
    domDisp.emit('pointerup', createFakePointerEvent({ pointerId: 3, pointerType: 'touch', isPrimary: false, clientX: 500, clientY: 300 }));
    expect(commits).toHaveLength(1);
    expect(onPick).not.toHaveBeenCalled();

    // 3. Explicit boxSelectMode short tap (<= threshold) unlocks controls and falls through to single-point onPick
    domDisp.emit(
      'pointerdown',
      createFakePointerEvent({ pointerId: 4, pointerType: 'touch', isPrimary: true, clientX: 400, clientY: 300 }),
    );
    expect(controlsEnabled).toBe(false);
    expect(setPointerCapture).not.toHaveBeenCalled();
    winDisp.emit(
      'pointerup',
      createFakePointerEvent({ pointerId: 4, pointerType: 'touch', isPrimary: true, clientX: 403, clientY: 302 }),
    );
    domDisp.emit(
      'pointerup',
      createFakePointerEvent({ pointerId: 4, pointerType: 'touch', isPrimary: true, clientX: 403, clientY: 302 }),
    );
    expect(controlsEnabled).toBe(true);
    expect(commits).toHaveLength(1);
    expect(onPick).toHaveBeenCalledTimes(1);

    // 4. pointercancel, window.blur, abortBoxSelect, and clearPointerState all restore controlsEnabled = true
    domDisp.emit('pointerdown', createFakePointerEvent({ pointerId: 5, pointerType: 'mouse', clientX: 300, clientY: 200 }));
    expect(controlsEnabled).toBe(false);
    winDisp.emit('pointercancel', createFakePointerEvent({ pointerId: 5, pointerType: 'mouse' }));
    expect(controlsEnabled).toBe(true);
    expect(winDisp.count('pointermove')).toBe(0);

    domDisp.emit('pointerdown', createFakePointerEvent({ pointerId: 6, pointerType: 'mouse', clientX: 300, clientY: 200 }));
    expect(controlsEnabled).toBe(false);
    winDisp.emit('blur');
    expect(controlsEnabled).toBe(true);

    domDisp.emit('pointerdown', createFakePointerEvent({ pointerId: 7, pointerType: 'mouse', clientX: 300, clientY: 200 }));
    expect(controlsEnabled).toBe(false);
    controller.abortBoxSelect();
    expect(controlsEnabled).toBe(true);

    // 5. Measure mode ignores both Shift+Drag and boxSelectMode without locking OrbitControls
    interactionMode = 'measure';
    multiSelectMode = true;
    domDisp.emit(
      'pointerdown',
      createFakePointerEvent({ pointerId: 8, pointerType: 'mouse', shiftKey: true, clientX: 350, clientY: 250 }),
    );
    expect(controlsEnabled).toBe(true);
    expect(winDisp.count('pointermove')).toBe(0);

    controller.dispose();
    expect(controlsEnabled).toBe(true);
    expect(domDisp.count('pointerdown')).toBe(0);
    expect(winDisp.count('blur')).toBe(0);

    atomMesh.geometry.dispose();
    (atomMesh.material as THREE.Material).dispose();
    atomMesh.dispose();
  });
});
