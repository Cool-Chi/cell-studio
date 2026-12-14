export type DevicePointerType = 'mouse' | 'touch' | 'pen';
export type InputProfile = 'fine' | 'touch' | 'hybrid';
export type DeviceClass = 'phone' | 'tablet' | 'desktop';
export type ProjectTreeMode = 'docked' | 'overlay-drawer';
export type InspectorMode =
  | 'docked'
  | 'overlay-drawer'
  | 'bottom-sheet'
  | 'compact-landscape';
export type ElectronicPlotPipeline = 'desktop-resize' | 'mobile-sheet-flip';
export type HeaderTier = 'compact' | 'narrow' | 'medium' | 'wide';

export const DEVICE_JSDOM_TOUCH_WIDTH_BREAKPOINT_PX = 768;
export const DEVICE_PHONE_SHORT_EDGE_MAX_PX = 600;
export const DEVICE_HYBRID_LAPTOP_SHORT_EDGE_MIN_PX = 900;
export const PROJECT_TREE_DOCKED_MIN_WIDTH_PX = 1200;
export const DESKTOP_INSPECTOR_DOCKED_MIN_WIDTH_PX = 960;
export const TABLET_INSPECTOR_DOCKED_MIN_WIDTH_PX = 900;
export const PHONE_COMPACT_LANDSCAPE_MAX_HEIGHT_PX = 520;
export const HEADER_NARROW_MIN_WIDTH_PX = 520;
export const HEADER_MEDIUM_MIN_WIDTH_PX = 680;
export const HEADER_WIDE_MIN_WIDTH_PX = 1000;
export const COMPACT_AXIS_BAR_MAX_WIDTH_PX = 900;

export interface DeviceEnvironmentSignals {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly screenShortEdge: number;
  readonly anyFinePointer: boolean;
  readonly anyHover: boolean;
  readonly anyCoarsePointer: boolean;
  readonly primaryCoarsePointer: boolean;
  readonly primaryHover: boolean;
  readonly maxTouchPoints: number;
  readonly lastPointerType: DevicePointerType | null;
}

export interface DeviceProfile {
  readonly inputProfile: InputProfile;
  readonly deviceClass: DeviceClass;
  readonly projectTreeMode: ProjectTreeMode;
  readonly inspectorMode: InspectorMode;
  readonly electronicPlotPipeline: ElectronicPlotPipeline;
  readonly headerTier: HeaderTier;
  readonly isCompactAxisBar: boolean;
  readonly supportsHoverReveal: boolean;
  readonly hasAnyFinePointer: boolean;
  readonly useTouchTargetSizing: boolean;
}

