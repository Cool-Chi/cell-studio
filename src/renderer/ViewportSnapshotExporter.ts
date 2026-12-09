/**
 * Stateless high-resolution PNG snapshot exporter and 2D measurement overlay
 * compositor for `CrystalViewport`.
 *
 * Lifecycle & memory contract:
 * - Unconditionally restores live WebGL renderer, camera, fog, material colors,
 *   and highlight visibility inside `finally`.
 * - Immediately zeros offscreen `<canvas>` dimensions (`width = height = 0`)
 *   after `toBlob()` settles to release mobile WebKit/IOSurface bitmap memory.
 * - Zero React or UI imports.
 */
import * as THREE from 'three';
import {
  measureAngle,
  measureDistance,
  type RenderAtomInstance,
  type ThemeMode,
} from '../viewer';
import type { AxisGizmo } from './AxisGizmo';
import {
  computeSnapshotResolutionScale,
  DARK_VIEWPORT_BG,
  getOutlineThemeColors,
  getUnitCellEdgeStyle,
  LIGHT_VIEWPORT_BG,
  resolveSnapshotFogColor,
} from './renderingMath';

export type SnapshotBackground = 'transparent' | 'white' | 'current';

export interface SnapshotOptions {
  readonly width: number;
  readonly height: number;
  readonly background: SnapshotBackground;
  readonly includeGizmo: boolean;
  readonly includeSelection: boolean;
  readonly includeMeasurements: boolean;
}

export interface ViewportSnapshotContext {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly perspCamera: THREE.PerspectiveCamera;
  readonly orthoCamera: THREE.OrthographicCamera;
  readonly activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  readonly orthoHalfHeight: number;
  readonly theme: ThemeMode;
  readonly depthCueing: boolean;
  readonly depthFog: THREE.Fog;
  readonly silhouetteMaterial: THREE.MeshBasicMaterial;
  readonly selectedHighlightMaterial: THREE.MeshBasicMaterial;
  readonly measureHighlightMaterial: THREE.MeshBasicMaterial;
  readonly unitCellEdgeMaterial: THREE.LineBasicMaterial;
  readonly selectedHighlightMesh: THREE.InstancedMesh | null;
  readonly highlightGroup: THREE.Group;
  readonly measurementLine: THREE.Line | null;
  readonly measurementAtoms: readonly RenderAtomInstance[];
  readonly scratchVecA: THREE.Vector3;
  readonly isContextUnavailable: () => boolean;
  readonly getMaxRenderSize: () => number;
  readonly getEffectiveVisibleHeight: (totalHeight: number) => number;
  readonly updateDepthFogRange: () => void;
  readonly syncKeyLightWithCamera: () => void;
  readonly updateOutlineMatricesForCamera: (
    viewportHeightPx: number,
    resolutionScale?: number,
  ) => void;
  readonly applyCameraProjection: (width: number, height: number) => void;
  readonly syncDynamicVisualsAfterRestore: () => void;
  readonly requestRender: () => void;
}

