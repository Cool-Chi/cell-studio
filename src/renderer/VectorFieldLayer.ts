/**
 * Dedicated Three.js rendering layer for M6 3D atomic vector fields (magnetic moments,
 * forces, relaxation displacements).
 *
 * Uses two InstancedMesh draw calls (cylinder shafts + cone arrowheads) with antiparallel
 * -Y quaternion protection, zero-length shaft suppression, and explicit bounding updates.
 */
import * as THREE from 'three';
import type { RenderVectorFieldData } from '../viewer';

export interface VectorLayerStyle {
  readonly visible: boolean;
  readonly shaftRadius: number;
  readonly headRadius: number;
  readonly headLengthRatio: number;
}

const UP_Y = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);

export class VectorFieldLayer {
  public readonly group = new THREE.Group();

  // Shared base geometries & material (disposed only in dispose())
  private readonly shaftGeometry: THREE.CylinderGeometry;
  private readonly headGeometry: THREE.ConeGeometry;
  private readonly material: THREE.MeshStandardMaterial;

  // Replaceable per-update instanced meshes
  private shaftMesh: THREE.InstancedMesh | null = null;
  private headMesh: THREE.InstancedMesh | null = null;

  // Pre-allocated scratch math objects (zero GC in instance loops)
  private readonly scratchMat4 = new THREE.Matrix4();
  private readonly scratchPos = new THREE.Vector3();
  private readonly scratchDir = new THREE.Vector3();
  private readonly scratchScale = new THREE.Vector3();
  private readonly scratchQuat = new THREE.Quaternion();
  private readonly scratchColor = new THREE.Color();

  constructor() {
    this.group.name = 'VectorFieldLayer';
    this.shaftGeometry = new THREE.CylinderGeometry(1, 1, 1, 12, 1, false);
    this.headGeometry = new THREE.ConeGeometry(1, 1, 16, 1, false);
    this.material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.35,
      metalness: 0.15,
    });
  }

  /**
   * Rebuilds dual InstancedMesh shafts & arrowheads from projected `RenderVectorFieldData`.
   */
  public update(data: RenderVectorFieldData, style: VectorLayerStyle): void {
    this.disposeMeshes();
    this.group.visible = style.visible;

    const vectors = data.vectors;
    if (!style.visible || vectors.length === 0) return;

    const count = vectors.length;
    const shaftMesh = new THREE.InstancedMesh(this.shaftGeometry, this.material, count);
    shaftMesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);

    const headMesh = new THREE.InstancedMesh(this.headGeometry, this.material, count);
    headMesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);

    const shaftRadius = Math.max(0.01, style.shaftRadius);
    const headRadius = Math.max(0.02, style.headRadius);
    const headLengthRatio = Math.max(0.05, Math.min(0.95, style.headLengthRatio));

    for (let i = 0; i < count; i++) {
      const vec = vectors[i]!;
      const totalLen = Math.max(0, vec.displayLength);

      this.scratchDir.set(vec.direction[0], vec.direction[1], vec.direction[2]);
      const dirLen = this.scratchDir.length();
      if (dirLen <= 1e-12 || totalLen <= 1e-9) {
        this.scratchPos.set(vec.start[0], vec.start[1], vec.start[2]);
        this.scratchQuat.identity();
        this.scratchScale.set(0, 0, 0);
        this.scratchMat4.compose(this.scratchPos, this.scratchQuat, this.scratchScale);
        shaftMesh.setMatrixAt(i, this.scratchMat4);
        headMesh.setMatrixAt(i, this.scratchMat4);
        this.scratchColor.set(vec.colorHex);
        shaftMesh.setColorAt(i, this.scratchColor);
        headMesh.setColorAt(i, this.scratchColor);
        continue;
      }
      this.scratchDir.divideScalar(dirLen);

      // Antiparallel guard when direction points along -Y
      if (this.scratchDir.y < -0.999999) {
        this.scratchQuat.setFromAxisAngle(X_AXIS, Math.PI);
      } else {
        this.scratchQuat.setFromUnitVectors(UP_Y, this.scratchDir);
      }

      const headLength = Math.min(totalLen * headLengthRatio, headRadius * 2.6, totalLen);
      const shaftLength = Math.max(0, totalLen - headLength);

      // Shaft cylinder matrix
      if (shaftLength <= 1e-6) {
        this.scratchPos.set(vec.start[0], vec.start[1], vec.start[2]);
        this.scratchScale.set(0, 0, 0);
      } else {
        const halfShaft = shaftLength * 0.5;
        this.scratchPos.set(
          vec.start[0] + this.scratchDir.x * halfShaft,
          vec.start[1] + this.scratchDir.y * halfShaft,
          vec.start[2] + this.scratchDir.z * halfShaft,
        );
        this.scratchScale.set(shaftRadius, shaftLength, shaftRadius);
      }
      this.scratchMat4.compose(this.scratchPos, this.scratchQuat, this.scratchScale);
      shaftMesh.setMatrixAt(i, this.scratchMat4);

      // Head cone matrix
      if (headLength <= 1e-6) {
        this.scratchPos.set(vec.end[0], vec.end[1], vec.end[2]);
        this.scratchScale.set(0, 0, 0);
      } else {
        const headCenterDist = shaftLength + headLength * 0.5;
        this.scratchPos.set(
          vec.start[0] + this.scratchDir.x * headCenterDist,
          vec.start[1] + this.scratchDir.y * headCenterDist,
          vec.start[2] + this.scratchDir.z * headCenterDist,
        );
        this.scratchScale.set(headRadius, headLength, headRadius);
      }
      this.scratchMat4.compose(this.scratchPos, this.scratchQuat, this.scratchScale);
      headMesh.setMatrixAt(i, this.scratchMat4);

      this.scratchColor.set(vec.colorHex);
      shaftMesh.setColorAt(i, this.scratchColor);
      headMesh.setColorAt(i, this.scratchColor);
    }

    shaftMesh.instanceMatrix.needsUpdate = true;
    headMesh.instanceMatrix.needsUpdate = true;
    if (shaftMesh.instanceColor) {
      shaftMesh.instanceColor.needsUpdate = true;
    }
    if (headMesh.instanceColor) {
      headMesh.instanceColor.needsUpdate = true;
    }
    shaftMesh.computeBoundingBox();
    shaftMesh.computeBoundingSphere();
    headMesh.computeBoundingBox();
    headMesh.computeBoundingSphere();

    this.shaftMesh = shaftMesh;
    this.headMesh = headMesh;
    this.group.add(shaftMesh, headMesh);
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  private disposeMeshes(): void {
    if (this.shaftMesh) {
      this.group.remove(this.shaftMesh);
      this.shaftMesh.dispose();
      this.shaftMesh = null;
    }
    if (this.headMesh) {
      this.group.remove(this.headMesh);
      this.headMesh.dispose();
      this.headMesh = null;
    }
  }

  public dispose(): void {
    this.disposeMeshes();
    this.shaftGeometry.dispose();
    this.headGeometry.dispose();
    this.material.dispose();
  }
}
