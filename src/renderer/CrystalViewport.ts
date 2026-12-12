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
  type ShadingStyle,
  type ThemeMode,
} from '../viewer';

import type { AxisGizmo } from './AxisGizmo';
import { LatticePlaneLayer } from './LatticePlaneLayer';
import { PolyhedraLayer, type PolyhedraStyleUpdate } from './PolyhedraLayer';
import {
  computeBondOutlineScale,
  computeDepthCueingFogRange,
  computeWorldOutlineDelta,
  DARK_VIEWPORT_BG,
  expandBondHalvesToCylinders,
  getOutlineThemeColors,
  getShadingOpticalProfile,
  getUnitCellEdgeStyle,
  OUTLINE_MAX_RATIO,
  OUTLINE_MIN_DELTA,
  OUTLINE_TARGET_PX,
  partitionHighlightAtoms,
  VESTA_KEY_LIGHT_LOCAL_DIR,
  type BondCylinderSegment,
} from './renderingMath';
import { VectorFieldLayer, type VectorLayerStyle } from './VectorFieldLayer';
import {
  bakePmremEnvironment,
  createAtomMaterialSet,
  createBondMaterialSet,
  createToonGradientTexture,
  detectSoftwareGl,
  resolveClampedPixelRatio,
  SHADING_STYLES,
  UP_Y,
  X_AXIS,
  type SurfaceMaterial,
} from './ViewportMaterials';
import {
  collectAtomRaycastCandidates,
  findTouchAssistCandidate,
  MOUSE_TAP_THRESHOLD_PX,
  reconcilePrimaryPointerDown,
  TOUCH_TAP_THRESHOLD_PX,
  type PickScreenPoint,
} from './ViewportPicking';
import {
  exportViewportSnapshot,
  type SnapshotBackground,
  type SnapshotOptions,
} from './ViewportSnapshotExporter';

export type {
  PickScreenPoint,
  PolyhedraStyleUpdate,
  SnapshotBackground,
  SnapshotOptions,
  VectorLayerStyle,
};
export { reconcilePrimaryPointerDown, resolveClampedPixelRatio };

export interface ViewportCanvasHandle {
  alignToAxis: (preset: AxisPreset) => void;
  resetView: () => void;
  getCameraState: () => CameraSnapshotState | null;
  setCameraState: (state: CameraSnapshotState) => void;
  syncThemeImmediate: (theme: ThemeMode) => void;
  setViewportBottomInset: (insetPx: number) => void;
  captureSnapshot: (options: SnapshotOptions) => Promise<Blob>;
  getViewportSize: () => { readonly width: number; readonly height: number };
  getMaxSnapshotSize: () => number;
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

const DARK_BG = DARK_VIEWPORT_BG;
const PERSPECTIVE_FOV = 40;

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
  private toonGradientTexture: THREE.DataTexture | null = null;
  private readonly atomMaterials: Record<ShadingStyle, SurfaceMaterial>;
  private readonly bondGeometry: THREE.CylinderGeometry;
  private readonly bondMaterials: Record<ShadingStyle, SurfaceMaterial>;
  private readonly silhouetteMaterial: THREE.MeshBasicMaterial;
  private readonly highlightGeometry: THREE.SphereGeometry;
  private readonly selectedHighlightMaterial: THREE.MeshBasicMaterial;
  private readonly measureHighlightMaterial: THREE.MeshBasicMaterial;
  private readonly selectiveDynamicsMaterial: THREE.LineBasicMaterial;
  private readonly depthFog: THREE.Fog;

  // Modular rendering layers
  private readonly polyhedraLayer: PolyhedraLayer;
  private readonly latticePlaneLayer: LatticePlaneLayer;
  private readonly vectorFieldLayer: VectorFieldLayer;

  // Per-scene replaceable meshes
  private atomMesh: THREE.InstancedMesh | null = null;
  private bondMesh: THREE.InstancedMesh | null = null;
  private atomOutlineMesh: THREE.InstancedMesh | null = null;
  private bondOutlineMesh: THREE.InstancedMesh | null = null;
  private selectedHighlightMesh: THREE.InstancedMesh | null = null;
  private measureHighlightMesh: THREE.InstancedMesh | null = null;
  private selectiveDynamicsLines: THREE.LineSegments | null = null;
  private unitCellGroup: THREE.Group;
  private unitCellEdgeMaterial: THREE.LineBasicMaterial;
  private highlightGroup: THREE.Group;
  private measurementLine: THREE.Line | null = null;

