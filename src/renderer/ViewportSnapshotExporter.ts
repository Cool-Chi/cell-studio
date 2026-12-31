/**
 * Stateless high-resolution PNG snapshot exporter and 2D measurement overlay
 * compositor for `CrystalViewport`.
 *
 * Lifecycle & memory contract:
 * - Unconditionally restores live WebGL renderer, camera, fog, material colors,
 *   and highlight/overlay visibility inside `finally`.
 * - Suppresses 1px WebGL measurement lines during capture and draws resolution-scaled
 *   2D dashed lines, 3D-projected angle arcs, and >= 13px labels on the 2D canvas.
 * - Immediately zeros offscreen `<canvas>` dimensions (`width = height = 0`)
 *   after `toBlob()` settles to release mobile WebKit/IOSurface bitmap memory (ADR-065).
 * - Zero React or UI imports.
 */
import * as THREE from 'three';
import {
  buildMeasurementLabelDescriptors,
  formatAngleLabel,
  formatDistanceLabel,
  measureAngle,
  measureDistance,
  type RenderAtomInstance,
  type ResolvedMeasurement,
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
  readonly includeHighlights?: boolean;
}

export interface MeasurementSnapshotOverlayInput {
  readonly resolvedMeasurements: readonly ResolvedMeasurement[];
  readonly pendingAtoms: readonly RenderAtomInstance[];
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
  readonly measurementGroup?: THREE.Group | null;
  readonly highlightAngleGroup?: THREE.Group | null;
  readonly measurementLine: THREE.Line | null;
  readonly measurementAtoms: readonly RenderAtomInstance[];
  readonly resolvedMeasurements?: readonly ResolvedMeasurement[];
  readonly pendingMeasurementAtoms?: readonly RenderAtomInstance[];
  readonly isHighlightsVisible?: () => boolean;
  readonly setHighlightsVisible?: (visible: boolean) => void;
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

function isMultiMeasurementInput(
  input: readonly RenderAtomInstance[] | MeasurementSnapshotOverlayInput,
): input is MeasurementSnapshotOverlayInput {
  return !Array.isArray(input);
}

export function drawMeasurementOverlaysToContext(
  ctx: CanvasRenderingContext2D,
  targetW: number,
  targetH: number,
  transparentBg: boolean,
  measurementInput: readonly RenderAtomInstance[] | MeasurementSnapshotOverlayInput,
  activeCamera: THREE.Camera,
  scratchVec: THREE.Vector3,
): void {
  const isMulti = isMultiMeasurementInput(measurementInput);
  if (isMulti) {
    if (
      measurementInput.resolvedMeasurements.length === 0 &&
      measurementInput.pendingAtoms.length === 0
    ) {
      return;
    }
  } else if (measurementInput.length === 0) {
    return;
  }

  const scale = Math.max(0.85, Math.min(3.2, Math.min(targetW, targetH) / 720));
  const badgeFontPx = Math.max(13, Math.round(13 * scale));
  const markerFontPx = Math.max(13, Math.round(13 * scale));
  const markerRadius = Math.max(11, Math.round(11 * scale));

  const project = (x: number, y: number, z: number) => {
    scratchVec.set(x, y, z).project(activeCamera);
    return {
      x: (scratchVec.x * 0.5 + 0.5) * targetW,
      y: (-scratchVec.y * 0.5 + 0.5) * targetH,
      visible: scratchVec.z >= -1 && scratchVec.z <= 1,
    };
  };

  const canStroke2dPaths =
    typeof ctx.moveTo === 'function' && typeof ctx.lineTo === 'function';

  const drawProjectedDashedSegment = (
    a: readonly [number, number, number],
    b: readonly [number, number, number],
  ): void => {
    if (!canStroke2dPaths) return;
    const p0 = project(a[0], a[1], a[2]);
    const p1 = project(b[0], b[1], b[2]);
    if (!p0.visible && !p1.visible) return;

    const dash = [7 * scale, 4.5 * scale];
    const strokeWidth = Math.max(1.8, 2.2 * scale);

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (typeof ctx.setLineDash === 'function') {
      ctx.setLineDash(dash);
    }
    // Subtle dark halo under amber dashed line for legibility on white & transparent backgrounds
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.lineWidth = strokeWidth + Math.max(1.4, 1.6 * scale);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = strokeWidth;
    ctx.stroke();
    ctx.restore();
  };

  const drawProjectedArc = (arcPoints: readonly (readonly [number, number, number])[]): void => {
    if (!canStroke2dPaths || arcPoints.length < 2) return;
    const projected: Array<{ readonly x: number; readonly y: number; readonly visible: boolean }> =
      [];
    let anyVisible = false;
    for (let i = 0; i < arcPoints.length; i += 1) {
      const pt = arcPoints[i]!;
      const p = project(pt[0], pt[1], pt[2]);
      if (p.visible) anyVisible = true;
      projected.push(p);
    }
    if (!anyVisible) return;

    const strokeWidth = Math.max(1.6, 2.0 * scale);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (typeof ctx.setLineDash === 'function') {
      ctx.setLineDash([]);
    }

    const traceArc = (): void => {
      ctx.beginPath();
      ctx.moveTo(projected[0]!.x, projected[0]!.y);
      for (let i = 1; i < projected.length; i += 1) {
        ctx.lineTo(projected[i]!.x, projected[i]!.y);
      }
    };

    traceArc();
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.lineWidth = strokeWidth + Math.max(1.4, 1.5 * scale);
    ctx.stroke();

    traceArc();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = strokeWidth;
    ctx.stroke();
    ctx.restore();
  };

  const drawPointMarker = (text: string, x: number, y: number): void => {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, markerRadius, 0, Math.PI * 2);
    ctx.fillStyle = '#f59e0b';
    ctx.fill();
    ctx.lineWidth = Math.max(1.2, 1.5 * scale);
    ctx.strokeStyle = transparentBg ? 'rgba(15, 23, 42, 0.85)' : '#fcd34d';
    ctx.stroke();
    ctx.font = `700 ${markerFontPx}px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#020617';
    ctx.fillText(text, x, y);
    ctx.restore();
  };

  const drawBadgeText = (
    text: string,
    x: number,
    y: number,
    accentColor: string,
  ): void => {
    ctx.save();
    ctx.font = `600 ${badgeFontPx}px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace`;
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
      const boxH = badgeFontPx + padY * 2;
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

  if (isMulti) {
    const { resolvedMeasurements, pendingAtoms } = measurementInput;

    // 1. Resolution-scaled 2D dashed lines and 3D-projected angle arcs
    for (let i = 0; i < resolvedMeasurements.length; i += 1) {
      const rec = resolvedMeasurements[i]!;
      if (rec.kind === 'distance') {
        drawProjectedDashedSegment(rec.atoms[0].cart, rec.atoms[1].cart);
      } else {
        drawProjectedDashedSegment(rec.atoms[0].cart, rec.atoms[1].cart);
        drawProjectedDashedSegment(rec.atoms[1].cart, rec.atoms[2].cart);
        if (rec.arcPoints.length >= 2) {
          drawProjectedArc(rec.arcPoints);
        }
      }
    }

    if (pendingAtoms.length >= 2) {
      for (let i = 0; i + 1 < pendingAtoms.length; i += 1) {
        drawProjectedDashedSegment(pendingAtoms[i]!.cart, pendingAtoms[i + 1]!.cart);
      }
    }

    // 2. Shared headless label descriptors (point markers only for pending; angle-only for angle records)
    const descriptors = buildMeasurementLabelDescriptors(resolvedMeasurements, pendingAtoms);
    for (let i = 0; i < descriptors.length; i += 1) {
      const desc = descriptors[i]!;
      const p = project(desc.worldPosition[0], desc.worldPosition[1], desc.worldPosition[2]);
      if (!p.visible) continue;
      const py = p.y + desc.screenOffsetY * scale;
      if (desc.kind === 'point') {
        drawPointMarker(desc.text, p.x, py);
      } else if (desc.kind === 'distance') {
        drawBadgeText(desc.text, p.x, py, '#fcd34d');
      } else {
        drawBadgeText(desc.text, p.x, py, '#7dd3fc');
      }
    }
    return;
  }

  // Legacy single-sequence array compatibility path
  const pts = measurementInput;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    if (!a) continue;
    const p = project(a.cart[0], a.cart[1], a.cart[2]);
    if (!p.visible) continue;
    drawPointMarker(`${i + 1}`, p.x, p.y - 16 * scale);
  }

  const pt0 = pts[0];
  const pt1 = pts[1];
  const pt2 = pts[2];

  if (pt0 && pt1) {
    const d12 = measureDistance(pt0, pt1);
    const p = project(d12.midpoint[0], d12.midpoint[1], d12.midpoint[2]);
    if (p.visible) {
      drawBadgeText(formatDistanceLabel(d12.distance), p.x, p.y, '#fcd34d');
    }
  }

  if (pt0 && pt1 && pt2 && pts.length === 3) {
    const d23 = measureDistance(pt1, pt2);
    const p23 = project(d23.midpoint[0], d23.midpoint[1], d23.midpoint[2]);
    if (p23.visible) {
      drawBadgeText(formatDistanceLabel(d23.distance), p23.x, p23.y, '#fcd34d');
    }

    const ang = measureAngle(pt0, pt1, pt2);
    const pAngle = project(pt1.cart[0], pt1.cart[1], pt1.cart[2]);
    if (pAngle.visible) {
      drawBadgeText(formatAngleLabel(ang), pAngle.x, pAngle.y + 22 * scale, '#7dd3fc');
    }
  }
}

/**
 * Captures a high-resolution PNG snapshot without permanently enabling preserveDrawingBuffer.
 * Synchronizes both camera aspect ratios to targetW / targetH, composites AxisGizmo and
 * measurement overlays proportionally, and unconditionally restores live renderer state.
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
    measurementGroup,
    highlightAngleGroup,
    measurementLine,
    measurementAtoms,
    resolvedMeasurements,
    pendingMeasurementAtoms,
    scratchVecA,
  } = snapshotCtx;

  const useMultiPayload =
    resolvedMeasurements !== undefined || pendingMeasurementAtoms !== undefined;
  const resolvedList = resolvedMeasurements ?? [];
  const pendingList = pendingMeasurementAtoms ?? [];
  const hasMeasurementsToDraw = useMultiPayload
    ? resolvedList.length > 0 || pendingList.length > 0
    : measurementAtoms.length > 0;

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
  const origMeasureGroupVis = measurementGroup?.visible ?? true;
  const origMeasureLineVis = measurementLine?.visible ?? true;
  const origHighlightsVis = snapshotCtx.isHighlightsVisible?.() ?? true;
  const origHighlightAngleGroupVis = highlightAngleGroup?.visible ?? true;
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

      const includeHighlights = options.includeHighlights ?? true;
      snapshotCtx.setHighlightsVisible?.(includeHighlights);
      if (highlightAngleGroup) {
        highlightAngleGroup.visible = includeHighlights;
      }

      // Suppress WebGL 1px measurement lines when 2D Canvas draws scaled lines/arcs (Q4 Option 1)
      if (measurementGroup) {
        measurementGroup.visible = false;
      }
      if (measurementLine) {
        measurementLine.visible = useMultiPayload ? false : options.includeMeasurements;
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

      if (options.includeMeasurements && hasMeasurementsToDraw) {
        drawMeasurementOverlaysToContext(
          ctx,
          targetW,
          targetH,
          transparentBg,
          useMultiPayload
            ? { resolvedMeasurements: resolvedList, pendingAtoms: pendingList }
            : measurementAtoms,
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
      snapshotCtx.setHighlightsVisible?.(origHighlightsVis);
      if (highlightAngleGroup) {
        highlightAngleGroup.visible = origHighlightAngleGroupVis;
      }
      if (measurementGroup) {
        measurementGroup.visible = origMeasureGroupVis;
      }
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
