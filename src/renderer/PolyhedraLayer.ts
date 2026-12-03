/**
 * Dedicated Three.js rendering layer for M4 coordination polyhedra.
 *
 * Implements Two-Pass Convex Transparency (BackSide pass -> FrontSide pass with polygonOffset)
 * sharing a single merged BufferGeometry, plus a single merged outer-edge LineSegments draw call.
 */
import * as THREE from 'three';
import type { RenderPolyhedraData } from '../viewer';

export interface PolyhedraStyleUpdate {
  readonly visible: boolean;
  readonly opacity: number;
  readonly showEdges: boolean;
}

export class PolyhedraLayer {
  public readonly group = new THREE.Group();

  // Shared materials (disposed only in dispose())
  private readonly backMaterial: THREE.MeshStandardMaterial;
  private readonly frontMaterial: THREE.MeshStandardMaterial;
  private readonly edgeMaterial: THREE.LineBasicMaterial;

  // Replaceable per-scene meshes & geometries
  private geometry: THREE.BufferGeometry | null = null;
  private backMesh: THREE.Mesh | null = null;
  private frontMesh: THREE.Mesh | null = null;
  private edgesLine: THREE.LineSegments | null = null;

  // Cached style state
  private visible = false;
  private opacity = 0.42;
  private showEdges = true;

  // Scratch math objects (zero GC in geometry build loops)
  private readonly scratchVecA = new THREE.Vector3();
  private readonly scratchVecB = new THREE.Vector3();
  private readonly scratchVecC = new THREE.Vector3();
  private readonly scratchColor = new THREE.Color();

