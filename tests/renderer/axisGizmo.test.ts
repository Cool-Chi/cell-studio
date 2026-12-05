import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
  AXIS_GIZMO_DEPTH_SCALE_MAX,
  AXIS_GIZMO_DEPTH_SCALE_MIN,
  AXIS_GIZMO_LOGICAL_SIZE,
  AXIS_GIZMO_ZERO_PROJ_RAMP,
  AxisGizmo,
  computeAxisDepthStyle,
  computeAxisGizmoMetrics,
  computeAxisLabelPosition,
  partitionAxesByDepth,
} from '../../src/renderer/AxisGizmo';

interface RecordedCanvasOp {
  readonly kind: 'arc' | 'strokeText' | 'fillText';
  readonly x: number;
  readonly y: number;
  readonly r?: number;
  readonly text?: string;
  readonly alpha: number;
  readonly strokeStyle: string;
  readonly fillStyle: string;
}

function createMockCanvasContext() {
  const ops: RecordedCanvasOp[] = [];
  const stateStack: Array<{ globalAlpha: number; strokeStyle: string; fillStyle: string }> = [];

  const ctx = {
    globalAlpha: 1,
    strokeStyle: '#000000',
    fillStyle: '#000000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    miterLimit: 10,
    font: '',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    save: vi.fn(() => {
      stateStack.push({
        globalAlpha: ctx.globalAlpha,
        strokeStyle: ctx.strokeStyle,
        fillStyle: ctx.fillStyle,
      });
    }),
    restore: vi.fn(() => {
      const prev = stateStack.pop();
      if (prev) {
        ctx.globalAlpha = prev.globalAlpha;
        ctx.strokeStyle = prev.strokeStyle;
        ctx.fillStyle = prev.fillStyle;
      }
    }),
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    translate: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    arc: vi.fn((x: number, y: number, r: number) => {
      ops.push({
        kind: 'arc',
        x,
        y,
        r,
        alpha: ctx.globalAlpha,
        strokeStyle: ctx.strokeStyle,
        fillStyle: ctx.fillStyle,
      });
    }),
    strokeText: vi.fn((text: string, x: number, y: number) => {
      ops.push({
        kind: 'strokeText',
        x,
        y,
        text,
        alpha: ctx.globalAlpha,
        strokeStyle: ctx.strokeStyle,
        fillStyle: ctx.fillStyle,
      });
    }),
    fillText: vi.fn((text: string, x: number, y: number) => {
      ops.push({
        kind: 'fillText',
        x,
        y,
        text,
        alpha: ctx.globalAlpha,
        strokeStyle: ctx.strokeStyle,
        fillStyle: ctx.fillStyle,
      });
    }),
  };

  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    ops,
  };
}

function createMockCanvas(ctx: CanvasRenderingContext2D): HTMLCanvasElement {
  return {
    width: 0,
    height: 0,
    style: { width: '', height: '' },
    getContext: vi.fn(() => ctx),
  } as unknown as HTMLCanvasElement;
}

describe('AxisGizmo safe-radius geometry & layout metrics', () => {
  it('keeps LOGICAL_SIZE at 88px and guarantees zero overflow across all 3D angles', () => {
    expect(AXIS_GIZMO_LOGICAL_SIZE).toBe(88);

    for (const size of [72, 88, 160, 340]) {
      for (const transparentBg of [false, true]) {
        const m = computeAxisGizmoMetrics(size, transparentBg);
        const safeOuterLimit = m.innerRadius - m.innerPadding + 1e-6;

        // Sweep full spherical grid including exact screen-plane axes (theta = pi/2, len2d = 1)
        for (let i = 0; i <= 18; i += 1) {
          const polar = (Math.PI * i) / 18;
          const r2d = Math.sin(polar);
          for (let j = 0; j < 24; j += 1) {
            const az = (Math.PI * 2 * j) / 24;
            const x = r2d * Math.cos(az);
            const y = r2d * Math.sin(az);

            const pos = computeAxisLabelPosition(m.cx, m.cy, x, y, m);
            const tipDist = Math.hypot(pos.ex - m.cx, pos.ey - m.cy) + m.maxTipRadius;
            const labelDist = Math.hypot(pos.lx - m.cx, pos.ly - m.cy) + m.labelRadius;

            expect(tipDist).toBeLessThanOrEqual(safeOuterLimit);
            expect(labelDist).toBeLessThanOrEqual(safeOuterLimit);
            // Also strictly inside full canvas bounds [0, size]
            expect(pos.lx - m.labelRadius).toBeGreaterThanOrEqual(0);
            expect(pos.lx + m.labelRadius).toBeLessThanOrEqual(m.size);
            expect(pos.ly - m.labelRadius).toBeGreaterThanOrEqual(0);
            expect(pos.ly + m.labelRadius).toBeLessThanOrEqual(m.size);
          }
        }
      }
    }
  });

  it('keeps armLength identical between opaque and transparent snapshot modes', () => {
    const opaque = computeAxisGizmoMetrics(240, false);
    const transparent = computeAxisGizmoMetrics(240, true);
    expect(opaque.armLength).toBeCloseTo(transparent.armLength, 8);
    expect(opaque.labelOffset).toBeCloseTo(transparent.labelOffset, 8);
  });
});

