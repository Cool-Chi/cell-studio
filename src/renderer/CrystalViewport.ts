/**
 * Three.js WebGL crystal viewport coordinator.
 *
 * Sole public entry point implementing the `ViewportCanvasHandle` rendering contract:
 * - Owns the single `WebGLRenderer`, `THREE.Scene`, plugin layers (`PolyhedraLayer`,
 *   `LatticePlaneLayer`, `VectorFieldLayer`), and `ResizeObserver`.
 * - Delegates camera/controls, instanced scene meshes/outlines, measurement overlays,
 *   pointer/touch picking, lighting/PMREM/render scheduling, and high-res PNG export
 *   to acyclic sub-modules.
 */
import * as THREE from 'three';
import type { Mat3 } from '../core';
import type { InteractionMode } from '../editor';
import type { CameraSnapshotState } from '../io';
import {
  EMPTY_HIGHLIGHT_ANNOTATIONS,
  type AxisPreset,
  type CameraStepAxis,
  type HighlightAnnotationState,
  type HitCandidate,
  type LatticePlaneRule,
  type ProjectionMode,
  type RenderAtomInstance,
  type RenderLatticePlanesData,
  type RenderSceneData,
  type RenderVectorFieldData,
  type ResolvedMeasurement,
  type ShadingStyle,
  type ThemeMode,
} from '../viewer';

import type { AxisGizmo } from './AxisGizmo';
import { LatticePlaneLayer } from './LatticePlaneLayer';
import { PolyhedraLayer, type PolyhedraStyleUpdate } from './PolyhedraLayer';
import { DARK_VIEWPORT_BG } from './renderingMath';
import { VectorFieldLayer, type VectorLayerStyle } from './VectorFieldLayer';
import { ViewportCameraController } from './ViewportCameraController';
import { detectSoftwareGl, resolveClampedPixelRatio } from './ViewportMaterials';
import {
  ViewportMeasurementOverlay,
  type MeasurementOverlayItem,
} from './ViewportMeasurementOverlay';
import {
  reconcilePrimaryPointerDown,
  ViewportPointerController,
  type BoxSelectCommitPayload,
  type BoxSelectPreviewRect,
  type PickScreenPoint,
  type ScreenSelectionRect,
} from './ViewportPicking';
import { ViewportRenderLoop } from './ViewportRenderLoop';
import { ViewportSceneMeshes } from './ViewportSceneMeshes';
import {
  exportViewportSnapshot,
  type SnapshotBackground,
  type SnapshotOptions,
} from './ViewportSnapshotExporter';

export type {
  BoxSelectCommitPayload,
  BoxSelectPreviewRect,
  MeasurementOverlayItem,
  PickScreenPoint,
  PolyhedraStyleUpdate,
  ScreenSelectionRect,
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
  flipView180: () => CameraSnapshotState | null;
  applyStepRotation: (axis: CameraStepAxis, angleDeg: number) => CameraSnapshotState | null;
  syncThemeImmediate: (theme: ThemeMode) => void;
  setViewportBottomInset: (insetPx: number) => void;
  captureSnapshot: (options: SnapshotOptions) => Promise<Blob>;
  getViewportSize: () => { readonly width: number; readonly height: number };
  getMaxSnapshotSize: () => number;
}

export interface CrystalViewportCallbacks {
  readonly onPick: (candidates: readonly HitCandidate[], point: PickScreenPoint) => void;
  readonly onBoxSelectPreview?: (rect: BoxSelectPreviewRect | null) => void;
  readonly onBoxSelectCommit?: (payload: BoxSelectCommitPayload) => void;
  readonly onCameraQuaternionChange?: (quaternion: THREE.Quaternion) => void;
  readonly onCameraControlsEnd?: () => void;
  readonly onOverlaysChange?: (overlays: readonly MeasurementOverlayItem[]) => void;
  readonly onContextLostChange?: (lost: boolean) => void;
  readonly onFrameRendered?: (frameCount: number) => void;
}

export class CrystalViewport {
  private readonly container: HTMLElement;
  private readonly callbacks: CrystalViewportCallbacks;
  private readonly isSoftwareGl: boolean;
  private renderFrameCount = 0;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;

