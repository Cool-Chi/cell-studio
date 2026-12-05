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
  type LatticePlaneRule,
  type ProjectionMode,
  type RenderAtomInstance,
  type RenderLatticePlanesData,
  type RenderSceneData,
  type RenderVectorFieldData,
  type ThemeMode,
} from '../viewer';

import type { AxisGizmo } from './AxisGizmo';
import { LatticePlaneLayer } from './LatticePlaneLayer';
import { PolyhedraLayer, type PolyhedraStyleUpdate } from './PolyhedraLayer';
import { VectorFieldLayer, type VectorLayerStyle } from './VectorFieldLayer';

export type { PolyhedraStyleUpdate, VectorLayerStyle };

export type SnapshotBackground = 'transparent' | 'white' | 'current';

export interface SnapshotOptions {
  readonly width: number;
  readonly height: number;
  readonly background: SnapshotBackground;
  readonly includeGizmo: boolean;
  readonly includeSelection: boolean;
  readonly includeMeasurements: boolean;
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

const DARK_BG = 0x0b0d10;
const LIGHT_BG = 0xf5f7fa;
const DARK_CELL_EDGE = 0x64748b;
const LIGHT_CELL_EDGE = 0x4a5668;
const PERSPECTIVE_FOV = 40;
const MOUSE_TAP_THRESHOLD_PX = 6;
const TOUCH_TAP_THRESHOLD_PX = 12;
const TOUCH_HIT_ASSIST_PX = 10;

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

function canRenderHalfFloatFbo(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
): boolean {
  try {
    if (gl.isContextLost()) return false;

    const isWebGL2 =
      typeof WebGL2RenderingContext !== 'undefined' &&
      gl instanceof WebGL2RenderingContext;

    let internalFormat: number;
    let texType: number;

    if (isWebGL2) {
      const hasColorBufferFloat =
        Boolean(gl.getExtension('EXT_color_buffer_float')) ||
        Boolean(gl.getExtension('EXT_color_buffer_half_float'));
      if (!hasColorBufferFloat) return false;
      internalFormat = gl.RGBA16F;
      texType = gl.HALF_FLOAT;
    } else {
      const halfFloatExt = gl.getExtension('OES_texture_half_float');
      const colorBufferHalfFloat = gl.getExtension('EXT_color_buffer_half_float');
      if (!halfFloatExt || !colorBufferHalfFloat) return false;
      internalFormat = gl.RGBA;
      texType = halfFloatExt.HALF_FLOAT_OES;
    }

    const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const prevTex = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    const fbo = gl.createFramebuffer();
    const tex = gl.createTexture();
    if (!fbo || !tex) {
      if (fbo) gl.deleteFramebuffer(fbo);
      if (tex) gl.deleteTexture(tex);
      return false;
    }

    try {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, 2, 2, 0, gl.RGBA, texType, null);

      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      return status === gl.FRAMEBUFFER_COMPLETE;
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
      gl.bindTexture(gl.TEXTURE_2D, prevTex);
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      // Clear any probe-side GL errors so downstream baking starts clean
      for (let i = 0; i < 8; i += 1) {
        if (gl.getError() === gl.NO_ERROR) break;
      }
    }
  } catch {
    return false;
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
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private hasValidEnvironment = false;
  private wasDocumentHidden = false;
  private pendingEnvRebuild = false;

  private readonly perspCamera: THREE.PerspectiveCamera;
  private readonly orthoCamera: THREE.OrthographicCamera;
  private activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private projection: ProjectionMode = 'orthographic';
  private orthoHalfHeight = 8;
  private viewportBottomInset = 0;

  private readonly controls: OrbitControls;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly ambientLight: THREE.AmbientLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly fillLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;

  // Shared immutable base geometries & materials (disposed only in dispose())
  private readonly atomGeometry: THREE.SphereGeometry;
  private readonly atomMaterial: THREE.MeshStandardMaterial;
  private readonly bondGeometry: THREE.CylinderGeometry;
  private readonly bondMaterial: THREE.MeshStandardMaterial;
  private readonly highlightGeometry: THREE.SphereGeometry;
  private readonly selectedHighlightMaterial: THREE.MeshBasicMaterial;
  private readonly measureHighlightMaterial: THREE.MeshBasicMaterial;
  private readonly selectiveDynamicsMaterial: THREE.LineBasicMaterial;

  // Modular rendering layers
  private readonly polyhedraLayer: PolyhedraLayer;
  private readonly latticePlaneLayer: LatticePlaneLayer;
  private readonly vectorFieldLayer: VectorFieldLayer;

  // Per-scene replaceable meshes
  private atomMesh: THREE.InstancedMesh | null = null;
  private bondMesh: THREE.InstancedMesh | null = null;
  private selectedHighlightMesh: THREE.InstancedMesh | null = null;
  private selectiveDynamicsLines: THREE.LineSegments | null = null;
  private unitCellGroup: THREE.Group;
  private unitCellEdgeMaterial: THREE.LineBasicMaterial;
  private highlightGroup: THREE.Group;
  private measurementLine: THREE.Line | null = null;

  // Cached scene & overlay data
  private sceneData: RenderSceneData | null = null;
  private latticePlanesData: RenderLatticePlanesData = { planes: [] };
  private latticePlaneRules: readonly LatticePlaneRule[] = [];
  private vectorFieldData: RenderVectorFieldData = { vectors: [], maxMagnitude: 0 };
  private vectorLayerStyle: VectorLayerStyle = {
    visible: false,
    shaftRadius: 0.08,
    headRadius: 0.18,
    headLengthRatio: 0.28,
  };
  private showUnitCell = true;
  private showSelectiveDynamics = true;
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

  // Pointer tap vs drag & multi-touch tracking
  private pointerDownPos: { x: number; y: number; pointerId: number } | null = null;
  private readonly activePointerIds = new Set<number>();
  private gestureHadMultiTouch = false;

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
    this.hemiLight = new THREE.HemisphereLight(0xf0f6ff, 0x1e293b, 0.55);
    this.ambientLight = new THREE.AmbientLight(0xffffff, 0.3);
    this.keyLight = new THREE.DirectionalLight(0xfff7ed, 1.15);
    this.fillLight = new THREE.DirectionalLight(0xdbeafe, 0.45);
    this.fillLight.position.set(-14, -8, -10);
    this.rimLight = new THREE.DirectionalLight(0xe2e8f0, 0.35);
    this.rimLight.position.set(0, 16, -16);
    this.scene.add(
      this.hemiLight,
      this.ambientLight,
      this.keyLight,
      this.keyLight.target,
      this.fillLight,
      this.rimLight,
    );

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

    // Procedural RoomEnvironment reflections with HalfFloat FBO guard & analytical fallback
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      this.wasDocumentHidden = true;
      this.pendingEnvRebuild = true;
      this.applyLightingRig(false);
    } else {
      this.rebuildEnvironment();
    }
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

