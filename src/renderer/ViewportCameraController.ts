/**
 * Dual-camera (orthographic + perspective), OrbitControls, bottom-sheet inset
 * projection offset, and smooth crystallographic axis transition controller
 * for `CrystalViewport`.
 *
 * Ownership contract:
 * - Owns `perspCamera`, `orthoCamera`, `controls`, and transition state.
 * - Zero React imports and zero scene/WebGLRenderer ownership.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Mat3 } from '../core';
import type { CameraSnapshotState } from '../io';
import {
  computeAxisCameraPose,
  orthoHalfHeightFromPerspective,
  perspectiveDistanceFromOrtho,
  type AxisPreset,
  type ProjectionMode,
} from '../viewer';

const PERSPECTIVE_FOV = 40;

interface CameraTransition {
  readonly targetPosition: THREE.Vector3;
  readonly targetLookAt: THREE.Vector3;
  readonly targetUp: THREE.Vector3;
  lastTimestamp: number;
}

export class ViewportCameraController {
  private readonly container: HTMLElement;
  private readonly isSoftwareGl: boolean;
  private readonly onRequestRender: () => void;

  private readonly perspCamera: THREE.PerspectiveCamera;
  private readonly orthoCamera: THREE.OrthographicCamera;
  private activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private readonly controls: OrbitControls;

  private projection: ProjectionMode = 'orthographic';
  private orthoHalfHeight = 8;
  private viewportBottomInset = 0;
  private transition: CameraTransition | null = null;

  constructor(
    container: HTMLElement,
    domElement: HTMLElement,
    isSoftwareGl: boolean,
    onRequestRender: () => void,
  ) {
    this.container = container;
    this.isSoftwareGl = isSoftwareGl;
    this.onRequestRender = onRequestRender;

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    const aspect = width / height;

    this.perspCamera = new THREE.PerspectiveCamera(PERSPECTIVE_FOV, aspect, 0.05, 500);
    this.orthoCamera = new THREE.OrthographicCamera(
      -this.orthoHalfHeight * aspect,
      this.orthoHalfHeight * aspect,
      this.orthoHalfHeight,
      -this.orthoHalfHeight,
      -500,
      500,
    );
    this.activeCamera = this.orthoCamera;

    this.controls = new OrbitControls(this.activeCamera, domElement);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.08;
    this.controls.screenSpacePanning = true;
    this.controls.minDistance = 1.0;
    this.controls.maxDistance = 300;
    this.controls.minZoom = 0.15;
    this.controls.maxZoom = 20;

    this.controls.addEventListener('start', this.handleControlsStart);
    this.controls.addEventListener('change', this.handleControlsChange);
  }

  public getPerspCamera(): THREE.PerspectiveCamera {
    return this.perspCamera;
  }

  public getOrthoCamera(): THREE.OrthographicCamera {
    return this.orthoCamera;
  }

  public getActiveCamera(): THREE.PerspectiveCamera | THREE.OrthographicCamera {
    return this.activeCamera;
  }

  public getControlsTarget(): THREE.Vector3 {
    return this.controls.target;
  }

  public getOrthoHalfHeight(): number {
    return this.orthoHalfHeight;
  }

  public isDampingEnabled(): boolean {
    return this.controls.enableDamping;
  }

  public updateControls(): boolean {
    return this.controls.update();
  }

  public setControlsEnabled(enabled: boolean): void {
    this.controls.enabled = enabled;
  }

  public isControlsEnabled(): boolean {
    return this.controls.enabled;
  }

  /**
   * Smoothly offsets and scales both cameras to frame the visible region above a bottom
   * mobile sheet without resizing the WebGL drawing buffer (zero buffer reallocation/flash).
   */
  public setViewportBottomInset(insetPx: number): boolean {
    const nextInset = Number.isFinite(insetPx) ? Math.max(0, insetPx) : 0;
    if (nextInset === 0 && this.viewportBottomInset === 0) return false;
    if (nextInset > 0 && Math.abs(nextInset - this.viewportBottomInset) < 0.25) return false;
    this.viewportBottomInset = nextInset;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.applyCameraProjection(width, height);
    return true;
  }

  public getEffectiveVisibleHeight(totalHeight: number): number {
    const safeHeight = Math.max(totalHeight, 1);
    const maxInset = Math.max(0, safeHeight - 120);
    const clampedInset = Math.max(0, Math.min(this.viewportBottomInset, maxInset));
    return Math.max(1, safeHeight - clampedInset);
  }

  public applyCameraProjection(width: number, height: number): void {
    const safeWidth = Math.max(width, 1);
    const safeHeight = Math.max(height, 1);
    const visibleHeight = this.getEffectiveVisibleHeight(safeHeight);
    const clampedInset = safeHeight - visibleHeight;
    const visibleAspect = safeWidth / visibleHeight;

    this.perspCamera.aspect = visibleAspect;
    this.orthoCamera.left = -this.orthoHalfHeight * visibleAspect;
    this.orthoCamera.right = this.orthoHalfHeight * visibleAspect;
    this.orthoCamera.top = this.orthoHalfHeight;
    this.orthoCamera.bottom = -this.orthoHalfHeight;

    if (clampedInset > 0.5) {
      this.perspCamera.setViewOffset(safeWidth, visibleHeight, 0, 0, safeWidth, safeHeight);
      this.orthoCamera.setViewOffset(safeWidth, visibleHeight, 0, 0, safeWidth, safeHeight);
    } else {
      this.perspCamera.clearViewOffset();
      this.orthoCamera.clearViewOffset();
    }

    this.perspCamera.updateProjectionMatrix();
    this.orthoCamera.updateProjectionMatrix();
  }

  public getCameraState(): CameraSnapshotState {
    const cam = this.activeCamera;
    const target = this.controls.target;
    const effectiveOrthoHalfHeight = Math.max(
      this.orthoHalfHeight / Math.max(this.orthoCamera.zoom, 1e-4),
      0.1,
    );
    return {
      position: [cam.position.x, cam.position.y, cam.position.z],
      target: [target.x, target.y, target.z],
      up: [cam.up.x, cam.up.y, cam.up.z],
      projection: this.projection,
      orthoHalfHeight: effectiveOrthoHalfHeight,
      fov: this.perspCamera.fov,
    };
  }

  public setCameraState(state: CameraSnapshotState): void {
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);

    const position = new THREE.Vector3(state.position[0], state.position[1], state.position[2]);
    const target = new THREE.Vector3(state.target[0], state.target[1], state.target[2]);
    const up = new THREE.Vector3(state.up[0], state.up[1], state.up[2]);
    if (up.lengthSq() <= 1e-12) {
      up.set(0, 1, 0);
    } else {
      up.normalize();
    }

    const clampedFov = Math.max(5, Math.min(175, state.fov));
    const clampedOrthoHalfHeight = Math.max(state.orthoHalfHeight, 0.1);

    this.transition = null;
    this.controls.target.copy(target);

    this.perspCamera.fov = clampedFov;
    this.perspCamera.position.copy(position);
    this.perspCamera.up.copy(up);
    this.perspCamera.lookAt(target);

    this.orthoHalfHeight = clampedOrthoHalfHeight;
    this.orthoCamera.zoom = 1;
    this.orthoCamera.position.copy(position);
    this.orthoCamera.up.copy(up);
    this.orthoCamera.lookAt(target);

    this.applyCameraProjection(width, height);

    this.projection = state.projection;
    this.activeCamera =
      state.projection === 'orthographic' ? this.orthoCamera : this.perspCamera;
    this.controls.object = this.activeCamera;
    this.controls.update();
    this.onRequestRender();
  }

  public setProjection(mode: ProjectionMode): void {
    if (this.projection === mode) return;

    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);

    const target = this.controls.target.clone();
    const offset = this.activeCamera.position.clone().sub(target);
    const dist = Math.max(offset.length(), 1e-3);
    const dir = offset.divideScalar(dist);
    const up = this.activeCamera.up.clone();

    if (mode === 'orthographic') {
      const halfH = orthoHalfHeightFromPerspective(dist, this.perspCamera.fov);
      this.orthoHalfHeight = Math.max(halfH, 0.25);
      this.orthoCamera.zoom = 1;
      this.orthoCamera.position.copy(this.perspCamera.position);
      this.orthoCamera.up.copy(up);
      this.orthoCamera.lookAt(target);
      this.activeCamera = this.orthoCamera;
    } else {
      const effectiveHalfH = this.orthoHalfHeight / Math.max(this.orthoCamera.zoom, 1e-4);
      const newDist = Math.max(
        perspectiveDistanceFromOrtho(effectiveHalfH, this.perspCamera.fov),
        1.0,
      );
      this.perspCamera.position.copy(target).addScaledVector(dir, newDist);
      this.perspCamera.up.copy(up);
      this.perspCamera.lookAt(target);
      this.activeCamera = this.perspCamera;
    }

    this.applyCameraProjection(width, height);

    this.projection = mode;
    this.transition = null;
    this.controls.object = this.activeCamera;
    this.controls.update();
    this.onRequestRender();
  }

  public resetView(center: readonly [number, number, number], boundingRadius: number): void {
    const radius = Math.max(boundingRadius, 2.0);
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    const visibleHeight = this.getEffectiveVisibleHeight(height);
    const visibleAspect = width / visibleHeight;

    // Classic angled crystallographic orientation so a, b, c axes read clearly
    const viewDir = new THREE.Vector3(0.58, 0.42, 0.7).normalize();
    const fitHalfHeight = visibleAspect < 1 ? (radius * 1.32) / visibleAspect : radius * 1.32;
    const perspDist = Math.max(
      perspectiveDistanceFromOrtho(fitHalfHeight, this.perspCamera.fov),
      radius * 2.2,
    );

    const target = new THREE.Vector3(center[0], center[1], center[2]);
    const position = target.clone().addScaledVector(viewDir, perspDist);

    this.transition = null;
    this.controls.target.copy(target);

    // Sync both cameras cleanly
    this.perspCamera.position.copy(position);
    this.perspCamera.up.set(0, 1, 0);
    this.perspCamera.lookAt(target);

    this.orthoHalfHeight = fitHalfHeight;
    this.orthoCamera.zoom = 1;
    this.orthoCamera.position.copy(position);
    this.orthoCamera.up.set(0, 1, 0);
    this.orthoCamera.lookAt(target);

    this.applyCameraProjection(width, height);

    this.controls.update();
    this.onRequestRender();
  }

  public alignToAxis(
    preset: AxisPreset,
    lattice: Mat3,
    center: readonly [number, number, number],
  ): void {
    const currentTarget = this.controls.target;
    const currentDist = Math.max(this.activeCamera.position.distanceTo(currentTarget), 2.0);
    const pose = computeAxisCameraPose(lattice, center, preset, currentDist);

    const targetPos = new THREE.Vector3(pose.position[0], pose.position[1], pose.position[2]);
    const targetLookAt = new THREE.Vector3(pose.target[0], pose.target[1], pose.target[2]);
    const targetUp = new THREE.Vector3(pose.up[0], pose.up[1], pose.up[2]);

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (this.isSoftwareGl || prefersReducedMotion) {
      this.transition = null;
      this.activeCamera.up.copy(targetUp);
      this.activeCamera.position.copy(targetPos);
      this.controls.target.copy(targetLookAt);
      this.activeCamera.lookAt(targetLookAt);
      this.controls.update();
      this.onRequestRender();
      return;
    }

    this.transition = {
      targetPosition: targetPos,
      targetLookAt,
      targetUp,
      lastTimestamp: performance.now(),
    };
    this.onRequestRender();
  }

  public stepTransition(now: number): boolean {
    const tr = this.transition;
    if (!tr) return false;

    const dt = Math.min((now - tr.lastTimestamp) / 1000, 0.1);
    tr.lastTimestamp = now;
    const alpha = 1 - Math.exp(-12 * dt);

    this.activeCamera.position.lerp(tr.targetPosition, alpha);
    this.controls.target.lerp(tr.targetLookAt, alpha);
    this.activeCamera.up.lerp(tr.targetUp, alpha).normalize();
    this.activeCamera.lookAt(this.controls.target);

    const posDone = this.activeCamera.position.distanceTo(tr.targetPosition) < 1e-3;
    const targetDone = this.controls.target.distanceTo(tr.targetLookAt) < 1e-3;
    const upDone = this.activeCamera.up.distanceTo(tr.targetUp) < 1e-3;

    if (posDone && targetDone && upDone) {
      this.activeCamera.position.copy(tr.targetPosition);
      this.controls.target.copy(tr.targetLookAt);
      this.activeCamera.up.copy(tr.targetUp);
      this.activeCamera.lookAt(this.controls.target);
      this.transition = null;
      return false;
    }
    return true;
  }

  public dispose(): void {
    this.transition = null;
    this.controls.removeEventListener('start', this.handleControlsStart);
    this.controls.removeEventListener('change', this.handleControlsChange);
    this.controls.dispose();
  }

  private readonly handleControlsStart = (): void => {
    this.transition = null;
  };

  private readonly handleControlsChange = (): void => {
    this.onRequestRender();
  };
}