  // Acyclic sub-module controllers
  private readonly cameraController: ViewportCameraController;
  private readonly sceneMeshes: ViewportSceneMeshes;
  private readonly measurementOverlay: ViewportMeasurementOverlay;
  private readonly pointerController: ViewportPointerController;
  private readonly renderLoop: ViewportRenderLoop;

  // Modular rendering layers
  private readonly polyhedraLayer: PolyhedraLayer;
  private readonly latticePlaneLayer: LatticePlaneLayer;
  private readonly vectorFieldLayer: VectorFieldLayer;

  // Cached plugin layer inputs for WebGL context restoration
  private latticePlanesData: RenderLatticePlanesData = { planes: [] };
  private latticePlaneRules: readonly LatticePlaneRule[] = [];
  private vectorFieldData: RenderVectorFieldData = { vectors: [], maxMagnitude: 0 };
  private vectorLayerStyle: VectorLayerStyle = {
    visible: false,
    shaftRadius: 0.08,
    headRadius: 0.18,
    headLengthRatio: 0.28,
  };

  private interactionMode: InteractionMode = 'inspect';
  private boxSelectMode = false;
  private multiSelectMode = false;
  private highlightAnnotations: HighlightAnnotationState = EMPTY_HIGHLIGHT_ANNOTATIONS;

  private readonly scratchSnapshotVec = new THREE.Vector3();
  private readonly resizeObserver: ResizeObserver;

  constructor(container: HTMLElement, callbacks: CrystalViewportCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareGl();
    this.container.setAttribute('data-software-gl', String(this.isSoftwareGl));
    this.container.setAttribute('data-webgl-ready', 'false');
    this.container.setAttribute('data-render-frame', '0');

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);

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
    this.scene.background = new THREE.Color(DARK_VIEWPORT_BG);

    // 1. Camera & OrbitControls
    this.cameraController = new ViewportCameraController(
      container,
      this.renderer.domElement,
      this.isSoftwareGl,
      () => this.requestRender(),
      () => this.callbacks.onCameraControlsEnd?.(),
    );

    // 2. Scene meshes, shared geometries/materials, and Toon 4-level DataTexture
    this.sceneMeshes = new ViewportSceneMeshes(this.scene);

    // 3. Plugin layers, measurement overlay, and pointer picking (BEFORE renderLoop lighting/PMREM)
    this.polyhedraLayer = new PolyhedraLayer(this.sceneMeshes.getToonGradientTexture());
    this.latticePlaneLayer = new LatticePlaneLayer();
    this.vectorFieldLayer = new VectorFieldLayer();
    this.scene.add(
      this.polyhedraLayer.group,
      this.latticePlaneLayer.group,
      this.vectorFieldLayer.group,
    );
    this.measurementOverlay = new ViewportMeasurementOverlay(
      this.scene,
      container,
      callbacks.onOverlaysChange,
    );
    this.pointerController = new ViewportPointerController({
      domElement: this.renderer.domElement,
      getAtomMesh: () => this.sceneMeshes.getAtomMesh(),
      getAtoms: () => this.sceneMeshes.getSceneData()?.atoms ?? null,
      getActiveCamera: () => this.cameraController.getActiveCamera(),
      getPerspCamera: () => this.cameraController.getPerspCamera(),
      getOrthoCamera: () => this.cameraController.getOrthoCamera(),
      getEffectiveVisibleHeight: (totalHeight) =>
        this.cameraController.getEffectiveVisibleHeight(totalHeight),
      getInteractionMode: () => this.interactionMode,
      isBoxSelectMode: () => this.boxSelectMode,
      isMultiSelectMode: () => this.multiSelectMode,
      setControlsEnabled: (enabled) => this.cameraController.setControlsEnabled(enabled),
      onPick: callbacks.onPick,
      onBoxSelectPreview: callbacks.onBoxSelectPreview,
      onBoxSelectCommit: callbacks.onBoxSelectCommit,
    });

