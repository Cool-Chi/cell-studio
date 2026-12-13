/**
 * 3D dashed measurement line (renderOrder = 10) and 2D screen-projected
 * distance/angle/point overlay label emitter for `CrystalViewport`.
 *
 * Ownership contract:
 * - Owns the replaceable `measurementLine` geometry and material, plus a
 *   pre-allocated scratch vector for zero-GC per-frame projection.
 * - Zero React imports.
 */
import * as THREE from 'three';
import { measureAngle, measureDistance, type RenderAtomInstance } from '../viewer';

export interface MeasurementOverlayItem {
  readonly id: string;
  readonly kind: 'distance' | 'angle' | 'point';
  readonly text: string;
  readonly x: number;
  readonly y: number;
}

export class ViewportMeasurementOverlay {
  private readonly scene: THREE.Scene;
  private readonly container: HTMLElement;
  private readonly onOverlaysChange?: (overlays: readonly MeasurementOverlayItem[]) => void;

  private measurementAtoms: readonly RenderAtomInstance[] = [];
  private measurementLine: THREE.Line | null = null;
  private lastOverlaySignature = '';
  private readonly scratchVec = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    container: HTMLElement,
    onOverlaysChange?: (overlays: readonly MeasurementOverlayItem[]) => void,
  ) {
    this.scene = scene;
    this.container = container;
    this.onOverlaysChange = onOverlaysChange;
  }

  public getMeasurementAtoms(): readonly RenderAtomInstance[] {
    return this.measurementAtoms;
  }

  public getMeasurementLine(): THREE.Line | null {
    return this.measurementLine;
  }

  public setMeasurementAtoms(
    measurementAtoms: readonly RenderAtomInstance[],
    activeCamera: THREE.Camera,
  ): void {
    this.measurementAtoms = measurementAtoms;
    this.rebuildMeasurementLines();
    this.emitOverlays(activeCamera, true);
  }

  public rebuildMeasurementLines(): void {
    if (this.measurementLine) {
      this.scene.remove(this.measurementLine);
      this.measurementLine.geometry.dispose();
      (this.measurementLine.material as THREE.Material).dispose();
      this.measurementLine = null;
    }

    if (this.measurementAtoms.length < 2) return;

    const points = this.measurementAtoms.map(
      (a) => new THREE.Vector3(a.cart[0], a.cart[1], a.cart[2]),
    );
    const geo = new THREE.BufferGeometry().setFromPoints(points);
    const mat = new THREE.LineDashedMaterial({
      color: 0xf59e0b,
      dashSize: 0.24,
      gapSize: 0.14,
      depthTest: false,
      transparent: true,
      opacity: 0.95,
    });
    const line = new THREE.Line(geo, mat);
    line.computeLineDistances();
    line.renderOrder = 10;
    this.measurementLine = line;
    this.scene.add(line);
  }

  public emitOverlays(activeCamera: THREE.Camera, force = false): void {
    const onOverlaysChange = this.onOverlaysChange;
    if (!onOverlaysChange) return;

    const items: MeasurementOverlayItem[] = [];
    const pts = this.measurementAtoms;

    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const p = this.projectToLocal(a.cart[0], a.cart[1], a.cart[2], activeCamera);
      if (p.visible) {
        items.push({
          id: `pt-${i}`,
          kind: 'point',
          text: `${i + 1}`,
          x: Math.round(p.x),
          y: Math.round(p.y - 16),
        });
      }
    }

    if (pts.length >= 2) {
      const d12 = measureDistance(pts[0]!, pts[1]!);
      const p = this.projectToLocal(
        d12.midpoint[0],
        d12.midpoint[1],
        d12.midpoint[2],
        activeCamera,
      );
      if (p.visible) {
        items.push({
          id: 'dist-12',
          kind: 'distance',
          text: `${d12.distance.toFixed(3)} Å`,
          x: Math.round(p.x),
          y: Math.round(p.y),
        });
      }
    }

    if (pts.length === 3) {
      const d23 = measureDistance(pts[1]!, pts[2]!);
      const p23 = this.projectToLocal(
        d23.midpoint[0],
        d23.midpoint[1],
        d23.midpoint[2],
        activeCamera,
      );
      if (p23.visible) {
        items.push({
          id: 'dist-23',
          kind: 'distance',
          text: `${d23.distance.toFixed(3)} Å`,
          x: Math.round(p23.x),
          y: Math.round(p23.y),
        });
      }

      const ang = measureAngle(pts[0]!, pts[1]!, pts[2]!);
      const v = pts[1]!;
      const pAngle = this.projectToLocal(v.cart[0], v.cart[1], v.cart[2], activeCamera);
      if (pAngle.visible) {
        items.push({
          id: 'angle-123',
          kind: 'angle',
          text: ang.degenerate ? 'Degenerate' : `${ang.angleDeg.toFixed(2)}°`,
          x: Math.round(pAngle.x),
          y: Math.round(pAngle.y + 22),
        });
      }
    }

    const signature = items.map((it) => `${it.id}:${it.text}:${it.x},${it.y}`).join('|');
    if (force || signature !== this.lastOverlaySignature) {
      this.lastOverlaySignature = signature;
      onOverlaysChange(items);
    }
  }

  public dispose(): void {
    if (this.measurementLine) {
      this.scene.remove(this.measurementLine);
      this.measurementLine.geometry.dispose();
      (this.measurementLine.material as THREE.Material).dispose();
      this.measurementLine = null;
    }
    this.measurementAtoms = [];
    this.lastOverlaySignature = '';
  }

  private projectToLocal(
    x: number,
    y: number,
    z: number,
    activeCamera: THREE.Camera,
  ): { x: number; y: number; visible: boolean } {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    this.scratchVec.set(x, y, z).project(activeCamera);
    const visible = this.scratchVec.z >= -1 && this.scratchVec.z <= 1;
    return {
      x: (this.scratchVec.x * 0.5 + 0.5) * width,
      y: (-this.scratchVec.y * 0.5 + 0.5) * height,
      visible,
    };
  }
}
