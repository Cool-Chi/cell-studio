/**
 * Scene mesh, shared geometry/material, Plan A highlight mesh, unit cell, and
 * Selective Dynamics lifecycle manager for `CrystalViewport`.
 *
 * Ownership contract:
 * - Owns shared base geometries, shading material sets, 4-level Toon DataTexture,
 *   depth fog, replaceable InstancedMeshes, unit cell group, and highlight group.
 * - Owns its pre-allocated zero-GC scratch pool (delegates stateless geometry and
 *   outline math to `ViewportSceneVisuals.ts`).
 * - Zero React imports.
 */
import * as THREE from 'three';
import {
  EMPTY_HIGHLIGHT_ANNOTATIONS,
  type HighlightAnnotationState,
  type RenderAtomInstance,
  type RenderSceneData,
  type ShadingStyle,
  type ThemeMode,
} from '../viewer';
import {
  applyBondHighlightOverrides,
  getOutlineThemeColors,
  getUnitCellEdgeStyle,
  partitionHighlightAtomsWithAnnotations,
  type BondCylinderSegment,
} from './renderingMath';
import {
  createAtomMaterialSet,
  createBondMaterialSet,
  createToonGradientTexture,
  SHADING_STYLES,
  type SurfaceMaterial,
} from './ViewportMaterials';
import {
  applyDepthFogRange,
  buildAtomInstancedMesh,
  buildBondInstancedMesh,
  buildSelectiveDynamicsLineSegments,
  createSceneMeshScratchPool,
  disposeGroupChildren,
  populateUnitCellGroup,
  updateOutlineMatrices,
  writeBondInstancesInPlace,
} from './ViewportSceneVisuals';

export interface SnapshotSceneResources {
  readonly depthFog: THREE.Fog;
  readonly silhouetteMaterial: THREE.MeshBasicMaterial;
  readonly selectedHighlightMaterial: THREE.MeshBasicMaterial;
  readonly measureHighlightMaterial: THREE.MeshBasicMaterial;
  readonly unitCellEdgeMaterial: THREE.LineBasicMaterial;
  readonly selectedHighlightMesh: THREE.InstancedMesh | null;
  readonly highlightGroup: THREE.Group;
}

export class ViewportSceneMeshes {
  private readonly scene: THREE.Scene;

  // Shared immutable base geometries & materials (disposed only in dispose())
  private readonly atomGeometry: THREE.SphereGeometry;
  private toonGradientTexture: THREE.DataTexture | null = null;
  private readonly atomMaterials: Record<ShadingStyle, SurfaceMaterial>;
  private readonly bondGeometry: THREE.CylinderGeometry;
  private readonly bondMaterials: Record<ShadingStyle, SurfaceMaterial>;
  private readonly silhouetteMaterial: THREE.MeshBasicMaterial;
  private readonly highlightGeometry: THREE.SphereGeometry;
  private readonly selectedHighlightMaterial: THREE.MeshBasicMaterial;
  private readonly annotationHighlightMaterial: THREE.MeshBasicMaterial;
  private readonly measureHighlightMaterial: THREE.MeshBasicMaterial;
  private readonly selectiveDynamicsMaterial: THREE.LineBasicMaterial;
  private readonly unitCellEdgeMaterial: THREE.LineBasicMaterial;
  private readonly depthFog: THREE.Fog;

  // Scene groups & per-scene replaceable meshes
  private readonly unitCellGroup: THREE.Group;
  private readonly highlightGroup: THREE.Group;
  private atomMesh: THREE.InstancedMesh | null = null;
  private bondMesh: THREE.InstancedMesh | null = null;
  private atomOutlineMesh: THREE.InstancedMesh | null = null;
  private bondOutlineMesh: THREE.InstancedMesh | null = null;
  private selectedHighlightMesh: THREE.InstancedMesh | null = null;
  private annotationHighlightMesh: THREE.InstancedMesh | null = null;
  private measureHighlightMesh: THREE.InstancedMesh | null = null;
  private selectiveDynamicsLines: THREE.LineSegments | null = null;

