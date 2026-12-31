/**
 * Stateless Three.js geometry builders, zero-GC scratch pool factory, depth fog
 * range updater, and Plan A screen-space outline matrix updater for `ViewportSceneMeshes`.
 *
 * Ownership contract:
 * - Pure helpers operating on caller-owned scratch objects and GPU resources.
 * - Zero React imports and zero internal GPU ownership.
 */
import * as THREE from 'three';
import type { RenderAtomInstance, RenderSceneData } from '../viewer';
import {
  computeBondOutlineScale,
  computeDepthCueingFogRange,
  computeWorldOutlineDelta,
  expandBondHalvesToCylinders,
  OUTLINE_MAX_RATIO,
  OUTLINE_MIN_DELTA,
  OUTLINE_TARGET_PX,
  type BondCylinderSegment,
} from './renderingMath';
import { UP_Y, X_AXIS, type SurfaceMaterial } from './ViewportMaterials';

const PERSPECTIVE_FOV = 40;

export interface SceneMeshScratchPool {
  readonly mat4: THREE.Matrix4;
  readonly vecA: THREE.Vector3;
  readonly vecC: THREE.Vector3;
  readonly vecD: THREE.Vector3;
  readonly quat: THREE.Quaternion;
  readonly scale: THREE.Vector3;
  readonly color: THREE.Color;
  readonly outlineParams: {
    mode: 'perspective' | 'orthographic';
    viewportHeightPx: number;
    resolutionScale: number;
    zoom: number;
    orthoFrustumHeight: number;
    perspFovDeg: number;
    perspViewDepth: number;
  };
}

export function createSceneMeshScratchPool(): SceneMeshScratchPool {
  return {
    mat4: new THREE.Matrix4(),
    vecA: new THREE.Vector3(),
    vecC: new THREE.Vector3(),
    vecD: new THREE.Vector3(),
    quat: new THREE.Quaternion(),
    scale: new THREE.Vector3(),
    color: new THREE.Color(),
    outlineParams: {
      mode: 'orthographic',
      viewportHeightPx: 1,
      resolutionScale: 1,
      zoom: 1,
      orthoFrustumHeight: 16,
      perspFovDeg: PERSPECTIVE_FOV,
      perspViewDepth: 10,
    },
  };
}

export function disposeGroupChildren(
  group: THREE.Group,
  sharedMaterialToPreserve: THREE.Material,
): void {
  while (group.children.length > 0) {
    const child = group.children[0]!;
    group.remove(child);
    if (
      child instanceof THREE.LineSegments ||
      child instanceof THREE.Line ||
      child instanceof THREE.Mesh
    ) {
      child.geometry.dispose();
      if (child.material !== sharedMaterialToPreserve) {
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => m.dispose());
        } else {
          child.material.dispose();
        }
      }
    }
  }
}

export function populateUnitCellGroup(
  unitCellGroup: THREE.Group,
  unitCellEdgeMaterial: THREE.LineBasicMaterial,
  sceneData: RenderSceneData,
  scratchColor: THREE.Color,
): void {
  disposeGroupChildren(unitCellGroup, unitCellEdgeMaterial);

  // 12 unit cell wireframe edges
  const edgePositions = new Float32Array(sceneData.unitCellEdges.length * 6);
  for (let i = 0; i < sceneData.unitCellEdges.length; i++) {
    const edge = sceneData.unitCellEdges[i]!;
    const offset = i * 6;
    edgePositions[offset] = edge.from[0];
    edgePositions[offset + 1] = edge.from[1];
    edgePositions[offset + 2] = edge.from[2];
    edgePositions[offset + 3] = edge.to[0];
    edgePositions[offset + 4] = edge.to[1];
    edgePositions[offset + 5] = edge.to[2];
  }
  const edgeGeo = new THREE.BufferGeometry();
  edgeGeo.setAttribute('position', new THREE.BufferAttribute(edgePositions, 3));
  unitCellGroup.add(new THREE.LineSegments(edgeGeo, unitCellEdgeMaterial));

  // 3 primary RGB crystal axes (a = red, b = green, c = blue) rendered slightly on top
  const axisPositions = new Float32Array(sceneData.unitCellAxes.length * 6);
  const axisColors = new Float32Array(sceneData.unitCellAxes.length * 6);
  for (let i = 0; i < sceneData.unitCellAxes.length; i++) {
    const seg = sceneData.unitCellAxes[i]!;
    const offset = i * 6;
    axisPositions[offset] = seg.from[0];
    axisPositions[offset + 1] = seg.from[1];
    axisPositions[offset + 2] = seg.from[2];
    axisPositions[offset + 3] = seg.to[0];
    axisPositions[offset + 4] = seg.to[1];
    axisPositions[offset + 5] = seg.to[2];

    scratchColor.set(seg.colorHex);
    axisColors[offset] = scratchColor.r;
    axisColors[offset + 1] = scratchColor.g;
    axisColors[offset + 2] = scratchColor.b;
    axisColors[offset + 3] = scratchColor.r;
    axisColors[offset + 4] = scratchColor.g;
    axisColors[offset + 5] = scratchColor.b;
  }
  const axisGeo = new THREE.BufferGeometry();
  axisGeo.setAttribute('position', new THREE.BufferAttribute(axisPositions, 3));
  axisGeo.setAttribute('color', new THREE.BufferAttribute(axisColors, 3));
  const axisMat = new THREE.LineBasicMaterial({ vertexColors: true });
  const axisLines = new THREE.LineSegments(axisGeo, axisMat);
  axisLines.renderOrder = 2;
  unitCellGroup.add(axisLines);
}