  constructor() {
    this.group.name = 'PolyhedraLayer';

    this.backMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      side: THREE.BackSide,
      transparent: true,
      opacity: this.opacity,
      depthWrite: false,
      roughness: 0.48,
      metalness: 0.08,
    });
    this.frontMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      side: THREE.FrontSide,
      transparent: true,
      opacity: this.opacity,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
      roughness: 0.45,
      metalness: 0.08,
    });
    this.edgeMaterial = new THREE.LineBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
  }

  /**
   * Rebuilds merged Two-Pass Convex Transparency polyhedra meshes and outer edge segments.
   */
  public update(data: RenderPolyhedraData): void {
    this.disposeMeshes();

    const polys = data.polyhedra;
    if (polys.length === 0) return;

    let totalTriangles = 0;
    let totalEdgeSegments = 0;
    for (const poly of polys) {
      totalTriangles += Math.floor(poly.triangleIndices.length / 3);
      totalEdgeSegments += Math.floor(poly.edgeIndices.length / 2);
    }

    if (totalTriangles === 0) return;

    const positions = new Float32Array(totalTriangles * 9);
    const normals = new Float32Array(totalTriangles * 9);
    const colors = new Float32Array(totalTriangles * 9);
    let triOffset = 0;

    for (const poly of polys) {
      this.scratchColor.set(poly.colorHex);
      const cr = this.scratchColor.r;
      const cg = this.scratchColor.g;
      const cb = this.scratchColor.b;
      const tris = poly.triangleIndices;
      const verts = poly.vertices;

      for (let i = 0; i + 2 < tris.length; i += 3) {
        const v0 = verts[tris[i]!];
        const v1 = verts[tris[i + 1]!];
        const v2 = verts[tris[i + 2]!];
        if (!v0 || !v1 || !v2) continue;

        // Flat crystallographic face normal: normalize((v1 - v0) x (v2 - v0))
        this.scratchVecA.set(v1[0] - v0[0], v1[1] - v0[1], v1[2] - v0[2]);
        this.scratchVecB.set(v2[0] - v0[0], v2[1] - v0[1], v2[2] - v0[2]);
        this.scratchVecC.crossVectors(this.scratchVecA, this.scratchVecB);
        const len = this.scratchVecC.length();
        if (len > 1e-12) {
          this.scratchVecC.divideScalar(len);
        } else {
          this.scratchVecC.set(0, 1, 0);
        }

        const nx = this.scratchVecC.x;
        const ny = this.scratchVecC.y;
        const nz = this.scratchVecC.z;

        positions[triOffset] = v0[0];
        positions[triOffset + 1] = v0[1];
        positions[triOffset + 2] = v0[2];
        positions[triOffset + 3] = v1[0];
        positions[triOffset + 4] = v1[1];
        positions[triOffset + 5] = v1[2];
        positions[triOffset + 6] = v2[0];
        positions[triOffset + 7] = v2[1];
        positions[triOffset + 8] = v2[2];

        normals[triOffset] = nx;
        normals[triOffset + 1] = ny;
        normals[triOffset + 2] = nz;
        normals[triOffset + 3] = nx;
        normals[triOffset + 4] = ny;
        normals[triOffset + 5] = nz;
        normals[triOffset + 6] = nx;
        normals[triOffset + 7] = ny;
        normals[triOffset + 8] = nz;

        colors[triOffset] = cr;
        colors[triOffset + 1] = cg;
        colors[triOffset + 2] = cb;
        colors[triOffset + 3] = cr;
        colors[triOffset + 4] = cg;
        colors[triOffset + 5] = cb;
        colors[triOffset + 6] = cr;
        colors[triOffset + 7] = cg;
        colors[triOffset + 8] = cb;

        triOffset += 9;
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions.subarray(0, triOffset), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals.subarray(0, triOffset), 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors.subarray(0, triOffset), 3));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();

    const backMesh = new THREE.Mesh(geometry, this.backMaterial);
    backMesh.renderOrder = 1;
    backMesh.visible = this.visible;

    const frontMesh = new THREE.Mesh(geometry, this.frontMaterial);
    frontMesh.renderOrder = 2;
    frontMesh.visible = this.visible;

    this.geometry = geometry;
    this.backMesh = backMesh;
    this.frontMesh = frontMesh;
    this.group.add(backMesh, frontMesh);

    if (totalEdgeSegments > 0) {
      const edgePositions = new Float32Array(totalEdgeSegments * 6);
      const edgeColors = new Float32Array(totalEdgeSegments * 6);
      let edgeOffset = 0;

      for (const poly of polys) {
        this.scratchColor.set(poly.colorHex);
        // Derive a crisp facet outline color from the polyhedron tint
        const luma =
          0.2126 * this.scratchColor.r +
          0.7152 * this.scratchColor.g +
          0.0722 * this.scratchColor.b;
        const er =
          luma < 0.22 ? Math.min(1, this.scratchColor.r + 0.35) : this.scratchColor.r * 0.58;
        const eg =
          luma < 0.22 ? Math.min(1, this.scratchColor.g + 0.35) : this.scratchColor.g * 0.58;
        const eb =
          luma < 0.22 ? Math.min(1, this.scratchColor.b + 0.35) : this.scratchColor.b * 0.58;

        const edges = poly.edgeIndices;
        const verts = poly.vertices;
        for (let i = 0; i + 1 < edges.length; i += 2) {
          const a = verts[edges[i]!];
          const b = verts[edges[i + 1]!];
          if (!a || !b) continue;

          edgePositions[edgeOffset] = a[0];
          edgePositions[edgeOffset + 1] = a[1];
          edgePositions[edgeOffset + 2] = a[2];
          edgePositions[edgeOffset + 3] = b[0];
          edgePositions[edgeOffset + 4] = b[1];
          edgePositions[edgeOffset + 5] = b[2];

          edgeColors[edgeOffset] = er;
          edgeColors[edgeOffset + 1] = eg;
          edgeColors[edgeOffset + 2] = eb;
          edgeColors[edgeOffset + 3] = er;
          edgeColors[edgeOffset + 4] = eg;
          edgeColors[edgeOffset + 5] = eb;

          edgeOffset += 6;
        }
      }

      const edgeGeo = new THREE.BufferGeometry();
      edgeGeo.setAttribute(
        'position',
        new THREE.BufferAttribute(edgePositions.subarray(0, edgeOffset), 3),
      );
      edgeGeo.setAttribute(
        'color',
        new THREE.BufferAttribute(edgeColors.subarray(0, edgeOffset), 3),
      );
      edgeGeo.computeBoundingSphere();

      const edgeLines = new THREE.LineSegments(edgeGeo, this.edgeMaterial);
      edgeLines.renderOrder = 3;
      edgeLines.visible = this.visible && this.showEdges;
      this.edgesLine = edgeLines;
      this.group.add(edgeLines);
    }
  }

  /**
   * Updates polyhedra visibility, opacity, and edge visibility without rebuilding geometry.
   */
  public setStyle(style: PolyhedraStyleUpdate): void {
    const clampedOpacity = Math.max(0.05, Math.min(1, style.opacity));
    this.visible = style.visible;
    this.opacity = clampedOpacity;
    this.showEdges = style.showEdges;

    this.backMaterial.opacity = clampedOpacity;
    this.frontMaterial.opacity = clampedOpacity;
    if (this.backMesh) {
      this.backMesh.visible = style.visible;
    }
    if (this.frontMesh) {
      this.frontMesh.visible = style.visible;
    }
    if (this.edgesLine) {
      this.edgesLine.visible = style.visible && style.showEdges;
    }
  }

  private disposeMeshes(): void {
    if (this.backMesh) {
      this.group.remove(this.backMesh);
      this.backMesh = null;
    }
    if (this.frontMesh) {
      this.group.remove(this.frontMesh);
      this.frontMesh = null;
    }
    if (this.geometry) {
      this.geometry.dispose();
      this.geometry = null;
    }
    if (this.edgesLine) {
      this.group.remove(this.edgesLine);
      this.edgesLine.geometry.dispose();
      this.edgesLine = null;
    }
  }

  public dispose(): void {
    this.disposeMeshes();
    this.backMaterial.dispose();
    this.frontMaterial.dispose();
    this.edgeMaterial.dispose();
  }
}