    this.polyhedraLayer = new PolyhedraLayer();
    this.latticePlaneLayer = new LatticePlaneLayer();
    this.vectorFieldLayer = new VectorFieldLayer();

    this.unitCellGroup = new THREE.Group();
    this.unitCellEdgeMaterial = new THREE.LineBasicMaterial({
      color: DARK_CELL_EDGE,
      transparent: true,
      opacity: 0.85,
    });
    this.highlightGroup = new THREE.Group();
    this.scene.add(
      this.unitCellGroup,
      this.highlightGroup,
      this.polyhedraLayer.group,
      this.latticePlaneLayer.group,
      this.vectorFieldLayer.group,
    );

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
    window.addEventListener('blur', this.handleWindowBlur);
    dom.addEventListener('webglcontextlost', this.handleContextLost, false);
    dom.addEventListener('webglcontextrestored', this.handleContextRestored, false);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
    window.addEventListener('pageshow', this.handlePageShow);

    // Responsive ResizeObserver
    this.resizeObserver = new ResizeObserver(this.handleResize);
    this.resizeObserver.observe(this.container);
  }

  private applyLightingRig(hasEnvironment: boolean): void {
    const modeChanged = this.hasValidEnvironment !== hasEnvironment;
    this.hasValidEnvironment = hasEnvironment;

    if (hasEnvironment) {
      // Studio IBL-assisted intensities (calibrated for RoomEnvironment)
      this.hemiLight.intensity = 0.55;
      this.ambientLight.intensity = 0.3;
      this.keyLight.intensity = 1.15;
      this.fillLight.intensity = 0.45;
      this.rimLight.intensity = 0.35;
    } else {
      // Analytical multi-light fallback matching IBL brightness when PMREM is unavailable
      this.hemiLight.intensity = 1.15;
      this.ambientLight.intensity = 0.55;
      this.keyLight.intensity = 1.45;
      this.fillLight.intensity = 0.85;
      this.rimLight.intensity = 0.7;
    }

    if (modeChanged) {
      this.atomMaterial.needsUpdate = true;
      this.bondMaterial.needsUpdate = true;
    }
  }

  private rebuildEnvironment(): boolean {
    if (this.disposed || this.contextLost) {
      this.applyLightingRig(false);
      return false;
    }

    const gl = this.renderer.getContext();
    if (gl.isContextLost()) {
      this.applyLightingRig(false);
      return false;
    }

    this.scene.environment = null;
    if (this.envRenderTarget) {
      this.envRenderTarget.dispose();
      this.envRenderTarget = null;
    }

    if (!canRenderHalfFloatFbo(gl)) {
      this.applyLightingRig(false);
      return false;
    }

    // Clear pre-existing GL errors before PMREM baking
    for (let i = 0; i < 8; i += 1) {
      if (gl.getError() === gl.NO_ERROR) break;
    }

    let pmrem: THREE.PMREMGenerator | null = null;
    let roomEnv: RoomEnvironment | null = null;
    let envRT: THREE.WebGLRenderTarget | null = null;

    try {
      pmrem = new THREE.PMREMGenerator(this.renderer);
      pmrem.compileCubemapShader();
      roomEnv = new RoomEnvironment();
      envRT = pmrem.fromScene(roomEnv, 0.04);

      const glError = gl.getError();
      if (gl.isContextLost() || glError !== gl.NO_ERROR || !envRT.texture) {
        envRT.dispose();
        this.applyLightingRig(false);
        return false;
      }

      this.envRenderTarget = envRT;
      this.scene.environment = envRT.texture;
      this.pendingEnvRebuild = false;
      this.applyLightingRig(true);
      return true;
    } catch {
      envRT?.dispose();
      this.scene.environment = null;
      this.applyLightingRig(false);
      return false;
    } finally {
      roomEnv?.dispose();
      pmrem?.dispose();
    }
  }

  public setTheme(theme: ThemeMode, immediate = false): void {
    const changed = this.theme !== theme;
    if (!changed && !immediate) return;
    this.theme = theme;
    this.scene.background = new THREE.Color(theme === 'dark' ? DARK_BG : LIGHT_BG);
    this.unitCellEdgeMaterial.color.setHex(theme === 'dark' ? DARK_CELL_EDGE : LIGHT_CELL_EDGE);
    if (immediate && !this.disposed && !this.contextLost) {
      this.syncKeyLightWithCamera();
      this.renderer.render(this.scene, this.activeCamera);
      this.callbacks.onCameraQuaternionChange?.(this.activeCamera.quaternion);
    } else {
      this.requestRender();
    }
  }

  /**
   * Smoothly offsets and scales both cameras to frame the visible region above a bottom
   * mobile sheet without resizing the WebGL drawing buffer (zero buffer reallocation/flash).
   */
  public setViewportBottomInset(insetPx: number): void {
    if (this.disposed) return;
    const nextInset = Number.isFinite(insetPx) ? Math.max(0, insetPx) : 0;
    if (nextInset === 0 && this.viewportBottomInset === 0) return;
    if (nextInset > 0 && Math.abs(nextInset - this.viewportBottomInset) < 0.25) return;
    this.viewportBottomInset = nextInset;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.applyCameraProjection(width, height);
    this.requestRender();
  }

  private getEffectiveVisibleHeight(totalHeight: number): number {
    const safeHeight = Math.max(totalHeight, 1);
    const maxInset = Math.max(0, safeHeight - 120);
    const clampedInset = Math.max(0, Math.min(this.viewportBottomInset, maxInset));
    return Math.max(1, safeHeight - clampedInset);
  }

  private applyCameraProjection(width: number, height: number): void {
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
    this.polyhedraLayer.setStyle(style);
    this.requestRender();
  }

  /**
   * Updates projected Miller-index lattice plane polygons in the dedicated LatticePlaneLayer.
   */
  public setLatticePlanes(data: RenderLatticePlanesData): void {
    this.latticePlanesData = data;
    this.latticePlaneLayer.update(data);
    if (this.latticePlaneRules.length > 0) {
      this.latticePlaneLayer.setStyle(this.latticePlaneRules);
    }
    this.requestRender();
  }

  /**
   * Zero-geometry-rebuild style update for lattice plane color, opacity, and borders.
   */
  public setLatticePlanesStyle(rules: readonly LatticePlaneRule[]): void {
    this.latticePlaneRules = rules;
    this.latticePlaneLayer.setStyle(rules);
    this.requestRender();
  }

  /**
   * Updates instanced 3D atomic vectors (magnetic moments, forces, displacements).
   */
  public setVectorField(data: RenderVectorFieldData, style: VectorLayerStyle): void {
    this.vectorFieldData = data;
    this.vectorLayerStyle = style;
    this.vectorFieldLayer.update(data, style);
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
    this.requestRender();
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
    this.requestRender();
  }

  public setSceneData(sceneData: RenderSceneData, resetCamera = false): void {
    this.sceneData = sceneData;
    this.rebuildAtomInstancedMesh(sceneData);
    this.rebuildBondInstancedMesh(sceneData);
    this.polyhedraLayer.update(sceneData.polyhedra);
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

      // Sync both cameras to target output aspect ratio (full-frame without live mobile sheet offset)
      const targetAspect = targetW / targetH;
      this.perspCamera.clearViewOffset();
      this.perspCamera.aspect = targetAspect;
      this.perspCamera.updateProjectionMatrix();

      this.orthoCamera.clearViewOffset();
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
      // Unconditionally restore live viewport state (including any active mobile sheet view offset)
      this.renderer.setPixelRatio(origPixelRatio);
      this.renderer.setSize(Math.max(1, origSize.x), Math.max(1, origSize.y), false);
      this.renderer.setClearColor(origClearColor, origClearAlpha);
      this.scene.background = origBackground;

      this.perspCamera.aspect = origPerspAspect;
      this.orthoCamera.left = origOrthoLeft;
      this.orthoCamera.right = origOrthoRight;
      this.orthoCamera.top = origOrthoTop;
      this.orthoCamera.bottom = origOrthoBottom;
      this.applyCameraProjection(Math.max(1, origSize.x), Math.max(1, origSize.y));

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

    this.applyCameraProjection(width, height);
    this.renderer.setSize(width, height, false);
    this.requestRender();
  };

  private readonly handleWindowBlur = (): void => {
    this.activePointerIds.clear();
    this.gestureHadMultiTouch = false;
    this.pointerDownPos = null;
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;

    this.activePointerIds.add(event.pointerId);
    if (this.activePointerIds.size >= 2) {
      this.gestureHadMultiTouch = true;
      this.pointerDownPos = null;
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
  };

  private readonly handlePointerCancel = (event: PointerEvent): void => {
    this.activePointerIds.delete(event.pointerId);
    if (this.activePointerIds.size === 0) {
      this.gestureHadMultiTouch = false;
    }
    this.pointerDownPos = null;
  };

  private findTouchAssistCandidate(
    localX: number,
    localY: number,
    rectWidth: number,
    rectHeight: number,
  ): HitCandidate | null {
    if (!this.sceneData || rectWidth <= 0 || rectHeight <= 0) return null;

    const atoms = this.sceneData.atoms;
    if (atoms.length === 0) return null;

    const isOrtho = this.activeCamera === this.orthoCamera;
    const effectiveHeight = this.getEffectiveVisibleHeight(rectHeight);
    const orthoPxPerUnit = isOrtho
      ? (effectiveHeight * this.orthoCamera.zoom) /
        Math.max(this.orthoCamera.top - this.orthoCamera.bottom, 1e-6)
      : 0;
    const perspTanHalfFov = !isOrtho
      ? Math.tan(THREE.MathUtils.degToRad(this.perspCamera.fov * 0.5))
      : 0;

    let bestAtom: RenderAtomInstance | null = null;
    let bestEdgeDist = Infinity;
    let bestCameraDist = Infinity;

    for (let i = 0; i < atoms.length; i++) {
      const atom = atoms[i]!;
      this.scratchVecA.set(atom.cart[0], atom.cart[1], atom.cart[2]);

      let screenRadiusPx: number;
      if (isOrtho) {
        screenRadiusPx = atom.radius * orthoPxPerUnit;
      } else {
        this.scratchVecB.copy(this.scratchVecA).applyMatrix4(this.perspCamera.matrixWorldInverse);
        const viewDepth = -this.scratchVecB.z;
        if (viewDepth <= this.perspCamera.near) continue;
        const visibleWorldHeight = (2 * viewDepth * perspTanHalfFov) / this.perspCamera.zoom;
        if (visibleWorldHeight <= 1e-6) continue;
        screenRadiusPx = (atom.radius * effectiveHeight) / visibleWorldHeight;
      }

      const cameraDist = this.scratchVecA.distanceTo(this.activeCamera.position);
      this.scratchVecA.project(this.activeCamera);
      if (this.scratchVecA.z < -1 || this.scratchVecA.z > 1) continue;

      const sx = (this.scratchVecA.x * 0.5 + 0.5) * rectWidth;
      const sy = (-this.scratchVecA.y * 0.5 + 0.5) * rectHeight;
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

    return {
      instanceKey: bestAtom.instanceKey,
      atomIndex: bestAtom.atomIndex,
      atomId: bestAtom.atomId,
      element: bestAtom.element,
      rawLabel: bestAtom.rawLabel,
      frac: bestAtom.frac,
      imageShift: bestAtom.imageShift,
      cameraDistance: bestCameraDist,
    };
  }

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

    // Touch-only proximity assist when exact 3D raycast misses small/distant atoms
    if (candidates.length === 0 && event.pointerType === 'touch') {
      const assist = this.findTouchAssistCandidate(localX, localY, rect.width, rect.height);
      if (assist) {
        candidates.push(assist);
      }
    }

    this.callbacks.onPick(candidates, point);
  };

  private readonly handleVisibilityChange = (): void => {
    if (this.disposed) return;
    if (document.visibilityState === 'hidden') {
      this.wasDocumentHidden = true;
      return;
    }
    if (
      document.visibilityState === 'visible' &&
      (this.wasDocumentHidden || this.pendingEnvRebuild || !this.envRenderTarget)
    ) {
      this.wasDocumentHidden = false;
      if (!this.contextLost) {
        this.rebuildEnvironment();
        this.requestRender();
      }
    }
  };

  private readonly handlePageShow = (event: PageTransitionEvent): void => {
    if (this.disposed || this.contextLost) return;
    if (event.persisted || !this.envRenderTarget) {
      this.rebuildEnvironment();
      this.requestRender();
    }
  };

  private readonly handleContextLost = (event: Event): void => {
    event.preventDefault();
    this.contextLost = true;
    this.callbacks.onContextLostChange?.(true);
  };

  private readonly handleContextRestored = (): void => {
    this.contextLost = false;
    this.callbacks.onContextLostChange?.(false);
    this.rebuildEnvironment();
    if (this.sceneData) {
      this.rebuildAtomInstancedMesh(this.sceneData);
      this.rebuildBondInstancedMesh(this.sceneData);
      this.polyhedraLayer.update(this.sceneData.polyhedra);
      this.rebuildUnitCell(this.sceneData);
      this.rebuildSelectiveDynamicsMarkers(this.sceneData);
      this.rebuildHighlights();
      this.rebuildMeasurementLines();
    }
    this.latticePlaneLayer.update(this.latticePlanesData);
    if (this.latticePlaneRules.length > 0) {
      this.latticePlaneLayer.setStyle(this.latticePlaneRules);
    }
    this.vectorFieldLayer.update(this.vectorFieldData, this.vectorLayerStyle);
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
    window.removeEventListener('blur', this.handleWindowBlur);
    dom.removeEventListener('webglcontextlost', this.handleContextLost);
    dom.removeEventListener('webglcontextrestored', this.handleContextRestored);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    window.removeEventListener('pageshow', this.handlePageShow);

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

    this.polyhedraLayer.dispose();
    this.latticePlaneLayer.dispose();
    this.vectorFieldLayer.dispose();
    this.disposeGroupChildren(this.unitCellGroup);
    this.atomGeometry.dispose();
    this.atomMaterial.dispose();
    this.bondGeometry.dispose();
    this.bondMaterial.dispose();
    this.highlightGeometry.dispose();
    this.selectedHighlightMaterial.dispose();
    this.measureHighlightMaterial.dispose();
    this.selectiveDynamicsMaterial.dispose();
    this.unitCellEdgeMaterial.dispose();
    this.scene.environment = null;
    this.envRenderTarget?.dispose();
    this.envRenderTarget = null;

    this.renderer.dispose();
    if (dom.parentNode === this.container) {
      this.container.removeChild(dom);
    }
  }
}
