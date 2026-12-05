/**
 * Lightweight 2D Canvas crystallographic axis gizmo (a, b, c).
 *
 * Projects real (potentially non-orthogonal) lattice unit vectors through the
 * inverse of the main camera quaternion, partitions back (z < 0) and front (z >= 0)
 * axes around the central origin dot (Painter's Algorithm), applies continuous
 * linear depth shading and subtle depth scaling, smooths label extrusion near
 * zero 2D projection, and derives arm length strictly from the inner disc radius
 * so no glyph or stroke halo ever overflows at any rotation angle.
 *
 * Both live DPR-scaled rendering (`render`) and offscreen high-resolution PNG
 * compositing (`renderToContext`) share this exact single pipeline.
 */
import * as THREE from 'three';
import { norm3, type Mat3 } from '../core';
import type { ThemeMode } from '../viewer';

interface AxisDescriptor {
  readonly label: 'a' | 'b' | 'c';
  readonly color: string;
  readonly unit: THREE.Vector3;
}

export interface AxisGizmoRect {
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

export interface AxisGizmoRenderOptions {
  readonly transparentBg?: boolean;
}

export interface AxisGizmoMetrics {
  readonly size: number;
  readonly scale: number;
  readonly cx: number;
  readonly cy: number;
  readonly discRadius: number;
  readonly borderWidth: number;
  readonly innerRadius: number;
  readonly innerPadding: number;
  readonly fontPx: number;
  readonly labelHaloWidth: number;
  readonly maxHaloHalf: number;
  readonly labelRadius: number;
  readonly maxLabelCenterRadius: number;
  readonly baseTipRadius: number;
  readonly maxTipRadius: number;
  readonly baseLineWidth: number;
  readonly originRadius: number;
  readonly labelOffset: number;
  readonly armLength: number;
}

export interface AxisDepthStyle {
  readonly depthWeight: number;
  readonly depthScale: number;
  readonly shaftAlpha: number;
  readonly labelAlpha: number;
  readonly tipRadius: number;
  readonly lineWidth: number;
}

export interface AxisLabelPosition {
  readonly ex: number;
  readonly ey: number;
  readonly lx: number;
  readonly ly: number;
  readonly len2d: number;
  readonly extrudeFactor: number;
}

export interface PartitionedAxes<T extends { readonly z: number }> {
  readonly back: readonly T[];
  readonly front: readonly T[];
}

export const AXIS_GIZMO_LOGICAL_SIZE = 88;
export const AXIS_GIZMO_ZERO_PROJ_RAMP = 0.24;
export const AXIS_GIZMO_DEPTH_SCALE_MIN = 0.85;
export const AXIS_GIZMO_DEPTH_SCALE_MAX = 1.1;

const OPAQUE_SHAFT_ALPHA_MIN = 0.25;
const OPAQUE_LABEL_ALPHA_MIN = 0.42;
const TRANSPARENT_SHAFT_ALPHA_MIN = 0.38;
const TRANSPARENT_LABEL_ALPHA_MIN = 0.55;
const ZERO_PROJ_EPSILON = 1e-6;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function lerp(min: number, max: number, t: number): number {
  return min + (max - min) * t;
}

/**
 * Computes proportional precision-instrument layout metrics for a given square
 * canvas size. Derives `armLength` backwards from the backing disc's inner
 * radius minus padding, glyph + halo circumradius, and tip-to-label offset so
 * no symbol or letter can touch or overflow the circular boundary at any angle.
 *
 * Uses the worst-case (transparent export) halo half-width in the safe radius
 * budget so live viewport and transparent PNG snapshots share identical arm lengths.
 */
export function computeAxisGizmoMetrics(
  size: number,
  transparentBg = false,
): AxisGizmoMetrics {
  const safeSize = Math.max(size, 16);
  const scale = safeSize / AXIS_GIZMO_LOGICAL_SIZE;
  const cx = safeSize * 0.5;
  const cy = safeSize * 0.5;

  const discRadius = safeSize * 0.46;
  const borderWidth = Math.max(1, 1 * scale);
  const innerRadius = discRadius - borderWidth * 0.5;
  const innerPadding = 2.5 * scale;

  const fontPx = Math.max(9, Math.round(11 * scale));
  const transparentHaloWidth = Math.max(2.0, 2.8 * scale);
  const opaqueHaloWidth = Math.max(1.8, 2.2 * scale);
  const labelHaloWidth = transparentBg ? transparentHaloWidth : opaqueHaloWidth;
  const maxHaloHalf = transparentHaloWidth * 0.5;

  // Lowercase bold monospace glyphs ('a', 'b', 'c') fit well within 0.54 * fontPx circumradius
  const labelRadius = fontPx * 0.54 + maxHaloHalf;
  const maxLabelCenterRadius = Math.max(0, innerRadius - innerPadding - labelRadius);

  const baseTipRadius = 2.5 * scale;
  const maxTipRadius = baseTipRadius * AXIS_GIZMO_DEPTH_SCALE_MAX;
  const baseLineWidth = 2.0 * scale;
  const originRadius = 2.3 * scale;

  // Tip center to label center radial separation when axis lies in the screen plane
  const tipToLabelGap = 1.65 * scale;
  const glyphRadialHalf = fontPx * 0.4;
  const labelOffset = maxTipRadius + tipToLabelGap + glyphRadialHalf;

  const armLength = Math.max(4 * scale, maxLabelCenterRadius - labelOffset);

  return {
    size: safeSize,
    scale,
    cx,
    cy,
    discRadius,
    borderWidth,
    innerRadius,
    innerPadding,
    fontPx,
    labelHaloWidth,
    maxHaloHalf,
    labelRadius,
    maxLabelCenterRadius,
    baseTipRadius,
    maxTipRadius,
    baseLineWidth,
    originRadius,
    labelOffset,
    armLength,
  };
}

/**
 * Maps camera-space Z depth in [-1, 1] linearly to continuous shaft/tip alpha,
 * higher-floor label alpha, and subtle tip/stroke depth scaling (0.85x -> 1.10x).
 */
export function computeAxisDepthStyle(
  z: number,
  transparentBg: boolean,
  metrics: Pick<AxisGizmoMetrics, 'baseTipRadius' | 'baseLineWidth'>,
): AxisDepthStyle {
  const clampedZ = clamp(z, -1, 1);
  const depthWeight = (clampedZ + 1) * 0.5;
  const depthScale = lerp(
    AXIS_GIZMO_DEPTH_SCALE_MIN,
    AXIS_GIZMO_DEPTH_SCALE_MAX,
    depthWeight,
  );

  const shaftMin = transparentBg ? TRANSPARENT_SHAFT_ALPHA_MIN : OPAQUE_SHAFT_ALPHA_MIN;
  const labelMin = transparentBg ? TRANSPARENT_LABEL_ALPHA_MIN : OPAQUE_LABEL_ALPHA_MIN;

  return {
    depthWeight,
    depthScale,
    shaftAlpha: lerp(shaftMin, 1.0, depthWeight),
    labelAlpha: lerp(labelMin, 1.0, depthWeight),
    tipRadius: metrics.baseTipRadius * depthScale,
    lineWidth: metrics.baseLineWidth * depthScale,
  };
}

/**
 * Computes endpoint and label coordinates with C1-smooth smoothstep extrusion
 * decay near zero 2D projection (e.g. when viewing along +c / -c), preventing
 * direction-vector jitter while keeping letters anchored cleanly on the tip dot.
 */
export function computeAxisLabelPosition(
  cx: number,
  cy: number,
  x: number,
  y: number,
  metrics: Pick<AxisGizmoMetrics, 'armLength' | 'labelOffset'>,
): AxisLabelPosition {
  const ex = cx + x * metrics.armLength;
  const ey = cy - y * metrics.armLength;
  const len2d = Math.hypot(x, y);

  if (len2d <= ZERO_PROJ_EPSILON) {
    return {
      ex,
      ey,
      lx: ex,
      ly: ey,
      len2d,
      extrudeFactor: 0,
    };
  }

  const u = clamp(len2d / AXIS_GIZMO_ZERO_PROJ_RAMP, 0, 1);
  const extrudeFactor = u * u * (3 - 2 * u);
  const offset = metrics.labelOffset * extrudeFactor;

  return {
    ex,
    ey,
    lx: ex + (x / len2d) * offset,
    ly: ey - (y / len2d) * offset,
    len2d,
    extrudeFactor,
  };
}

/**
 * Splits projected axes into back-facing (z < 0) and front-facing (z >= 0) groups,
 * each sorted ascending by Z for exact Painter's Algorithm occlusion around the origin.
 */
export function partitionAxesByDepth<T extends { readonly z: number }>(
  items: readonly T[],
): PartitionedAxes<T> {
  const back: T[] = [];
  const front: T[] = [];

  for (const item of items) {
    if (item.z < 0) {
      back.push(item);
    } else {
      front.push(item);
    }
  }

  back.sort((p, q) => p.z - q.z);
  front.sort((p, q) => p.z - q.z);

  return { back, front };
}

interface ProjectedAxis {
  readonly label: 'a' | 'b' | 'c';
  readonly color: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export class AxisGizmo {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private axes: readonly AxisDescriptor[] = [
    { label: 'a', color: '#ef4444', unit: new THREE.Vector3(1, 0, 0) },
    { label: 'b', color: '#22c55e', unit: new THREE.Vector3(0, 1, 0) },
    { label: 'c', color: '#3b82f6', unit: new THREE.Vector3(0, 0, 1) },
  ];
  private theme: ThemeMode = 'dark';
  private readonly invQuat = new THREE.Quaternion();
  private readonly scratch = new THREE.Vector3();
  private lastQuat = new THREE.Quaternion();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.syncBackingStore();
  }

