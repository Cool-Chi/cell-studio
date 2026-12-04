import { flushSync } from 'react-dom';
import { getPrefersReducedMotion } from './reducedMotion';
import { computeRadialMaxRadius } from './spring';

export interface ThemeTransitionOrigin {
  readonly x: number;
  readonly y: number;
}

export interface RadialThemeTransitionOptions {
  readonly durationMs?: number;
}

interface ViewTransitionLike {
  readonly ready: Promise<void>;
  readonly finished: Promise<void>;
  skipTransition?: () => void;
}

export const RADIAL_THEME_DEFAULT_DURATION_MS = 400;
export const RADIAL_THEME_MIN_DURATION_MS = 200;
export const RADIAL_THEME_MAX_DURATION_MS = 700;
const RADIAL_THEME_EASING = 'cubic-bezier(0, 0, 0.2, 1)';

let activeTransition: ViewTransitionLike | null = null;
let transitionSequence = 0;

export function clampRadialDuration(durationMs?: number): number {
  if (durationMs === undefined || !Number.isFinite(durationMs)) {
    return RADIAL_THEME_DEFAULT_DURATION_MS;
  }
  if (durationMs < RADIAL_THEME_MIN_DURATION_MS) return RADIAL_THEME_MIN_DURATION_MS;
  if (durationMs > RADIAL_THEME_MAX_DURATION_MS) return RADIAL_THEME_MAX_DURATION_MS;
  return durationMs;
}

export function resolveRadialOrigin(
  origin: ThemeTransitionOrigin | null,
  viewportWidth: number,
  viewportHeight: number,
): ThemeTransitionOrigin {
  const safeW = Math.max(0, viewportWidth);
  const safeH = Math.max(0, viewportHeight);

  if (
    origin === null ||
    !Number.isFinite(origin.x) ||
    !Number.isFinite(origin.y) ||
    origin.x < 0 ||
    origin.x > safeW ||
    origin.y < 0 ||
    origin.y > safeH
  ) {
    return { x: safeW / 2, y: safeH / 2 };
  }

  return { x: origin.x, y: origin.y };
}

export function getElementCenterOrigin(
  element: Element | null,
): ThemeTransitionOrigin | null {
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 && rect.height <= 0) return null;
  return {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
  };
}

export function getMouseEventOrigin(
  event?: {
    readonly clientX: number;
    readonly clientY: number;
    readonly detail?: number;
  },
): ThemeTransitionOrigin | null {
  if (!event) return null;
  // Keyboard-activated click events typically report detail === 0 and (0, 0)
  if (event.detail === 0 && event.clientX === 0 && event.clientY === 0) {
    return null;
  }
  return { x: event.clientX, y: event.clientY };
}

function nextAnimationFrame(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });
}

/**
 * Triggers a radial clip-path theme switch using the native View Transitions API.
 * Uses `flushSync` + two animation frames so Three.js canvas repaints before snapshot capture.
 * Falls back to instantaneous commit when unsupported or under `prefers-reduced-motion: reduce`.
 */
export function triggerRadialThemeTransition(
  origin: ThemeTransitionOrigin | null,
  commitTheme: () => void,
  options?: RadialThemeTransitionOptions,
): void {
  if (
    typeof document === 'undefined' ||
    typeof window === 'undefined' ||
    getPrefersReducedMotion()
  ) {
    commitTheme();
    return;
  }

  const startViewTransition = document.startViewTransition?.bind(document);
  if (typeof startViewTransition !== 'function') {
    commitTheme();
    return;
  }

  // Safely skip any in-flight wave on rapid repeated clicks
  if (activeTransition) {
    try {
      activeTransition.skipTransition?.();
    } catch {
      // Ignore transition already finished/skipped errors
    }
    activeTransition = null;
  }

  transitionSequence += 1;
  const currentSeq = transitionSequence;

  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const center = resolveRadialOrigin(origin, viewportWidth, viewportHeight);
  const maxRadius = computeRadialMaxRadius(
    center.x,
    center.y,
    viewportWidth,
    viewportHeight,
  );
  const durationMs = clampRadialDuration(options?.durationMs);

  const root = document.documentElement;
  root.setAttribute('data-theme-transitioning', 'true');

  let transition: ViewTransitionLike;
  try {
    transition = startViewTransition(async () => {
      flushSync(() => {
        commitTheme();
      });
      // Frame 1 allows passive React effects (`CrystalViewport.setTheme`) to run;
      // Frame 2 ensures WebGL canvas paints the updated background prior to snapshot.
      await nextAnimationFrame();
      await nextAnimationFrame();
    });
  } catch {
    if (transitionSequence === currentSeq) {
      root.removeAttribute('data-theme-transitioning');
    }
    commitTheme();
    return;
  }

  activeTransition = transition;

  transition.ready
    .then(() => {
      if (transitionSequence !== currentSeq) return;
      if (typeof root.animate !== 'function') return;

      root.animate(
        {
          clipPath: [
            `circle(0px at ${center.x.toFixed(1)}px ${center.y.toFixed(1)}px)`,
            `circle(${maxRadius.toFixed(1)}px at ${center.x.toFixed(1)}px ${center.y.toFixed(1)}px)`,
          ],
        },
        {
          duration: durationMs,
          easing: RADIAL_THEME_EASING,
          pseudoElement: '::view-transition-new(root)',
        },
      );
    })
    .catch(() => {
      // Ignore abort/skip rejections during rapid toggles
    });

  transition.finished
    .catch(() => {
      // Ignore aborted transitions
    })
    .finally(() => {
      if (transitionSequence !== currentSeq) return;
      activeTransition = null;
      root.removeAttribute('data-theme-transitioning');
    });
}