    // 4. Lighting rig, PMREM environment, visibility/context lifecycle, and on-demand loop
    this.renderLoop = new ViewportRenderLoop({
      renderer: this.renderer,
      scene: this.scene,
      isSoftwareGl: this.isSoftwareGl,
      getShadingStyle: () => this.sceneMeshes.getShadingStyle(),
      getActiveCamera: () => this.cameraController.getActiveCamera(),
      getControlsTarget: () => this.cameraController.getControlsTarget(),
      stepCameraTransition: (now) => this.cameraController.stepTransition(now),
      updateControls: () => this.cameraController.updateControls(),
      isDampingEnabled: () => this.cameraController.isDampingEnabled(),
      syncDynamicVisuals: (force) => this.syncDynamicVisuals(force),
      onMaterialsDirty: () => {
        this.sceneMeshes.markSurfaceMaterialsDirty();
        this.polyhedraLayer.markMaterialsDirty();
      },
      onCameraQuaternionChange: (quat) => {
        this.callbacks.onCameraQuaternionChange?.(quat);
      },
      onFrameRendered: (quat) => {
        this.renderFrameCount += 1;
        this.container.setAttribute('data-render-frame', String(this.renderFrameCount));
        this.container.setAttribute('data-webgl-ready', 'true');
        this.callbacks.onFrameRendered?.(this.renderFrameCount);
        this.callbacks.onCameraQuaternionChange?.(quat);
        this.measurementOverlay.emitOverlays(this.cameraController.getActiveCamera(), false);
      },
      onDocumentHidden: () => this.pointerController.clearPointerState(),
      onContextLostChange: (lost) => {
        if (lost) {
          this.container.setAttribute('data-webgl-ready', 'false');
        }
        callbacks.onContextLostChange?.(lost);
      },
      onContextRestoredResources: () => this.rebuildResourcesForContextRestore(),
    });