  private syncBackingStore(): number {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixelSize = Math.round(AXIS_GIZMO_LOGICAL_SIZE * dpr);
    if (this.canvas.width !== pixelSize || this.canvas.height !== pixelSize) {
      this.canvas.width = pixelSize;
      this.canvas.height = pixelSize;
      this.canvas.style.width = `${AXIS_GIZMO_LOGICAL_SIZE}px`;
      this.canvas.style.height = `${AXIS_GIZMO_LOGICAL_SIZE}px`;
    }
    return dpr;
  }

  public setLattice(lattice: Mat3): void {
    const toUnit = (
      row: readonly [number, number, number],
      fallback: THREE.Vector3,
    ): THREE.Vector3 => {
      const len = norm3(row);
      if (len < 1e-12) return fallback.clone();
      return new THREE.Vector3(row[0] / len, row[1] / len, row[2] / len);
    };

    this.axes = [
      { label: 'a', color: '#ef4444', unit: toUnit(lattice[0], new THREE.Vector3(1, 0, 0)) },
      { label: 'b', color: '#22c55e', unit: toUnit(lattice[1], new THREE.Vector3(0, 1, 0)) },
      { label: 'c', color: '#3b82f6', unit: toUnit(lattice[2], new THREE.Vector3(0, 0, 1)) },
    ];
    this.render(this.lastQuat);
  }

