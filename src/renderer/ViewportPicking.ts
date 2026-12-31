/**
 * Pointer self-healing, tap-vs-drag gesture guard, 3D raycast deduplication,
 * and 10px touch proximity assist for `CrystalViewport`.
 *
 * Ownership contract:
 * - `ViewportPointerController` owns pointer/blur listeners, active pointer tracking,
 *   and pre-allocated picking scratch objects (zero GC).
 * - Zero React or GPU resource ownership.
 */
import * as THREE from 'three';
import {
  resolveBoxSelectionApplyMode,
  type InteractionMode,
  type SelectionApplyMode,
} from '../editor';
import type { HitCandidate, RenderAtomInstance } from '../viewer';
import { buildHitCandidateFromAtom } from './renderingMath';

export interface PickScreenPoint {
  readonly clientX: number;
  readonly clientY: number;
  readonly localX: number;
  readonly localY: number;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey?: boolean;
}

export interface ScreenSelectionRect {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export interface BoxSelectPreviewRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly applyMode: SelectionApplyMode;
}

export interface BoxSelectCommitPayload {
  readonly atomIds: readonly string[];
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly triggeredByExplicitMode: boolean;
}

export const MOUSE_TAP_THRESHOLD_PX = 6;
export const TOUCH_TAP_THRESHOLD_PX = 12;
export const TOUCH_HIT_ASSIST_PX = 10;

function clampScalar(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function reconcilePrimaryPointerDown(
  activePointerIds: Set<number>,
  pointerId: number,
  isPrimary: boolean,
): boolean {
  if (isPrimary && activePointerIds.size > 0 && !activePointerIds.has(pointerId)) {
    activePointerIds.clear();
    return true;
  }
  return false;
}

/**
 * Zero-GC 2D screen-space box projection for both orthographic and perspective
 * cameras (including `setViewOffset` mobile bottom-sheet projection shifts).
 * Projects each atom center using caller-supplied `scratchVec`, clips to NDC
 * `z in [-1, 1]`, and returns deduplicated physical `atomId[]`.
 */
export function collectAtomsInScreenRect(
  atoms: readonly RenderAtomInstance[],
  rect: ScreenSelectionRect,
  viewportW: number,
  viewportH: number,
  activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
  scratchVec: THREE.Vector3,
): string[] {
  if (viewportW <= 0 || viewportH <= 0 || atoms.length === 0) return [];

  const minX = Math.min(rect.minX, rect.maxX);
  const maxX = Math.max(rect.minX, rect.maxX);
  const minY = Math.min(rect.minY, rect.maxY);
  const maxY = Math.max(rect.minY, rect.maxY);

  const seenAtomIds = new Set<string>();
  const matched: string[] = [];

  for (let i = 0; i < atoms.length; i += 1) {
    const atom = atoms[i];
    if (!atom || seenAtomIds.has(atom.atomId)) continue;

    scratchVec.set(atom.cart[0], atom.cart[1], atom.cart[2]).project(activeCamera);
    if (
      !Number.isFinite(scratchVec.x) ||
      !Number.isFinite(scratchVec.y) ||
      !Number.isFinite(scratchVec.z) ||
      scratchVec.z < -1 ||
      scratchVec.z > 1
    ) {
      continue;
    }

    const sx = (scratchVec.x * 0.5 + 0.5) * viewportW;
    const sy = (-scratchVec.y * 0.5 + 0.5) * viewportH;
    if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) {
      seenAtomIds.add(atom.atomId);
      matched.push(atom.atomId);
    }
  }

  return matched;
}

export interface TouchAssistCandidateParams {
  readonly atoms: readonly RenderAtomInstance[];
  readonly localX: number;
  readonly localY: number;
  readonly rectWidth: number;
  readonly rectHeight: number;
  readonly effectiveVisibleHeight: number;
  readonly activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  readonly perspCamera: THREE.PerspectiveCamera;
  readonly orthoCamera: THREE.OrthographicCamera;
  readonly scratchVecA: THREE.Vector3;
  readonly scratchVecB: THREE.Vector3;
}

