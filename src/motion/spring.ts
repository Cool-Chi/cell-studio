export interface SpringConfig {
  readonly dampingRatio: number;
  readonly stiffness: number;
  readonly threshold?: number;
}

export interface SpringState {
  readonly value: number;
  readonly velocity: number;
}

export interface SpringStepResult extends SpringState {
  readonly settled: boolean;
}

export interface MagneticAnchor1D<Id extends string = string> {
  readonly id: Id;
  readonly position: number;
}

export interface MagneticSnapResult<Id extends string = string> {
  readonly activeId: Id | null;
  readonly targetPosition: number | null;
  readonly distance: number;
  readonly weight: number;
}

export const MAX_FRAME_DT = 1 / 30;
const MAX_SUBSTEP_DT = 1 / 240;
const DEFAULT_SPRING_THRESHOLD = 0.001;
const COMPETITOR_SWITCH_RATIO = 0.85;
const SLIDE_OUT_EXPONENT = 1.35;
const MAGNETIC_WEIGHT_EXPONENT = 1.6;

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * Second-order damped spring integrator using sub-stepped semi-implicit Euler.
 * Clamps single-frame dt to <= 1/30s and sub-steps to prevent divergence after tab sleep.
 * Preserves instantaneous velocity when retargeting mid-flight.
 */
export function stepSpring(
  state: SpringState,
  target: number,
  config: SpringConfig,
  dt: number,
): SpringStepResult {
  const stiffness = config.stiffness;
  if (!Number.isFinite(stiffness) || stiffness <= 0) {
    return { value: target, velocity: 0, settled: true };
  }

  const threshold = config.threshold ?? DEFAULT_SPRING_THRESHOLD;
  const dampingRatio = Math.max(0, config.dampingRatio);
  const omega0 = Math.sqrt(stiffness);
  const damping = 2 * dampingRatio * omega0;
  const velocityThreshold = Math.max(threshold, threshold * omega0 * 0.5);

  if (!Number.isFinite(dt) || dt <= 0) {
    const isAlreadySettled =
      Math.abs(target - state.value) <= threshold &&
      Math.abs(state.velocity) <= velocityThreshold;
    return isAlreadySettled
      ? { value: target, velocity: 0, settled: true }
      : { value: state.value, velocity: state.velocity, settled: false };
  }

  const clampedDt = Math.min(dt, MAX_FRAME_DT);
  const substeps = Math.max(1, Math.ceil(clampedDt / MAX_SUBSTEP_DT));
  const stepDt = clampedDt / substeps;

  let x = state.value;
  let v = state.velocity;

  for (let i = 0; i < substeps; i += 1) {
    const acceleration = stiffness * (target - x) - damping * v;
    v += acceleration * stepDt;
    x += v * stepDt;
  }

  if (Math.abs(target - x) <= threshold && Math.abs(v) <= velocityThreshold) {
    return { value: target, velocity: 0, settled: true };
  }

  return { value: x, velocity: v, settled: false };
}

/**
 * Computes slide-out tactile press strength in [0, 1].
 * Returns 1 inside bounds; outside bounds decays smoothly via (1 - dist / cancelRadius)^1.35.
 */
export function computeSlideOutPressStrength(
  localX: number,
  localY: number,
  width: number,
  height: number,
  cancelRadius = 44,
): number {
  const safeWidth = Math.max(0, width);
  const safeHeight = Math.max(0, height);
  const dx = localX < 0 ? -localX : localX > safeWidth ? localX - safeWidth : 0;
  const dy = localY < 0 ? -localY : localY > safeHeight ? localY - safeHeight : 0;

  if (dx === 0 && dy === 0) {
    return 1;
  }
  if (cancelRadius <= 0.5) {
    return 0;
  }

  const dist = Math.hypot(dx, dy);
  const linear = clamp(1 - dist / cancelRadius, 0, 1);
  return Math.pow(linear, SLIDE_OUT_EXPONENT);
}

/**
 * Computes maximum Euclidean distance from (x, y) to the farthest corner of a (width x height) viewport.
 */
export function computeRadialMaxRadius(
  x: number,
  y: number,
  width: number,
  height: number,
): number {
  const maxDx = Math.max(x, width - x);
  const maxDy = Math.max(y, height - y);
  return Math.hypot(maxDx, maxDy);
}

function computeMagneticWeight(distance: number, enterRadius: number): number {
  if (enterRadius <= 0) return 0;
  const normalized = clamp(1 - distance / enterRadius, 0, 1);
  return Math.pow(normalized, MAGNETIC_WEIGHT_EXPONENT);
}

/**
 * Resolves 1D magnetic snap with dual-threshold hysteresis (enterRadius / exitRadius)
 * and a 0.85x competing-target switch ratio to eliminate boundary jitter.
 */
export function resolveMagneticSnap1D<Id extends string = string>(
  pointerPos: number,
  anchors: readonly MagneticAnchor1D<Id>[],
  activeId: Id | null,
  enterRadius: number,
  exitRadius: number,
): MagneticSnapResult<Id> {
  if (anchors.length === 0 || enterRadius <= 0) {
    return {
      activeId: null,
      targetPosition: null,
      distance: Number.POSITIVE_INFINITY,
      weight: 0,
    };
  }

  const effectiveExitRadius = Math.max(enterRadius, exitRadius);

  let nearestAnchor: MagneticAnchor1D<Id> | null = null;
  let nearestDist = Number.POSITIVE_INFINITY;
  let currentAnchor: MagneticAnchor1D<Id> | null = null;

  for (let i = 0; i < anchors.length; i += 1) {
    const anchor = anchors[i]!;
    const dist = Math.abs(pointerPos - anchor.position);
    if (dist < nearestDist) {
      nearestDist = dist;
      nearestAnchor = anchor;
    }
    if (activeId !== null && anchor.id === activeId) {
      currentAnchor = anchor;
    }
  }

  if (currentAnchor !== null) {
    const currentDist = Math.abs(pointerPos - currentAnchor.position);

    // Check if a different anchor is within enterRadius and strictly closer than 0.85x current distance
    let bestCompetitor: MagneticAnchor1D<Id> | null = null;
    let bestCompetitorDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < anchors.length; i += 1) {
      const anchor = anchors[i]!;
      if (anchor.id === currentAnchor.id) continue;
      const dist = Math.abs(pointerPos - anchor.position);
      if (
        dist <= enterRadius &&
        dist < currentDist * COMPETITOR_SWITCH_RATIO &&
        dist < bestCompetitorDist
      ) {
        bestCompetitor = anchor;
        bestCompetitorDist = dist;
      }
    }

    if (bestCompetitor !== null) {
      return {
        activeId: bestCompetitor.id,
        targetPosition: bestCompetitor.position,
        distance: bestCompetitorDist,
        weight: computeMagneticWeight(bestCompetitorDist, enterRadius),
      };
    }

    if (currentDist <= effectiveExitRadius) {
      return {
        activeId: currentAnchor.id,
        targetPosition: currentAnchor.position,
        distance: currentDist,
        weight: computeMagneticWeight(currentDist, enterRadius),
      };
    }
  }

  if (nearestAnchor !== null && nearestDist <= enterRadius) {
    return {
      activeId: nearestAnchor.id,
      targetPosition: nearestAnchor.position,
      distance: nearestDist,
      weight: computeMagneticWeight(nearestDist, enterRadius),
    };
  }

  return {
    activeId: null,
    targetPosition: null,
    distance: nearestDist,
    weight: 0,
  };
}
