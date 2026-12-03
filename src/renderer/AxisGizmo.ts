/**
 * Lightweight 2D Canvas crystallographic axis gizmo (a, b, c).
 *
 * Projects real (potentially non-orthogonal) lattice unit vectors through the
 * inverse of the main camera quaternion, sorts by camera-space Z depth
 * (Painter's Algorithm), and applies DPR scaling (capped at 2) to stay razor sharp.
 * Also supports proportional offscreen rendering via `renderToContext` for
 * publication-grade high-resolution PNG snapshots.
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

const LOGICAL_SIZE = 88;
const ARM_LENGTH = 29;
const LABEL_OFFSET = 9;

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
    const pixelSize = Math.round(LOGICAL_SIZE * dpr);
    if (this.canvas.width !== pixelSize || this.canvas.height !== pixelSize) {
      this.canvas.width = pixelSize;
      this.canvas.height = pixelSize;
      this.canvas.style.width = `${LOGICAL_SIZE}px`;
      this.canvas.style.height = `${LOGICAL_SIZE}px`;
    }
    return dpr;
  }

  public setLattice(lattice: Mat3): void {
    const toUnit = (row: readonly [number, number, number], fallback: THREE.Vector3): THREE.Vector3 => {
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
    ctx.clearRect(0, 0, LOGICAL_SIZE, LOGICAL_SIZE);
    this.renderToContext(ctx, { x: 0, y: 0, size: LOGICAL_SIZE }, { transparentBg: false });
  }

  /**
   * Draws the axis gizmo onto any 2D Canvas context at arbitrary scale.
   * When `transparentBg` is true, omits the circular backdrop and adds high-contrast
   * rounded outlines (strokeText before fillText) for legibility on both white papers and dark slides.
   */
  public renderToContext(
    ctx: CanvasRenderingContext2D,
    rect: AxisGizmoRect,
    options?: AxisGizmoRenderOptions,
  ): void {
    const size = Math.max(rect.size, 16);
    const scale = size / LOGICAL_SIZE;
    const transparentBg = options?.transparentBg === true;

    ctx.save();
    ctx.translate(rect.x, rect.y);

    const cx = size * 0.5;
    const cy = size * 0.5;
    const armLength = ARM_LENGTH * scale;
    const labelOffset = LABEL_OFFSET * scale;

    // Backing disc omitted in transparent snapshot mode
    if (!transparentBg) {
      ctx.beginPath();
      ctx.arc(cx, cy, size * 0.46, 0, Math.PI * 2);
      ctx.fillStyle =
        this.theme === 'dark' ? 'rgba(15, 23, 42, 0.78)' : 'rgba(248, 250, 252, 0.84)';
      ctx.fill();
      ctx.lineWidth = Math.max(1, 1 * scale);
      ctx.strokeStyle =
        this.theme === 'dark' ? 'rgba(148, 163, 184, 0.25)' : 'rgba(100, 116, 139, 0.28)';
      ctx.stroke();
    }

    this.invQuat.copy(this.lastQuat).invert();

    const projected = this.axes.map((axis) => {
      this.scratch.copy(axis.unit).applyQuaternion(this.invQuat);
      return {
        label: axis.label,
        color: axis.color,
        x: this.scratch.x,
        y: this.scratch.y,
        z: this.scratch.z,
      };
    });

    // Painter's algorithm: sort far-to-near along camera-space Z
    projected.sort((p, q) => p.z - q.z);

    // Origin dot
    ctx.beginPath();
    ctx.arc(cx, cy, 2.6 * scale, 0, Math.PI * 2);
    if (transparentBg) {
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.lineWidth = 2.0 * scale;
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
    } else {
      ctx.fillStyle = this.theme === 'dark' ? '#cbd5e1' : '#334155';
      ctx.fill();
    }

    const fontPx = Math.max(9, Math.round(11 * scale));
    ctx.font = `600 ${fontPx}px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const item of projected) {
      const ex = cx + item.x * armLength;
      const ey = cy - item.y * armLength;
      const depthAlpha = item.z < -0.15 ? (transparentBg ? 0.72 : 0.55) : 1.0;
      const lineWidth = (item.z < -0.15 ? 1.75 : 2.25) * scale;

      ctx.save();
      ctx.globalAlpha = depthAlpha;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (transparentBg) {
        // High-contrast outline halo behind axis shaft
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(ex, ey);
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.75)';
        ctx.lineWidth = lineWidth + 2.0 * scale;
        ctx.stroke();
      }

      // Axis line
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(ex, ey);
      ctx.strokeStyle = item.color;
      ctx.lineWidth = lineWidth;
      ctx.stroke();

      // Tip dot
      ctx.beginPath();
      ctx.arc(ex, ey, 2.75 * scale, 0, Math.PI * 2);
      if (transparentBg) {
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.8)';
        ctx.lineWidth = 1.6 * scale;
        ctx.stroke();
      }
      ctx.fillStyle = item.color;
      ctx.fill();

      // Endpoint letter label
      const len2d = Math.hypot(item.x, item.y);
      const lx =
        len2d > 0.08 ? cx + (item.x / len2d) * (len2d * armLength + labelOffset) : ex;
      const ly =
        len2d > 0.08
          ? cy - (item.y / len2d) * (len2d * armLength + labelOffset)
          : ey - labelOffset;

      if (transparentBg) {
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.88)';
        ctx.lineWidth = Math.max(2, 2.8 * scale);
        ctx.strokeText(item.label, lx, ly);
      }

      ctx.fillStyle = item.color;
      ctx.fillText(item.label, lx, ly);
      ctx.restore();
    }

    ctx.restore();
  }
}