export function findTouchAssistCandidate({
  atoms,
  localX,
  localY,
  rectWidth,
  rectHeight,
  effectiveVisibleHeight,
  activeCamera,
  perspCamera,
  orthoCamera,
  scratchVecA,
  scratchVecB,
}: TouchAssistCandidateParams): HitCandidate | null {
  if (rectWidth <= 0 || rectHeight <= 0 || atoms.length === 0) return null;

  const isOrtho = activeCamera === orthoCamera;
  const orthoPxPerUnit = isOrtho
    ? (effectiveVisibleHeight * orthoCamera.zoom) /
      Math.max(orthoCamera.top - orthoCamera.bottom, 1e-6)
    : 0;
  const perspTanHalfFov = !isOrtho
    ? Math.tan(THREE.MathUtils.degToRad(perspCamera.fov * 0.5))
    : 0;

  let bestAtom: RenderAtomInstance | null = null;
  let bestEdgeDist = Infinity;
  let bestCameraDist = Infinity;

  for (let i = 0; i < atoms.length; i++) {
    const atom = atoms[i];
    if (!atom) continue;
    scratchVecA.set(atom.cart[0], atom.cart[1], atom.cart[2]);

    let screenRadiusPx: number;
    if (isOrtho) {
      screenRadiusPx = atom.radius * orthoPxPerUnit;
    } else {
      scratchVecB.copy(scratchVecA).applyMatrix4(perspCamera.matrixWorldInverse);
      const viewDepth = -scratchVecB.z;
      if (viewDepth <= perspCamera.near) continue;
      const visibleWorldHeight = (2 * viewDepth * perspTanHalfFov) / perspCamera.zoom;
      if (visibleWorldHeight <= 1e-6) continue;
      screenRadiusPx = (atom.radius * effectiveVisibleHeight) / visibleWorldHeight;
    }

    const cameraDist = scratchVecA.distanceTo(activeCamera.position);
    scratchVecA.project(activeCamera);
    if (scratchVecA.z < -1 || scratchVecA.z > 1) continue;

    const sx = (scratchVecA.x * 0.5 + 0.5) * rectWidth;
    const sy = (-scratchVecA.y * 0.5 + 0.5) * rectHeight;
    const centerDist = Math.hypot(sx - localX, sy - localY);
    const edgeDist = Math.max(0, centerDist - screenRadiusPx);

    if (edgeDist > TOUCH_HIT_ASSIST_PX) continue;

    const isBetter =
      edgeDist < bestEdgeDist - 0.5 ||
      (Math.abs(edgeDist - bestEdgeDist) <= 0.5 && cameraDist < bestCameraDist);

    if (isBetter) {
      bestAtom = atom;
      bestEdgeDist = edgeDist;
      bestCameraDist = cameraDist;
    }
  }

  if (!bestAtom) return null;

  return buildHitCandidateFromAtom(bestAtom, bestCameraDist);
}

export function collectAtomRaycastCandidates(
  raycaster: THREE.Raycaster,
  atomMesh: THREE.InstancedMesh,
  atoms: readonly RenderAtomInstance[],
  localX: number,
  localY: number,
  rectWidth: number,
  rectHeight: number,
  activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
  pointerNdc: THREE.Vector2,
): HitCandidate[] {
  pointerNdc.set((localX / rectWidth) * 2 - 1, -(localY / rectHeight) * 2 + 1);
  raycaster.setFromCamera(pointerNdc, activeCamera);
  const hits = raycaster.intersectObject(atomMesh, false);

  // Deduplicate by instanceId (front & back sphere intersections) preserving nearest distance
  const bestByInstance = new Map<number, number>();
  for (const hit of hits) {
    if (hit.instanceId === undefined) continue;
    const prev = bestByInstance.get(hit.instanceId);
    if (prev === undefined || hit.distance < prev) {
      bestByInstance.set(hit.instanceId, hit.distance);
    }
  }

  const candidates: HitCandidate[] = [];
  for (const [instanceId, cameraDistance] of bestByInstance.entries()) {
    const atom = atoms[instanceId];
    if (!atom) continue;
    candidates.push(buildHitCandidateFromAtom(atom, cameraDistance));
  }

  candidates.sort((a, b) => a.cameraDistance - b.cameraDistance);
  return candidates;
}