  public setTheme(theme: ThemeMode): void {
    this.theme = theme;
    this.render(this.lastQuat);
  }

  public render(cameraQuaternion: THREE.Quaternion): void {
    this.lastQuat.copy(cameraQuaternion);
    const ctx = this.ctx;
    if (!ctx) return;

    const dpr = this.syncBackingStore();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, AXIS_GIZMO_LOGICAL_SIZE, AXIS_GIZMO_LOGICAL_SIZE);
    this.renderToContext(
      ctx,
      { x: 0, y: 0, size: AXIS_GIZMO_LOGICAL_SIZE },
      { transparentBg: false },
    );
  }

  private drawOriginDot(
    ctx: CanvasRenderingContext2D,
    metrics: AxisGizmoMetrics,
    transparentBg: boolean,
  ): void {
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(metrics.cx, metrics.cy, metrics.originRadius, 0, Math.PI * 2);
    if (transparentBg) {
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.lineWidth = 1.8 * metrics.scale;
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
    } else {
      ctx.fillStyle = this.theme === 'dark' ? '#cbd5e1' : '#334155';
      ctx.fill();
    }
    ctx.restore();
  }

  private drawAxisItem(
    ctx: CanvasRenderingContext2D,
    item: ProjectedAxis,
    metrics: AxisGizmoMetrics,
    transparentBg: boolean,
  ): void {
    const style = computeAxisDepthStyle(item.z, transparentBg, metrics);
    const pos = computeAxisLabelPosition(metrics.cx, metrics.cy, item.x, item.y, metrics);

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = style.shaftAlpha;

    if (transparentBg) {
      // High-contrast outline halo behind axis shaft for legibility on any background
      ctx.beginPath();
      ctx.moveTo(metrics.cx, metrics.cy);
      ctx.lineTo(pos.ex, pos.ey);
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.78)';
      ctx.lineWidth = style.lineWidth + 2.0 * metrics.scale;
      ctx.stroke();
    }