  // Cached scene & visual state
  private sceneData: RenderSceneData | null = null;
  private baseBondSegments: readonly BondCylinderSegment[] = [];
  private bondSegments: readonly BondCylinderSegment[] = [];
  private showUnitCell = true;
  private showSelectiveDynamics = true;
  private shadingStyle: ShadingStyle = 'standard';
  private silhouetteOutline = false;
  private depthCueing = false;
  private theme: ThemeMode = 'dark';
  private highlightAnnotations: HighlightAnnotationState = EMPTY_HIGHLIGHT_ANNOTATIONS;
  private highlightsVisible = true;
  private lastMeasurementAtoms: readonly RenderAtomInstance[] = [];
  private selectedOutlineAtoms: readonly RenderAtomInstance[] = [];
  private annotatedOutlineAtoms: readonly RenderAtomInstance[] = [];
  private measuredOutlineAtoms: readonly RenderAtomInstance[] = [];
  private lastDynamicVisualSignature = '';

  // Pre-allocated zero-GC scratch math pool
  private readonly scratch = createSceneMeshScratchPool();

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    this.toonGradientTexture = createToonGradientTexture();
    this.atomGeometry = new THREE.SphereGeometry(1, 32, 24);
    this.atomMaterials = createAtomMaterialSet(this.toonGradientTexture);
    this.bondGeometry = new THREE.CylinderGeometry(1, 1, 1, 16, 1, false);
    this.bondMaterials = createBondMaterialSet(this.toonGradientTexture);

    const initialColors = getOutlineThemeColors(this.theme);
    const initialEdgeStyle = getUnitCellEdgeStyle(this.theme);
    this.depthFog = new THREE.Fog(initialColors.fog, 12, 60);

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
    // Pure white base color so per-instance setColorAt renders exact swatch hues without tinting (ADR-087)
    this.annotationHighlightMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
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