export interface ViewportPointerControllerHost {
  readonly domElement: HTMLElement;
  readonly getAtomMesh: () => THREE.InstancedMesh | null;
  readonly getAtoms: () => readonly RenderAtomInstance[] | null;
  readonly getActiveCamera: () => THREE.PerspectiveCamera | THREE.OrthographicCamera;
  readonly getPerspCamera: () => THREE.PerspectiveCamera;
  readonly getOrthoCamera: () => THREE.OrthographicCamera;
  readonly getEffectiveVisibleHeight: (totalHeight: number) => number;
  readonly getInteractionMode?: () => InteractionMode;
  readonly isBoxSelectMode?: () => boolean;
  readonly isMultiSelectMode?: () => boolean;
  readonly setControlsEnabled?: (enabled: boolean) => void;
  readonly onPick: (candidates: readonly HitCandidate[], point: PickScreenPoint) => void;
  readonly onBoxSelectPreview?: (rect: BoxSelectPreviewRect | null) => void;
  readonly onBoxSelectCommit?: (payload: BoxSelectCommitPayload) => void;
}

interface ActiveBoxDragState {
  readonly pointerId: number;
  readonly pointerType: string;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly triggeredByExplicitMode: boolean;
  currentClientX: number;
  currentClientY: number;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  exceededThreshold: boolean;
}

export class ViewportPointerController {
  private readonly host: ViewportPointerControllerHost;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly scratchVecA = new THREE.Vector3();
  private readonly scratchVecB = new THREE.Vector3();

  private pointerDownPos: { x: number; y: number; pointerId: number } | null = null;
  private readonly activePointerIds = new Set<number>();
  private gestureHadMultiTouch = false;

  private boxDrag: ActiveBoxDragState | null = null;
  private controlsLockedForBoxSelect = false;
  private capturedPointerId: number | null = null;
  private boxListenersTarget: EventTarget | null = null;

  constructor(host: ViewportPointerControllerHost) {
    this.host = host;
    const dom = host.domElement;
    // Capture phase intercepts Shift+Drag & explicit box-select BEFORE OrbitControls bubble listener.
    dom.addEventListener('pointerdown', this.handlePointerDown, { capture: true });
    dom.addEventListener('pointerup', this.handlePointerUp);
    dom.addEventListener('pointercancel', this.handlePointerCancel);
    if (typeof window !== 'undefined') {
      window.addEventListener('blur', this.handleWindowBlur);
    }
  }

  public abortBoxSelect(): void {
    this.teardownBoxDrag();
  }

  public clearPointerState(): void {
    this.teardownBoxDrag();
    this.activePointerIds.clear();
    this.gestureHadMultiTouch = false;
    this.pointerDownPos = null;
  }

  public dispose(): void {
    this.clearPointerState();
    const dom = this.host.domElement;
    dom.removeEventListener('pointerdown', this.handlePointerDown, { capture: true });
    dom.removeEventListener('pointerup', this.handlePointerUp);
    dom.removeEventListener('pointercancel', this.handlePointerCancel);
    if (typeof window !== 'undefined') {
      window.removeEventListener('blur', this.handleWindowBlur);
    }
  }

  private setControlsLocked(locked: boolean): void {
    if (this.controlsLockedForBoxSelect === locked) return;
    this.controlsLockedForBoxSelect = locked;
    this.host.setControlsEnabled?.(!locked);
  }