export function drawMeasurementOverlaysToContext(
  ctx: CanvasRenderingContext2D,
  targetW: number,
  targetH: number,
  transparentBg: boolean,
  measurementAtoms: readonly RenderAtomInstance[],
  activeCamera: THREE.Camera,
  scratchVec: THREE.Vector3,
): void {
  const pts = measurementAtoms;
  if (pts.length === 0) return;

  const scale = Math.max(0.85, Math.min(3.2, Math.min(targetW, targetH) / 720));
  const project = (x: number, y: number, z: number) => {
    scratchVec.set(x, y, z).project(activeCamera);
    return {
      x: (scratchVec.x * 0.5 + 0.5) * targetW,
      y: (-scratchVec.y * 0.5 + 0.5) * targetH,
      visible: scratchVec.z >= -1 && scratchVec.z <= 1,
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
    const a = pts[i];
    if (!a) continue;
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

  const pt0 = pts[0];
  const pt1 = pts[1];
  const pt2 = pts[2];

  if (pt0 && pt1) {
    const d12 = measureDistance(pt0, pt1);
    const p = project(d12.midpoint[0], d12.midpoint[1], d12.midpoint[2]);
    if (p.visible) {
      drawBadgeText(`${d12.distance.toFixed(3)} Å`, p.x, p.y, '#fcd34d');
    }
  }

  if (pt0 && pt1 && pt2 && pts.length === 3) {
    const d23 = measureDistance(pt1, pt2);
    const p23 = project(d23.midpoint[0], d23.midpoint[1], d23.midpoint[2]);
    if (p23.visible) {
      drawBadgeText(`${d23.distance.toFixed(3)} Å`, p23.x, p23.y, '#fcd34d');
    }

    const ang = measureAngle(pt0, pt1, pt2);
    const pAngle = project(pt1.cart[0], pt1.cart[1], pt1.cart[2]);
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
export async function exportViewportSnapshot(
  snapshotCtx: ViewportSnapshotContext,
  options: SnapshotOptions,
  gizmo?: AxisGizmo | null,
): Promise<Blob> {
  if (snapshotCtx.isContextUnavailable()) {
    throw new Error('Viewport is unavailable for snapshot capture.');
  }

  const maxGpuSize = snapshotCtx.getMaxRenderSize();
  const targetW = Math.max(1, Math.min(maxGpuSize, Math.round(options.width)));
  const targetH = Math.max(1, Math.min(maxGpuSize, Math.round(options.height)));

  const {
    renderer,
    scene,
    perspCamera,
    orthoCamera,
    activeCamera,
    orthoHalfHeight,
    theme,
    depthCueing,
    depthFog,
    silhouetteMaterial,
    selectedHighlightMaterial,
    measureHighlightMaterial,
    unitCellEdgeMaterial,
    selectedHighlightMesh,
    highlightGroup,
    measurementLine,
    measurementAtoms,
    scratchVecA,
  } = snapshotCtx;

  // Save live renderer & camera state
  const origSize = new THREE.Vector2();
  renderer.getSize(origSize);
  const origPixelRatio = renderer.getPixelRatio();
  const origClearColor = new THREE.Color();
  renderer.getClearColor(origClearColor);
  const origClearAlpha = renderer.getClearAlpha();
  const origBackground = scene.background;
  const origFog = scene.fog;
  const origFogColorHex = depthFog.color.getHex();
  const origFogNear = depthFog.near;
  const origFogFar = depthFog.far;
  const origSilhouetteColorHex = silhouetteMaterial.color.getHex();
  const origSelectedColorHex = selectedHighlightMaterial.color.getHex();
  const origMeasureColorHex = measureHighlightMaterial.color.getHex();
  const origUnitCellEdgeColorHex = unitCellEdgeMaterial.color.getHex();
  const origUnitCellEdgeOpacity = unitCellEdgeMaterial.opacity;

  const origPerspAspect = perspCamera.aspect;
  const origOrthoLeft = orthoCamera.left;
  const origOrthoRight = orthoCamera.right;
  const origOrthoTop = orthoCamera.top;
  const origOrthoBottom = orthoCamera.bottom;

  const origSelectedVis = selectedHighlightMesh?.visible ?? true;
  const origMeasureHighlightVis = highlightGroup.visible;
  const origMeasureLineVis = measurementLine?.visible ?? true;
  const liveEffectiveHeight = snapshotCtx.getEffectiveVisibleHeight(Math.max(1, origSize.y));
  const snapshotResolutionScale = computeSnapshotResolutionScale(targetH, liveEffectiveHeight);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = targetW;
  outCanvas.height = targetH;

  try {
    const ctx = outCanvas.getContext('2d');
    if (!ctx) {
      throw new Error('Unable to create 2D canvas context for PNG export.');
    }

    try {
      renderer.setPixelRatio(1);
      renderer.setSize(targetW, targetH, false);

      // Sync both cameras to target output aspect ratio (full-frame without live mobile sheet offset)
      const targetAspect = targetW / targetH;
      perspCamera.clearViewOffset();
      perspCamera.aspect = targetAspect;
      perspCamera.updateProjectionMatrix();

      orthoCamera.clearViewOffset();
      orthoCamera.left = -orthoHalfHeight * targetAspect;
      orthoCamera.right = orthoHalfHeight * targetAspect;
      orthoCamera.top = orthoHalfHeight;
      orthoCamera.bottom = -orthoHalfHeight;
      orthoCamera.updateProjectionMatrix();

      if (options.background === 'transparent') {
        scene.background = null;
        renderer.setClearColor(0x000000, 0);
      } else if (options.background === 'white') {
        scene.background = new THREE.Color(0xffffff);
        renderer.setClearColor(0xffffff, 1);
        const lightOutlineColors = getOutlineThemeColors('light');
        const lightEdgeStyle = getUnitCellEdgeStyle('light');
        silhouetteMaterial.color.setHex(lightOutlineColors.silhouette);
        selectedHighlightMaterial.color.setHex(lightOutlineColors.selection);
        measureHighlightMaterial.color.setHex(lightOutlineColors.measurement);
        unitCellEdgeMaterial.color.setHex(lightEdgeStyle.color);
        unitCellEdgeMaterial.opacity = lightEdgeStyle.opacity;
      } else {
        scene.background = origBackground;
        renderer.setClearColor(theme === 'dark' ? DARK_VIEWPORT_BG : LIGHT_VIEWPORT_BG, 1);
      }

      // Isolate or synchronize depth-cueing fog for snapshot background mode
      const snapshotFogHex = resolveSnapshotFogColor(depthCueing, options.background, theme);
      if (snapshotFogHex === null) {
        scene.fog = null;
      } else {
        depthFog.color.setHex(snapshotFogHex);
        snapshotCtx.updateDepthFogRange();
        scene.fog = depthFog;
      }

      if (selectedHighlightMesh) {
        selectedHighlightMesh.visible = options.includeSelection;
      }
      highlightGroup.visible = options.includeMeasurements;
      if (measurementLine) {
        measurementLine.visible = options.includeMeasurements;
      }

      snapshotCtx.syncKeyLightWithCamera();
      snapshotCtx.updateOutlineMatricesForCamera(targetH, snapshotResolutionScale);
      renderer.render(scene, activeCamera);

      ctx.clearRect(0, 0, targetW, targetH);
      ctx.drawImage(renderer.domElement, 0, 0, targetW, targetH);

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

      if (options.includeMeasurements && measurementAtoms.length > 0) {
        drawMeasurementOverlaysToContext(
          ctx,
          targetW,
          targetH,
          transparentBg,
          measurementAtoms,
          activeCamera,
          scratchVecA,
        );
      }
    } finally {
      // Unconditionally restore live viewport state (including any active mobile sheet view offset)
      renderer.setPixelRatio(origPixelRatio);
      renderer.setSize(Math.max(1, origSize.x), Math.max(1, origSize.y), false);
      renderer.setClearColor(origClearColor, origClearAlpha);
      scene.background = origBackground;
      depthFog.color.setHex(origFogColorHex);
      depthFog.near = origFogNear;
      depthFog.far = origFogFar;
      scene.fog = origFog;
      silhouetteMaterial.color.setHex(origSilhouetteColorHex);
      selectedHighlightMaterial.color.setHex(origSelectedColorHex);
      measureHighlightMaterial.color.setHex(origMeasureColorHex);
      unitCellEdgeMaterial.color.setHex(origUnitCellEdgeColorHex);
      unitCellEdgeMaterial.opacity = origUnitCellEdgeOpacity;

      perspCamera.aspect = origPerspAspect;
      orthoCamera.left = origOrthoLeft;
      orthoCamera.right = origOrthoRight;
      orthoCamera.top = origOrthoTop;
      orthoCamera.bottom = origOrthoBottom;
      snapshotCtx.applyCameraProjection(Math.max(1, origSize.x), Math.max(1, origSize.y));

      if (selectedHighlightMesh) {
        selectedHighlightMesh.visible = origSelectedVis;
      }
      highlightGroup.visible = origMeasureHighlightVis;
      if (measurementLine) {
        measurementLine.visible = origMeasureLineVis;
      }

      snapshotCtx.syncKeyLightWithCamera();
      snapshotCtx.syncDynamicVisualsAfterRestore();
      if (!snapshotCtx.isContextUnavailable()) {
        renderer.render(scene, activeCamera);
        snapshotCtx.requestRender();
      }
    }

    return await new Promise<Blob>((resolve, reject) => {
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
  } finally {
    outCanvas.width = 0;
    outCanvas.height = 0;
  }
}
