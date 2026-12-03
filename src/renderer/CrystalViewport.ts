/**
 * Three.js WebGL crystal viewport renderer.
 *
 * Pure visual projection of `RenderSceneData` with:
 * - InstancedMesh rendering for atoms and two-color half-bonds (safe re-instantiation + boundingSphere update)
 * - Seamless orthographic <-> perspective camera switching via `cameraMath`
 * - Tap vs Drag raycasting returning depth-sorted `HitCandidate[]`
 * - Selection highlights, 3D dashed measurement lines, and 2D projected label coordinates
 * - Software-WebGL guard, on-demand rendering, ResizeObserver, WebGL context-loss recovery, and complete disposal
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Mat3 } from '../core';
import type { CameraSnapshotState } from '../io';
import {
  computeAxisCameraPose,
  measureAngle,
  measureDistance,
  orthoHalfHeightFromPerspective,
  perspectiveDistanceFromOrtho,
  type AxisPreset,
  type HitCandidate,
  type ProjectionMode,
  type RenderAtomInstance,
  type RenderSceneData,
  type ThemeMode,
} from '../viewer';

import type { AxisGizmo } from './AxisGizmo';

export type SnapshotBackground = 'transparent' | 'white' | 'current';

export interface SnapshotOptions {
  readonly width: number;
  readonly height: number;
  readonly background: SnapshotBackground;
  readonly includeGizmo: boolean;
  readonly includeSelection: boolean;
  readonly includeMeasurements: boolean;
}

export interface PolyhedraStyleUpdate {
  readonly visible: boolean;
  readonly opacity: number;
  readonly showEdges: boolean;
}

export interface PickScreenPoint {
  readonly clientX: number;
  readonly clientY: number;
  readonly localX: number;
  readonly localY: number;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
}

export interface MeasurementOverlayItem {
  readonly id: string;
  readonly kind: 'distance' | 'angle' | 'point';
  readonly text: string;
  readonly x: number;
  readonly y: number;
}

export interface CrystalViewportCallbacks {
  readonly onPick: (candidates: readonly HitCandidate[], point: PickScreenPoint) => void;
  readonly onCameraQuaternionChange?: (quaternion: THREE.Quaternion) => void;
  readonly onOverlaysChange?: (overlays: readonly MeasurementOverlayItem[]) => void;
  readonly onContextLostChange?: (lost: boolean) => void;
}

const DARK_BG = 0x0f172a;
const LIGHT_BG = 0xf8fafc;
const DARK_CELL_EDGE = 0x64748b;
const LIGHT_CELL_EDGE = 0x475569;
const PERSPECTIVE_FOV = 40;
const TAP_DRAG_THRESHOLD_PX = 6;

const UP_Y = new THREE.Vector3(0, 1, 0);

function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') ?? probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

interface CameraTransition {
  readonly targetPosition: THREE.Vector3;
  readonly targetLookAt: THREE.Vector3;
  readonly targetUp: THREE.Vector3;
  lastTimestamp: number;
}

export class CrystalViewport {
  private readonly container: HTMLElement;
  private readonly callbacks: CrystalViewportCallbacks;
  private readonly isSoftwareGl: boolean;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly envTexture: THREE.Texture | null;

  private readonly perspCamera: THREE.PerspectiveCamera;
  private readonly orthoCamera: THREE.OrthographicCamera;
  private activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private projection: ProjectionMode = 'orthographic';
  private orthoHalfHeight = 8;

  private readonly controls: OrbitControls;
  private readonly keyLight: THREE.DirectionalLight;

  // Shared immutable base geometries & materials (disposed only in dispose())
  private readonly atomGeometry: THREE.SphereGeometry;
  private readonly atomMaterial: THREE.MeshStandardMaterial;
  private readonly bondGeometry: THREE.CylinderGeometry;
  private readonly bondMaterial: THREE.MeshStandardMaterial;
  private readonly highlightGeometry: THREE.SphereGeometry;
  private readonly selectedHighlightMaterial: THREE.MeshBasicMaterial;
  private readonly measureHighlightMaterial: THREE.MeshBasicMaterial;
  private readonly selectiveDynamicsMaterial: THREE.LineBasicMaterial;
  private readonly polyhedraBackMaterial: THREE.MeshStandardMaterial;
  private readonly polyhedraFrontMaterial: THREE.MeshStandardMaterial;
  private readonly polyhedraEdgeMaterial: THREE.LineBasicMaterial;

  // Per-scene replaceable meshes
  private atomMesh: THREE.InstancedMesh | null = null;
  private bondMesh: THREE.InstancedMesh | null = null;
  private selectedHighlightMesh: THREE.InstancedMesh | null = null;
  private selectiveDynamicsLines: THREE.LineSegments | null = null;
  private polyhedraGeometry: THREE.BufferGeometry | null = null;
  private polyhedraBackMesh: THREE.Mesh | null = null;
  private polyhedraFrontMesh: THREE.Mesh | null = null;
  private polyhedraEdgesLine: THREE.LineSegments | null = null;
  private unitCellGroup: THREE.Group;
  private unitCellEdgeMaterial: THREE.LineBasicMaterial;
  private highlightGroup: THREE.Group;
  private measurementLine: THREE.Line | null = null;

  // Cached scene & overlay data
  private sceneData: RenderSceneData | null = null;
  private showUnitCell = true;
  private showSelectiveDynamics = true;
  private showPolyhedra = false;
  private polyhedronOpacity = 0.42;
  private showPolyhedronEdges = true;
  private theme: ThemeMode = 'dark';
  private measurementAtoms: readonly RenderAtomInstance[] = [];
  private lastOverlaySignature = '';

  // Scratch math objects (zero GC in render/update loops)
  private readonly scratchMat4 = new THREE.Matrix4();
  private readonly scratchVecA = new THREE.Vector3();
  private readonly scratchVecB = new THREE.Vector3();
  private readonly scratchVecC = new THREE.Vector3();
  private readonly scratchQuat = new THREE.Quaternion();
  private readonly scratchScale = new THREE.Vector3();
  private readonly scratchColor = new THREE.Color();
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();

  // Pointer tap vs drag tracking
  private pointerDownPos: { x: number; y: number; pointerId: number } | null = null;

  // Render scheduling & transitions
  private disposed = false;
  private contextLost = false;
  private renderBusy = false;
  private renderDirty = false;
  private frameHandle = 0;
  private timeoutHandle = 0;
  private transition: CameraTransition | null = null;

  private readonly resizeObserver: ResizeObserver;

  constructor(container: HTMLElement, callbacks: CrystalViewportCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareGl();

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    const aspect = width / height;

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2),
    );
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(DARK_BG);

    // Procedural RoomEnvironment reflections for realistic dielectric/metallic atoms
    let envTexture: THREE.Texture | null = null;
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const roomEnv = new RoomEnvironment();
      envTexture = pmrem.fromScene(roomEnv, 0.04).texture;
      this.scene.environment = envTexture;
      roomEnv.dispose();
      pmrem.dispose();
    } catch {
      envTexture = null;
    }
    this.envTexture = envTexture;

    // Dual cameras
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

    // Lighting rig: hemisphere + ambient + camera-following key + fill/rim
    const hemi = new THREE.HemisphereLight(0xf0f6ff, 0x1e293b, 0.55);
    const ambient = new THREE.AmbientLight(0xffffff, 0.3);
    this.keyLight = new THREE.DirectionalLight(0xfff7ed, 1.15);
    const fillLight = new THREE.DirectionalLight(0xdbeafe, 0.45);
    fillLight.position.set(-14, -8, -10);
    const rimLight = new THREE.DirectionalLight(0xe2e8f0, 0.35);
    rimLight.position.set(0, 16, -16);
    this.scene.add(hemi, ambient, this.keyLight, this.keyLight.target, fillLight, rimLight);

    // Shared geometries & materials
    this.atomGeometry = new THREE.SphereGeometry(1, 24, 16);
    this.atomMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.35,
      metalness: 0.15,
    });
    this.bondGeometry = new THREE.CylinderGeometry(1, 1, 1, 16, 1, false);
    this.bondMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.42,
      metalness: 0.12,
    });
    this.highlightGeometry = new THREE.SphereGeometry(1, 20, 14);
    this.selectedHighlightMaterial = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      wireframe: true,
      transparent: true,
      opacity: 0.85,
      depthTest: true,
    });
    this.measureHighlightMaterial = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      wireframe: true,
      transparent: true,
      opacity: 0.9,
      depthTest: true,
    });
    this.selectiveDynamicsMaterial = new THREE.LineBasicMaterial({
      color: 0xf97316,
      transparent: true,
      opacity: 0.85,
      depthTest: true,
    });
    this.polyhedraBackMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      side: THREE.BackSide,
      transparent: true,
      opacity: this.polyhedronOpacity,
      depthWrite: false,
      roughness: 0.48,
      metalness: 0.08,
    });
    this.polyhedraFrontMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      side: THREE.FrontSide,
      transparent: true,
      opacity: this.polyhedronOpacity,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
      roughness: 0.45,
      metalness: 0.08,
    });
    this.polyhedraEdgeMaterial = new THREE.LineBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });

    this.unitCellGroup = new THREE.Group();
    this.unitCellEdgeMaterial = new THREE.LineBasicMaterial({
      color: DARK_CELL_EDGE,
      transparent: true,
      opacity: 0.85,
    });
    this.highlightGroup = new THREE.Group();
    this.scene.add(this.unitCellGroup, this.highlightGroup);

    // OrbitControls
    this.controls = new OrbitControls(this.activeCamera, this.renderer.domElement);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.08;
    this.controls.screenSpacePanning = true;
    this.controls.minDistance = 1.0;
    this.controls.maxDistance = 300;
    this.controls.minZoom = 0.15;
    this.controls.maxZoom = 20;

    this.controls.addEventListener('start', this.handleControlsStart);
    this.controls.addEventListener('change', this.handleControlsChange);

    // Pointer listeners for tap vs drag picking
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.handlePointerDown);
    dom.addEventListener('pointerup', this.handlePointerUp);
    dom.addEventListener('pointercancel', this.handlePointerCancel);
    dom.addEventListener('webglcontextlost', this.handleContextLost, false);
    dom.addEventListener('webglcontextrestored', this.handleContextRestored, false);

    // Responsive ResizeObserver
    this.resizeObserver = new ResizeObserver(this.handleResize);
    this.resizeObserver.observe(this.container);
  }

  public setTheme(theme: ThemeMode): void {
    if (this.theme === theme) return;
    this.theme = theme;
    this.scene.background = new THREE.Color(theme === 'dark' ? DARK_BG : LIGHT_BG);
    this.unitCellEdgeMaterial.color.setHex(theme === 'dark' ? DARK_CELL_EDGE : LIGHT_CELL_EDGE);
    this.requestRender();
  }

  public setShowUnitCell(show: boolean): void {
    this.showUnitCell = show;
    this.unitCellGroup.visible = show;
    this.requestRender();
  }

  public setShowSelectiveDynamics(show: boolean): void {
    this.showSelectiveDynamics = show;
    if (this.selectiveDynamicsLines) {
      this.selectiveDynamicsLines.visible = show;
    }
    this.requestRender();
  }

  /**
   * Updates polyhedra visibility, opacity, and edge visibility without rebuilding geometry.
   */
  public setPolyhedraStyle(style: PolyhedraStyleUpdate): void {
    const clampedOpacity = Math.max(0.05, Math.min(1, style.opacity));
    this.showPolyhedra = style.visible;
    this.polyhedronOpacity = clampedOpacity;
    this.showPolyhedronEdges = style.showEdges;

    this.polyhedraBackMaterial.opacity = clampedOpacity;
    this.polyhedraFrontMaterial.opacity = clampedOpacity;
    if (this.polyhedraBackMesh) {
      this.polyhedraBackMesh.visible = style.visible;
    }
    if (this.polyhedraFrontMesh) {
      this.polyhedraFrontMesh.visible = style.visible;
    }
    if (this.polyhedraEdgesLine) {
      this.polyhedraEdgesLine.visible = style.visible && style.showEdges;
    }
    this.requestRender();
  }

  public getMaxRenderSize(): number {
    const gl = this.renderer.getContext();
    const maxRb = Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || 4096;
    const maxTex = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 4096;
    return Math.max(256, Math.min(4096, maxRb, maxTex));
  }

  public getViewportSize(): { readonly width: number; readonly height: number } {
    return {
      width: Math.max(1, Math.round(this.container.clientWidth)),
      height: Math.max(1, Math.round(this.container.clientHeight)),
    };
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
    const aspect = width / height;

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
    this.perspCamera.aspect = aspect;
    this.perspCamera.position.copy(position);
    this.perspCamera.up.copy(up);
    this.perspCamera.lookAt(target);
    this.perspCamera.updateProjectionMatrix();

    this.orthoHalfHeight = clampedOrthoHalfHeight;
    this.orthoCamera.left = -this.orthoHalfHeight * aspect;
    this.orthoCamera.right = this.orthoHalfHeight * aspect;
    this.orthoCamera.top = this.orthoHalfHeight;
    this.orthoCamera.bottom = -this.orthoHalfHeight;
    this.orthoCamera.zoom = 1;
    this.orthoCamera.position.copy(position);
    this.orthoCamera.up.copy(up);
    this.orthoCamera.lookAt(target);
    this.orthoCamera.updateProjectionMatrix();

    this.projection = state.projection;
    this.activeCamera =
      state.projection === 'orthographic' ? this.orthoCamera : this.perspCamera;
    this.controls.object = this.activeCamera;
    this.controls.update();
    this.requestRender();
  }

  public setProjection(mode: ProjectionMode): void {
    if (this.projection === mode) return;

    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    const aspect = width / height;

    const target = this.controls.target.clone();
    const offset = this.activeCamera.position.clone().sub(target);
    const dist = Math.max(offset.length(), 1e-3);
    const dir = offset.divideScalar(dist);
    const up = this.activeCamera.up.clone();

    if (mode === 'orthographic') {
      const halfH = orthoHalfHeightFromPerspective(dist, this.perspCamera.fov);
      this.orthoHalfHeight = Math.max(halfH, 0.25);
      this.orthoCamera.left = -this.orthoHalfHeight * aspect;
      this.orthoCamera.right = this.orthoHalfHeight * aspect;
      this.orthoCamera.top = this.orthoHalfHeight;
      this.orthoCamera.bottom = -this.orthoHalfHeight;
      this.orthoCamera.zoom = 1;
      this.orthoCamera.position.copy(this.perspCamera.position);
      this.orthoCamera.up.copy(up);
      this.orthoCamera.lookAt(target);
      this.orthoCamera.updateProjectionMatrix();
      this.activeCamera = this.orthoCamera;
    } else {
      const effectiveHalfH = this.orthoHalfHeight / Math.max(this.orthoCamera.zoom, 1e-4);
      const newDist = Math.max(
        perspectiveDistanceFromOrtho(effectiveHalfH, this.perspCamera.fov),
        1.0,
      );
      this.perspCamera.aspect = aspect;
      this.perspCamera.position.copy(target).addScaledVector(dir, newDist);
      this.perspCamera.up.copy(up);
      this.perspCamera.lookAt(target);
      this.perspCamera.updateProjectionMatrix();
      this.activeCamera = this.perspCamera;
    }

    this.projection = mode;
    this.transition = null;
    this.controls.object = this.activeCamera;
    this.controls.update();
    this.requestRender();
  }

  public setSceneData(sceneData: RenderSceneData, resetCamera = false): void {
    this.sceneData = sceneData;
    this.rebuildAtomInstancedMesh(sceneData);
    this.rebuildBondInstancedMesh(sceneData);
    this.rebuildPolyhedraMeshes(sceneData);
    this.rebuildUnitCell(sceneData);
    this.rebuildSelectiveDynamicsMarkers(sceneData);
    this.rebuildHighlights();

    if (resetCamera) {
      this.resetView();
    } else {
      this.requestRender();
    }
  }

  public setMeasurementAtoms(measurementAtoms: readonly RenderAtomInstance[]): void {
    this.measurementAtoms = measurementAtoms;
    this.rebuildHighlights();
    this.rebuildMeasurementLines();
    this.emitMeasurementOverlays(true);
    this.requestRender();
  }

  public resetView(): void {
    if (!this.sceneData) return;
    const { center, boundingRadius } = this.sceneData;
    const radius = Math.max(boundingRadius, 2.0);
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    const aspect = width / height;

    // Classic angled crystallographic orientation so a, b, c axes read clearly
    const viewDir = new THREE.Vector3(0.58, 0.42, 0.7).normalize();
    const fitHalfHeight = aspect < 1 ? (radius * 1.32) / aspect : radius * 1.32;
    const perspDist = Math.max(
      perspectiveDistanceFromOrtho(fitHalfHeight, this.perspCamera.fov),
      radius * 2.2,
    );

    const target = new THREE.Vector3(center[0], center[1], center[2]);
    const position = target.clone().addScaledVector(viewDir, perspDist);

    this.transition = null;
    this.controls.target.copy(target);

    // Sync both cameras cleanly
    this.perspCamera.aspect = aspect;
    this.perspCamera.position.copy(position);
    this.perspCamera.up.set(0, 1, 0);
    this.perspCamera.lookAt(target);
    this.perspCamera.updateProjectionMatrix();

    this.orthoHalfHeight = fitHalfHeight;
    this.orthoCamera.left = -this.orthoHalfHeight * aspect;
    this.orthoCamera.right = this.orthoHalfHeight * aspect;
    this.orthoCamera.top = this.orthoHalfHeight;
    this.orthoCamera.bottom = -this.orthoHalfHeight;
    this.orthoCamera.zoom = 1;
    this.orthoCamera.position.copy(position);
    this.orthoCamera.up.set(0, 1, 0);
    this.orthoCamera.lookAt(target);
    this.orthoCamera.updateProjectionMatrix();

    this.controls.update();
    this.requestRender();
  }

  public alignToAxis(preset: AxisPreset, lattice: Mat3): void {
    if (!this.sceneData) return;

    const currentTarget = this.controls.target;
    const currentDist = Math.max(this.activeCamera.position.distanceTo(currentTarget), 2.0);
    const pose = computeAxisCameraPose(lattice, this.sceneData.center, preset, currentDist);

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
      this.requestRender();
      return;
    }

    this.transition = {
      targetPosition: targetPos,
      targetLookAt,
      targetUp,
      lastTimestamp: performance.now(),
    };
    this.requestRender();
  }

  private rebuildAtomInstancedMesh(sceneData: RenderSceneData): void {
    if (this.atomMesh) {
      this.scene.remove(this.atomMesh);
      this.atomMesh.dispose();
      this.atomMesh = null;
    }

    const count = sceneData.atoms.length;
    if (count === 0) return;

    const mesh = new THREE.InstancedMesh(this.atomGeometry, this.atomMaterial, count);
    mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    this.scratchQuat.identity();

    for (let i = 0; i < count; i++) {
      const atom = sceneData.atoms[i]!;
      this.scratchVecA.set(atom.cart[0], atom.cart[1], atom.cart[2]);
      this.scratchScale.setScalar(atom.radius);
      this.scratchMat4.compose(this.scratchVecA, this.scratchQuat, this.scratchScale);
      mesh.setMatrixAt(i, this.scratchMat4);

      this.scratchColor.set(atom.colorHex);
      mesh.setColorAt(i, this.scratchColor);
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();

    this.atomMesh = mesh;
    this.scene.add(mesh);
  }

  private rebuildBondInstancedMesh(sceneData: RenderSceneData): void {
    if (this.bondMesh) {
      this.scene.remove(this.bondMesh);
      this.bondMesh.dispose();
      this.bondMesh = null;
    }

    const count = sceneData.bondHalves.length;
    if (count === 0) return;

    const mesh = new THREE.InstancedMesh(this.bondGeometry, this.bondMaterial, count);
    mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);

    for (let i = 0; i < count; i++) {
      const half = sceneData.bondHalves[i]!;
      this.scratchVecA.set(half.from[0], half.from[1], half.from[2]);
      this.scratchVecB.set(half.to[0], half.to[1], half.to[2]);
      this.scratchVecC.subVectors(this.scratchVecB, this.scratchVecA);
      const length = this.scratchVecC.length();

      if (length < 1e-8) {
        this.scratchScale.set(0, 0, 0);
        this.scratchQuat.identity();
      } else {
        this.scratchVecC.divideScalar(length);
        // Handle anti-parallel to +Y cleanly
        if (this.scratchVecC.y < -0.999999) {
          this.scratchQuat.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
        } else {
          this.scratchQuat.setFromUnitVectors(UP_Y, this.scratchVecC);
        }
        this.scratchScale.set(half.radius, length, half.radius);
      }

      // Midpoint of the half-bond cylinder
      this.scratchVecA.add(this.scratchVecB).multiplyScalar(0.5);
      this.scratchMat4.compose(this.scratchVecA, this.scratchQuat, this.scratchScale);
      mesh.setMatrixAt(i, this.scratchMat4);

      this.scratchColor.set(half.colorHex);
      mesh.setColorAt(i, this.scratchColor);
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();

    this.bondMesh = mesh;
    this.scene.add(mesh);
  }

  private disposePolyhedraMeshes(): void {
    if (this.polyhedraBackMesh) {
      this.scene.remove(this.polyhedraBackMesh);
      this.polyhedraBackMesh = null;
    }
    if (this.polyhedraFrontMesh) {
      this.scene.remove(this.polyhedraFrontMesh);
      this.polyhedraFrontMesh = null;
    }
    if (this.polyhedraGeometry) {
      this.polyhedraGeometry.dispose();
      this.polyhedraGeometry = null;
    }
    if (this.polyhedraEdgesLine) {
      this.scene.remove(this.polyhedraEdgesLine);
      this.polyhedraEdgesLine.geometry.dispose();
      this.polyhedraEdgesLine = null;
    }
  }

  /**
   * Builds merged Two-Pass Convex Transparency polyhedra meshes (BackSide pass + FrontSide pass)
   * sharing a single BufferGeometry, plus a single merged edge LineSegments draw call.
   */
  private rebuildPolyhedraMeshes(sceneData: RenderSceneData): void {
    this.disposePolyhedraMeshes();

    const polys = sceneData.polyhedra?.polyhedra ?? [];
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

    const backMesh = new THREE.Mesh(geometry, this.polyhedraBackMaterial);
    backMesh.renderOrder = 1;
    backMesh.visible = this.showPolyhedra;

    const frontMesh = new THREE.Mesh(geometry, this.polyhedraFrontMaterial);
    frontMesh.renderOrder = 2;
    frontMesh.visible = this.showPolyhedra;

    this.polyhedraGeometry = geometry;
    this.polyhedraBackMesh = backMesh;
    this.polyhedraFrontMesh = frontMesh;
    this.scene.add(backMesh, frontMesh);

    if (totalEdgeSegments > 0) {
      const edgePositions = new Float32Array(totalEdgeSegments * 6);
      const edgeColors = new Float32Array(totalEdgeSegments * 6);
      let edgeOffset = 0;

      for (const poly of polys) {
        this.scratchColor.set(poly.colorHex);
        // Derive a crisp facet outline color from the polyhedron tint
        const luma = 0.2126 * this.scratchColor.r + 0.7152 * this.scratchColor.g + 0.0722 * this.scratchColor.b;
        const er = luma < 0.22 ? Math.min(1, this.scratchColor.r + 0.35) : this.scratchColor.r * 0.58;
        const eg = luma < 0.22 ? Math.min(1, this.scratchColor.g + 0.35) : this.scratchColor.g * 0.58;
        const eb = luma < 0.22 ? Math.min(1, this.scratchColor.b + 0.35) : this.scratchColor.b * 0.58;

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

      const edgeLines = new THREE.LineSegments(edgeGeo, this.polyhedraEdgeMaterial);
      edgeLines.renderOrder = 3;
      edgeLines.visible = this.showPolyhedra && this.showPolyhedronEdges;
      this.polyhedraEdgesLine = edgeLines;
      this.scene.add(edgeLines);
    }
  }

  private rebuildUnitCell(sceneData: RenderSceneData): void {
    this.disposeGroupChildren(this.unitCellGroup);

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
    const edgeLines = new THREE.LineSegments(edgeGeo, this.unitCellEdgeMaterial);
    this.unitCellGroup.add(edgeLines);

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

      this.scratchColor.set(seg.colorHex);
      axisColors[offset] = this.scratchColor.r;
      axisColors[offset + 1] = this.scratchColor.g;
      axisColors[offset + 2] = this.scratchColor.b;
      axisColors[offset + 3] = this.scratchColor.r;
      axisColors[offset + 4] = this.scratchColor.g;
      axisColors[offset + 5] = this.scratchColor.b;
    }
    const axisGeo = new THREE.BufferGeometry();
    axisGeo.setAttribute('position', new THREE.BufferAttribute(axisPositions, 3));
    axisGeo.setAttribute('color', new THREE.BufferAttribute(axisColors, 3));
    const axisMat = new THREE.LineBasicMaterial({ vertexColors: true });
    const axisLines = new THREE.LineSegments(axisGeo, axisMat);
    axisLines.renderOrder = 2;
    this.unitCellGroup.add(axisLines);

    this.unitCellGroup.visible = this.showUnitCell;
  }

  private rebuildSelectiveDynamicsMarkers(sceneData: RenderSceneData): void {
    if (this.selectiveDynamicsLines) {
      this.scene.remove(this.selectiveDynamicsLines);
      this.selectiveDynamicsLines.geometry.dispose();
      this.selectiveDynamicsLines = null;
    }

    const fixedAtoms = sceneData.atoms.filter((atom) => atom.isFixed);
    if (fixedAtoms.length === 0) return;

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

      // 3 orthogonal lock axes
      pushSegment(cx - rCross, cy, cz, cx + rCross, cy, cz);
      pushSegment(cx, cy - rCross, cz, cx, cy + rCross, cz);
      pushSegment(cx, cy, cz - rCross, cx, cy, cz + rCross);

      // Subtle equatorial diamond outline around the atom
      pushSegment(cx + rRing, cy, cz, cx, cy + rRing, cz);
      pushSegment(cx, cy + rRing, cz, cx - rRing, cy, cz);
      pushSegment(cx - rRing, cy, cz, cx, cy - rRing, cz);
      pushSegment(cx, cy - rRing, cz, cx + rRing, cy, cz);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.computeBoundingSphere();

    const lines = new THREE.LineSegments(geo, this.selectiveDynamicsMaterial);
    lines.visible = this.showSelectiveDynamics;
    lines.renderOrder = 3;
    this.selectiveDynamicsLines = lines;
    this.scene.add(lines);
  }

  private rebuildHighlights(): void {
    if (this.selectedHighlightMesh) {
      this.scene.remove(this.selectedHighlightMesh);
      this.selectedHighlightMesh.dispose();
      this.selectedHighlightMesh = null;
    }

    while (this.highlightGroup.children.length > 0) {
      this.highlightGroup.remove(this.highlightGroup.children[0]!);
    }

    if (!this.sceneData) return;

    const atomByKey = new Map(this.sceneData.atoms.map((a) => [a.instanceKey, a]));
    const measureKeySet = new Set(this.measurementAtoms.map((a) => a.instanceKey));

    // Single InstancedMesh draw call for all selected atoms (scales smoothly to hundreds of atoms)
    const selectedAtoms = this.sceneData.atoms.filter(
      (atom) => atom.isSelected && !measureKeySet.has(atom.instanceKey),
    );
    if (selectedAtoms.length > 0) {
      const mesh = new THREE.InstancedMesh(
        this.highlightGeometry,
        this.selectedHighlightMaterial,
        selectedAtoms.length,
      );
      mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
      this.scratchQuat.identity();

      for (let i = 0; i < selectedAtoms.length; i++) {
        const atom = selectedAtoms[i]!;
        this.scratchVecA.set(atom.cart[0], atom.cart[1], atom.cart[2]);
        this.scratchScale.setScalar(atom.radius * 1.18 + 0.04);
        this.scratchMat4.compose(this.scratchVecA, this.scratchQuat, this.scratchScale);
        mesh.setMatrixAt(i, this.scratchMat4);
      }

      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingBox();
      mesh.computeBoundingSphere();
      mesh.renderOrder = 4;
      this.selectedHighlightMesh = mesh;
      this.scene.add(mesh);
    }

    for (const atom of this.measurementAtoms) {
      const live = atomByKey.get(atom.instanceKey) ?? atom;
      const shell = new THREE.Mesh(this.highlightGeometry, this.measureHighlightMaterial);
      shell.position.set(live.cart[0], live.cart[1], live.cart[2]);
      shell.scale.setScalar(live.radius * 1.2 + 0.05);
      this.highlightGroup.add(shell);
    }
  }

  private rebuildMeasurementLines(): void {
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

  private projectToLocal(x: number, y: number, z: number): { x: number; y: number; visible: boolean } {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    this.scratchVecA.set(x, y, z).project(this.activeCamera);
    const visible = this.scratchVecA.z >= -1 && this.scratchVecA.z <= 1;
    return {
      x: (this.scratchVecA.x * 0.5 + 0.5) * width,
      y: (-this.scratchVecA.y * 0.5 + 0.5) * height,
      visible,
    };
  }

  private emitMeasurementOverlays(force = false): void {
    const onOverlaysChange = this.callbacks.onOverlaysChange;
    if (!onOverlaysChange) return;

    const items: MeasurementOverlayItem[] = [];
    const pts = this.measurementAtoms;

    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const p = this.projectToLocal(a.cart[0], a.cart[1], a.cart[2]);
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
      const p = this.projectToLocal(d12.midpoint[0], d12.midpoint[1], d12.midpoint[2]);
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
      const p23 = this.projectToLocal(d23.midpoint[0], d23.midpoint[1], d23.midpoint[2]);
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
      const pAngle = this.projectToLocal(v.cart[0], v.cart[1], v.cart[2]);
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

  private drawMeasurementOverlaysToContext(
    ctx: CanvasRenderingContext2D,
    targetW: number,
    targetH: number,
    transparentBg: boolean,
  ): void {
    const pts = this.measurementAtoms;
    if (pts.length === 0) return;

    const scale = Math.max(0.85, Math.min(3.2, Math.min(targetW, targetH) / 720));
    const project = (x: number, y: number, z: number) => {
      this.scratchVecA.set(x, y, z).project(this.activeCamera);
      return {
        x: (this.scratchVecA.x * 0.5 + 0.5) * targetW,
        y: (-this.scratchVecA.y * 0.5 + 0.5) * targetH,
        visible: this.scratchVecA.z >= -1 && this.scratchVecA.z <= 1,
      };
    };

    const drawBadgeText = (
      text: string,
      x: number,
      y: number,
      accentColor: string,
    ): void => {
      const fontPx = Math.round(13 * scale);
      ctx.save();
      ctx.font = `600 ${fontPx}px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      if (transparentBg) {
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
        ctx.lineWidth = Math.max(2.5, 3.6 * scale);
        ctx.strokeText(text, x, y);
        ctx.fillStyle = accentColor;
        ctx.fillText(text, x, y);
      } else {
        const metrics = ctx.measureText(text);
        const padX = 7 * scale;
        const padY = 4 * scale;
        const boxW = metrics.width + padX * 2;
        const boxH = fontPx + padY * 2;
        const r = 4 * scale;
        const left = x - boxW / 2;
        const top = y - boxH / 2;

        ctx.beginPath();
        ctx.roundRect(left, top, boxW, boxH, r);
        ctx.fillStyle = 'rgba(2, 6, 23, 0.9)';
        ctx.fill();
        ctx.lineWidth = Math.max(1, 1.2 * scale);
        ctx.strokeStyle = accentColor;
        ctx.stroke();

        ctx.fillStyle = accentColor;
        ctx.fillText(text, x, y);
      }
      ctx.restore();
    };

    // Numbered point markers
    const markerRadius = 10 * scale;
    const markerFontPx = Math.round(11 * scale);
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const p = project(a.cart[0], a.cart[1], a.cart[2]);
      if (!p.visible) continue;
      const my = p.y - 16 * scale;
      ctx.save();
      ctx.beginPath();
      ctx.arc(p.x, my, markerRadius, 0, Math.PI * 2);
      ctx.fillStyle = '#f59e0b';
      ctx.fill();
      ctx.lineWidth = Math.max(1.2, 1.5 * scale);
      ctx.strokeStyle = transparentBg ? 'rgba(15, 23, 42, 0.85)' : '#fcd34d';
      ctx.stroke();
      ctx.font = `700 ${markerFontPx}px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#020617';
      ctx.fillText(`${i + 1}`, p.x, my);
      ctx.restore();
    }

    if (pts.length >= 2) {
      const d12 = measureDistance(pts[0]!, pts[1]!);
      const p = project(d12.midpoint[0], d12.midpoint[1], d12.midpoint[2]);
      if (p.visible) {
        drawBadgeText(`${d12.distance.toFixed(3)} Å`, p.x, p.y, '#fcd34d');
      }
    }

    if (pts.length === 3) {
      const d23 = measureDistance(pts[1]!, pts[2]!);
      const p23 = project(d23.midpoint[0], d23.midpoint[1], d23.midpoint[2]);
      if (p23.visible) {
        drawBadgeText(`${d23.distance.toFixed(3)} Å`, p23.x, p23.y, '#fcd34d');
      }

      const ang = measureAngle(pts[0]!, pts[1]!, pts[2]!);
      const v = pts[1]!;
      const pAngle = project(v.cart[0], v.cart[1], v.cart[2]);
      if (pAngle.visible) {
        drawBadgeText(
          ang.degenerate ? 'Degenerate' : `${ang.angleDeg.toFixed(2)}°`,
          pAngle.x,
          pAngle.y + 22 * scale,
          '#7dd3fc',
        );
      }
    }
  }

  /**
   * Captures a high-resolution PNG snapshot without permanently enabling preserveDrawingBuffer.
   * Synchronizes both camera aspect ratios to targetW / targetH, composites AxisGizmo and
   * measurement labels proportionally, and unconditionally restores live renderer state.
   */
  public async captureSnapshot(
    options: SnapshotOptions,
    gizmo?: AxisGizmo | null,
  ): Promise<Blob> {
    if (this.disposed || this.contextLost) {
      throw new Error('Viewport is unavailable for snapshot capture.');
    }

    const maxGpuSize = this.getMaxRenderSize();
    const targetW = Math.max(1, Math.min(maxGpuSize, Math.round(options.width)));
    const targetH = Math.max(1, Math.min(maxGpuSize, Math.round(options.height)));

    // Save live renderer & camera state
    const origSize = new THREE.Vector2();
    this.renderer.getSize(origSize);
    const origPixelRatio = this.renderer.getPixelRatio();
    const origClearColor = new THREE.Color();
    this.renderer.getClearColor(origClearColor);
    const origClearAlpha = this.renderer.getClearAlpha();
    const origBackground = this.scene.background;

    const origPerspAspect = this.perspCamera.aspect;
    const origOrthoLeft = this.orthoCamera.left;
    const origOrthoRight = this.orthoCamera.right;
    const origOrthoTop = this.orthoCamera.top;
    const origOrthoBottom = this.orthoCamera.bottom;

    const origSelectedVis = this.selectedHighlightMesh?.visible ?? true;
    const origMeasureHighlightVis = this.highlightGroup.visible;
    const origMeasureLineVis = this.measurementLine?.visible ?? true;

    const outCanvas = document.createElement('canvas');
    outCanvas.width = targetW;
    outCanvas.height = targetH;
    const ctx = outCanvas.getContext('2d');
    if (!ctx) {
      throw new Error('Unable to create 2D canvas context for PNG export.');
    }

    try {
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(targetW, targetH, false);

      // Sync both cameras to target output aspect ratio to prevent stretching
      const targetAspect = targetW / targetH;
      this.perspCamera.aspect = targetAspect;
      this.perspCamera.updateProjectionMatrix();

      this.orthoCamera.left = -this.orthoHalfHeight * targetAspect;
      this.orthoCamera.right = this.orthoHalfHeight * targetAspect;
      this.orthoCamera.top = this.orthoHalfHeight;
      this.orthoCamera.bottom = -this.orthoHalfHeight;
      this.orthoCamera.updateProjectionMatrix();

      if (options.background === 'transparent') {
        this.scene.background = null;
        this.renderer.setClearColor(0x000000, 0);
      } else if (options.background === 'white') {
        this.scene.background = new THREE.Color(0xffffff);
        this.renderer.setClearColor(0xffffff, 1);
      } else {
        this.scene.background = origBackground;
        this.renderer.setClearColor(this.theme === 'dark' ? DARK_BG : LIGHT_BG, 1);
      }

      if (this.selectedHighlightMesh) {
        this.selectedHighlightMesh.visible = options.includeSelection;
      }
      this.highlightGroup.visible = options.includeMeasurements;
      if (this.measurementLine) {
        this.measurementLine.visible = options.includeMeasurements;
      }

      this.syncKeyLightWithCamera();
      this.renderer.render(this.scene, this.activeCamera);

      ctx.clearRect(0, 0, targetW, targetH);
      ctx.drawImage(this.renderer.domElement, 0, 0, targetW, targetH);

      const transparentBg = options.background === 'transparent';

      if (options.includeGizmo && gizmo) {
        const gizmoSize = Math.round(
          Math.max(72, Math.min(340, Math.min(targetW, targetH) * 0.145)),
        );
        const margin = Math.round(gizmoSize * 0.22);
        gizmo.renderToContext(
          ctx,
          { x: margin, y: targetH - gizmoSize - margin, size: gizmoSize },
          { transparentBg },
        );
      }

      if (options.includeMeasurements && this.measurementAtoms.length > 0) {
        this.drawMeasurementOverlaysToContext(ctx, targetW, targetH, transparentBg);
      }
    } finally {
      // Unconditionally restore live viewport state
      this.renderer.setPixelRatio(origPixelRatio);
      this.renderer.setSize(Math.max(1, origSize.x), Math.max(1, origSize.y), false);
      this.renderer.setClearColor(origClearColor, origClearAlpha);
      this.scene.background = origBackground;

      this.perspCamera.aspect = origPerspAspect;
      this.perspCamera.updateProjectionMatrix();
      this.orthoCamera.left = origOrthoLeft;
      this.orthoCamera.right = origOrthoRight;
      this.orthoCamera.top = origOrthoTop;
      this.orthoCamera.bottom = origOrthoBottom;
      this.orthoCamera.updateProjectionMatrix();

      if (this.selectedHighlightMesh) {
        this.selectedHighlightMesh.visible = origSelectedVis;
      }
      this.highlightGroup.visible = origMeasureHighlightVis;
      if (this.measurementLine) {
        this.measurementLine.visible = origMeasureLineVis;
      }

      this.syncKeyLightWithCamera();
      this.renderer.render(this.scene, this.activeCamera);
      this.requestRender();
    }

    return new Promise<Blob>((resolve, reject) => {
      outCanvas.toBlob(
        (blob) => {
          if (blob) {
            resolve(blob);
          } else {
            reject(new Error('Failed to encode snapshot PNG image.'));
          }
        },
        'image/png',
      );
    });
  }

  private readonly handleControlsStart = (): void => {
    this.transition = null;
  };

  private readonly handleControlsChange = (): void => {
    this.requestRender();
  };

  private readonly handleResize = (): void => {
    if (this.disposed) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    const aspect = width / height;

    this.perspCamera.aspect = aspect;
    this.perspCamera.updateProjectionMatrix();

    this.orthoCamera.left = -this.orthoHalfHeight * aspect;
    this.orthoCamera.right = this.orthoHalfHeight * aspect;
    this.orthoCamera.top = this.orthoHalfHeight;
    this.orthoCamera.bottom = -this.orthoHalfHeight;
    this.orthoCamera.updateProjectionMatrix();

    this.renderer.setSize(width, height, false);
    this.requestRender();
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    this.pointerDownPos = {
      x: event.clientX,
      y: event.clientY,
      pointerId: event.pointerId,
    };
  };

  private readonly handlePointerCancel = (): void => {
    this.pointerDownPos = null;
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    const down = this.pointerDownPos;
    this.pointerDownPos = null;
    if (!down || down.pointerId !== event.pointerId) return;

    const travel = Math.hypot(event.clientX - down.x, event.clientY - down.y);
    if (travel > TAP_DRAG_THRESHOLD_PX) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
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
    };

    if (!this.atomMesh || !this.sceneData || rect.width <= 0 || rect.height <= 0) {
      this.callbacks.onPick([], point);
      return;
    }

    this.pointerNdc.set(
      (localX / rect.width) * 2 - 1,
      -(localY / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointerNdc, this.activeCamera);
    const hits = this.raycaster.intersectObject(this.atomMesh, false);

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
      const atom = this.sceneData.atoms[instanceId];
      if (!atom) continue;
      candidates.push({
        instanceKey: atom.instanceKey,
        atomIndex: atom.atomIndex,
        atomId: atom.atomId,
        element: atom.element,
        rawLabel: atom.rawLabel,
        frac: atom.frac,
        imageShift: atom.imageShift,
        cameraDistance,
      });
    }

    candidates.sort((a, b) => a.cameraDistance - b.cameraDistance);
    this.callbacks.onPick(candidates, point);
  };

  private readonly handleContextLost = (event: Event): void => {
    event.preventDefault();
    this.contextLost = true;
    this.callbacks.onContextLostChange?.(true);
  };

  private readonly handleContextRestored = (): void => {
    this.contextLost = false;
    this.callbacks.onContextLostChange?.(false);
    if (this.sceneData) {
      this.rebuildAtomInstancedMesh(this.sceneData);
      this.rebuildBondInstancedMesh(this.sceneData);
      this.rebuildPolyhedraMeshes(this.sceneData);
      this.rebuildUnitCell(this.sceneData);
      this.rebuildSelectiveDynamicsMarkers(this.sceneData);
      this.rebuildHighlights();
      this.rebuildMeasurementLines();
    }
    this.requestRender();
  };

  private syncKeyLightWithCamera(): void {
    // Place key light slightly above & right of the active camera so crystal facets read clearly
    this.scratchVecA.set(0.35, 0.55, 1.0).normalize().applyQuaternion(this.activeCamera.quaternion);
    this.keyLight.position.copy(this.controls.target).addScaledVector(this.scratchVecA, 30);
    this.keyLight.target.position.copy(this.controls.target);
    this.keyLight.target.updateMatrixWorld();
  }

  private stepCameraTransition(now: number): boolean {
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

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext();
    if (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const startedAt = performance.now();
      const poll = () => {
        if (this.disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const timedOut = performance.now() - startedAt >= 200;
        const status =
          !timedOut && sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (status === gl.UNSIGNALED) {
          this.timeoutHandle = window.setTimeout(poll, 8);
        } else {
          if (sync) gl.deleteSync(sync);
          this.timeoutHandle = window.setTimeout(cb, 40);
        }
      };
      this.timeoutHandle = window.setTimeout(poll, 8);
    } else {
      this.timeoutHandle = window.setTimeout(cb, 40);
    }
  }

  public requestRender(): void {
    if (this.disposed || this.contextLost) return;
    if (this.renderBusy) {
      this.renderDirty = true;
      return;
    }

    this.renderBusy = true;
    this.frameHandle = window.requestAnimationFrame((now) => {
      if (this.disposed) return;
      this.renderDirty = false;

      const transitioning = this.stepCameraTransition(now);
      const damped = this.controls.update();
      this.syncKeyLightWithCamera();
      this.renderer.render(this.scene, this.activeCamera);

      this.callbacks.onCameraQuaternionChange?.(this.activeCamera.quaternion);
      this.emitMeasurementOverlays(false);

      const finishFrame = () => {
        this.renderBusy = false;
        if (!this.disposed && (this.renderDirty || transitioning || (this.controls.enableDamping && damped))) {
          this.requestRender();
        }
      };

      if (this.isSoftwareGl) {
        this.afterDraw(finishFrame);
      } else {
        finishFrame();
      }
    });
  }

  private disposeGroupChildren(group: THREE.Group): void {
    while (group.children.length > 0) {
      const child = group.children[0]!;
      group.remove(child);
      if (child instanceof THREE.LineSegments || child instanceof THREE.Line || child instanceof THREE.Mesh) {
        child.geometry.dispose();
        if (child.material !== this.unitCellEdgeMaterial) {
          if (Array.isArray(child.material)) {
            child.material.forEach((m) => m.dispose());
          } else {
            child.material.dispose();
          }
        }
      }
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    window.cancelAnimationFrame(this.frameHandle);
    window.clearTimeout(this.timeoutHandle);
    this.resizeObserver.disconnect();

    this.controls.removeEventListener('start', this.handleControlsStart);
    this.controls.removeEventListener('change', this.handleControlsChange);
    this.controls.dispose();

    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.handlePointerDown);
    dom.removeEventListener('pointerup', this.handlePointerUp);
    dom.removeEventListener('pointercancel', this.handlePointerCancel);
    dom.removeEventListener('webglcontextlost', this.handleContextLost);
    dom.removeEventListener('webglcontextrestored', this.handleContextRestored);

    if (this.atomMesh) {
      this.scene.remove(this.atomMesh);
      this.atomMesh.dispose();
      this.atomMesh = null;
    }
    if (this.bondMesh) {
      this.scene.remove(this.bondMesh);
      this.bondMesh.dispose();
      this.bondMesh = null;
    }
    if (this.selectedHighlightMesh) {
      this.scene.remove(this.selectedHighlightMesh);
      this.selectedHighlightMesh.dispose();
      this.selectedHighlightMesh = null;
    }
    if (this.selectiveDynamicsLines) {
      this.scene.remove(this.selectiveDynamicsLines);
      this.selectiveDynamicsLines.geometry.dispose();
      this.selectiveDynamicsLines = null;
    }
    if (this.measurementLine) {
      this.scene.remove(this.measurementLine);
      this.measurementLine.geometry.dispose();
      (this.measurementLine.material as THREE.Material).dispose();
      this.measurementLine = null;
    }

    this.disposePolyhedraMeshes();
    this.disposeGroupChildren(this.unitCellGroup);
    this.atomGeometry.dispose();
    this.atomMaterial.dispose();
    this.bondGeometry.dispose();
    this.bondMaterial.dispose();
    this.highlightGeometry.dispose();
    this.selectedHighlightMaterial.dispose();
    this.measureHighlightMaterial.dispose();
    this.selectiveDynamicsMaterial.dispose();
    this.polyhedraBackMaterial.dispose();
    this.polyhedraFrontMaterial.dispose();
    this.polyhedraEdgeMaterial.dispose();
    this.unitCellEdgeMaterial.dispose();
    this.envTexture?.dispose();

    this.renderer.dispose();
    if (dom.parentNode === this.container) {
      this.container.removeChild(dom);
    }
  }
}