  private attachBoxDragListeners(): void {
    if (this.boxListenersTarget !== null) return;
    const target: EventTarget =
      typeof window !== 'undefined' ? window : this.host.domElement;
    this.boxListenersTarget = target;
    target.addEventListener('pointermove', this.handleWindowBoxPointerMove as EventListener, {
      capture: true,
    });
    target.addEventListener('pointerup', this.handleWindowBoxPointerUp as EventListener, {
      capture: true,
    });
    target.addEventListener('pointercancel', this.handleWindowBoxPointerCancel as EventListener, {
      capture: true,
    });
  }

  private detachBoxDragListeners(): void {
    const target = this.boxListenersTarget;
    if (!target) return;
    this.boxListenersTarget = null;
    target.removeEventListener('pointermove', this.handleWindowBoxPointerMove as EventListener, {
      capture: true,
    });
    target.removeEventListener('pointerup', this.handleWindowBoxPointerUp as EventListener, {
      capture: true,
    });
    target.removeEventListener('pointercancel', this.handleWindowBoxPointerCancel as EventListener, {
      capture: true,
    });
  }

  private releaseMousePenCapture(): void {
    if (this.capturedPointerId === null) return;
    const pointerId = this.capturedPointerId;
    this.capturedPointerId = null;
    const dom = this.host.domElement;
    if (typeof dom.releasePointerCapture !== 'function') return;
    try {
      if (typeof dom.hasPointerCapture !== 'function' || dom.hasPointerCapture(pointerId)) {
        dom.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore already-released synthetic/real pointer.
    }
  }

  private teardownBoxDrag(): void {
    const hadDrag = this.boxDrag !== null;
    this.boxDrag = null;
    this.detachBoxDragListeners();
    this.releaseMousePenCapture();
    if (hadDrag) {
      this.host.onBoxSelectPreview?.(null);
    }
    this.setControlsLocked(false);
  }

  private computeClampedRect(drag: ActiveBoxDragState): {
    readonly rect: ScreenSelectionRect;
    readonly viewportW: number;
    readonly viewportH: number;
  } | null {
    const bounds = this.host.domElement.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return null;
    const x0 = clampScalar(drag.startClientX - bounds.left, 0, bounds.width);
    const y0 = clampScalar(drag.startClientY - bounds.top, 0, bounds.height);
    const x1 = clampScalar(drag.currentClientX - bounds.left, 0, bounds.width);
    const y1 = clampScalar(drag.currentClientY - bounds.top, 0, bounds.height);
    return {
      rect: {
        minX: Math.min(x0, x1),
        minY: Math.min(y0, y1),
        maxX: Math.max(x0, x1),
        maxY: Math.max(y0, y1),
      },
      viewportW: bounds.width,
      viewportH: bounds.height,
    };
  }

  private readonly handleWindowBlur = (): void => {
    this.clearPointerState();
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;

    if (reconcilePrimaryPointerDown(this.activePointerIds, event.pointerId, event.isPrimary)) {
      this.gestureHadMultiTouch = false;
      this.teardownBoxDrag();
    }

    this.activePointerIds.add(event.pointerId);
    if (this.activePointerIds.size >= 2) {
      this.gestureHadMultiTouch = true;
      this.pointerDownPos = null;
      // 2-finger touch interrupt immediately aborts active box-select and hands back OrbitControls.
      this.teardownBoxDrag();
      return;
    }

    if (this.gestureHadMultiTouch) {
      this.pointerDownPos = null;
      return;
    }

    this.pointerDownPos = {
      x: event.clientX,
      y: event.clientY,
      pointerId: event.pointerId,
    };

    const interactionMode = this.host.getInteractionMode?.() ?? 'inspect';
    if (interactionMode !== 'inspect') return;

    const explicitBoxMode = this.host.isBoxSelectMode?.() ?? false;
    const isDesktopShiftDrag =
      !explicitBoxMode && event.pointerType !== 'touch' && event.shiftKey;

    if (!explicitBoxMode && !isDesktopShiftDrag) return;

    this.setControlsLocked(true);
    this.boxDrag = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startClientX: event.clientX,
      startClientY: event.clientY,
      currentClientX: event.clientX,
      currentClientY: event.clientY,
      triggeredByExplicitMode: explicitBoxMode,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      exceededThreshold: false,
    };

    // ADR-052: NEVER call setPointerCapture on touch pointers; rely on window capture listeners.
    if (
      event.pointerType !== 'touch' &&
      typeof this.host.domElement.setPointerCapture === 'function'
    ) {
      try {
        this.host.domElement.setPointerCapture(event.pointerId);
        this.capturedPointerId = event.pointerId;
      } catch {
        // Ignore synthetic/non-capturable pointers.
      }
    }

    this.attachBoxDragListeners();
  };