export function buildSelectiveDynamicsLineSegments(
  sceneData: RenderSceneData,
  material: THREE.LineBasicMaterial,
  visible: boolean,
): THREE.LineSegments | null {
  const fixedAtoms = sceneData.atoms.filter((atom) => atom.isFixed);
  if (fixedAtoms.length === 0) return null;

  // 7 line segments per fixed atom: 3 orthogonal axis ticks + 4-segment XY lock diamond
  const SEGMENTS_PER_ATOM = 7;
  const positions = new Float32Array(fixedAtoms.length * SEGMENTS_PER_ATOM * 6);
  let offset = 0;

  const pushSegment = (
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
  ): void => {
    positions[offset++] = x1;
    positions[offset++] = y1;
    positions[offset++] = z1;
    positions[offset++] = x2;
    positions[offset++] = y2;
    positions[offset++] = z2;
  };

  for (const atom of fixedAtoms) {
    const [cx, cy, cz] = atom.cart;
    const rCross = atom.radius * 1.48 + 0.12;
    const rRing = atom.radius * 1.24 + 0.06;

    pushSegment(cx - rCross, cy, cz, cx + rCross, cy, cz);
    pushSegment(cx, cy - rCross, cz, cx, cy + rCross, cz);
    pushSegment(cx, cy, cz - rCross, cx, cy, cz + rCross);

    pushSegment(cx + rRing, cy, cz, cx, cy + rRing, cz);
    pushSegment(cx, cy + rRing, cz, cx - rRing, cy, cz);
    pushSegment(cx - rRing, cy, cz, cx, cy - rRing, cz);
    pushSegment(cx, cy - rRing, cz, cx + rRing, cy, cz);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.computeBoundingSphere();

  const lines = new THREE.LineSegments(geo, material);
  lines.visible = visible;
  lines.renderOrder = 3;
  return lines;
}

export function applyDepthFogRange(
  depthFog: THREE.Fog,
  sceneData: RenderSceneData | null,
  activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
  perspCamera: THREE.PerspectiveCamera,
  scratchVecD: THREE.Vector3,
): void {
  if (!sceneData) return;
  activeCamera.updateMatrixWorld();
  const [cx, cy, cz] = sceneData.center;
  scratchVecD.set(cx, cy, cz).applyMatrix4(activeCamera.matrixWorldInverse);
  const viewDepth = -scratchVecD.z;
  const camNear = activeCamera === perspCamera ? perspCamera.near : 0.05;
  const range = computeDepthCueingFogRange(viewDepth, sceneData.boundingRadius, camNear);
  depthFog.near = range.near;
  depthFog.far = range.far;
}

function writeSphereOutlineMatrices(
  mesh: THREE.InstancedMesh,
  atoms: readonly RenderAtomInstance[],
  targetPx: number,
  maxRatio: number,
  minDelta: number,
  isOrtho: boolean,
  invWorld: THREE.Matrix4,
  scratch: SceneMeshScratchPool,
): void {
  scratch.quat.identity();
  const params = scratch.outlineParams;
  for (let i = 0; i < atoms.length; i += 1) {
    const atom = atoms[i]!;
    const [ax, ay, az] = atom.cart;
    if (!isOrtho) {
      scratch.vecD.set(ax, ay, az).applyMatrix4(invWorld);
      params.perspViewDepth = Math.max(-scratch.vecD.z, 0.05);
    }
    const delta = computeWorldOutlineDelta(targetPx, atom.radius, maxRatio, minDelta, params);
    scratch.vecA.set(ax, ay, az);
    scratch.scale.setScalar(atom.radius + delta);
    scratch.mat4.compose(scratch.vecA, scratch.quat, scratch.scale);
    mesh.setMatrixAt(i, scratch.mat4);
  }
  mesh.instanceMatrix.needsUpdate = true;
}

export interface OutlineMatrixUpdateInput {
  readonly silhouetteOutline: boolean;
  readonly sceneData: RenderSceneData | null;
  readonly bondSegments: readonly BondCylinderSegment[];
  readonly atomOutlineMesh: THREE.InstancedMesh | null;
  readonly bondOutlineMesh: THREE.InstancedMesh | null;
  readonly selectedHighlightMesh: THREE.InstancedMesh | null;
  readonly annotationHighlightMesh?: THREE.InstancedMesh | null;
  readonly measureHighlightMesh: THREE.InstancedMesh | null;
  readonly selectedOutlineAtoms: readonly RenderAtomInstance[];
  readonly annotatedOutlineAtoms?: readonly RenderAtomInstance[];
  readonly measuredOutlineAtoms: readonly RenderAtomInstance[];
  readonly activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  readonly perspCamera: THREE.PerspectiveCamera;
  readonly orthoCamera: THREE.OrthographicCamera;
  readonly viewportHeightPx: number;
  readonly resolutionScale: number;
  readonly scratch: SceneMeshScratchPool;
}

export function updateOutlineMatrices(input: OutlineMatrixUpdateInput): void {
  const {
    silhouetteOutline,
    sceneData,
    bondSegments,
    atomOutlineMesh,
    bondOutlineMesh,
    selectedHighlightMesh,
    annotationHighlightMesh = null,
    measureHighlightMesh,
    selectedOutlineAtoms,
    annotatedOutlineAtoms = [],
    measuredOutlineAtoms,
    activeCamera,
    perspCamera,
    orthoCamera,
    viewportHeightPx,
    resolutionScale,
    scratch,
  } = input;

  const hasSilhouette =
    silhouetteOutline && sceneData !== null && (atomOutlineMesh !== null || bondOutlineMesh !== null);
  const hasSelection = selectedHighlightMesh !== null && selectedOutlineAtoms.length > 0;
  const hasAnnotated = annotationHighlightMesh !== null && annotatedOutlineAtoms.length > 0;
  const hasMeasured = measureHighlightMesh !== null && measuredOutlineAtoms.length > 0;
  if (!hasSilhouette && !hasSelection && !hasAnnotated && !hasMeasured) return;

  activeCamera.updateMatrixWorld();
  const isOrtho = activeCamera === orthoCamera;
  const params = scratch.outlineParams;
  params.mode = isOrtho ? 'orthographic' : 'perspective';
  params.viewportHeightPx = Math.max(1, viewportHeightPx);
  params.resolutionScale = resolutionScale;
  params.zoom = activeCamera.zoom;
  params.orthoFrustumHeight = Math.max(orthoCamera.top - orthoCamera.bottom, 1e-4);
  params.perspFovDeg = perspCamera.fov;

  const invWorld = activeCamera.matrixWorldInverse;

  if (silhouetteOutline && sceneData) {
    if (atomOutlineMesh && sceneData.atoms.length > 0) {
      writeSphereOutlineMatrices(
        atomOutlineMesh,
        sceneData.atoms,
        OUTLINE_TARGET_PX.silhouetteAtom,
        OUTLINE_MAX_RATIO.silhouetteAtom,
        OUTLINE_MIN_DELTA.silhouetteAtom,
        isOrtho,
        invWorld,
        scratch,
      );
    }

    if (bondOutlineMesh && bondSegments.length > 0) {
      for (let i = 0; i < bondSegments.length; i += 1) {
        const seg = bondSegments[i]!;
        scratch.vecA.set(seg.center[0], seg.center[1], seg.center[2]);
        scratch.vecC.set(seg.direction[0], seg.direction[1], seg.direction[2]);

        if (scratch.vecC.y < -0.999999) {
          scratch.quat.setFromAxisAngle(X_AXIS, Math.PI);
        } else {
          scratch.quat.setFromUnitVectors(UP_Y, scratch.vecC);
        }

        if (!isOrtho) {
          scratch.vecD.copy(scratch.vecA).applyMatrix4(invWorld);
          params.perspViewDepth = Math.max(-scratch.vecD.z, 0.05);
        }

        const delta = computeWorldOutlineDelta(
          OUTLINE_TARGET_PX.silhouetteBond,
          seg.radius,
          OUTLINE_MAX_RATIO.silhouetteBond,
          OUTLINE_MIN_DELTA.silhouetteBond,
          params,
        );
        const outlineScale = computeBondOutlineScale(seg, delta);
        scratch.scale.set(outlineScale.radius, outlineScale.length, outlineScale.radius);
        scratch.mat4.compose(scratch.vecA, scratch.quat, scratch.scale);
        bondOutlineMesh.setMatrixAt(i, scratch.mat4);
      }
      bondOutlineMesh.instanceMatrix.needsUpdate = true;
    }
  }

  if (selectedHighlightMesh && selectedOutlineAtoms.length > 0) {
    writeSphereOutlineMatrices(
      selectedHighlightMesh,
      selectedOutlineAtoms,
      OUTLINE_TARGET_PX.selection,
      OUTLINE_MAX_RATIO.selection,
      OUTLINE_MIN_DELTA.selection,
      isOrtho,
      invWorld,
      scratch,
    );
  }

  if (annotationHighlightMesh && annotatedOutlineAtoms.length > 0) {
    writeSphereOutlineMatrices(
      annotationHighlightMesh,
      annotatedOutlineAtoms,
      OUTLINE_TARGET_PX.annotation,
      OUTLINE_MAX_RATIO.annotation,
      OUTLINE_MIN_DELTA.annotation,
      isOrtho,
      invWorld,
      scratch,
    );
  }

  if (measureHighlightMesh && measuredOutlineAtoms.length > 0) {
    writeSphereOutlineMatrices(
      measureHighlightMesh,
      measuredOutlineAtoms,
      OUTLINE_TARGET_PX.measurement,
      OUTLINE_MAX_RATIO.measurement,
      OUTLINE_MIN_DELTA.measurement,
      isOrtho,
      invWorld,
      scratch,
    );
  }
}

export function buildAtomInstancedMesh(
  sceneData: RenderSceneData,
  geometry: THREE.SphereGeometry,
  material: SurfaceMaterial,
  scratch: SceneMeshScratchPool,
): THREE.InstancedMesh | null {
  const count = sceneData.atoms.length;
  if (count === 0) return null;

  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  scratch.quat.identity();

  for (let i = 0; i < count; i++) {
    const atom = sceneData.atoms[i]!;
    scratch.vecA.set(atom.cart[0], atom.cart[1], atom.cart[2]);
    scratch.scale.setScalar(atom.radius);
    scratch.mat4.compose(scratch.vecA, scratch.quat, scratch.scale);
    mesh.setMatrixAt(i, scratch.mat4);

    scratch.color.set(atom.colorHex);
    mesh.setColorAt(i, scratch.color);
  }

  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) {
    mesh.instanceColor.needsUpdate = true;
  }
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();
  return mesh;
}

