import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  collectAtomRaycastCandidates,
  findTouchAssistCandidate,
  TOUCH_HIT_ASSIST_PX,
  ViewportPointerController,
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
});
