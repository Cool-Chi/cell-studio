/**
 * Stateless pointer self-healing, 3D raycast deduplication, and 10px touch
 * proximity assist helpers for `CrystalViewport`.
 *
 * Zero React or GPU resource ownership.
 */
import * as THREE from 'three';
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
}

export const MOUSE_TAP_THRESHOLD_PX = 6;
export const TOUCH_TAP_THRESHOLD_PX = 12;
export const TOUCH_HIT_ASSIST_PX = 10;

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