export function writeBondInstancesInPlace(
  mesh: THREE.InstancedMesh,
  segments: readonly BondCylinderSegment[],
  scratch: SceneMeshScratchPool,
): void {
  const count = Math.min(mesh.count, segments.length);
  for (let i = 0; i < count; i += 1) {
    const seg = segments[i]!;
    scratch.vecA.set(seg.center[0], seg.center[1], seg.center[2]);
    scratch.vecC.set(seg.direction[0], seg.direction[1], seg.direction[2]);

    if (scratch.vecC.y < -0.999999) {
      scratch.quat.setFromAxisAngle(X_AXIS, Math.PI);
    } else {
      scratch.quat.setFromUnitVectors(UP_Y, scratch.vecC);
    }
    scratch.scale.set(seg.radius, seg.length, seg.radius);
    scratch.mat4.compose(scratch.vecA, scratch.quat, scratch.scale);
    mesh.setMatrixAt(i, scratch.mat4);

    scratch.color.set(seg.colorHex);
    mesh.setColorAt(i, scratch.color);
  }

  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) {
    mesh.instanceColor.needsUpdate = true;
  }
}

export function buildBondInstancedMesh(
  sceneData: RenderSceneData,
  geometry: THREE.CylinderGeometry,
  material: SurfaceMaterial,
  scratch: SceneMeshScratchPool,
): {
  readonly mesh: THREE.InstancedMesh | null;
  readonly segments: readonly BondCylinderSegment[];
} {
  const segments = expandBondHalvesToCylinders(sceneData.bondHalves);
  const count = segments.length;
  if (count === 0) {
    return { mesh: null, segments };
  }

  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  writeBondInstancesInPlace(mesh, segments, scratch);
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();
  return { mesh, segments };
}