    this.unitCellGroup = new THREE.Group();
    this.unitCellEdgeMaterial = new THREE.LineBasicMaterial({
      color: initialEdgeStyle.color,
      transparent: true,
      opacity: initialEdgeStyle.opacity,
    });
    this.highlightGroup = new THREE.Group();
    this.scene.add(this.unitCellGroup, this.highlightGroup);
  }

  public getToonGradientTexture(): THREE.DataTexture | null {
    return this.toonGradientTexture;
  }

  public getAtomMesh(): THREE.InstancedMesh | null {
    return this.atomMesh;
  }

  public getBondMesh(): THREE.InstancedMesh | null {
    return this.bondMesh;
  }

  public getAnnotationHighlightMesh(): THREE.InstancedMesh | null {
    return this.annotationHighlightMesh;
  }

  public getBondSegments(): readonly BondCylinderSegment[] {
    return this.bondSegments;
  }

  public getSceneData(): RenderSceneData | null {
    return this.sceneData;
  }

  public getShadingStyle(): ShadingStyle {
    return this.shadingStyle;
  }

  public getTheme(): ThemeMode {
    return this.theme;
  }

  public isDepthCueingEnabled(): boolean {
    return this.depthCueing;
  }

  public isHighlightsVisible(): boolean {
    return this.highlightsVisible;
  }

  public getSnapshotResources(): SnapshotSceneResources {
    return {
      depthFog: this.depthFog,
      silhouetteMaterial: this.silhouetteMaterial,
      selectedHighlightMaterial: this.selectedHighlightMaterial,
      measureHighlightMaterial: this.measureHighlightMaterial,
      unitCellEdgeMaterial: this.unitCellEdgeMaterial,
      selectedHighlightMesh: this.selectedHighlightMesh,
      highlightGroup: this.highlightGroup,
    };
  }

  public markSurfaceMaterialsDirty(): void {
    for (const style of SHADING_STYLES) {
      this.atomMaterials[style].needsUpdate = true;
      this.bondMaterials[style].needsUpdate = true;
    }
  }

  public rebuildToonGradientTexture(): THREE.DataTexture {
    const prev = this.toonGradientTexture;
    const next = createToonGradientTexture();
    this.toonGradientTexture = next;

    const atomToon = this.atomMaterials.toon as THREE.MeshToonMaterial;
    const bondToon = this.bondMaterials.toon as THREE.MeshToonMaterial;
    atomToon.gradientMap = next;
    bondToon.gradientMap = next;
    atomToon.needsUpdate = true;
    bondToon.needsUpdate = true;

    if (prev) {
      prev.dispose();
    }
    return next;
  }

  public applyTheme(theme: ThemeMode, immediate = false): boolean {
    const changed = this.theme !== theme;
    if (!changed && !immediate) return false;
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
    return true;
  }

  public setShadingStyle(style: ShadingStyle): boolean {
    if (this.shadingStyle === style) return false;
    this.shadingStyle = style;
    if (this.atomMesh) {
      this.atomMesh.material = this.atomMaterials[style];
    }
    if (this.bondMesh) {
      this.bondMesh.material = this.bondMaterials[style];
    }
    return true;
  }

  public setSilhouetteOutline(enabled: boolean): boolean {
    if (this.silhouetteOutline === enabled) return false;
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
    return true;
  }

  public setDepthCueing(enabled: boolean): boolean {
    if (this.depthCueing === enabled) return false;
    this.depthCueing = enabled;
    this.scene.fog = enabled ? this.depthFog : null;
    this.lastDynamicVisualSignature = '';
    return true;
  }

  public setShowUnitCell(show: boolean): void {
    this.showUnitCell = show;
    this.unitCellGroup.visible = show;
  }

  public setShowSelectiveDynamics(show: boolean): void {
    this.showSelectiveDynamics = show;
    if (this.selectiveDynamicsLines) {
      this.selectiveDynamicsLines.visible = show;
    }
  }

  public setSceneData(
    sceneData: RenderSceneData,
    measurementAtoms: readonly RenderAtomInstance[],
  ): void {
    this.sceneData = sceneData;
    this.rebuildAllMeshes(sceneData, measurementAtoms);
  }

  public rebuildForContextRestore(measurementAtoms: readonly RenderAtomInstance[]): void {
    if (this.sceneData) {
      this.rebuildAllMeshes(this.sceneData, measurementAtoms);
    } else {
      this.lastDynamicVisualSignature = '';
    }
  }

  public invalidateDynamicVisualSignature(): void {
    this.lastDynamicVisualSignature = '';
  }

  public setHighlightAnnotations(annotations: HighlightAnnotationState): void {
    this.highlightAnnotations = annotations;
    this.rebuildHighlights(this.lastMeasurementAtoms);
    this.applyActiveBondHighlights();
    this.lastDynamicVisualSignature = '';
  }

  public setHighlightsVisible(visible: boolean): void {
    if (this.highlightsVisible === visible) return;
    this.highlightsVisible = visible;
    if (this.annotationHighlightMesh) {
      this.annotationHighlightMesh.visible = visible;
    }
    this.applyActiveBondHighlights();
    this.lastDynamicVisualSignature = '';
  }

  public rebuildHighlights(measurementAtoms: readonly RenderAtomInstance[]): void {
    this.lastMeasurementAtoms = measurementAtoms;

    if (this.selectedHighlightMesh) {
      this.scene.remove(this.selectedHighlightMesh);
      this.selectedHighlightMesh.dispose();
      this.selectedHighlightMesh = null;
    }
    if (this.annotationHighlightMesh) {
      this.scene.remove(this.annotationHighlightMesh);
      this.annotationHighlightMesh.dispose();
      this.annotationHighlightMesh = null;
    }
    if (this.measureHighlightMesh) {
      this.highlightGroup.remove(this.measureHighlightMesh);
      this.measureHighlightMesh.dispose();
      this.measureHighlightMesh = null;
    }

    this.selectedOutlineAtoms = [];
    this.annotatedOutlineAtoms = [];
    this.measuredOutlineAtoms = [];

    if (!this.sceneData) return;

    const { selectedOnly, measured, annotated } = partitionHighlightAtomsWithAnnotations(
      this.sceneData.atoms,
      measurementAtoms,
      this.highlightAnnotations.atoms,
    );
    this.selectedOutlineAtoms = selectedOnly;
    this.measuredOutlineAtoms = measured;
    this.annotatedOutlineAtoms = annotated.map((entry) => entry.atom);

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

    // Multi-color custom highlight annotation outline (renderOrder = 4.5, ADR-025 & ADR-087)
    if (annotated.length > 0) {
      const mesh = new THREE.InstancedMesh(
        this.highlightGeometry,
        this.annotationHighlightMaterial,
        annotated.length,
      );
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.renderOrder = 4.5;
      mesh.visible = this.highlightsVisible;
      for (let i = 0; i < annotated.length; i += 1) {
        this.scratch.color.set(annotated[i]!.colorHex);
        mesh.setColorAt(i, this.scratch.color);
      }
      if (mesh.instanceColor) {
        mesh.instanceColor.needsUpdate = true;
      }
      this.annotationHighlightMesh = mesh;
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

  public updateDepthFogRange(
    activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
    perspCamera: THREE.PerspectiveCamera,
  ): void {
    applyDepthFogRange(
      this.depthFog,
      this.sceneData,
      activeCamera,
      perspCamera,
      this.scratch.vecD,
    );
  }

  public updateOutlineMatricesForCamera(
    activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
    perspCamera: THREE.PerspectiveCamera,
    orthoCamera: THREE.OrthographicCamera,
    viewportHeightPx: number,
    resolutionScale: number,
  ): void {
    updateOutlineMatrices({
      silhouetteOutline: this.silhouetteOutline,
      sceneData: this.sceneData,
      bondSegments: this.bondSegments,
      atomOutlineMesh: this.atomOutlineMesh,
      bondOutlineMesh: this.bondOutlineMesh,
      selectedHighlightMesh: this.selectedHighlightMesh,
      annotationHighlightMesh: this.annotationHighlightMesh,
      measureHighlightMesh: this.measureHighlightMesh,
      selectedOutlineAtoms: this.selectedOutlineAtoms,
      annotatedOutlineAtoms: this.annotatedOutlineAtoms,
      measuredOutlineAtoms: this.measuredOutlineAtoms,
      activeCamera,
      perspCamera,
      orthoCamera,
      viewportHeightPx,
      resolutionScale,
      scratch: this.scratch,
    });
  }

  public syncDynamicVisuals(
    activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
    perspCamera: THREE.PerspectiveCamera,
    orthoCamera: THREE.OrthographicCamera,
    effectiveHeight: number,
    force = false,
  ): void {
    const isOrtho = activeCamera === orthoCamera;
    const frustumH = isOrtho ? orthoCamera.top - orthoCamera.bottom : perspCamera.fov;
    const sig = `${isOrtho ? 'O' : 'P'}|${activeCamera.position.x.toFixed(3)},${activeCamera.position.y.toFixed(3)},${activeCamera.position.z.toFixed(3)}|${activeCamera.quaternion.x.toFixed(4)},${activeCamera.quaternion.y.toFixed(4)},${activeCamera.quaternion.z.toFixed(4)},${activeCamera.quaternion.w.toFixed(4)}|${activeCamera.zoom.toFixed(4)}|${frustumH.toFixed(3)}|${effectiveHeight.toFixed(1)}|${this.silhouetteOutline ? 1 : 0}|${this.depthCueing ? 1 : 0}|${this.selectedOutlineAtoms.length}|${this.annotatedOutlineAtoms.length}|${this.measuredOutlineAtoms.length}|${this.highlightsVisible ? 1 : 0}|${this.bondSegments.length}`;

    if (!force && sig === this.lastDynamicVisualSignature) {
      return;
    }
    this.lastDynamicVisualSignature = sig;

    if (this.depthCueing) {
      this.updateDepthFogRange(activeCamera, perspCamera);
      this.scene.fog = this.depthFog;
    } else if (this.scene.fog !== null) {
      this.scene.fog = null;
    }

    this.updateOutlineMatricesForCamera(
      activeCamera,
      perspCamera,
      orthoCamera,
      effectiveHeight,
      1,
    );
  }

  public dispose(): void {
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
    this.baseBondSegments = [];
    this.bondSegments = [];
    if (this.selectedHighlightMesh) {
      this.scene.remove(this.selectedHighlightMesh);
      this.selectedHighlightMesh.dispose();
      this.selectedHighlightMesh = null;
    }
    if (this.annotationHighlightMesh) {
      this.scene.remove(this.annotationHighlightMesh);
      this.annotationHighlightMesh.dispose();
      this.annotationHighlightMesh = null;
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

    disposeGroupChildren(this.unitCellGroup, this.unitCellEdgeMaterial);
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
    this.annotationHighlightMaterial.dispose();
    this.measureHighlightMaterial.dispose();
    this.selectiveDynamicsMaterial.dispose();
    this.unitCellEdgeMaterial.dispose();
    this.scene.fog = null;
  }

  private rebuildAllMeshes(
    sceneData: RenderSceneData,
    measurementAtoms: readonly RenderAtomInstance[],
  ): void {
    this.rebuildAtomInstancedMesh(sceneData);
    this.rebuildBondInstancedMesh(sceneData);
    this.rebuildAtomOutlineMesh(sceneData);
    this.rebuildBondOutlineMesh();
    populateUnitCellGroup(
      this.unitCellGroup,
      this.unitCellEdgeMaterial,
      sceneData,
      this.scratch.color,
    );
    this.unitCellGroup.visible = this.showUnitCell;
    this.rebuildSelectiveDynamicsMarkers(sceneData);
    this.rebuildHighlights(measurementAtoms);
    this.lastDynamicVisualSignature = '';
  }

  private rebuildAtomInstancedMesh(sceneData: RenderSceneData): void {
    if (this.atomMesh) {
      this.scene.remove(this.atomMesh);
      this.atomMesh.dispose();
      this.atomMesh = null;
    }

    const mesh = buildAtomInstancedMesh(
      sceneData,
      this.atomGeometry,
      this.atomMaterials[this.shadingStyle],
      this.scratch,
    );
    if (mesh) {
      this.atomMesh = mesh;
      this.scene.add(mesh);
    }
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

    const { mesh, segments } = buildBondInstancedMesh(
      sceneData,
      this.bondGeometry,
      this.bondMaterials[this.shadingStyle],
      this.scratch,
    );
    this.baseBondSegments = segments;
    this.bondSegments = segments;
    if (mesh) {
      this.bondMesh = mesh;
      this.scene.add(mesh);
      this.applyActiveBondHighlights();
    }
  }

  private applyActiveBondHighlights(): void {
    const nextSegments = this.highlightsVisible
      ? applyBondHighlightOverrides(this.baseBondSegments, this.highlightAnnotations.bonds)
      : this.baseBondSegments;
    this.bondSegments = nextSegments;
    if (this.bondMesh && nextSegments.length > 0) {
      writeBondInstancesInPlace(this.bondMesh, nextSegments, this.scratch);
    }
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

  private rebuildSelectiveDynamicsMarkers(sceneData: RenderSceneData): void {
    if (this.selectiveDynamicsLines) {
      this.scene.remove(this.selectiveDynamicsLines);
      this.selectiveDynamicsLines.geometry.dispose();
      this.selectiveDynamicsLines = null;
    }

    const lines = buildSelectiveDynamicsLineSegments(
      sceneData,
      this.selectiveDynamicsMaterial,
      this.showSelectiveDynamics,
    );
    if (lines) {
      this.selectiveDynamicsLines = lines;
      this.scene.add(lines);
    }
  }
}
