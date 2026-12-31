/**
 * 3D multi-measurement overlay (batched dashed lines at renderOrder = 10 and
 * 3D angle arcs at renderOrder = 9) and 2D screen-projected label emitter for
 * `CrystalViewport`.
 *
 * Ownership contract:
 * - Owns a dedicated `THREE.Group` (`measurementGroup`) containing replaceable
 *   batched `THREE.LineSegments` geometries and materials, plus a pre-allocated
 *   scratch vector for zero-GC per-frame projection.
 * - Strictly disposes every replaced/removed BufferGeometry and Material.
 * - Zero React imports.
 */
import * as THREE from 'three';
import {
  buildMeasurementLabelDescriptors,
  collectHighlightedMeasurementAtoms,
  computeAngleArcPoints,
  computeAngleLabelAnchor,
  measureAngle,
  measureDistance,
  type AngleHighlightAnnotation,
  type RenderAtomInstance,
  type ResolvedMeasurement,
} from '../viewer';
import { buildAngleSectorGeometryData, resolveAngleHighlightTriplet } from './renderingMath';

export interface MeasurementOverlayItem {
  readonly id: string;
  readonly measurementId?: string;
  readonly kind: 'distance' | 'angle' | 'point';
  readonly text: string;
  readonly x: number;
  readonly y: number;
}

const MEASUREMENT_LINE_COLOR = 0xf59e0b;
const MEASUREMENT_ARC_COLOR = 0x38bdf8;

export class ViewportMeasurementOverlay {
  private readonly scene: THREE.Scene;
  private readonly container: HTMLElement;
  private readonly onOverlaysChange?: (overlays: readonly MeasurementOverlayItem[]) => void;

  private readonly measurementGroup: THREE.Group;
  private readonly highlightAngleGroup: THREE.Group;
  private resolvedMeasurements: readonly ResolvedMeasurement[] = [];
  private pendingAtoms: readonly RenderAtomInstance[] = [];
  private highlightedAtoms: readonly RenderAtomInstance[] = [];
  private highlightAngles: readonly AngleHighlightAnnotation[] = [];