  // Cached scene & overlay data
  private sceneData: RenderSceneData | null = null;
  private bondSegments: readonly BondCylinderSegment[] = [];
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
  private shadingStyle: ShadingStyle = 'standard';
  private keyLightLocalDir: readonly [number, number, number] = VESTA_KEY_LIGHT_LOCAL_DIR;
  private silhouetteOutline = false;
  private depthCueing = false;
  private theme: ThemeMode = 'dark';
  private measurementAtoms: readonly RenderAtomInstance[] = [];
  private selectedOutlineAtoms: readonly RenderAtomInstance[] = [];
  private measuredOutlineAtoms: readonly RenderAtomInstance[] = [];
  private lastOverlaySignature = '';
  private lastDynamicVisualSignature = '';

  // Scratch math objects (zero GC in render/update loops)
  private readonly scratchMat4 = new THREE.Matrix4();
  private readonly scratchVecA = new THREE.Vector3();
  private readonly scratchVecB = new THREE.Vector3();
  private readonly scratchVecC = new THREE.Vector3();
  private readonly scratchVecD = new THREE.Vector3();
  private readonly scratchQuat = new THREE.Quaternion();
  private readonly scratchScale = new THREE.Vector3();
  private readonly scratchColor = new THREE.Color();
  private readonly scratchOutlineParams = {
    mode: 'orthographic' as 'perspective' | 'orthographic',
    viewportHeightPx: 1,
    resolutionScale: 1,
    zoom: 1,
    orthoFrustumHeight: 16,
    perspFovDeg: PERSPECTIVE_FOV,
    perspViewDepth: 10,
  };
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
  private activeFenceSync: WebGLSync | null = null;
  private activeFenceGl: WebGL2RenderingContext | null = null;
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
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.toneMappingExposure = 1.0;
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
    this.toonGradientTexture = createToonGradientTexture();
    this.atomGeometry = new THREE.SphereGeometry(1, 32, 24);
    this.atomMaterials = createAtomMaterialSet(this.toonGradientTexture);
    this.bondGeometry = new THREE.CylinderGeometry(1, 1, 1, 16, 1, false);
    this.bondMaterials = createBondMaterialSet(this.toonGradientTexture);

    const initialColors = getOutlineThemeColors(this.theme);
    const initialEdgeStyle = getUnitCellEdgeStyle(this.theme);
    this.depthFog = new THREE.Fog(initialColors.fog, 12, 60);