describe('AxisGizmo linear depth shading & depth cue', () => {
  it('interpolates opaque shaft/label alpha and depth scale linearly without discontinuities', () => {
    const m = computeAxisGizmoMetrics(88, false);
    const back = computeAxisDepthStyle(-1, false, m);
    const mid = computeAxisDepthStyle(0, false, m);
    const front = computeAxisDepthStyle(1, false, m);

    expect(back.depthWeight).toBeCloseTo(0, 8);
    expect(back.shaftAlpha).toBeCloseTo(0.25, 8);
    expect(back.labelAlpha).toBeCloseTo(0.42, 8);
    expect(back.depthScale).toBeCloseTo(AXIS_GIZMO_DEPTH_SCALE_MIN, 8);

    expect(mid.depthWeight).toBeCloseTo(0.5, 8);
    expect(mid.shaftAlpha).toBeCloseTo(0.625, 8);
    expect(mid.labelAlpha).toBeCloseTo(0.71, 8);
    expect(mid.depthScale).toBeCloseTo(0.975, 8);

    expect(front.depthWeight).toBeCloseTo(1, 8);
    expect(front.shaftAlpha).toBeCloseTo(1.0, 8);
    expect(front.labelAlpha).toBeCloseTo(1.0, 8);
    expect(front.depthScale).toBeCloseTo(AXIS_GIZMO_DEPTH_SCALE_MAX, 8);

    // Strictly monotonic across z = -0.15 where legacy step jump existed
    const beforeLegacyStep = computeAxisDepthStyle(-0.16, false, m);
    const afterLegacyStep = computeAxisDepthStyle(-0.14, false, m);
    expect(afterLegacyStep.shaftAlpha - beforeLegacyStep.shaftAlpha).toBeCloseTo(0.0075, 6);
    expect(afterLegacyStep.labelAlpha - beforeLegacyStep.labelAlpha).toBeCloseTo(0.0058, 6);
    expect(afterLegacyStep.tipRadius).toBeGreaterThan(beforeLegacyStep.tipRadius);
    expect(afterLegacyStep.lineWidth).toBeGreaterThan(beforeLegacyStep.lineWidth);
  });

  it('uses elevated print-legible alpha floors (0.38 shaft / 0.55 label) in transparent PNG mode', () => {
    const m = computeAxisGizmoMetrics(256, true);
    const back = computeAxisDepthStyle(-1, true, m);
    const mid = computeAxisDepthStyle(0, true, m);
    const front = computeAxisDepthStyle(1, true, m);

    expect(back.shaftAlpha).toBeCloseTo(0.38, 8);
    expect(back.labelAlpha).toBeCloseTo(0.55, 8);
    expect(mid.shaftAlpha).toBeCloseTo(0.69, 8);
    expect(mid.labelAlpha).toBeCloseTo(0.775, 8);
    expect(front.shaftAlpha).toBeCloseTo(1.0, 8);
    expect(front.labelAlpha).toBeCloseTo(1.0, 8);

    // Out-of-range Z clamps cleanly
    expect(computeAxisDepthStyle(-2, true, m).shaftAlpha).toBeCloseTo(0.38, 8);
    expect(computeAxisDepthStyle(2, true, m).shaftAlpha).toBeCloseTo(1.0, 8);
  });
});

