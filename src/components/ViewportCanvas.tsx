import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { AlertTriangle } from 'lucide-react';
import type { Mat3 } from '../core';
import type { InteractionMode } from '../editor';
import type { CameraSnapshotState } from '../io';
import type {
  AxisPreset,
  HitCandidate,
  LatticePlaneRule,
  ProjectionMode,
  RenderAtomInstance,
  RenderLatticePlanesData,
  RenderSceneData,
  RenderVectorFieldData,
  ThemeMode,
  VectorOverlaySettings,
} from '../viewer';
import {
  AxisGizmo,
  CrystalViewport,
  type MeasurementOverlayItem,
  type PickScreenPoint,
  type SnapshotOptions,
} from '../renderer';

export interface ViewportCanvasHandle {
  alignToAxis: (preset: AxisPreset) => void;
  resetView: () => void;
  getCameraState: () => CameraSnapshotState | null;
  setCameraState: (state: CameraSnapshotState) => void;
  captureSnapshot: (options: SnapshotOptions) => Promise<Blob>;
  getViewportSize: () => { readonly width: number; readonly height: number };
  getMaxSnapshotSize: () => number;
}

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
  readonly latticePlanesData: RenderLatticePlanesData;
  readonly latticePlaneRules: readonly LatticePlaneRule[];
  readonly vectorFieldData: RenderVectorFieldData;
  readonly vectorOverlaySettings: VectorOverlaySettings;
  readonly measurementAtoms: readonly RenderAtomInstance[];
  readonly interactionMode: InteractionMode;
  readonly onPick: (candidates: readonly HitCandidate[], point: PickScreenPoint) => void;
  readonly consumePendingCameraState?: () => CameraSnapshotState | null;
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
      latticePlanesData,
      latticePlaneRules,
      vectorFieldData,
      vectorOverlaySettings,
      measurementAtoms,
      interactionMode,
      onPick,
      consumePendingCameraState,
    },
    ref,
  ) {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const gizmoCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const viewportRef = useRef<CrystalViewport | null>(null);
    const gizmoRef = useRef<AxisGizmo | null>(null);
    const lastCameraResetTokenRef = useRef<string>('');
    const latticeRef = useRef<Mat3>(lattice);
    const onPickRef = useRef(onPick);
    const consumePendingCameraStateRef = useRef(consumePendingCameraState);

    const [overlays, setOverlays] = useState<readonly MeasurementOverlayItem[]>([]);
    const [contextLost, setContextLost] = useState(false);

    latticeRef.current = lattice;
    onPickRef.current = onPick;
    consumePendingCameraStateRef.current = consumePendingCameraState;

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

      const viewport = new CrystalViewport(mountEl, {
        onPick: (candidates, point) => {
          onPickRef.current(candidates, point);
        },
        onCameraQuaternionChange: (quaternion) => {
          gizmo.render(quaternion);
        },
        onOverlaysChange: (items) => {
          setOverlays(items);
        },
        onContextLostChange: (lost) => {
          setContextLost(lost);
        },
      });
      viewportRef.current = viewport;

      return () => {
        viewport.dispose();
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
        if (pendingCamera) {
          viewport.setSceneData(sceneData, false);
          viewport.setCameraState(pendingCamera);
          return;
        }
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

    // Sync measurement highlights & dashed lines (selection highlights are driven by sceneData)
    useEffect(() => {
      viewportRef.current?.setMeasurementAtoms(measurementAtoms);
    }, [measurementAtoms]);

    return (
      <div
        data-testid="crystal-viewport"
        data-atoms-count={sceneData.atoms.length}
        data-bonds-count={sceneData.bondHalves.length}
        data-polyhedra-count={sceneData.polyhedra.polyhedra.length}
        data-planes-count={latticePlanesData.planes.length}
        data-vectors-count={vectorFieldData.vectors.length}
        data-mode={interactionMode}
        className={`relative h-full w-full overflow-hidden touch-none select-none overscroll-none ${
          interactionMode === 'measure' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
        }`}
      >
        {/* Dedicated empty container for Three.js WebGL canvas */}
        <div
          ref={mountRef}
          className="h-full w-full touch-none select-none overscroll-none"
        />

        {/* 2D HTML measurement distance/angle/point overlays projected from 3D world space */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden"
        >
          {overlays.map((item) => {
            if (item.kind === 'point') {
              return (
                <div
                  key={item.id}
                  style={{
                    transform: `translate3d(${item.x}px, ${item.y}px, 0) translate(-50%, -50%)`,
                  }}
                  className="absolute left-0 top-0 flex h-5 w-5 items-center justify-center rounded-full border border-amber-300 bg-amber-500 text-[11px] font-semibold font-mono text-slate-950 shadow-sm"
                >
                  {item.text}
                </div>
              );
            }

            return (
              <div
                key={item.id}
                style={{
                  transform: `translate3d(${item.x}px, ${item.y}px, 0) translate(-50%, -50%)`,
                }}
                className={`absolute left-0 top-0 rounded border px-1.5 py-0.5 text-xs font-medium font-mono tabular-nums shadow-sm whitespace-nowrap ${
                  item.kind === 'angle'
                    ? 'border-sky-400/70 bg-slate-950/92 text-sky-200 dark:bg-slate-950/92'
                    : 'border-amber-400/70 bg-slate-950/92 text-amber-200 dark:bg-slate-950/92'
                }`}
              >
                {item.text}
              </div>
            );
          })}
        </div>

        {/* Bottom-left AxisGizmo (elevated above mobile collapsed drawer + floating EditorToolbar) */}
        <canvas
          ref={gizmoCanvasRef}
          aria-label="Crystallographic axes orientation gizmo"
          className="pointer-events-none absolute bottom-28 left-3 z-10 md:bottom-4 md:left-4"
        />

        {/* WebGL context-lost fallback */}
        {contextLost && (
          <div
            role="alert"
            className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-slate-950/90 px-6 text-center text-slate-100"
          >
            <AlertTriangle className="h-7 w-7 text-amber-400" aria-hidden="true" />
            <p className="text-sm font-semibold">WebGL context lost</p>
            <p className="max-w-sm text-xs text-slate-300">
              Graphics hardware was temporarily interrupted. Waiting for automatic WebGL recovery.
            </p>
          </div>
        )}
      </div>
    );
  },
);
