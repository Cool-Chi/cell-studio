/**
 * Dedicated Three.js rendering layer for M6 Miller-index (hkl) lattice planes.
 *
 * Renders each plane's clipped convex polygon (3–6 vertices) as a translucent DoubleSide
 * triangle-fan Mesh (renderOrder = 4, polygonOffset) plus a crisp closed LineLoop border
 * (renderOrder = 5). Supports zero-geometry-rebuild style updates via `setStyle`.
 */
import * as THREE from 'three';
import type { LatticePlaneRule, RenderLatticePlanesData } from '../viewer';

interface PlaneEntry {
  readonly faceMesh: THREE.Mesh;
  readonly borderLine: THREE.LineLoop;
  readonly faceMaterial: THREE.MeshStandardMaterial;
  readonly borderMaterial: THREE.LineBasicMaterial;
}

export class LatticePlaneLayer {
  public readonly group = new THREE.Group();
  private readonly entries = new Map<string, PlaneEntry>();

  constructor() {
    this.group.name = 'LatticePlaneLayer';
  }

  /**
   * Rebuilds all lattice plane face meshes and closed borders from projected plane polygons.
   */
  public update(data: RenderLatticePlanesData): void {
    this.clearEntries();

    for (const plane of data.planes) {
      const verts = plane.vertices;
      if (verts.length < 3) continue;

      const triCount = verts.length - 2;
      const positions = new Float32Array(triCount * 9);
      const normals = new Float32Array(triCount * 9);
      const v0 = verts[0]!;
      const [nx, ny, nz] = plane.normal;

      for (let i = 1; i < verts.length - 1; i++) {
        const v1 = verts[i]!;
        const v2 = verts[i + 1]!;
        const offset = (i - 1) * 9;

        positions[offset] = v0[0];
        positions[offset + 1] = v0[1];
        positions[offset + 2] = v0[2];
        positions[offset + 3] = v1[0];
        positions[offset + 4] = v1[1];
        positions[offset + 5] = v1[2];
        positions[offset + 6] = v2[0];
        positions[offset + 7] = v2[1];
        positions[offset + 8] = v2[2];

        normals[offset] = nx;
        normals[offset + 1] = ny;
        normals[offset + 2] = nz;
        normals[offset + 3] = nx;
        normals[offset + 4] = ny;
        normals[offset + 5] = nz;
        normals[offset + 6] = nx;
        normals[offset + 7] = ny;
        normals[offset + 8] = nz;
      }

      const faceGeo = new THREE.BufferGeometry();
      faceGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      faceGeo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      faceGeo.computeBoundingBox();
      faceGeo.computeBoundingSphere();

      const clampedOpacity = Math.max(0.05, Math.min(0.95, plane.opacity));
      const faceMaterial = new THREE.MeshStandardMaterial({
        color: plane.colorHex,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: clampedOpacity,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
        roughness: 0.6,
        metalness: 0.05,
      });

      const faceMesh = new THREE.Mesh(faceGeo, faceMaterial);
      faceMesh.renderOrder = 4;

      const borderPositions = new Float32Array(verts.length * 3);
      for (let i = 0; i < verts.length; i++) {
        const v = verts[i]!;
        const offset = i * 3;
        borderPositions[offset] = v[0];
        borderPositions[offset + 1] = v[1];
        borderPositions[offset + 2] = v[2];
      }

      const borderGeo = new THREE.BufferGeometry();
      borderGeo.setAttribute('position', new THREE.BufferAttribute(borderPositions, 3));
      borderGeo.computeBoundingSphere();

      const borderMaterial = new THREE.LineBasicMaterial({
        color: plane.colorHex,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
      });

      const borderLine = new THREE.LineLoop(borderGeo, borderMaterial);
      borderLine.renderOrder = 5;
      borderLine.visible = plane.showBorder;

      this.group.add(faceMesh, borderLine);
      this.entries.set(plane.id, {
        faceMesh,
        borderLine,
        faceMaterial,
        borderMaterial,
      });
    }
  }

  /**
   * Zero-geometry-rebuild style update for plane color, opacity, and border visibility.
   */
  public setStyle(rules: readonly LatticePlaneRule[]): void {
    for (const rule of rules) {
      const entry = this.entries.get(rule.id);
      if (!entry) continue;

      const clampedOpacity = Math.max(0.05, Math.min(0.95, rule.opacity));
      entry.faceMaterial.color.set(rule.colorHex);
      entry.faceMaterial.opacity = clampedOpacity;
      entry.borderMaterial.color.set(rule.colorHex);
      entry.faceMesh.visible = rule.enabled;
      entry.borderLine.visible = rule.enabled && rule.showBorder;
    }
  }

  private clearEntries(): void {
    for (const entry of this.entries.values()) {
      this.group.remove(entry.faceMesh, entry.borderLine);
      entry.faceMesh.geometry.dispose();
      entry.faceMaterial.dispose();
      entry.borderLine.geometry.dispose();
      entry.borderMaterial.dispose();
    }
    this.entries.clear();
  }

  public dispose(): void {
    this.clearEntries();
  }
}