describe('AxisGizmo zero-projection anti-jitter & Painter partitioning', () => {
  it('smoothly collapses label offset to endpoint near zero 2D projection without jumping', () => {
    const m = computeAxisGizmoMetrics(88, false);

    // Exact head-on (+c / -c)
    const exactZero = computeAxisLabelPosition(m.cx, m.cy, 0, 0, m);
    expect(exactZero.extrudeFactor).toBe(0);
    expect(exactZero.lx).toBeCloseTo(m.cx, 8);
    expect(exactZero.ly).toBeCloseTo(m.cy, 8);
    expect(Number.isNaN(exactZero.lx)).toBe(false);
    expect(Number.isNaN(exactZero.ly)).toBe(false);

    // Sweeping from -0.02 through 0 to +0.02 should produce tiny continuous deltas (no jump!)
    const samples = [-0.02, -0.005, -0.0005, 0, 0.0005, 0.005, 0.02].map((x) =>
      computeAxisLabelPosition(m.cx, m.cy, x, 0, m),
    );
    for (let i = 1; i < samples.length; i += 1) {
      const prev = samples[i - 1]!;
      const curr = samples[i]!;
      const stepDist = Math.hypot(curr.lx - prev.lx, curr.ly - prev.ly);
      expect(stepDist).toBeLessThan(0.5);
    }

    // Beyond ZERO_PROJ_RAMP, full extrusion is active
    const full = computeAxisLabelPosition(m.cx, m.cy, AXIS_GIZMO_ZERO_PROJ_RAMP + 0.05, 0, m);
    expect(full.extrudeFactor).toBeCloseTo(1, 8);
    expect(full.lx - full.ex).toBeCloseTo(m.labelOffset, 6);
  });

  it('partitions back (z < 0) and front (z >= 0) axes in ascending Z order', () => {
    const { back, front } = partitionAxesByDepth([
      { label: 'a', z: 0.4 },
      { label: 'b', z: -0.2 },
      { label: 'c', z: -0.8 },
      { label: 'd', z: 0 },
    ]);

    expect(back.map((item) => item.label)).toEqual(['c', 'b']);
    expect(front.map((item) => item.label)).toEqual(['d', 'a']);
  });
});

describe('AxisGizmo renderToContext layered drawing order & halo sync', () => {
  it('draws backing disc -> back axes (z < 0) -> origin dot (z = 0) -> front axes (z >= 0)', () => {
    const prevWindow = globalThis.window;
    Object.defineProperty(globalThis, 'window', {
      value: { devicePixelRatio: 1 },
      configurable: true,
    });

    try {
      const { ctx, ops } = createMockCanvasContext();
      const gizmo = new AxisGizmo(createMockCanvas(ctx));

      // Non-orthogonal triclinic-like lattice with one axis pointing back, one on z=0, one front
      gizmo.setLattice([
        [0.4, 0.2, -0.9], // a: back (z < 0)
        [1.0, 0.0, 0.0], // b: screen plane (z = 0 -> front)
        [0.1, 0.3, 0.95], // c: front (z > 0)
      ]);
      ops.length = 0;

      gizmo.renderToContext(ctx, { x: 0, y: 0, size: 88 }, { transparentBg: false });

      const metrics = computeAxisGizmoMetrics(88, false);
      const discIdx = ops.findIndex(
        (op) => op.kind === 'arc' && Math.abs((op.r ?? 0) - metrics.discRadius) < 0.01,
      );
      const aLabelIdx = ops.findIndex((op) => op.kind === 'fillText' && op.text === 'a');
      const originIdx = ops.findIndex(
        (op) => op.kind === 'arc' && Math.abs((op.r ?? 0) - metrics.originRadius) < 0.01,
      );
      const bLabelIdx = ops.findIndex((op) => op.kind === 'fillText' && op.text === 'b');
      const cLabelIdx = ops.findIndex((op) => op.kind === 'fillText' && op.text === 'c');

      expect(discIdx).toBe(0);
      expect(aLabelIdx).toBeGreaterThan(discIdx);
      expect(originIdx).toBeGreaterThan(aLabelIdx);
      expect(bLabelIdx).toBeGreaterThan(originIdx);
      expect(cLabelIdx).toBeGreaterThan(bLabelIdx);

      // Q1: verify opaque mode draws a disc-matched strokeText halo immediately before fillText
      const cHaloOp = ops[cLabelIdx - 1];
      expect(cHaloOp?.kind).toBe('strokeText');
      expect(cHaloOp?.text).toBe('c');
      expect(cHaloOp?.strokeStyle).toBe('rgba(18, 22, 27, 0.92)');

      // Verify transparent PNG mode omits backing disc and applies elevated alpha floors
      ops.length = 0;
      const flipZ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
      gizmo.setLattice([
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ]);
      gizmo.render(flipZ);
      ops.length = 0;

      gizmo.renderToContext(ctx, { x: 20, y: 20, size: 220 }, { transparentBg: true });

      const transparentMetrics = computeAxisGizmoMetrics(220, true);
      const hasDisc = ops.some(
        (op) => op.kind === 'arc' && Math.abs((op.r ?? 0) - transparentMetrics.discRadius) < 0.01,
      );
      expect(hasDisc).toBe(false);

      // With camera rotated 180 deg around Y, +c points straight away (z = -1)
      const backCLabel = ops.find((op) => op.kind === 'fillText' && op.text === 'c');
      expect(backCLabel?.alpha).toBeCloseTo(0.55, 6);
    } finally {
      Object.defineProperty(globalThis, 'window', {
        value: prevWindow,
        configurable: true,
      });
    }
  });
});