  private dashedLineSegments: THREE.LineSegments | null = null;
  private angleArcSegments: THREE.LineSegments | null = null;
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
    this.measurementGroup = new THREE.Group();
    this.measurementGroup.name = 'measurement-overlay-group';
    this.highlightAngleGroup = new THREE.Group();
    this.highlightAngleGroup.name = 'highlight-angle-overlay-group';
    this.scene.add(this.measurementGroup, this.highlightAngleGroup);
  }

  public getMeasurementGroup(): THREE.Group {
    return this.measurementGroup;
  }

  public getHighlightAngleGroup(): THREE.Group {
    return this.highlightAngleGroup;
  }

  public setHighlightAnglesVisible(visible: boolean): void {
    this.highlightAngleGroup.visible = visible;
  }

  public getMeasurementLine(): THREE.Line | null {
    return this.dashedLineSegments;
  }

  public getAngleArcLine(): THREE.LineSegments | null {
    return this.angleArcSegments;
  }

  public getResolvedMeasurements(): readonly ResolvedMeasurement[] {
    return this.resolvedMeasurements;
  }

  public getPendingAtoms(): readonly RenderAtomInstance[] {
    return this.pendingAtoms;
  }

  public getHighlightedAtoms(): readonly RenderAtomInstance[] {
    return this.highlightedAtoms;
  }

  public getMeasurementAtoms(): readonly RenderAtomInstance[] {
    return this.highlightedAtoms;
  }

  public setMeasurements(
    resolvedMeasurements: readonly ResolvedMeasurement[],
    pendingAtoms: readonly RenderAtomInstance[],
    activeCamera: THREE.Camera,
  ): void {
    this.resolvedMeasurements = resolvedMeasurements;
    this.pendingAtoms = pendingAtoms;
    this.highlightedAtoms = collectHighlightedMeasurementAtoms(resolvedMeasurements, pendingAtoms);
    this.rebuildMeasurementLines();
    this.emitOverlays(activeCamera, true);
  }

  /**
   * Backward-compatible single-sequence setter used by legacy callers and unit tests.
   */
  public setMeasurementAtoms(
    measurementAtoms: readonly RenderAtomInstance[],
    activeCamera: THREE.Camera,
  ): void {
    if (measurementAtoms.length === 2) {
      const a = measurementAtoms[0]!;
      const b = measurementAtoms[1]!;
      const rec: ResolvedMeasurement = {
        id: 'legacy-dist',
        kind: 'distance',
        atoms: [a, b],
        distance: measureDistance(a, b),
      };
      this.setMeasurements([rec], [], activeCamera);
      return;
    }
    if (measurementAtoms.length >= 3) {
      const a = measurementAtoms[0]!;
      const v = measurementAtoms[1]!;
      const c = measurementAtoms[2]!;
      const angle = measureAngle(a, v, c);
      const arcPoints = angle.degenerate ? [] : computeAngleArcPoints(a.cart, v.cart, c.cart);
      const rec: ResolvedMeasurement = {
        id: 'legacy-angle',
        kind: 'angle',
        atoms: [a, v, c],
        angle,
        arcPoints,
        labelAnchor: computeAngleLabelAnchor(v.cart, arcPoints),
      };
      this.setMeasurements([rec], [], activeCamera);
      return;
    }
    this.setMeasurements([], measurementAtoms, activeCamera);
  }

  public rebuildMeasurementLines(): void {
    this.clearMeshes();

    const dashedPositions: number[] = [];
    const arcPositions: number[] = [];

    const pushSegment = (
      target: number[],
      p0: readonly [number, number, number],
      p1: readonly [number, number, number],
    ): void => {
      target.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2]);
    };

    for (let i = 0; i < this.resolvedMeasurements.length; i += 1) {
      const rec = this.resolvedMeasurements[i]!;
      if (rec.kind === 'distance') {
        pushSegment(dashedPositions, rec.atoms[0].cart, rec.atoms[1].cart);
      } else {
        pushSegment(dashedPositions, rec.atoms[0].cart, rec.atoms[1].cart);
        pushSegment(dashedPositions, rec.atoms[1].cart, rec.atoms[2].cart);
        for (let j = 0; j + 1 < rec.arcPoints.length; j += 1) {
          pushSegment(arcPositions, rec.arcPoints[j]!, rec.arcPoints[j + 1]!);
        }
      }
    }

    // Provisional dashed leg while picking a 3-point angle (2 points selected so far)
    if (this.pendingAtoms.length >= 2) {
      for (let i = 0; i + 1 < this.pendingAtoms.length; i += 1) {
        pushSegment(dashedPositions, this.pendingAtoms[i]!.cart, this.pendingAtoms[i + 1]!.cart);
      }
    }

    if (arcPositions.length > 0) {
      const arcGeo = new THREE.BufferGeometry();
      arcGeo.setAttribute(
        'position',
        new THREE.BufferAttribute(new Float32Array(arcPositions), 3),
      );
      const arcMat = new THREE.LineBasicMaterial({
        color: MEASUREMENT_ARC_COLOR,
        depthTest: false,
        transparent: true,
        opacity: 0.95,
      });
      const arcLines = new THREE.LineSegments(arcGeo, arcMat);
      arcLines.renderOrder = 9;
      arcLines.frustumCulled = false;
      this.angleArcSegments = arcLines;
      this.measurementGroup.add(arcLines);
    }

    if (dashedPositions.length > 0) {
      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute(
        'position',
        new THREE.BufferAttribute(new Float32Array(dashedPositions), 3),
      );
      const lineMat = new THREE.LineDashedMaterial({
        color: MEASUREMENT_LINE_COLOR,
        dashSize: 0.24,
        gapSize: 0.14,
        depthTest: false,
        transparent: true,
        opacity: 0.95,
      });
      const lines = new THREE.LineSegments(lineGeo, lineMat);
      lines.computeLineDistances();
      lines.renderOrder = 10;
      lines.frustumCulled = false;
      this.dashedLineSegments = lines;
      this.measurementGroup.add(lines);
    }
  }

  public emitOverlays(activeCamera: THREE.Camera, force = false): void {
    const onOverlaysChange = this.onOverlaysChange;
    if (!onOverlaysChange) return;

    const descriptors = buildMeasurementLabelDescriptors(
      this.resolvedMeasurements,
      this.pendingAtoms,
    );
    const items: MeasurementOverlayItem[] = [];

    for (let i = 0; i < descriptors.length; i += 1) {
      const desc = descriptors[i]!;
      const p = this.projectToLocal(
        desc.worldPosition[0],
        desc.worldPosition[1],
        desc.worldPosition[2],
        activeCamera,
      );
      if (!p.visible) continue;
      items.push({
        id: desc.id,
        ...(desc.measurementId !== undefined ? { measurementId: desc.measurementId } : {}),
        kind: desc.kind,
        text: desc.text,
        x: Math.round(p.x),
        y: Math.round(p.y + desc.screenOffsetY),
      });
    }

    const signature = items
      .map((it) => `${it.id}:${it.measurementId ?? ''}:${it.text}:${it.x},${it.y}`)
      .join('|');
    if (force || signature !== this.lastOverlaySignature) {
      this.lastOverlaySignature = signature;
      onOverlaysChange(items);
    }
  }

  public setHighlightAngles(
    angles: readonly AngleHighlightAnnotation[],
    atoms: readonly RenderAtomInstance[],
  ): void {
    this.highlightAngles = angles;
    this.rebuildHighlightAngles(atoms);
  }

  public rebuildHighlightAngles(atoms: readonly RenderAtomInstance[]): void {
    this.clearHighlightAngleMeshes();
    if (this.highlightAngles.length === 0 || atoms.length === 0) return;

    for (let i = 0; i < this.highlightAngles.length; i += 1) {
      const ann = this.highlightAngles[i]!;
      const triplet = resolveAngleHighlightTriplet(ann, atoms);
      if (!triplet) continue;

      const [atomA, vertex, atomC] = triplet;
      const arcPoints = computeAngleArcPoints(atomA.cart, vertex.cart, atomC.cart);
      if (arcPoints.length < 2) continue;

      // 3D crisp angle arc (renderOrder = 9, ADR-087)
      const arcPositions = new Float32Array((arcPoints.length - 1) * 6);
      for (let j = 0; j + 1 < arcPoints.length; j += 1) {
        const p0 = arcPoints[j]!;
        const p1 = arcPoints[j + 1]!;
        const offset = j * 6;
        arcPositions[offset] = p0[0];
        arcPositions[offset + 1] = p0[1];
        arcPositions[offset + 2] = p0[2];
        arcPositions[offset + 3] = p1[0];
        arcPositions[offset + 4] = p1[1];
        arcPositions[offset + 5] = p1[2];
      }
      const arcGeo = new THREE.BufferGeometry();
      arcGeo.setAttribute('position', new THREE.BufferAttribute(arcPositions, 3));
      const arcMat = new THREE.LineBasicMaterial({
        color: ann.colorHex,
        transparent: true,
        opacity: 0.96,
        depthTest: true,
        depthWrite: false,
        fog: false,
      });
      const arcLines = new THREE.LineSegments(arcGeo, arcMat);
      arcLines.renderOrder = 9;
      arcLines.frustumCulled = false;
      this.highlightAngleGroup.add(arcLines);

      // Optional translucent 3D sector fill (DoubleSide, depthWrite: false, renderOrder = 9)
      if (ann.showSector) {
        const sectorPositions = buildAngleSectorGeometryData(vertex.cart, arcPoints);
        if (sectorPositions.length > 0) {
          const sectorGeo = new THREE.BufferGeometry();
          sectorGeo.setAttribute('position', new THREE.BufferAttribute(sectorPositions, 3));
          const sectorMat = new THREE.MeshBasicMaterial({
            color: ann.colorHex,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.24,
            depthTest: true,
            depthWrite: false,
            fog: false,
          });
          const sectorMesh = new THREE.Mesh(sectorGeo, sectorMat);
          sectorMesh.renderOrder = 9;
          sectorMesh.frustumCulled = false;
          this.highlightAngleGroup.add(sectorMesh);
        }
      }
    }
  }

  public dispose(): void {
    this.clearMeshes();
    this.clearHighlightAngleMeshes();
    this.scene.remove(this.measurementGroup);
    this.scene.remove(this.highlightAngleGroup);
    this.resolvedMeasurements = [];
    this.pendingAtoms = [];
    this.highlightedAtoms = [];
    this.highlightAngles = [];
    this.lastOverlaySignature = '';
  }

  private clearMeshes(): void {
    if (this.dashedLineSegments) {
      this.measurementGroup.remove(this.dashedLineSegments);
      this.dashedLineSegments.geometry.dispose();
      (this.dashedLineSegments.material as THREE.Material).dispose();
      this.dashedLineSegments = null;
    }
    if (this.angleArcSegments) {
      this.measurementGroup.remove(this.angleArcSegments);
      this.angleArcSegments.geometry.dispose();
      (this.angleArcSegments.material as THREE.Material).dispose();
      this.angleArcSegments = null;
    }
  }

  private clearHighlightAngleMeshes(): void {
    while (this.highlightAngleGroup.children.length > 0) {
      const child = this.highlightAngleGroup.children[0]!;
      this.highlightAngleGroup.remove(child);
      if (
        child instanceof THREE.Mesh ||
        child instanceof THREE.LineSegments ||
        child instanceof THREE.Line
      ) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => m.dispose());
        } else {
          child.material.dispose();
        }
      }
    }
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