  private readonly handleWindowBoxPointerMove = (event: PointerEvent): void => {
    const drag = this.boxDrag;
    if (!drag || event.pointerId !== drag.pointerId) return;

    drag.currentClientX = event.clientX;
    drag.currentClientY = event.clientY;
    drag.altKey = event.altKey;
    drag.ctrlKey = event.ctrlKey;
    drag.metaKey = event.metaKey;
    drag.shiftKey = drag.triggeredByExplicitMode
      ? event.shiftKey
      : drag.shiftKey || event.shiftKey;

    const threshold =
      drag.pointerType === 'touch' ? TOUCH_TAP_THRESHOLD_PX : MOUSE_TAP_THRESHOLD_PX;
    if (!drag.exceededThreshold) {
      const travel = Math.hypot(
        drag.currentClientX - drag.startClientX,
        drag.currentClientY - drag.startClientY,
      );
      if (travel <= threshold) return;
      drag.exceededThreshold = true;
      // Suppress upcoming pointerup single-point raycast pick once drag threshold is crossed.
      this.pointerDownPos = null;
    }

    const clamped = this.computeClampedRect(drag);
    if (!clamped) return;

    const applyMode = resolveBoxSelectionApplyMode({
      triggeredByExplicitMode: drag.triggeredByExplicitMode,
      shiftKey: drag.shiftKey,
      altKey: drag.altKey,
      multiSelectMode: this.host.isMultiSelectMode?.() ?? false,
    });

    this.host.onBoxSelectPreview?.({
      x: clamped.rect.minX,
      y: clamped.rect.minY,
      width: clamped.rect.maxX - clamped.rect.minX,
      height: clamped.rect.maxY - clamped.rect.minY,
      applyMode,
    });
  };

  private readonly handleWindowBoxPointerUp = (event: PointerEvent): void => {
    const drag = this.boxDrag;
    if (!drag || event.pointerId !== drag.pointerId) return;

    drag.currentClientX = event.clientX;
    drag.currentClientY = event.clientY;
    drag.altKey = event.altKey;
    drag.ctrlKey = event.ctrlKey;
    drag.metaKey = event.metaKey;
    drag.shiftKey = drag.triggeredByExplicitMode
      ? event.shiftKey
      : drag.shiftKey || event.shiftKey;

    const threshold =
      drag.pointerType === 'touch' ? TOUCH_TAP_THRESHOLD_PX : MOUSE_TAP_THRESHOLD_PX;
    if (!drag.exceededThreshold) {
      const travel = Math.hypot(
        drag.currentClientX - drag.startClientX,
        drag.currentClientY - drag.startClientY,
      );
      if (travel > threshold) {
        drag.exceededThreshold = true;
        this.pointerDownPos = null;
      }
    }

    const hadMultiTouch = this.gestureHadMultiTouch;
    const shouldCommit = drag.exceededThreshold && !hadMultiTouch;
    this.teardownBoxDrag();

    if (!shouldCommit) {
      // Tap did not exceed threshold: allow domElement pointerup to run normal single-point pick.
      return;
    }

    this.activePointerIds.delete(event.pointerId);
    if (this.activePointerIds.size === 0) {
      this.gestureHadMultiTouch = false;
    }

    const clamped = this.computeClampedRect(drag);
    const atoms = this.host.getAtoms();
    const atomIds =
      clamped && atoms
        ? collectAtomsInScreenRect(
            atoms,
            clamped.rect,
            clamped.viewportW,
            clamped.viewportH,
            this.host.getActiveCamera(),
            this.scratchVecA,
          )
        : [];

    this.host.onBoxSelectCommit?.({
      atomIds,
      shiftKey: drag.shiftKey,
      altKey: drag.altKey,
      ctrlKey: drag.ctrlKey,
      metaKey: drag.metaKey,
      triggeredByExplicitMode: drag.triggeredByExplicitMode,
    });
  };

