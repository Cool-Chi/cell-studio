import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { AlertTriangle } from 'lucide-react';
import type { Mat3 } from '../core';
import type { InteractionMode } from '../editor';
import { useI18n } from '../i18n';
import type { CameraSnapshotState } from '../io';
import {
  EMPTY_HIGHLIGHT_ANNOTATIONS,
  quaternionToEulerDeg,
  type AxisPreset,
  type CameraEulerDeg,
  type CameraStepAxis,
  type HighlightAnnotationState,
  type HitCandidate,
  type LatticePlaneRule,
  type ProjectionMode,
  type RenderAtomInstance,
  type RenderLatticePlanesData,
  type RenderSceneData,
  type RenderVectorFieldData,
  type ResolvedMeasurement,
  type ShadingStyle,
  type ThemeMode,
  type VectorOverlaySettings,
} from '../viewer';
import {
  AxisGizmo,
  CrystalViewport,
  type BoxSelectCommitPayload,
  type BoxSelectPreviewRect,
  type PickScreenPoint,
  type SnapshotOptions,
  type ViewportCanvasHandle,
} from '../renderer';
import type { MobileSheetSnap } from './InspectorPanel';
import {
  MeasurementOverlayLayer,
  type MeasurementOverlayLayerHandle,
} from './MeasurementOverlayLayer';

export type { ViewportCanvasHandle };

export interface ViewportCanvasProps {
  readonly sceneData: RenderSceneData;
  readonly lattice: Mat3;
  readonly structureKey: number;
  readonly cameraResetKey: number;
  readonly theme: ThemeMode;
  readonly projection: ProjectionMode;
  readonly showUnitCell: boolean;
  readonly showSelectiveDynamics: boolean;
  readonly showPolyhedra: boolean;
  readonly polyhedronOpacity: number;
  readonly showPolyhedronEdges: boolean;
  readonly shadingStyle?: ShadingStyle;
  readonly silhouetteOutline?: boolean;
  readonly depthCueing?: boolean;
  readonly latticePlanesData: RenderLatticePlanesData;
  readonly latticePlaneRules: readonly LatticePlaneRule[];
  readonly vectorFieldData: RenderVectorFieldData;
  readonly vectorOverlaySettings: VectorOverlaySettings;
  readonly measurementAtoms: readonly RenderAtomInstance[];
  readonly resolvedMeasurements?: readonly ResolvedMeasurement[];
  readonly pendingMeasurementAtoms?: readonly RenderAtomInstance[];
  readonly highlightAnnotations?: HighlightAnnotationState;
  readonly interactionMode: InteractionMode;
  readonly boxSelectMode?: boolean;
  readonly multiSelectMode?: boolean;
  readonly zenMode?: boolean;
  readonly mobileSheetSnap?: MobileSheetSnap;
  readonly isBottomSheetMode?: boolean;
  readonly isCompactLandscape?: boolean;
  readonly hasMobileBottomBar?: boolean;
  readonly onPick: (candidates: readonly HitCandidate[], point: PickScreenPoint) => void;
  readonly onBoxSelectCommit?: (payload: BoxSelectCommitPayload) => void;
  readonly onRemoveMeasurement?: (id: string) => void;
  readonly gizmoPopoverOpen?: boolean;
  readonly onToggleGizmoPopover?: () => void;
  readonly onLiveGizmoEuler?: (euler: CameraEulerDeg) => void;
  readonly consumePendingCameraState?: () => CameraSnapshotState | null;
  readonly getInitialBottomInset?: () => number;
}