function sanitizePositiveNumber(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Normalizes a DOM PointerEvent.pointerType string into the supported pointer union.
 */
export function normalizePointerType(
  raw: string | null | undefined,
): DevicePointerType | null {
  if (raw === 'mouse' || raw === 'touch' || raw === 'pen') {
    return raw;
  }
  return null;
}

/**
 * Pure headless two-axis device and input profile resolver (zero window dependencies).
 * Decouples input capability (`fine | touch | hybrid`) from physical device class
 * (`phone | tablet | desktop`) and derives unified layout and plot pipeline modes.
 */
export function resolveDeviceProfile(
  signals: DeviceEnvironmentSignals,
): DeviceProfile {
  const viewportWidth = sanitizePositiveNumber(signals.viewportWidth);
  const viewportHeight = sanitizePositiveNumber(signals.viewportHeight);
  const fallbackShortEdge = Math.min(viewportWidth, viewportHeight);
  const rawShortEdge = sanitizePositiveNumber(signals.screenShortEdge);
  const screenShortEdge = rawShortEdge > 0 ? rawShortEdge : fallbackShortEdge;
  const maxTouchPoints = sanitizePositiveNumber(signals.maxTouchPoints);

  // 1. Input profile axis
  const hasTouchCapability = signals.anyCoarsePointer || maxTouchPoints > 0;
  let inputProfile: InputProfile;
  if (signals.anyFinePointer && hasTouchCapability) {
    inputProfile = 'hybrid';
  } else if (hasTouchCapability) {
    inputProfile = 'touch';
  } else if (signals.anyFinePointer) {
    inputProfile = 'fine';
  } else {
    // Headless / JSDOM fallback when all pointer media queries are unsupported/false
    inputProfile =
      viewportWidth < DEVICE_JSDOM_TOUCH_WIDTH_BREAKPOINT_PX ? 'touch' : 'fine';
  }

  // 2. Physical device class axis
  let deviceClass: DeviceClass;
  if (inputProfile === 'fine') {
    deviceClass = 'desktop';
  } else if (
    inputProfile === 'hybrid' &&
    !signals.primaryCoarsePointer &&
    signals.primaryHover &&
    screenShortEdge >= DEVICE_HYBRID_LAPTOP_SHORT_EDGE_MIN_PX
  ) {
    deviceClass = 'desktop';
  } else if (screenShortEdge < DEVICE_PHONE_SHORT_EDGE_MAX_PX) {
    deviceClass = 'phone';
  } else {
    deviceClass = 'tablet';
  }

  // 3. Layout, pipeline, and interaction capability modes
  const projectTreeMode: ProjectTreeMode =
    viewportWidth >= PROJECT_TREE_DOCKED_MIN_WIDTH_PX
      ? 'docked'
      : 'overlay-drawer';

  let inspectorMode: InspectorMode;
  if (deviceClass === 'desktop') {
    inspectorMode =
      viewportWidth >= DESKTOP_INSPECTOR_DOCKED_MIN_WIDTH_PX
        ? 'docked'
        : 'overlay-drawer';
  } else if (deviceClass === 'tablet') {
    inspectorMode =
      viewportHeight > viewportWidth ||
      viewportWidth < TABLET_INSPECTOR_DOCKED_MIN_WIDTH_PX
        ? 'bottom-sheet'
        : 'docked';
  } else {
    inspectorMode =
      viewportHeight <= PHONE_COMPACT_LANDSCAPE_MAX_HEIGHT_PX &&
      viewportWidth > viewportHeight
        ? 'compact-landscape'
        : 'bottom-sheet';
  }

  const electronicPlotPipeline: ElectronicPlotPipeline =
    inspectorMode === 'bottom-sheet' ? 'mobile-sheet-flip' : 'desktop-resize';

  let headerTier: HeaderTier;
  if (viewportWidth < HEADER_NARROW_MIN_WIDTH_PX) {
    headerTier = 'compact';
  } else if (viewportWidth < HEADER_MEDIUM_MIN_WIDTH_PX) {
    headerTier = 'narrow';
  } else if (viewportWidth < HEADER_WIDE_MIN_WIDTH_PX) {
    headerTier = 'medium';
  } else {
    headerTier = 'wide';
  }

  const isCompactAxisBar =
    inspectorMode === 'bottom-sheet' ||
    inspectorMode === 'compact-landscape' ||
    viewportWidth < COMPACT_AXIS_BAR_MAX_WIDTH_PX;

  const supportsHoverReveal =
    signals.primaryHover && signals.lastPointerType !== 'touch';

  const hasAnyFinePointer = signals.anyFinePointer && signals.anyHover;

  const useTouchTargetSizing =
    deviceClass !== 'desktop' || inputProfile === 'touch';

  return {
    inputProfile,
    deviceClass,
    projectTreeMode,
    inspectorMode,
    electronicPlotPipeline,
    headerTier,
    isCompactAxisBar,
    supportsHoverReveal,
    hasAnyFinePointer,
    useTouchTargetSizing,
  };
}

/**
 * Shallow equality comparison over all discrete DeviceProfile fields so reactive hooks
 * avoid redundant React re-renders during smooth window resizing or repeated pointer events.
 */
export function areDeviceProfilesEqual(
  a: DeviceProfile,
  b: DeviceProfile,
): boolean {
  return (
    a.inputProfile === b.inputProfile &&
    a.deviceClass === b.deviceClass &&
    a.projectTreeMode === b.projectTreeMode &&
    a.inspectorMode === b.inspectorMode &&
    a.electronicPlotPipeline === b.electronicPlotPipeline &&
    a.headerTier === b.headerTier &&
    a.isCompactAxisBar === b.isCompactAxisBar &&
    a.supportsHoverReveal === b.supportsHoverReveal &&
    a.hasAnyFinePointer === b.hasAnyFinePointer &&
    a.useTouchTargetSizing === b.useTouchTargetSizing
  );
}