    // 5. Responsive ResizeObserver
    this.resizeObserver = new ResizeObserver(this.handleResize);
    this.resizeObserver.observe(this.container);
  }

  public setTheme(theme: ThemeMode, immediate = false): void {
    if (!this.sceneMeshes.applyTheme(theme, immediate)) return;
    if (immediate) {
      this.renderLoop.renderImmediate();
    } else {
      this.requestRender();
    }
  }

  public setShadingStyle(style: ShadingStyle): void {
    if (!this.sceneMeshes.setShadingStyle(style)) return;
    this.polyhedraLayer.setShadingStyle(style, this.sceneMeshes.getToonGradientTexture());
    this.renderLoop.syncLightingForShadingStyle();
    this.requestRender();
  }

  public setSilhouetteOutline(enabled: boolean): void {
    if (!this.sceneMeshes.setSilhouetteOutline(enabled)) return;
    this.requestRender();
  }

  public setDepthCueing(enabled: boolean): void {
    if (!this.sceneMeshes.setDepthCueing(enabled)) return;
    this.requestRender();
  }

  public setViewportBottomInset(insetPx: number): void {
    if (this.renderLoop.isDisposed()) return;
    if (this.cameraController.setViewportBottomInset(insetPx)) {
      this.requestRender();
    }
  }

  public setShowUnitCell(show: boolean): void {
    this.sceneMeshes.setShowUnitCell(show);
    this.requestRender();
  }

  public setShowSelectiveDynamics(show: boolean): void {
    this.sceneMeshes.setShowSelectiveDynamics(show);
    this.requestRender();
  }

  public setInteractionMode(mode: InteractionMode): void {
    if (this.interactionMode === mode) return;
    this.interactionMode = mode;
    if (mode !== 'inspect') {
      this.pointerController.abortBoxSelect();
    }
  }

  public setBoxSelectMode(enabled: boolean): void {
    if (this.boxSelectMode === enabled) return;
    this.boxSelectMode = enabled;
    if (!enabled) {
      this.pointerController.abortBoxSelect();
    }
  }

  public setMultiSelectMode(enabled: boolean): void {
    this.multiSelectMode = enabled;
  }

  public setPolyhedraStyle(style: PolyhedraStyleUpdate): void {
    this.polyhedraLayer.setStyle(style);
    this.requestRender();
  }

  public setLatticePlanes(data: RenderLatticePlanesData): void {
    this.latticePlanesData = data;
    this.latticePlaneLayer.update(data);
    if (this.latticePlaneRules.length > 0) {
      this.latticePlaneLayer.setStyle(this.latticePlaneRules);
    }
    this.requestRender();
  }

  public setLatticePlanesStyle(rules: readonly LatticePlaneRule[]): void {
    this.latticePlaneRules = rules;
    this.latticePlaneLayer.setStyle(rules);
    this.requestRender();
  }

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

  public isUsingSoftwareGl(): boolean {
    return this.isSoftwareGl;
  }

  public getRenderFrameCount(): number {
    return this.renderFrameCount;
  }

  public getViewportSize(): { readonly width: number; readonly height: number } {
    return {
      width: Math.max(1, Math.round(this.container.clientWidth)),
      height: Math.max(1, Math.round(this.container.clientHeight)),
    };
  }

  public getCameraState(): CameraSnapshotState {
    return this.cameraController.getCameraState();
  }

  public setCameraState(state: CameraSnapshotState): void {
    this.cameraController.setCameraState(state);
  }

  public flipView180(): CameraSnapshotState {
    return this.cameraController.flipView180();
  }

  public applyStepRotation(axis: CameraStepAxis, angleDeg: number): CameraSnapshotState {
    return this.cameraController.applyStepRotation(axis, angleDeg);
  }

  public setProjection(mode: ProjectionMode): void {
    this.cameraController.setProjection(mode);
  }

  public setSceneData(sceneData: RenderSceneData, resetCamera = false): void {
    this.sceneMeshes.setSceneData(sceneData, this.measurementOverlay.getHighlightedAtoms());
    this.measurementOverlay.setHighlightAngles(this.highlightAnnotations.angles, sceneData.atoms);
    this.polyhedraLayer.update(sceneData.polyhedra);
    if (resetCamera) {
      this.resetView();
    } else {
      this.requestRender();
    }
  }

  public setHighlightAnnotations(annotations: HighlightAnnotationState): void {
    this.highlightAnnotations = annotations;
    this.sceneMeshes.setHighlightAnnotations(annotations);
    this.measurementOverlay.setHighlightAngles(
      annotations.angles,
      this.sceneMeshes.getSceneData()?.atoms ?? [],
    );
    this.requestRender();
  }

  public setMeasurements(
    resolvedMeasurements: readonly ResolvedMeasurement[],
    pendingAtoms: readonly RenderAtomInstance[],
  ): void {
    this.measurementOverlay.setMeasurements(
      resolvedMeasurements,
      pendingAtoms,
      this.cameraController.getActiveCamera(),
    );
    this.sceneMeshes.rebuildHighlights(this.measurementOverlay.getHighlightedAtoms());
    this.requestRender();
  }

  public setMeasurementAtoms(measurementAtoms: readonly RenderAtomInstance[]): void {
    this.measurementOverlay.setMeasurementAtoms(
      measurementAtoms,
      this.cameraController.getActiveCamera(),
    );
    this.sceneMeshes.rebuildHighlights(this.measurementOverlay.getHighlightedAtoms());
    this.requestRender();
  }

  public resetView(): void {
    const sceneData = this.sceneMeshes.getSceneData();
    if (!sceneData) return;
    this.cameraController.resetView(sceneData.center, sceneData.boundingRadius);
  }

  public alignToAxis(preset: AxisPreset, lattice: Mat3): void {
    const sceneData = this.sceneMeshes.getSceneData();
    if (!sceneData) return;
    this.cameraController.alignToAxis(preset, lattice, sceneData.center);
  }

  public async captureSnapshot(
    options: SnapshotOptions,
    gizmo?: AxisGizmo | null,
  ): Promise<Blob> {
    const snap = this.sceneMeshes.getSnapshotResources();
    const perspCamera = this.cameraController.getPerspCamera();
    const orthoCamera = this.cameraController.getOrthoCamera();
    const activeCamera = this.cameraController.getActiveCamera();

    return exportViewportSnapshot(
      {
        renderer: this.renderer,
        scene: this.scene,
        perspCamera,
        orthoCamera,
        activeCamera,
        orthoHalfHeight: this.cameraController.getOrthoHalfHeight(),
        theme: this.sceneMeshes.getTheme(),
        depthCueing: this.sceneMeshes.isDepthCueingEnabled(),
        depthFog: snap.depthFog,
        silhouetteMaterial: snap.silhouetteMaterial,
        selectedHighlightMaterial: snap.selectedHighlightMaterial,
        measureHighlightMaterial: snap.measureHighlightMaterial,
        unitCellEdgeMaterial: snap.unitCellEdgeMaterial,
        selectedHighlightMesh: snap.selectedHighlightMesh,
        highlightGroup: snap.highlightGroup,
        measurementGroup: this.measurementOverlay.getMeasurementGroup(),
        highlightAngleGroup: this.measurementOverlay.getHighlightAngleGroup(),
        measurementLine: this.measurementOverlay.getMeasurementLine(),
        measurementAtoms: this.measurementOverlay.getHighlightedAtoms(),
        resolvedMeasurements: this.measurementOverlay.getResolvedMeasurements(),
        pendingMeasurementAtoms: this.measurementOverlay.getPendingAtoms(),
        isHighlightsVisible: () => this.sceneMeshes.isHighlightsVisible(),
        setHighlightsVisible: (visible) => this.sceneMeshes.setHighlightsVisible(visible),
        scratchVecA: this.scratchSnapshotVec,
        isContextUnavailable: () => this.renderLoop.isContextUnavailable(),
        getMaxRenderSize: () => this.getMaxRenderSize(),
        getEffectiveVisibleHeight: (totalHeight) =>
          this.cameraController.getEffectiveVisibleHeight(totalHeight),
        updateDepthFogRange: () =>
          this.sceneMeshes.updateDepthFogRange(activeCamera, perspCamera),
        syncKeyLightWithCamera: () => this.renderLoop.syncKeyLightWithCamera(),
        updateOutlineMatricesForCamera: (viewportHeightPx, resolutionScale) =>
          this.sceneMeshes.updateOutlineMatricesForCamera(
            activeCamera,
            perspCamera,
            orthoCamera,
            viewportHeightPx,
            resolutionScale ?? 1,
          ),
        applyCameraProjection: (width, height) =>
          this.cameraController.applyCameraProjection(width, height),
        syncDynamicVisualsAfterRestore: () => {
          this.sceneMeshes.invalidateDynamicVisualSignature();
          this.syncDynamicVisuals(true);
        },
        requestRender: () => this.renderLoop.requestRender(),
      },
      options,
      gizmo,
    );
  }

  public requestRender(): void {
    this.renderLoop.requestRender();
  }

  public dispose(): void {
    if (this.renderLoop.isDisposed()) return;

    this.renderLoop.dispose();
    this.resizeObserver.disconnect();
    this.pointerController.dispose();
    this.cameraController.dispose();

    this.measurementOverlay.dispose();
    this.sceneMeshes.dispose();
    this.polyhedraLayer.dispose();
    this.latticePlaneLayer.dispose();
    this.vectorFieldLayer.dispose();

    this.renderer.dispose();
    this.container.setAttribute('data-webgl-ready', 'false');
    const dom = this.renderer.domElement;
    if (dom.parentNode === this.container) {
      this.container.removeChild(dom);
    }
  }

  private syncDynamicVisuals(force: boolean): void {
    const effectiveHeight = this.cameraController.getEffectiveVisibleHeight(
      Math.max(1, this.container.clientHeight),
    );
    this.sceneMeshes.syncDynamicVisuals(
      this.cameraController.getActiveCamera(),
      this.cameraController.getPerspCamera(),
      this.cameraController.getOrthoCamera(),
      effectiveHeight,
      force,
    );
  }

  private rebuildResourcesForContextRestore(): void {
    const nextToonMap = this.sceneMeshes.rebuildToonGradientTexture();
    this.polyhedraLayer.setToonGradientMap(nextToonMap);

    const sceneData = this.sceneMeshes.getSceneData();
    const measurementAtoms = this.measurementOverlay.getHighlightedAtoms();
    this.sceneMeshes.rebuildForContextRestore(measurementAtoms);
    if (sceneData) {
      this.polyhedraLayer.update(sceneData.polyhedra);
      this.measurementOverlay.rebuildMeasurementLines();
      this.measurementOverlay.rebuildHighlightAngles(sceneData.atoms);
    }
    this.latticePlaneLayer.update(this.latticePlanesData);
    if (this.latticePlaneRules.length > 0) {
      this.latticePlaneLayer.setStyle(this.latticePlaneRules);
    }
    this.vectorFieldLayer.update(this.vectorFieldData, this.vectorLayerStyle);
    this.sceneMeshes.invalidateDynamicVisualSignature();
  }

  private readonly handleResize = (): void => {
    if (this.renderLoop.isDisposed()) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);

    this.renderer.setPixelRatio(
      resolveClampedPixelRatio(
        typeof window !== 'undefined' ? window.devicePixelRatio : 1,
        this.isSoftwareGl,
      ),
    );
    this.cameraController.applyCameraProjection(width, height);
    this.renderer.setSize(width, height, false);
    this.requestRender();
  };
}