    // Axis shaft
    ctx.beginPath();
    ctx.moveTo(metrics.cx, metrics.cy);
    ctx.lineTo(pos.ex, pos.ey);
    ctx.strokeStyle = item.color;
    ctx.lineWidth = style.lineWidth;
    ctx.stroke();

    // Tip dot
    ctx.beginPath();
    ctx.arc(pos.ex, pos.ey, style.tipRadius, 0, Math.PI * 2);
    if (transparentBg) {
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.82)';
      ctx.lineWidth = 1.6 * metrics.scale;
      ctx.stroke();
    }
    ctx.fillStyle = item.color;
    ctx.fill();

    // Endpoint letter label with dedicated higher linear depth floor and crisp contour halo
    ctx.globalAlpha = style.labelAlpha;
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    ctx.strokeStyle = transparentBg
      ? 'rgba(15, 23, 42, 0.88)'
      : this.theme === 'dark'
        ? 'rgba(18, 22, 27, 0.92)'
        : 'rgba(255, 255, 255, 0.94)';
    ctx.lineWidth = metrics.labelHaloWidth;
    ctx.strokeText(item.label, pos.lx, pos.ly);

    ctx.fillStyle = item.color;
    ctx.fillText(item.label, pos.lx, pos.ly);
    ctx.restore();
  }

  /**
   * Draws the axis gizmo onto any 2D Canvas context at arbitrary scale.
   * Shares identical safe-radius geometry, Painter's Algorithm layering around
   * the origin, continuous linear depth shading, and zero-projection smoothing
   * between the live viewport and high-resolution PNG snapshots.
   */
  public renderToContext(
    ctx: CanvasRenderingContext2D,
    rect: AxisGizmoRect,
    options?: AxisGizmoRenderOptions,
  ): void {
    const transparentBg = options?.transparentBg === true;
    const metrics = computeAxisGizmoMetrics(rect.size, transparentBg);

    ctx.save();
    ctx.translate(rect.x, rect.y);

    // Backing circular disc omitted in transparent snapshot mode
    if (!transparentBg) {
      ctx.beginPath();
      ctx.arc(metrics.cx, metrics.cy, metrics.discRadius, 0, Math.PI * 2);
      ctx.fillStyle =
        this.theme === 'dark' ? 'rgba(18, 22, 27, 0.82)' : 'rgba(255, 255, 255, 0.88)';
      ctx.fill();
      ctx.lineWidth = metrics.borderWidth;
      ctx.strokeStyle =
        this.theme === 'dark' ? 'rgba(148, 163, 184, 0.25)' : 'rgba(74, 86, 104, 0.28)';
      ctx.stroke();
    }

    this.invQuat.copy(this.lastQuat).invert();

    const projected: ProjectedAxis[] = this.axes.map((axis) => {
      this.scratch.copy(axis.unit).applyQuaternion(this.invQuat);
      return {
        label: axis.label,
        color: axis.color,
        x: this.scratch.x,
        y: this.scratch.y,
        z: this.scratch.z,
      };
    });

    const { back, front } = partitionAxesByDepth(projected);

    ctx.font = `600 ${metrics.fontPx}px "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Layer 1: Back-facing axes (z < 0), far to near
    for (const item of back) {
      this.drawAxisItem(ctx, item, metrics, transparentBg);
    }

    // Layer 2: Center origin dot (z = 0)
    this.drawOriginDot(ctx, metrics, transparentBg);

    // Layer 3: Front-facing axes (z >= 0), near-origin to frontmost
    for (const item of front) {
      this.drawAxisItem(ctx, item, metrics, transparentBg);
    }

    ctx.restore();
  }
}