export const ViewportCanvas = forwardRef<ViewportCanvasHandle, ViewportCanvasProps>(
  function ViewportCanvas(
    {
      sceneData,
      lattice,
      structureKey,
      cameraResetKey,
      theme,
      projection,
      showUnitCell,
      showSelectiveDynamics,
      showPolyhedra,
      polyhedronOpacity,
      showPolyhedronEdges,
      shadingStyle = 'standard',
      silhouetteOutline = false,
      depthCueing = false,
      latticePlanesData,
      latticePlaneRules,
      vectorFieldData,
      vectorOverlaySettings,
      measurementAtoms,
      resolvedMeasurements,
      pendingMeasurementAtoms,
      highlightAnnotations = EMPTY_HIGHLIGHT_ANNOTATIONS,
      interactionMode,
      boxSelectMode = false,
      multiSelectMode = false,
      zenMode = false,
      mobileSheetSnap = 'collapsed',
      isBottomSheetMode = false,
      isCompactLandscape = false,
      hasMobileBottomBar = false,
      onPick,
      onBoxSelectCommit,
      onRemoveMeasurement,
      gizmoPopoverOpen = false,
      onToggleGizmoPopover,
      onLiveGizmoEuler,
      consumePendingCameraState,
      getInitialBottomInset,
    },
    ref,
  ) {
    const rootRef = useRef<HTMLDivElement | null>(null);
    const mountRef = useRef<HTMLDivElement | null>(null);
    const selectionBoxRef = useRef<HTMLDivElement | null>(null);

    // Initialize readiness attributes strictly via DOM ref so React reconciler never clobbers imperative frame counters (ADR-015)
    const handleRootRef = useCallback((node: HTMLDivElement | null) => {
      rootRef.current = node;
      if (node) {
        if (!node.hasAttribute('data-webgl-ready')) {
          node.setAttribute('data-webgl-ready', 'false');
        }
        if (!node.hasAttribute('data-render-frame')) {
          node.setAttribute('data-render-frame', '0');
        }
        if (!node.hasAttribute('data-software-gl')) {
          node.setAttribute('data-software-gl', 'false');
        }
      }
    }, []);
    const gizmoCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const overlayLayerRef = useRef<MeasurementOverlayLayerHandle | null>(null);
    const viewportRef = useRef<CrystalViewport | null>(null);
    const gizmoRef = useRef<AxisGizmo | null>(null);
    const lastCameraResetTokenRef = useRef<string>('');
    const consumedCameraForTokenRef = useRef<{
      readonly token: string;
      readonly state: CameraSnapshotState;
    } | null>(null);
    const latticeRef = useRef<Mat3>(lattice);
    const projectionRef = useRef<ProjectionMode>(projection);
    const interactionModeRef = useRef<InteractionMode>(interactionMode);
    const boxSelectModeRef = useRef<boolean>(boxSelectMode);
    const multiSelectModeRef = useRef<boolean>(multiSelectMode);
    const highlightAnnotationsRef = useRef<HighlightAnnotationState>(highlightAnnotations);
    const onPickRef = useRef(onPick);
    const onBoxSelectCommitRef = useRef(onBoxSelectCommit);
    const gizmoPopoverOpenRef = useRef(gizmoPopoverOpen);
    const onLiveGizmoEulerRef = useRef(onLiveGizmoEuler);
    const consumePendingCameraStateRef = useRef(consumePendingCameraState);
    const getInitialBottomInsetRef = useRef(getInitialBottomInset);

    const { t } = useI18n();
    const [contextLost, setContextLost] = useState(false);

    latticeRef.current = lattice;
    projectionRef.current = projection;
    interactionModeRef.current = interactionMode;
    boxSelectModeRef.current = boxSelectMode;
    multiSelectModeRef.current = multiSelectMode;
    highlightAnnotationsRef.current = highlightAnnotations;
    onPickRef.current = onPick;
    onBoxSelectCommitRef.current = onBoxSelectCommit;
    gizmoPopoverOpenRef.current = gizmoPopoverOpen;
    onLiveGizmoEulerRef.current = onLiveGizmoEuler;
    consumePendingCameraStateRef.current = consumePendingCameraState;
    getInitialBottomInsetRef.current = getInitialBottomInset;

    useImperativeHandle(
      ref,
      () => ({
        alignToAxis(preset: AxisPreset) {
          viewportRef.current?.alignToAxis(preset, latticeRef.current);
        },
        resetView() {
          viewportRef.current?.resetView();
        },
        getCameraState() {
          return viewportRef.current?.getCameraState() ?? null;
        },
        setCameraState(state: CameraSnapshotState) {
          viewportRef.current?.setCameraState(state);
        },
        flipView180() {
          return viewportRef.current?.flipView180() ?? null;
        },
        applyStepRotation(axis: CameraStepAxis, angleDeg: number) {
          return viewportRef.current?.applyStepRotation(axis, angleDeg) ?? null;
        },
        syncThemeImmediate(nextTheme: ThemeMode) {
          viewportRef.current?.setTheme(nextTheme, true);
          gizmoRef.current?.setTheme(nextTheme);
        },
        setViewportBottomInset(insetPx: number) {
          viewportRef.current?.setViewportBottomInset(insetPx);
        },
        captureSnapshot(options: SnapshotOptions) {
          const vp = viewportRef.current;
          if (!vp) {
            return Promise.reject(new Error('3D viewport is not initialized yet.'));
          }
          return vp.captureSnapshot(options, gizmoRef.current);
        },
        getViewportSize() {
          return viewportRef.current?.getViewportSize() ?? { width: 1280, height: 720 };
        },
        getMaxSnapshotSize() {
          return viewportRef.current?.getMaxRenderSize() ?? 4096;
        },
      }),
      [],
    );

    // Mount WebGLRenderer & AxisGizmo once for the entire component lifetime
    useEffect(() => {
      const mountEl = mountRef.current;
      const gizmoCanvas = gizmoCanvasRef.current;
      if (!mountEl || !gizmoCanvas) return;

      const gizmo = new AxisGizmo(gizmoCanvas);
      gizmoRef.current = gizmo;

      const rootEl = rootRef.current;
      if (rootEl) {
        rootEl.setAttribute('data-webgl-ready', 'false');
        rootEl.setAttribute('data-render-frame', '0');
      }

      const viewport = new CrystalViewport(mountEl, {
        onPick: (candidates, point) => {
          onPickRef.current(candidates, point);
        },
        onBoxSelectPreview: (rect: BoxSelectPreviewRect | null) => {
          const el = selectionBoxRef.current;
          if (!el) return;
          if (!rect) {
            el.hidden = true;
            el.style.transform = 'translate3d(0px, 0px, 0)';
            el.style.width = '0px';
            el.style.height = '0px';
            delete el.dataset.applyMode;
            return;
          }
          el.hidden = false;
          el.style.transform = `translate3d(${rect.x}px, ${rect.y}px, 0)`;
          el.style.width = `${rect.width}px`;
          el.style.height = `${rect.height}px`;
          el.dataset.applyMode = rect.applyMode;
        },
        onBoxSelectCommit: (payload) => {
          onBoxSelectCommitRef.current?.(payload);
        },
        onCameraQuaternionChange: (quaternion) => {
          gizmo.render(quaternion);
          if (gizmoPopoverOpenRef.current && onLiveGizmoEulerRef.current) {
            onLiveGizmoEulerRef.current(
              quaternionToEulerDeg({
                x: quaternion.x,
                y: quaternion.y,
                z: quaternion.z,
                w: quaternion.w,
              }),
            );
          }
        },
        onOverlaysChange: (items) => {
          overlayLayerRef.current?.syncOverlays(items);
        },
        onFrameRendered: (frameCount) => {
          const currentRoot = rootRef.current;
          if (!currentRoot) return;
          currentRoot.setAttribute('data-render-frame', String(frameCount));
          currentRoot.setAttribute('data-webgl-ready', 'true');
        },
        onContextLostChange: (lost) => {
          if (lost) {
            rootRef.current?.setAttribute('data-webgl-ready', 'false');
          }
          setContextLost(lost);
        },
      });
      viewportRef.current = viewport;
      const isSoftwareGl =
        typeof viewport.isUsingSoftwareGl === 'function'
          ? viewport.isUsingSoftwareGl()
          : false;
      rootRef.current?.setAttribute('data-software-gl', String(isSoftwareGl));
      viewport.setInteractionMode(interactionModeRef.current);
      viewport.setBoxSelectMode(boxSelectModeRef.current);
      viewport.setMultiSelectMode(multiSelectModeRef.current);
      viewport.setHighlightAnnotations(highlightAnnotationsRef.current);

      const initialInset = getInitialBottomInsetRef.current?.() ?? 0;
      if (initialInset > 0) {
        viewport.setViewportBottomInset(initialInset);
      }

      return () => {
        viewport.dispose();
        (rootRef.current ?? rootEl)?.setAttribute('data-webgl-ready', 'false');
        viewportRef.current = null;
        gizmoRef.current = null;
        lastCameraResetTokenRef.current = '';
      };
    }, []);

    // Sync scene geometry & reset camera only when a new structure is loaded or supercell resets view
    useEffect(() => {
      const viewport = viewportRef.current;
      if (!viewport) return;
      const resetToken = `${structureKey}:${cameraResetKey}`;
      const shouldResetCamera = lastCameraResetTokenRef.current !== resetToken;
      lastCameraResetTokenRef.current = resetToken;

      if (shouldResetCamera) {
        const pendingCamera = consumePendingCameraStateRef.current?.() ?? null;
        const effectiveCamera =
          pendingCamera ??
          (consumedCameraForTokenRef.current?.token === resetToken
            ? consumedCameraForTokenRef.current.state
            : null);
        if (effectiveCamera) {
          consumedCameraForTokenRef.current = {
            token: resetToken,
            state: effectiveCamera,
          };
          viewport.setSceneData(sceneData, false);
          viewport.setCameraState(effectiveCamera);
          return;
        }
        consumedCameraForTokenRef.current = null;
        // Ensure active projection matches React state before initial/reset camera framing
        viewport.setProjection(projectionRef.current);
      }

      viewport.setSceneData(sceneData, shouldResetCamera);
    }, [sceneData, structureKey, cameraResetKey]);

    // Sync lattice orientation into 2D AxisGizmo
    useEffect(() => {
      gizmoRef.current?.setLattice(lattice);
    }, [lattice]);

    // Sync theme, projection, unit cell, and Selective Dynamics marker visibility
    useEffect(() => {
      viewportRef.current?.setTheme(theme);
      gizmoRef.current?.setTheme(theme);
    }, [theme]);

    useEffect(() => {
      viewportRef.current?.setProjection(projection);
    }, [projection]);

    useEffect(() => {
      viewportRef.current?.setShowUnitCell(showUnitCell);
    }, [showUnitCell]);

    useEffect(() => {
      viewportRef.current?.setShowSelectiveDynamics(showSelectiveDynamics);
    }, [showSelectiveDynamics]);

    // Sync polyhedra visual style (visibility, opacity, edges) without rebuilding geometry
    useEffect(() => {
      viewportRef.current?.setPolyhedraStyle({
        visible: showPolyhedra,
        opacity: polyhedronOpacity,
        showEdges: showPolyhedronEdges,
      });
    }, [showPolyhedra, polyhedronOpacity, showPolyhedronEdges]);

    // Sync unified material shading style, silhouette outline, and depth-cueing fog
    useEffect(() => {
      viewportRef.current?.setShadingStyle(shadingStyle);
    }, [shadingStyle]);

    useEffect(() => {
      viewportRef.current?.setSilhouetteOutline(silhouetteOutline);
    }, [silhouetteOutline]);

    useEffect(() => {
      viewportRef.current?.setDepthCueing(depthCueing);
    }, [depthCueing]);

    // Sync Miller-index lattice plane polygon geometry
    useEffect(() => {
      viewportRef.current?.setLatticePlanes(latticePlanesData);
    }, [latticePlanesData]);

    // Zero-geometry-rebuild lattice plane style update (color, opacity, border visibility)
    useEffect(() => {
      viewportRef.current?.setLatticePlanesStyle(latticePlaneRules);
    }, [latticePlaneRules]);

    // Sync instanced 3D vector arrows
    useEffect(() => {
      viewportRef.current?.setVectorField(vectorFieldData, {
        visible: vectorOverlaySettings.enabled,
        shaftRadius: vectorOverlaySettings.shaftRadius,
        headRadius: vectorOverlaySettings.headRadius,
        headLengthRatio: vectorOverlaySettings.headLengthRatio,
      });
    }, [
      vectorFieldData,
      vectorOverlaySettings.enabled,
      vectorOverlaySettings.shaftRadius,
      vectorOverlaySettings.headRadius,
      vectorOverlaySettings.headLengthRatio,
    ]);

    // Sync measurement highlights, multi-line/arc geometry & 2D overlays (selection highlights are driven by sceneData)
    useEffect(() => {
      const viewport = viewportRef.current;
      if (!viewport) return;
      if (
        resolvedMeasurements !== undefined &&
        typeof viewport.setMeasurements === 'function'
      ) {
        viewport.setMeasurements(resolvedMeasurements, pendingMeasurementAtoms ?? []);
        return;
      }
      viewport.setMeasurementAtoms(measurementAtoms);
    }, [measurementAtoms, resolvedMeasurements, pendingMeasurementAtoms]);

    // Tier-2 pure visual sync for custom atom, bond, and angle highlight annotations (ADR-078)
    useEffect(() => {
      viewportRef.current?.setHighlightAnnotations(highlightAnnotations);
    }, [highlightAnnotations]);

    useEffect(() => {
      viewportRef.current?.setInteractionMode(interactionMode);
    }, [interactionMode]);

    useEffect(() => {
      viewportRef.current?.setBoxSelectMode(boxSelectMode);
    }, [boxSelectMode]);

    useEffect(() => {
      viewportRef.current?.setMultiSelectMode(multiSelectMode);
    }, [multiSelectMode]);

    return (
      <div
        ref={handleRootRef}
        data-testid="crystal-viewport"
        data-atoms-count={sceneData.atoms.length}
        data-bonds-count={sceneData.bondHalves.length}
        data-polyhedra-count={sceneData.polyhedra.polyhedra.length}
        data-planes-count={latticePlanesData.planes.length}
        data-vectors-count={vectorFieldData.vectors.length}
        data-mode={interactionMode}
        data-box-select={boxSelectMode ? 'true' : 'false'}
        className={`relative h-full w-full overflow-hidden touch-none select-none overscroll-none ${
          interactionMode === 'measure' || (interactionMode === 'inspect' && boxSelectMode)
            ? 'cursor-crosshair'
            : 'cursor-grab active:cursor-grabbing'
        }`}
      >
        {/* Dedicated empty container for Three.js WebGL canvas */}
        <div
          ref={mountRef}
          className="h-full w-full touch-none select-none overscroll-none"
        />

        {/* Zero-rerender 2D box-select rectangle overlay updated directly via DOM ref (ADR-015) */}
        <div
          ref={selectionBoxRef}
          hidden
          aria-hidden="true"
          data-testid="viewport-box-select-overlay"
          className="pointer-events-none absolute left-0 top-0 z-10 rounded-xs border border-[var(--color-accent)] bg-[var(--color-accent)]/14 data-[apply-mode=remove]:border-dashed data-[apply-mode=remove]:border-[var(--color-danger)] data-[apply-mode=remove]:bg-[var(--color-danger)]/14"
        />

        {/* 2D HTML measurement distance/angle/point overlays projected from 3D world space */}
        <MeasurementOverlayLayer
          ref={overlayLayerRef}
          zenMode={zenMode}
          onRemoveMeasurement={onRemoveMeasurement}
        />

        {/* Bottom-left AxisGizmo (tracks mobile sheet top edge & toolbar fade smoothly on GPU) */}
        <button
          type="button"
          data-testid="axis-gizmo-button"
          data-no-drawer-swipe="true"
          aria-label={t('gizmo.openPopoverAria')}
          aria-expanded={gizmoPopoverOpen}
          aria-controls="axis-gizmo-popover"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => onToggleGizmoPopover?.()}
          className={`pointer-events-auto absolute z-10 h-[88px] w-[88px] cursor-pointer rounded-full p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] ${
            isCompactLandscape
              ? `transition-[bottom] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] ${
                  mobileSheetSnap === 'collapsed'
                    ? 'bottom-15 left-3'
                    : hasMobileBottomBar
                      ? 'bottom-15 left-3'
                      : 'bottom-3 left-3'
                }`
              : isBottomSheetMode
                ? 'bottom-3 left-3 [transform:translate3d(0,calc(-1*var(--mobile-sheet-inset,0px)-var(--mobile-gizmo-toolbar-gap,48px)),0)]'
                : 'bottom-4 left-4'
          }`}
        >
          <canvas
            ref={gizmoCanvasRef}
            aria-label={t('viewport.gizmoAria')}
            className="pointer-events-none block"
          />
        </button>

        {/* WebGL context-lost fallback */}
        {contextLost && (
          <div
            role="alert"
            className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-[var(--color-canvas)]/92 px-6 text-center text-[var(--color-text)]"
          >
            <AlertTriangle className="h-7 w-7 text-[var(--color-warning)]" aria-hidden="true" />
            <p className="text-[length:var(--text-heading)] font-semibold leading-[1.35]">
              {t('viewport.contextLostTitle')}
            </p>
            <p className="max-w-sm text-[length:var(--text-body)] leading-[1.5] text-[var(--color-text-muted)]">
              {t('viewport.contextLostDesc')}
            </p>
          </div>
        )}
      </div>
    );
  },
);