    // Procedural RoomEnvironment reflections with HalfFloat FBO guard & analytical fallback
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      this.wasDocumentHidden = true;
      this.pendingEnvRebuild = true;
      this.applyLightingRig(false);
    } else {
      this.rebuildEnvironment();
    }

    this.silhouetteMaterial = new THREE.MeshBasicMaterial({
      color: initialColors.silhouette,
      side: THREE.BackSide,
      depthTest: true,
      depthWrite: true,
      fog: true,
    });
    this.highlightGeometry = new THREE.SphereGeometry(1, 32, 24);
    this.selectedHighlightMaterial = new THREE.MeshBasicMaterial({
      color: initialColors.selection,
      side: THREE.BackSide,
      depthTest: true,
      depthWrite: false,
      fog: false,
    });
    this.measureHighlightMaterial = new THREE.MeshBasicMaterial({
      color: initialColors.measurement,
      side: THREE.BackSide,
      depthTest: true,
      depthWrite: false,
      fog: false,
    });
    this.selectiveDynamicsMaterial = new THREE.LineBasicMaterial({
      color: 0xf97316,
      transparent: true,
      opacity: 0.85,
      depthTest: true,
    });

    this.polyhedraLayer = new PolyhedraLayer(this.toonGradientTexture);
    this.latticePlaneLayer = new LatticePlaneLayer();
    this.vectorFieldLayer = new VectorFieldLayer();

    this.unitCellGroup = new THREE.Group();
    this.unitCellEdgeMaterial = new THREE.LineBasicMaterial({
      color: initialEdgeStyle.color,
      transparent: true,
      opacity: initialEdgeStyle.opacity,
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

    const profile = getShadingOpticalProfile(this.shadingStyle, hasEnvironment);
    const nextToneMapping =
      profile.toneMapping === 'none' ? THREE.NoToneMapping : THREE.NeutralToneMapping;
    const toneMappingChanged = this.renderer.toneMapping !== nextToneMapping;
    this.renderer.toneMapping = nextToneMapping;
    this.renderer.toneMappingExposure = profile.exposure;

    const nextSceneEnv =
      profile.usesEnvironmentIbl && hasEnvironment && this.envRenderTarget
        ? this.envRenderTarget.texture
        : null;
    const envChanged = this.scene.environment !== nextSceneEnv;
    this.scene.environment = nextSceneEnv;

    this.keyLightLocalDir = profile.keyLightLocalDir;
    this.keyLight.color.setHex(profile.keyColor);
    this.keyLight.intensity = profile.keyIntensity;
    this.ambientLight.intensity = profile.ambientIntensity;
    this.hemiLight.color.setHex(profile.hemiSkyColor);
    this.hemiLight.groundColor.setHex(profile.hemiGroundColor);
    this.hemiLight.intensity = profile.hemiIntensity;
    this.fillLight.color.setHex(profile.fillColor);
    this.fillLight.intensity = profile.fillIntensity;
    this.rimLight.color.setHex(profile.rimColor);
    this.rimLight.intensity = profile.rimIntensity;

    if (modeChanged || envChanged || toneMappingChanged) {
      for (const style of SHADING_STYLES) {
        this.atomMaterials[style].needsUpdate = true;
        this.bondMaterials[style].needsUpdate = true;
      }
      this.polyhedraLayer?.markMaterialsDirty();
    }
  }

  private rebuildToonGradientTexture(): void {
    const prev = this.toonGradientTexture;
    const next = createToonGradientTexture();
    this.toonGradientTexture = next;

    const atomToon = this.atomMaterials.toon as THREE.MeshToonMaterial;
    const bondToon = this.bondMaterials.toon as THREE.MeshToonMaterial;
    atomToon.gradientMap = next;
    bondToon.gradientMap = next;
    atomToon.needsUpdate = true;
    bondToon.needsUpdate = true;
    this.polyhedraLayer.setToonGradientMap(next);

    if (prev) {
      prev.dispose();
    }
  }

  private rebuildEnvironment(): boolean {
    if (this.disposed || this.contextLost) {
      this.applyLightingRig(false);
      return false;
    }

    this.scene.environment = null;
    if (this.envRenderTarget) {
      this.envRenderTarget.dispose();
      this.envRenderTarget = null;
    }

    const envRT = bakePmremEnvironment(this.renderer);
    if (!envRT) {
      this.applyLightingRig(false);
      return false;
    }

    this.envRenderTarget = envRT;
    this.scene.environment = envRT.texture;
    this.pendingEnvRebuild = false;
    this.applyLightingRig(true);
    return true;
  }

  public setTheme(theme: ThemeMode, immediate = false): void {
    const changed = this.theme !== theme;
    if (!changed && !immediate) return;
    this.theme = theme;
    const colors = getOutlineThemeColors(theme);
    const edgeStyle = getUnitCellEdgeStyle(theme);
    this.scene.background = new THREE.Color(colors.fog);
    this.unitCellEdgeMaterial.color.setHex(edgeStyle.color);
    this.unitCellEdgeMaterial.opacity = edgeStyle.opacity;
    this.silhouetteMaterial.color.setHex(colors.silhouette);
    this.selectedHighlightMaterial.color.setHex(colors.selection);
    this.measureHighlightMaterial.color.setHex(colors.measurement);
    this.depthFog.color.setHex(colors.fog);
    if (immediate && !this.disposed && !this.contextLost) {
      this.syncKeyLightWithCamera();
      this.syncDynamicVisuals(true);
      this.renderer.render(this.scene, this.activeCamera);
      this.callbacks.onCameraQuaternionChange?.(this.activeCamera.quaternion);
    } else {
      this.requestRender();
    }
  }

  public setShadingStyle(style: ShadingStyle): void {
    if (this.shadingStyle === style) return;
    this.shadingStyle = style;
    if (this.atomMesh) {
      this.atomMesh.material = this.atomMaterials[style];
    }
    if (this.bondMesh) {
      this.bondMesh.material = this.bondMaterials[style];
    }
    this.polyhedraLayer.setShadingStyle(style, this.toonGradientTexture);
    this.applyLightingRig(this.hasValidEnvironment);
    this.requestRender();
  }

  public setSilhouetteOutline(enabled: boolean): void {
    if (this.silhouetteOutline === enabled) return;
    this.silhouetteOutline = enabled;
    if (enabled && this.sceneData) {
      if (!this.atomOutlineMesh && this.sceneData.atoms.length > 0) {
        this.rebuildAtomOutlineMesh(this.sceneData);
      }
      if (!this.bondOutlineMesh && this.bondSegments.length > 0) {
        this.rebuildBondOutlineMesh();
      }
    }
    if (this.atomOutlineMesh) {
      this.atomOutlineMesh.visible = enabled;
    }
    if (this.bondOutlineMesh) {
      this.bondOutlineMesh.visible = enabled;
    }
    this.lastDynamicVisualSignature = '';
    this.requestRender();
  }

  public setDepthCueing(enabled: boolean): void {
    if (this.depthCueing === enabled) return;
    this.depthCueing = enabled;
    this.scene.fog = enabled ? this.depthFog : null;
    this.lastDynamicVisualSignature = '';
    this.requestRender();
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
    this.rebuildAtomOutlineMesh(sceneData);
    this.rebuildBondOutlineMesh();
    this.polyhedraLayer.update(sceneData.polyhedra);
    this.rebuildUnitCell(sceneData);
    this.rebuildSelectiveDynamicsMarkers(sceneData);
    this.rebuildHighlights();
    this.lastDynamicVisualSignature = '';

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

    const mesh = new THREE.InstancedMesh(
      this.atomGeometry,
      this.atomMaterials[this.shadingStyle],
      count,
    );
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

  private rebuildAtomOutlineMesh(sceneData: RenderSceneData): void {
    if (this.atomOutlineMesh) {
      this.scene.remove(this.atomOutlineMesh);
      this.atomOutlineMesh.dispose();
      this.atomOutlineMesh = null;
    }

    const count = sceneData.atoms.length;
    if (!this.silhouetteOutline || count === 0) return;

    const mesh = new THREE.InstancedMesh(this.atomGeometry, this.silhouetteMaterial, count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.visible = this.silhouetteOutline;
    this.atomOutlineMesh = mesh;
    this.scene.add(mesh);
  }

  private rebuildBondInstancedMesh(sceneData: RenderSceneData): void {
    if (this.bondMesh) {
      this.scene.remove(this.bondMesh);
      this.bondMesh.dispose();
      this.bondMesh = null;
    }

    const segments = expandBondHalvesToCylinders(sceneData.bondHalves);
    this.bondSegments = segments;

    const count = segments.length;
    if (count === 0) return;

    const mesh = new THREE.InstancedMesh(
      this.bondGeometry,
      this.bondMaterials[this.shadingStyle],
      count,
    );
    mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);

    for (let i = 0; i < count; i++) {
      const seg = segments[i]!;
      this.scratchVecA.set(seg.center[0], seg.center[1], seg.center[2]);
      this.scratchVecC.set(seg.direction[0], seg.direction[1], seg.direction[2]);

      // Handle anti-parallel to +Y cleanly
      if (this.scratchVecC.y < -0.999999) {
        this.scratchQuat.setFromAxisAngle(X_AXIS, Math.PI);
      } else {
        this.scratchQuat.setFromUnitVectors(UP_Y, this.scratchVecC);
      }
      this.scratchScale.set(seg.radius, seg.length, seg.radius);
      this.scratchMat4.compose(this.scratchVecA, this.scratchQuat, this.scratchScale);
      mesh.setMatrixAt(i, this.scratchMat4);

      this.scratchColor.set(seg.colorHex);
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

  private rebuildBondOutlineMesh(): void {
    if (this.bondOutlineMesh) {
      this.scene.remove(this.bondOutlineMesh);
      this.bondOutlineMesh.dispose();
      this.bondOutlineMesh = null;
    }

    const count = this.bondSegments.length;
    if (!this.silhouetteOutline || count === 0) return;

    const mesh = new THREE.InstancedMesh(this.bondGeometry, this.silhouetteMaterial, count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.visible = this.silhouetteOutline;
    this.bondOutlineMesh = mesh;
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
    if (this.measureHighlightMesh) {
      this.highlightGroup.remove(this.measureHighlightMesh);
      this.measureHighlightMesh.dispose();
      this.measureHighlightMesh = null;
    }

    this.selectedOutlineAtoms = [];
    this.measuredOutlineAtoms = [];

    if (!this.sceneData) return;

    const { selectedOnly, measured } = partitionHighlightAtoms(
      this.sceneData.atoms,
      this.measurementAtoms,
    );
    this.selectedOutlineAtoms = selectedOnly;
    this.measuredOutlineAtoms = measured;

    // Plan A pure BackSide InstancedMesh for selected atoms (excludes measured endpoints)
    if (selectedOnly.length > 0) {
      const mesh = new THREE.InstancedMesh(
        this.highlightGeometry,
        this.selectedHighlightMaterial,
        selectedOnly.length,
      );
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      this.selectedHighlightMesh = mesh;
      this.scene.add(mesh);
    }

    // Plan A pure BackSide InstancedMesh for measurement endpoints (strictly prioritized)
    if (measured.length > 0) {
      const mesh = new THREE.InstancedMesh(
        this.highlightGeometry,
        this.measureHighlightMaterial,
        measured.length,
      );
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.renderOrder = 5;
      this.measureHighlightMesh = mesh;
      this.highlightGroup.add(mesh);
    }

    this.lastDynamicVisualSignature = '';
  }

  private updateDepthFogRange(): void {
    if (!this.sceneData) return;
    this.activeCamera.updateMatrixWorld();
    const [cx, cy, cz] = this.sceneData.center;
    this.scratchVecD.set(cx, cy, cz).applyMatrix4(this.activeCamera.matrixWorldInverse);
    const viewDepth = -this.scratchVecD.z;
    const camNear =
      this.activeCamera === this.perspCamera ? this.perspCamera.near : 0.05;
    const range = computeDepthCueingFogRange(viewDepth, this.sceneData.boundingRadius, camNear);
    this.depthFog.near = range.near;
    this.depthFog.far = range.far;
  }

  private updateOutlineMatricesForCamera(
    viewportHeightPx: number,
    resolutionScale: number,
  ): void {
    const hasSilhouette =
      this.silhouetteOutline &&
      this.sceneData !== null &&
      (this.atomOutlineMesh !== null || this.bondOutlineMesh !== null);
    const hasSelection =
      this.selectedHighlightMesh !== null && this.selectedOutlineAtoms.length > 0;
    const hasMeasured =
      this.measureHighlightMesh !== null && this.measuredOutlineAtoms.length > 0;

    if (!hasSilhouette && !hasSelection && !hasMeasured) return;

    this.activeCamera.updateMatrixWorld();
    const isOrtho = this.activeCamera === this.orthoCamera;
    const params = this.scratchOutlineParams;
    params.mode = isOrtho ? 'orthographic' : 'perspective';
    params.viewportHeightPx = Math.max(1, viewportHeightPx);
    params.resolutionScale = resolutionScale;
    params.zoom = this.activeCamera.zoom;
    params.orthoFrustumHeight = Math.max(this.orthoCamera.top - this.orthoCamera.bottom, 1e-4);
    params.perspFovDeg = this.perspCamera.fov;

    const invWorld = this.activeCamera.matrixWorldInverse;
    const computeViewDepth = (x: number, y: number, z: number): number => {
      this.scratchVecD.set(x, y, z).applyMatrix4(invWorld);
      return Math.max(-this.scratchVecD.z, 0.05);
    };

    if (this.silhouetteOutline && this.sceneData) {
      if (this.atomOutlineMesh && this.sceneData.atoms.length > 0) {
        this.scratchQuat.identity();
        const atoms = this.sceneData.atoms;
        for (let i = 0; i < atoms.length; i += 1) {
          const atom = atoms[i]!;
          const [ax, ay, az] = atom.cart;
          if (!isOrtho) {
            params.perspViewDepth = computeViewDepth(ax, ay, az);
          }
          const delta = computeWorldOutlineDelta(
            OUTLINE_TARGET_PX.silhouetteAtom,
            atom.radius,
            OUTLINE_MAX_RATIO.silhouetteAtom,
            OUTLINE_MIN_DELTA.silhouetteAtom,
            params,
          );
          this.scratchVecA.set(ax, ay, az);
          this.scratchScale.setScalar(atom.radius + delta);
          this.scratchMat4.compose(this.scratchVecA, this.scratchQuat, this.scratchScale);
          this.atomOutlineMesh.setMatrixAt(i, this.scratchMat4);
        }
        this.atomOutlineMesh.instanceMatrix.needsUpdate = true;
      }

      if (this.bondOutlineMesh && this.bondSegments.length > 0) {
        const segments = this.bondSegments;
        for (let i = 0; i < segments.length; i += 1) {
          const seg = segments[i]!;
          this.scratchVecA.set(seg.center[0], seg.center[1], seg.center[2]);
          this.scratchVecC.set(seg.direction[0], seg.direction[1], seg.direction[2]);

          if (this.scratchVecC.y < -0.999999) {
            this.scratchQuat.setFromAxisAngle(X_AXIS, Math.PI);
          } else {
            this.scratchQuat.setFromUnitVectors(UP_Y, this.scratchVecC);
          }

          if (!isOrtho) {
            params.perspViewDepth = computeViewDepth(
              this.scratchVecA.x,
              this.scratchVecA.y,
              this.scratchVecA.z,
            );
          }

          const delta = computeWorldOutlineDelta(
            OUTLINE_TARGET_PX.silhouetteBond,
            seg.radius,
            OUTLINE_MAX_RATIO.silhouetteBond,
            OUTLINE_MIN_DELTA.silhouetteBond,
            params,
          );
          const outlineScale = computeBondOutlineScale(seg, delta);
          this.scratchScale.set(outlineScale.radius, outlineScale.length, outlineScale.radius);
          this.scratchMat4.compose(this.scratchVecA, this.scratchQuat, this.scratchScale);
          this.bondOutlineMesh.setMatrixAt(i, this.scratchMat4);
        }
        this.bondOutlineMesh.instanceMatrix.needsUpdate = true;
      }
    }

    if (this.selectedHighlightMesh && this.selectedOutlineAtoms.length > 0) {
      this.scratchQuat.identity();
      for (let i = 0; i < this.selectedOutlineAtoms.length; i += 1) {
        const atom = this.selectedOutlineAtoms[i]!;
        const [ax, ay, az] = atom.cart;
        if (!isOrtho) {
          params.perspViewDepth = computeViewDepth(ax, ay, az);
        }
        const delta = computeWorldOutlineDelta(
          OUTLINE_TARGET_PX.selection,
          atom.radius,
          OUTLINE_MAX_RATIO.selection,
          OUTLINE_MIN_DELTA.selection,
          params,
        );
        this.scratchVecA.set(ax, ay, az);
        this.scratchScale.setScalar(atom.radius + delta);
        this.scratchMat4.compose(this.scratchVecA, this.scratchQuat, this.scratchScale);
        this.selectedHighlightMesh.setMatrixAt(i, this.scratchMat4);
      }
      this.selectedHighlightMesh.instanceMatrix.needsUpdate = true;
    }

    if (this.measureHighlightMesh && this.measuredOutlineAtoms.length > 0) {
      this.scratchQuat.identity();
      for (let i = 0; i < this.measuredOutlineAtoms.length; i += 1) {
        const atom = this.measuredOutlineAtoms[i]!;
        const [ax, ay, az] = atom.cart;
        if (!isOrtho) {
          params.perspViewDepth = computeViewDepth(ax, ay, az);
        }
        const delta = computeWorldOutlineDelta(
          OUTLINE_TARGET_PX.measurement,
          atom.radius,
          OUTLINE_MAX_RATIO.measurement,
          OUTLINE_MIN_DELTA.measurement,
          params,
        );
        this.scratchVecA.set(ax, ay, az);
        this.scratchScale.setScalar(atom.radius + delta);
        this.scratchMat4.compose(this.scratchVecA, this.scratchQuat, this.scratchScale);
        this.measureHighlightMesh.setMatrixAt(i, this.scratchMat4);
      }
      this.measureHighlightMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private syncDynamicVisuals(force = false): void {
    const effectiveHeight = this.getEffectiveVisibleHeight(Math.max(1, this.container.clientHeight));
    const cam = this.activeCamera;
    const isOrtho = cam === this.orthoCamera;
    const frustumH = isOrtho ? this.orthoCamera.top - this.orthoCamera.bottom : this.perspCamera.fov;
    const sig = `${isOrtho ? 'O' : 'P'}|${cam.position.x.toFixed(3)},${cam.position.y.toFixed(3)},${cam.position.z.toFixed(3)}|${cam.quaternion.x.toFixed(4)},${cam.quaternion.y.toFixed(4)},${cam.quaternion.z.toFixed(4)},${cam.quaternion.w.toFixed(4)}|${cam.zoom.toFixed(4)}|${frustumH.toFixed(3)}|${effectiveHeight.toFixed(1)}|${this.silhouetteOutline ? 1 : 0}|${this.depthCueing ? 1 : 0}|${this.selectedOutlineAtoms.length}|${this.measuredOutlineAtoms.length}|${this.bondSegments.length}`;

    if (!force && sig === this.lastDynamicVisualSignature) {
      return;
    }
    this.lastDynamicVisualSignature = sig;

    if (this.depthCueing) {
      this.updateDepthFogRange();
      this.scene.fog = this.depthFog;
    } else if (this.scene.fog !== null) {
      this.scene.fog = null;
    }

    this.updateOutlineMatricesForCamera(effectiveHeight, 1);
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

  /**
   * Captures a high-resolution PNG snapshot without permanently enabling preserveDrawingBuffer.
   * Synchronizes both camera aspect ratios to targetW / targetH, composites AxisGizmo and
   * measurement labels proportionally, and unconditionally restores live renderer state.
   */
  public async captureSnapshot(
    options: SnapshotOptions,
    gizmo?: AxisGizmo | null,
  ): Promise<Blob> {
    return exportViewportSnapshot(
      {
        renderer: this.renderer,
        scene: this.scene,
        perspCamera: this.perspCamera,
        orthoCamera: this.orthoCamera,
        activeCamera: this.activeCamera,
        orthoHalfHeight: this.orthoHalfHeight,
        theme: this.theme,
        depthCueing: this.depthCueing,
        depthFog: this.depthFog,
        silhouetteMaterial: this.silhouetteMaterial,
        selectedHighlightMaterial: this.selectedHighlightMaterial,
        measureHighlightMaterial: this.measureHighlightMaterial,
        unitCellEdgeMaterial: this.unitCellEdgeMaterial,
        selectedHighlightMesh: this.selectedHighlightMesh,
        highlightGroup: this.highlightGroup,
        measurementLine: this.measurementLine,
        measurementAtoms: this.measurementAtoms,
        scratchVecA: this.scratchVecA,
        isContextUnavailable: () => this.isContextUnavailable(),
        getMaxRenderSize: () => this.getMaxRenderSize(),
        getEffectiveVisibleHeight: (totalHeight) => this.getEffectiveVisibleHeight(totalHeight),
        updateDepthFogRange: () => this.updateDepthFogRange(),
        syncKeyLightWithCamera: () => this.syncKeyLightWithCamera(),
        updateOutlineMatricesForCamera: (viewportHeightPx, resolutionScale) =>
          this.updateOutlineMatricesForCamera(viewportHeightPx, resolutionScale ?? 1),
        applyCameraProjection: (width, height) => this.applyCameraProjection(width, height),
        syncDynamicVisualsAfterRestore: () => {
          this.lastDynamicVisualSignature = '';
          this.syncDynamicVisuals(true);
        },
        requestRender: () => this.requestRender(),
      },
      options,
      gizmo,
    );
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

    this.renderer.setPixelRatio(
      resolveClampedPixelRatio(
        typeof window !== 'undefined' ? window.devicePixelRatio : 1,
        this.isSoftwareGl,
      ),
    );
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

    if (reconcilePrimaryPointerDown(this.activePointerIds, event.pointerId, event.isPrimary)) {
      this.gestureHadMultiTouch = false;
    }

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

    const candidates = collectAtomRaycastCandidates(
      this.raycaster,
      this.atomMesh,
      this.sceneData.atoms,
      localX,
      localY,
      rect.width,
      rect.height,
      this.activeCamera,
      this.pointerNdc,
    );

    // Touch-only proximity assist when exact 3D raycast misses small/distant atoms
    if (candidates.length === 0 && event.pointerType === 'touch') {
      const assist = findTouchAssistCandidate({
        atoms: this.sceneData.atoms,
        localX,
        localY,
        rectWidth: rect.width,
        rectHeight: rect.height,
        effectiveVisibleHeight: this.getEffectiveVisibleHeight(rect.height),
        activeCamera: this.activeCamera,
        perspCamera: this.perspCamera,
        orthoCamera: this.orthoCamera,
        scratchVecA: this.scratchVecA,
        scratchVecB: this.scratchVecB,
      });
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
      this.activePointerIds.clear();
      this.gestureHadMultiTouch = false;
      this.pointerDownPos = null;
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

  private isContextUnavailable(): boolean {
    if (this.disposed || this.contextLost) return true;
    try {
      return this.renderer.getContext().isContextLost();
    } catch {
      return true;
    }
  }

  private releaseActiveFenceSync(): void {
    const sync = this.activeFenceSync;
    const gl = this.activeFenceGl;
    this.activeFenceSync = null;
    this.activeFenceGl = null;
    if (sync && gl) {
      try {
        gl.deleteSync(sync);
      } catch {
        // Ignore GL errors if context was already torn down
      }
    }
  }

  private onContextLost(event: Event): void {
    event.preventDefault();
    this.contextLost = true;
    window.cancelAnimationFrame(this.frameHandle);
    window.clearTimeout(this.timeoutHandle);
    this.frameHandle = 0;
    this.timeoutHandle = 0;
    this.releaseActiveFenceSync();
    this.renderBusy = false;
    this.renderDirty = false;
    this.callbacks.onContextLostChange?.(true);
  }

  private readonly handleContextLost = (event: Event): void => {
    this.onContextLost(event);
  };

  private readonly handleContextRestored = (): void => {
    this.contextLost = false;
    this.callbacks.onContextLostChange?.(false);
    this.rebuildEnvironment();
    this.rebuildToonGradientTexture();
    if (this.sceneData) {
      this.rebuildAtomInstancedMesh(this.sceneData);
      this.rebuildBondInstancedMesh(this.sceneData);
      this.rebuildAtomOutlineMesh(this.sceneData);
      this.rebuildBondOutlineMesh();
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
    this.lastDynamicVisualSignature = '';
    this.requestRender();
  };

  private syncKeyLightWithCamera(): void {
    // Style-aware headlamp: near-coaxial (~6.9 deg) for VESTA standard, ~22.4 deg oblique for other styles
    this.scratchVecA
      .set(
        this.keyLightLocalDir[0],
        this.keyLightLocalDir[1],
        this.keyLightLocalDir[2],
      )
      .normalize()
      .applyQuaternion(this.activeCamera.quaternion);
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
    this.releaseActiveFenceSync();
    if (this.isContextUnavailable()) {
      this.renderBusy = false;
      this.renderDirty = false;
      return;
    }
    const gl = this.renderer.getContext();
    if (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (sync) {
        this.activeFenceSync = sync;
        this.activeFenceGl = gl;
      }
      gl.flush();
      const startedAt = performance.now();
      const poll = () => {
        if (this.isContextUnavailable()) {
          this.releaseActiveFenceSync();
          this.renderBusy = false;
          this.renderDirty = false;
          return;
        }
        const timedOut = performance.now() - startedAt >= 200;
        const status =
          !timedOut && sync && this.activeFenceSync === sync
            ? gl.getSyncParameter(sync, gl.SYNC_STATUS)
            : gl.SIGNALED;
        if (status === gl.UNSIGNALED) {
          this.timeoutHandle = window.setTimeout(poll, 8);
        } else {
          if (this.activeFenceSync === sync) {
            this.releaseActiveFenceSync();
          }
          this.timeoutHandle = window.setTimeout(cb, 40);
        }
      };
      this.timeoutHandle = window.setTimeout(poll, 8);
    } else {
      this.timeoutHandle = window.setTimeout(cb, 40);
    }
  }

  public requestRender(): void {
    if (this.isContextUnavailable()) return;
    if (this.renderBusy) {
      this.renderDirty = true;
      return;
    }

    this.renderBusy = true;
    this.frameHandle = window.requestAnimationFrame((now) => {
      if (this.isContextUnavailable()) {
        this.renderBusy = false;
        this.renderDirty = false;
        return;
      }
      this.renderDirty = false;

      const transitioning = this.stepCameraTransition(now);
      const damped = this.controls.update();
      this.syncKeyLightWithCamera();
      this.syncDynamicVisuals(false);
      this.renderer.render(this.scene, this.activeCamera);

      this.callbacks.onCameraQuaternionChange?.(this.activeCamera.quaternion);
      this.emitMeasurementOverlays(false);

      const finishFrame = () => {
        this.renderBusy = false;
        if (
          !this.isContextUnavailable() &&
          (this.renderDirty || transitioning || (this.controls.enableDamping && damped))
        ) {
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
    this.frameHandle = 0;
    this.timeoutHandle = 0;
    this.releaseActiveFenceSync();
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
    if (this.atomOutlineMesh) {
      this.scene.remove(this.atomOutlineMesh);
      this.atomOutlineMesh.dispose();
      this.atomOutlineMesh = null;
    }
    if (this.bondOutlineMesh) {
      this.scene.remove(this.bondOutlineMesh);
      this.bondOutlineMesh.dispose();
      this.bondOutlineMesh = null;
    }
    this.bondSegments = [];
    if (this.selectedHighlightMesh) {
      this.scene.remove(this.selectedHighlightMesh);
      this.selectedHighlightMesh.dispose();
      this.selectedHighlightMesh = null;
    }
    if (this.measureHighlightMesh) {
      this.highlightGroup.remove(this.measureHighlightMesh);
      this.measureHighlightMesh.dispose();
      this.measureHighlightMesh = null;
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
    this.bondGeometry.dispose();
    for (const style of SHADING_STYLES) {
      this.atomMaterials[style].dispose();
      this.bondMaterials[style].dispose();
    }
    this.toonGradientTexture?.dispose();
    this.toonGradientTexture = null;
    this.silhouetteMaterial.dispose();
    this.highlightGeometry.dispose();
    this.selectedHighlightMaterial.dispose();
    this.measureHighlightMaterial.dispose();
    this.selectiveDynamicsMaterial.dispose();
    this.unitCellEdgeMaterial.dispose();
    this.scene.fog = null;
    this.scene.environment = null;
    this.envRenderTarget?.dispose();
    this.envRenderTarget = null;

    this.renderer.dispose();
    if (dom.parentNode === this.container) {
      this.container.removeChild(dom);
    }
  }
}