  private readonly handleWindowBoxPointerCancel = (event: PointerEvent): void => {
    const drag = this.boxDrag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    this.teardownBoxDrag();
    this.activePointerIds.delete(event.pointerId);
    if (this.activePointerIds.size === 0) {
      this.gestureHadMultiTouch = false;
    }
    this.pointerDownPos = null;
  };

  private readonly handlePointerCancel = (event: PointerEvent): void => {
    if (this.boxDrag && this.boxDrag.pointerId === event.pointerId) {
      this.teardownBoxDrag();
    }
    this.activePointerIds.delete(event.pointerId);
    if (this.activePointerIds.size === 0) {
      this.gestureHadMultiTouch = false;
    }
    this.pointerDownPos = null;
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    this.activePointerIds.delete(event.pointerId);
    const hadMultiTouch = this.gestureHadMultiTouch;
    if (this.activePointerIds.size === 0) {
      this.gestureHadMultiTouch = false;
    }

    const down = this.pointerDownPos;
    this.pointerDownPos = null;
    if (hadMultiTouch || !down || down.pointerId !== event.pointerId) return;

    const tapThreshold =
      event.pointerType === 'touch' ? TOUCH_TAP_THRESHOLD_PX : MOUSE_TAP_THRESHOLD_PX;
    const travel = Math.hypot(event.clientX - down.x, event.clientY - down.y);
    if (travel > tapThreshold) return;

    const rect = this.host.domElement.getBoundingClientRect();
    const localX = event.clientX - rect.left;
    const localY = event.clientY - rect.top;
    const point: PickScreenPoint = {
      clientX: event.clientX,
      clientY: event.clientY,
      localX,
      localY,
      shiftKey: event.shiftKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
    };

    const atomMesh = this.host.getAtomMesh();
    const atoms = this.host.getAtoms();
    if (!atomMesh || !atoms || rect.width <= 0 || rect.height <= 0) {
      this.host.onPick([], point);
      return;
    }

    const activeCamera = this.host.getActiveCamera();
    const candidates = collectAtomRaycastCandidates(
      this.raycaster,
      atomMesh,
      atoms,
      localX,
      localY,
      rect.width,
      rect.height,
      activeCamera,
      this.pointerNdc,
    );

    // Touch-only proximity assist when exact 3D raycast misses small/distant atoms
    if (candidates.length === 0 && event.pointerType === 'touch') {
      const assist = findTouchAssistCandidate({
        atoms,
        localX,
        localY,
        rectWidth: rect.width,
        rectHeight: rect.height,
        effectiveVisibleHeight: this.host.getEffectiveVisibleHeight(rect.height),
        activeCamera,
        perspCamera: this.host.getPerspCamera(),
        orthoCamera: this.host.getOrthoCamera(),
        scratchVecA: this.scratchVecA,
        scratchVecB: this.scratchVecB,
      });
      if (assist) {
        candidates.push(assist);
      }
    }

    this.host.onPick(candidates, point);
  };
}
