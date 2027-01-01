import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  computeBackdropProgress,
  computeMobileToolbarProgress,
  computeViewportInsetFromSheetHeight,
  type SheetAnchorMetrics,
} from '../motion';
import type { ElectronicPlotPipeline, InspectorMode, ProjectTreeMode } from './deviceProfile';

export type WorkspaceMobileSheetSnap = 'collapsed' | 'half' | 'full';

export interface ViewportBottomInsetTarget {
  setViewportBottomInset(insetPx: number): void;
}

export interface UseWorkspaceChromeLayoutOptions {
  readonly projectTreeMode: ProjectTreeMode;
  readonly inspectorMode: InspectorMode;
  readonly electronicPlotPipeline: ElectronicPlotPipeline;
  readonly isProjectHydrating: boolean;
  readonly hasActiveProject: boolean;
  readonly hasMobileSelectionBar: boolean;
  readonly viewportRef: RefObject<ViewportBottomInsetTarget | null>;
}

export function useWorkspaceChromeLayout({
  projectTreeMode,
  inspectorMode,
  electronicPlotPipeline,
  isProjectHydrating,
  hasActiveProject,
  hasMobileSelectionBar,
  viewportRef,
}: UseWorkspaceChromeLayoutOptions) {
  const isProjectTreeOverlay = projectTreeMode === 'overlay-drawer';
  const isInspectorDocked = inspectorMode === 'docked';
  const isInspectorOverlay = inspectorMode === 'overlay-drawer';
  const isBottomSheetMode = inspectorMode === 'bottom-sheet';
  const isCompactLandscapeMode = inspectorMode === 'compact-landscape';
  const isElectronicMobileFlip = electronicPlotPipeline === 'mobile-sheet-flip';

  const [dockedInspectorOpen, setDockedInspectorOpen] = useState<boolean>(true);
  const [overlayInspectorOpen, setOverlayInspectorOpen] = useState<boolean>(false);
  const [dockedProjectTreeOpen, setDockedProjectTreeOpen] = useState<boolean>(false);
  const [overlayProjectTreeOpen, setOverlayProjectTreeOpen] = useState<boolean>(false);
  const [mobileSheetSnap, setMobileSheetSnap] =
    useState<WorkspaceMobileSheetSnap>('collapsed');
  const [zenMode, setZenMode] = useState<boolean>(false);

  const preZenLayoutRef = useRef<{
    readonly dockedProjectTreeOpen: boolean;
    readonly dockedInspectorOpen: boolean;
    readonly mobileSheetSnap: WorkspaceMobileSheetSnap;
  } | null>(null);

  const mainRef = useRef<HTMLElement | null>(null);
  const mobileBackdropRef = useRef<HTMLButtonElement | null>(null);
  const mobileSheetAnimateToRef = useRef<((next: WorkspaceMobileSheetSnap) => void) | null>(
    null,
  );
  const latestViewportInsetRef = useRef<number>(0);
  const latestElectronicExtraInsetRef = useRef<number>(0);
  const electronicBottomInsetListenerRef = useRef<
    ((insetPx: number, phase?: 'frame' | 'commit') => void) | null
  >(null);
  const latestSheetVisualRef = useRef<{
    visualHeightPx: number;
    anchors: SheetAnchorMetrics;
  } | null>(null);
  const hasMobileSelectionBarRef = useRef<boolean>(hasMobileSelectionBar);
  hasMobileSelectionBarRef.current = hasMobileSelectionBar;
  const didAutoExpandRestoredProjectRef = useRef<boolean>(false);

  // Close transient overlay drawers when layout transitions back to docked or sheet modes
  useEffect(() => {
    if (projectTreeMode === 'docked') {
      setOverlayProjectTreeOpen(false);
    }
  }, [projectTreeMode]);

  useEffect(() => {
    if (inspectorMode !== 'overlay-drawer') {
      setOverlayInspectorOpen(false);
    }
  }, [inspectorMode]);

  // Auto-open docked project sidebar once when a cached project restores from IndexedDB
  useEffect(() => {
    if (isProjectHydrating || didAutoExpandRestoredProjectRef.current) return;
    didAutoExpandRestoredProjectRef.current = true;
    if (hasActiveProject && projectTreeMode === 'docked') {
      setDockedProjectTreeOpen(true);
    }
  }, [isProjectHydrating, hasActiveProject, projectTreeMode]);

  const revealProjectTreePanel = useCallback(
    (options?: { readonly dockedOnly?: boolean }) => {
      if (isProjectTreeOverlay) {
        if (options?.dockedOnly) return;
        setOverlayInspectorOpen(false);
        if (isBottomSheetMode && mobileSheetSnap !== 'collapsed') {
          mobileSheetAnimateToRef.current?.('collapsed');
        }
        setOverlayProjectTreeOpen(true);
      } else {
        setDockedProjectTreeOpen(true);
      }
    },
    [isProjectTreeOverlay, isBottomSheetMode, mobileSheetSnap],
  );

  const closeProjectTreePanels = useCallback(() => {
    setDockedProjectTreeOpen(false);
    setOverlayProjectTreeOpen(false);
  }, []);

  const handleCloseProjectTreeOverlay = useCallback(() => {
    setOverlayProjectTreeOpen(false);
  }, []);

  const handleCloseInspectorOverlay = useCallback(() => {
    setOverlayInspectorOpen(false);
  }, []);

  const handleEnterZenMode = useCallback(() => {
    if (zenMode) return;
    preZenLayoutRef.current = {
      dockedProjectTreeOpen,
      dockedInspectorOpen,
      mobileSheetSnap,
    };
    setOverlayProjectTreeOpen(false);
    setOverlayInspectorOpen(false);
    // Clear mobile bottom sheet insets so both 3D WebGL & SVG stages expand cleanly
    latestViewportInsetRef.current = 0;
    latestElectronicExtraInsetRef.current = 0;
    viewportRef.current?.setViewportBottomInset(0);
    electronicBottomInsetListenerRef.current?.(0, 'commit');
    if (mainRef.current) {
      mainRef.current.style.setProperty('--mobile-sheet-inset', '0px');
    }
    setZenMode(true);
  }, [zenMode, dockedProjectTreeOpen, dockedInspectorOpen, mobileSheetSnap, viewportRef]);

  const handleExitZenMode = useCallback(() => {
    if (!zenMode) return;
    const saved = preZenLayoutRef.current;
    preZenLayoutRef.current = null;
    setZenMode(false);
    if (saved) {
      setDockedProjectTreeOpen(saved.dockedProjectTreeOpen);
      setDockedInspectorOpen(saved.dockedInspectorOpen);
      setMobileSheetSnap(saved.mobileSheetSnap);
    }
  }, [zenMode]);

  const handleToggleZenMode = useCallback(() => {
    if (zenMode) {
      handleExitZenMode();
    } else {
      handleEnterZenMode();
    }
  }, [zenMode, handleEnterZenMode, handleExitZenMode]);

  const handleToggleProjectTree = useCallback(() => {
    if (zenMode) {
      const saved = preZenLayoutRef.current;
      preZenLayoutRef.current = null;
      setZenMode(false);
      if (saved) {
        setDockedInspectorOpen(saved.dockedInspectorOpen);
        setMobileSheetSnap(saved.mobileSheetSnap);
      }
      if (isProjectTreeOverlay) {
        setOverlayInspectorOpen(false);
        setOverlayProjectTreeOpen(true);
      } else {
        setDockedProjectTreeOpen(true);
      }
      return;
    }

    if (isProjectTreeOverlay) {
      const next = !overlayProjectTreeOpen;
      setOverlayProjectTreeOpen(next);
      if (next) {
        setOverlayInspectorOpen(false);
        if (isBottomSheetMode && mobileSheetSnap !== 'collapsed') {
          mobileSheetAnimateToRef.current?.('collapsed');
        }
      }
    } else {
      setDockedProjectTreeOpen((prev) => !prev);
    }
  }, [
    zenMode,
    isProjectTreeOverlay,
    overlayProjectTreeOpen,
    isBottomSheetMode,
    mobileSheetSnap,
  ]);

  const handleToggleInspector = useCallback(() => {
    if (zenMode) {
      const saved = preZenLayoutRef.current;
      preZenLayoutRef.current = null;
      setZenMode(false);
      if (saved) {
        setDockedProjectTreeOpen(saved.dockedProjectTreeOpen);
        setMobileSheetSnap(saved.mobileSheetSnap);
      }
      if (isInspectorOverlay) {
        setOverlayProjectTreeOpen(false);
        setOverlayInspectorOpen(true);
      } else if (isInspectorDocked) {
        setDockedInspectorOpen(true);
      }
      return;
    }

    if (isInspectorOverlay) {
      const next = !overlayInspectorOpen;
      setOverlayInspectorOpen(next);
      if (next) {
        setOverlayProjectTreeOpen(false);
      }
    } else if (isInspectorDocked) {
      setDockedInspectorOpen((prev) => !prev);
    }
  }, [zenMode, isInspectorOverlay, isInspectorDocked, overlayInspectorOpen]);

  const applyMobileSheetChromeVars = useCallback(
    (visualHeightPx: number, anchors: SheetAnchorMetrics, hasSelectionBar: boolean) => {
      const mainEl = mainRef.current;
      if (!mainEl) return;

      const toolbarProgress =
        visualHeightPx > 0
          ? computeMobileToolbarProgress(visualHeightPx, anchors, hasSelectionBar)
          : 1;
      const toolbarShiftPx = (1 - toolbarProgress) * 8;
      const gizmoToolbarGapPx = toolbarProgress * 48;

      mainEl.style.setProperty('--mobile-toolbar-opacity', toolbarProgress.toFixed(3));
      mainEl.style.setProperty('--mobile-toolbar-shift', `${toolbarShiftPx.toFixed(2)}px`);
      mainEl.style.setProperty(
        '--mobile-toolbar-pointer-events',
        toolbarProgress > 0.08 ? 'auto' : 'none',
      );
      mainEl.style.setProperty(
        '--mobile-gizmo-toolbar-gap',
        `${gizmoToolbarGapPx.toFixed(2)}px`,
      );
    },
    [],
  );

  const handleMobileSheetVisualHeightChange = useCallback(
    (
      visualHeightPx: number,
      anchors: SheetAnchorMetrics,
      phase: 'frame' | 'commit' = 'frame',
    ) => {
      latestSheetVisualRef.current = { visualHeightPx, anchors };

      const viewportInsetPx =
        visualHeightPx > 0
          ? computeViewportInsetFromSheetHeight(
              visualHeightPx,
              anchors.collapsed,
              anchors.half,
            )
          : 0;
      latestViewportInsetRef.current = viewportInsetPx;
      viewportRef.current?.setViewportBottomInset(viewportInsetPx);

      const electronicExtraInsetPx =
        visualHeightPx > 0 ? Math.max(0, viewportInsetPx - anchors.collapsed) : 0;
      latestElectronicExtraInsetRef.current = electronicExtraInsetPx;
      electronicBottomInsetListenerRef.current?.(electronicExtraInsetPx, phase);

      if (mainRef.current) {
        mainRef.current.style.setProperty(
          '--mobile-sheet-inset',
          `${viewportInsetPx.toFixed(1)}px`,
        );
      }
      applyMobileSheetChromeVars(visualHeightPx, anchors, hasMobileSelectionBarRef.current);

      const backdropEl = mobileBackdropRef.current;
      if (backdropEl) {
        const progress =
          visualHeightPx > 0
            ? computeBackdropProgress(visualHeightPx, anchors.half, anchors.full)
            : 0;
        backdropEl.style.opacity = progress.toFixed(3);
        backdropEl.style.pointerEvents = progress > 0.05 ? 'auto' : 'none';
      }
    },
    [applyMobileSheetChromeVars, viewportRef],
  );

  const getInitialViewportBottomInset = useCallback(
    () => (isBottomSheetMode ? latestViewportInsetRef.current : 0),
    [isBottomSheetMode],
  );

  const getInitialElectronicBottomInset = useCallback(
    () => (isElectronicMobileFlip ? latestElectronicExtraInsetRef.current : 0),
    [isElectronicMobileFlip],
  );

  const handleRegisterElectronicBottomInsetListener = useCallback(
    (listener: ((insetPx: number, phase?: 'frame' | 'commit') => void) | null) => {
      electronicBottomInsetListenerRef.current = listener;
    },
    [],
  );

  useEffect(() => {
    if (!isBottomSheetMode) {
      latestViewportInsetRef.current = 0;
      latestElectronicExtraInsetRef.current = 0;
      viewportRef.current?.setViewportBottomInset(0);
      electronicBottomInsetListenerRef.current?.(0, 'commit');
      if (mainRef.current) {
        mainRef.current.style.setProperty('--mobile-sheet-inset', '0px');
      }
      return;
    }
    const latest = latestSheetVisualRef.current;
    if (!latest) return;
    applyMobileSheetChromeVars(latest.visualHeightPx, latest.anchors, hasMobileSelectionBar);
  }, [hasMobileSelectionBar, isBottomSheetMode, applyMobileSheetChromeVars, viewportRef]);

  const projectTreeOpen = isProjectTreeOverlay
    ? overlayProjectTreeOpen
    : dockedProjectTreeOpen;
  const inspectorOpen = isInspectorOverlay
    ? overlayInspectorOpen
    : dockedInspectorOpen;

  const rightPanelBoundaryClassName = isInspectorDocked
    ? inspectorOpen
      ? 'w-[344px] shrink-0 border-l border-[var(--color-border)]'
      : 'hidden'
    : isInspectorOverlay
      ? 'fixed inset-y-0 right-0 z-50 w-[min(88vw,344px)] max-w-full border-l border-[var(--color-border)] shadow-2xl'
      : isCompactLandscapeMode
        ? 'w-[min(320px,48vw)] shrink-0 border-l border-[var(--color-border)]'
        : 'w-full border-t border-[var(--color-border)]';

  return {
    isProjectTreeOverlay,
    isInspectorDocked,
    isInspectorOverlay,
    isBottomSheetMode,
    isCompactLandscapeMode,
    isElectronicMobileFlip,
    overlayProjectTreeOpen,
    overlayInspectorOpen,
    projectTreeOpen,
    inspectorOpen,
    rightPanelBoundaryClassName,
    mobileSheetSnap,
    setMobileSheetSnap,
    zenMode,
    mainRef,
    mobileBackdropRef,
    mobileSheetAnimateToRef,
    revealProjectTreePanel,
    closeProjectTreePanels,
    handleCloseProjectTreeOverlay,
    handleCloseInspectorOverlay,
    handleEnterZenMode,
    handleExitZenMode,
    handleToggleZenMode,
    handleToggleProjectTree,
    handleToggleInspector,
    handleMobileSheetVisualHeightChange,
    getInitialViewportBottomInset,
    getInitialElectronicBottomInset,
    handleRegisterElectronicBottomInsetListener,
  };
}
