/**
 * Lightweight 2D Canvas crystallographic axis gizmo (a, b, c).
 *
 * Projects real (potentially non-orthogonal) lattice unit vectors through the
 * inverse of the main camera quaternion, sorts by camera-space Z depth
 * (Painter's Algorithm), and applies DPR scaling (capped at 2) to stay razor sharp.
 */
import * as THREE from 'three';
import { norm3, type Mat3 } from '../core';
import type { ThemeMode } from '../viewer';

interface AxisDescriptor {
  readonly label: 'a' | 'b' | 'c';
  readonly color: string;
  readonly unit: THREE.Vector3;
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

    const cx = LOGICAL_SIZE * 0.5;
    const cy = LOGICAL_SIZE * 0.5;

    // Subtle compass backing disc for legibility over dense crystal structures
    ctx.beginPath();
    ctx.arc(cx, cy, LOGICAL_SIZE * 0.46, 0, Math.PI * 2);
    ctx.fillStyle =
      this.theme === 'dark' ? 'rgba(15, 23, 42, 0.78)' : 'rgba(248, 250, 252, 0.84)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle =
      this.theme === 'dark' ? 'rgba(148, 163, 184, 0.25)' : 'rgba(100, 116, 139, 0.28)';
    ctx.stroke();

    this.invQuat.copy(cameraQuaternion).invert();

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
    ctx.arc(cx, cy, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = this.theme === 'dark' ? '#cbd5e1' : '#334155';
    ctx.fill();

    ctx.font = '600 11px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const item of projected) {
      const ex = cx + item.x * ARM_LENGTH;
      const ey = cy - item.y * ARM_LENGTH;
      const depthAlpha = item.z < -0.15 ? 0.55 : 1.0;

      ctx.save();
      ctx.globalAlpha = depthAlpha;

      // Axis line
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(ex, ey);
      ctx.strokeStyle = item.color;
      ctx.lineWidth = item.z < -0.15 ? 1.75 : 2.25;
      ctx.lineCap = 'round';
      ctx.stroke();

      // Tip dot
      ctx.beginPath();
      ctx.arc(ex, ey, 2.75, 0, Math.PI * 2);
      ctx.fillStyle = item.color;
      ctx.fill();

      // Endpoint letter label
      const len2d = Math.hypot(item.x, item.y);
      const lx = len2d > 0.08 ? cx + (item.x / len2d) * (len2d * ARM_LENGTH + LABEL_OFFSET) : ex;
      const ly = len2d > 0.08 ? cy - (item.y / len2d) * (len2d * ARM_LENGTH + LABEL_OFFSET) : ey - LABEL_OFFSET;

      ctx.fillStyle = item.color;
      ctx.fillText(item.label, lx, ly);
      ctx.restore();
    }
  }
}
