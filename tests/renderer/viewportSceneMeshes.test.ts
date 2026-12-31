import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { PolyhedraLayer } from '../../src/renderer/PolyhedraLayer';
import { ViewportMeasurementOverlay } from '../../src/renderer/ViewportMeasurementOverlay';
import { ViewportSceneMeshes } from '../../src/renderer/ViewportSceneMeshes';
import {
  collectHighlightedMeasurementAtoms,
  resolveMeasurements,
  type MeasurementRecord,
  type RenderAtomInstance,
  type RenderSceneData,
} from '../../src/viewer';

function makeAtom(overrides: Partial<RenderAtomInstance> & { instanceKey: string }): RenderAtomInstance {
  return {
    instanceKey: overrides.instanceKey,
    atomIndex: overrides.atomIndex ?? 0,
    atomId: overrides.atomId ?? overrides.instanceKey,
    element: overrides.element ?? 'Pb',
    rawLabel: overrides.rawLabel ?? 'Pb',
    cart: overrides.cart ?? [0, 0, 0],
    frac: overrides.frac ?? [0, 0, 0],
    imageShift: overrides.imageShift ?? [0, 0, 0],
    radius: overrides.radius ?? 0.72,
    colorHex: overrides.colorHex ?? '#575961',
    isBoundaryImage: overrides.isBoundaryImage ?? false,
    isBoundaryCompleted: overrides.isBoundaryCompleted,
    isSelected: overrides.isSelected ?? false,
    isFixed: overrides.isFixed ?? false,
  };
}

function makeRichSceneData(): RenderSceneData {
  const atoms: RenderAtomInstance[] = [
    makeAtom({
      instanceKey: '0:0,0,0',
      atomIndex: 0,
      element: 'Pb',
      cart: [0, 0, 0],
      isSelected: true,
      isFixed: true,
    }),
    makeAtom({
      instanceKey: '1:0,0,0',
      atomIndex: 1,
      element: 'Br',
      cart: [2.9, 0, 0],
      radius: 0.54,
      colorHex: '#a62929',
      isSelected: true,
      isFixed: false,
    }),
    makeAtom({
      instanceKey: '2:0,0,0',
      atomIndex: 2,
      element: 'Br',
      cart: [0, 2.9, 0],
      radius: 0.54,
      colorHex: '#a62929',
      isSelected: false,
      isFixed: false,
    }),
  ];

  return {
    atoms,
    bondHalves: [
      {
        from: [0, 0, 0],
        to: [1.45, 0, 0],
        radius: 0.09,
        colorHex: '#575961',
        fromInstanceKey: '0:0,0,0',
        toInstanceKey: '1:0,0,0',
        fromAtomId: '0:0,0,0',
        toAtomId: '1:0,0,0',
        bondLength: 2.9,
        style: 'solid',
      },
      {
        from: [2.9, 0, 0],
        to: [1.45, 0, 0],
        radius: 0.09,
        colorHex: '#a62929',
        fromInstanceKey: '1:0,0,0',
        toInstanceKey: '0:0,0,0',
        fromAtomId: '1:0,0,0',
        toAtomId: '0:0,0,0',
        bondLength: 2.9,
        style: 'dashed',
      },
    ],
    unitCellEdges: [
      { from: [0, 0, 0], to: [5.8, 0, 0] },
      { from: [0, 0, 0], to: [0, 5.8, 0] },
    ],
    unitCellAxes: [
      { axis: 'a', from: [0, 0, 0], to: [5.8, 0, 0], colorHex: '#ef4444' },
      { axis: 'b', from: [0, 0, 0], to: [0, 5.8, 0], colorHex: '#22c55e' },
      { axis: 'c', from: [0, 0, 0], to: [0, 0, 5.8], colorHex: '#3b82f6' },
    ],
    polyhedra: {
      polyhedra: [
        {
          centerInstanceKey: '0:0,0,0',
          centerAtomIndex: 0,
          centerAtomId: '0:0,0,0',
          centerElement: 'Pb',
          ligandElement: 'Br',
          colorHex: '#575961',
          vertices: [
            [1, 0, 0],
            [-1, 0, 0],
            [0, 1, 0],
            [0, 0, 1],
          ],
          triangleIndices: [0, 2, 3, 1, 3, 2, 0, 3, 1, 0, 1, 2],
          edgeIndices: [0, 2, 2, 3, 3, 0],
          metrics: {
            coordinationNumber: 4,
            avgBondLength: 1,
            minBondLength: 1,
            maxBondLength: 1,
            distortionIndex: 0,
            volume: 1.33,
          },
        },
      ],
    },
    latticePlanes: { planes: [] },
    vectorField: { vectors: [], maxMagnitude: 0 },
    latticeParams: { a: 5.8, b: 5.8, c: 5.8, alpha: 90, beta: 90, gamma: 90, volume: 195.112 },
    center: [1.45, 1.45, 0],
    boundingRadius: 4.5,
  };
}

describe('ViewportSceneMeshes, PolyhedraLayer, and ViewportMeasurementOverlay', () => {
  it('enforces renderOrder hierarchy (0 -> 1/2/3 -> 4 -> 5 -> 10) and measurement priority over selection', () => {
    const scene = new THREE.Scene();
    const container = { clientWidth: 800, clientHeight: 600 } as unknown as HTMLElement;
    const onOverlaysChange = vi.fn();

    const sceneMeshes = new ViewportSceneMeshes(scene);
    const polyhedraLayer = new PolyhedraLayer(sceneMeshes.getToonGradientTexture());
    scene.add(polyhedraLayer.group);
    const overlay = new ViewportMeasurementOverlay(scene, container, onOverlaysChange);

    const sceneData = makeRichSceneData();
    // Atom 1 is BOTH selected and measured -> measurement outline must take exclusive priority
    const measuredAtoms = [sceneData.atoms[1]!, sceneData.atoms[2]!];

    sceneMeshes.setSceneData(sceneData, measuredAtoms);
    polyhedraLayer.update(sceneData.polyhedra);
    polyhedraLayer.setStyle({ visible: true, opacity: 0.45, showEdges: true });

    const camera = new THREE.PerspectiveCamera(40, 800 / 600, 0.05, 500);
    camera.position.set(0, 0, 18);
    camera.lookAt(1.45, 1.45, 0);
    camera.updateMatrixWorld();

    overlay.setMeasurementAtoms(measuredAtoms, camera);

    const atomMesh = sceneMeshes.getAtomMesh()!;
    expect(atomMesh.renderOrder).toBe(0);
    expect(atomMesh.count).toBe(3);

    const bondMesh = scene.children.find(
      (c): c is THREE.InstancedMesh =>
        c instanceof THREE.InstancedMesh && c !== atomMesh && c.renderOrder === 0,
    );
    expect(bondMesh).toBeDefined();
    expect(bondMesh!.renderOrder).toBe(0);

    const selectiveDynamicsLines = scene.children.find(
      (c): c is THREE.LineSegments => c instanceof THREE.LineSegments && c.renderOrder === 3,
    );
    expect(selectiveDynamicsLines).toBeDefined();

    const snap = sceneMeshes.getSnapshotResources();
    const selectedMesh = snap.selectedHighlightMesh!;
    expect(selectedMesh).not.toBeNull();
    expect(selectedMesh.renderOrder).toBe(4);
    // Only atom 0 remains in selectedHighlightMesh because atom 1 was promoted to measurement
    expect(selectedMesh.count).toBe(1);

    const measureMesh = snap.highlightGroup.children[0] as THREE.InstancedMesh;
    expect(measureMesh).toBeDefined();
    expect(measureMesh.renderOrder).toBe(5);
    expect(measureMesh.count).toBe(2);

    // Polyhedra two-pass transparency + outer edges (1 / 2 / 3)
    const polyBack = polyhedraLayer.group.children.find(
      (c) => c instanceof THREE.Mesh && c.renderOrder === 1,
    );
    const polyFront = polyhedraLayer.group.children.find(
      (c) => c instanceof THREE.Mesh && c.renderOrder === 2,
    );
    const polyEdges = polyhedraLayer.group.children.find(
      (c) => c instanceof THREE.LineSegments && c.renderOrder === 3,
    );
    expect(polyBack).toBeDefined();
    expect(polyFront).toBeDefined();
    expect(polyEdges).toBeDefined();

    // Measurement dashed line sits on top at renderOrder = 10 with depthTest = false
    const measureLine = overlay.getMeasurementLine()!;
    expect(measureLine).not.toBeNull();
    expect(measureLine.renderOrder).toBe(10);
    expect((measureLine.material as THREE.LineDashedMaterial).depthTest).toBe(false);

    // Distance overlay emitted once; duplicate emitOverlays without force is deduplicated
    expect(onOverlaysChange).toHaveBeenCalledTimes(1);
    const emittedItems = onOverlaysChange.mock.calls[0]![0];
    expect(emittedItems.some((item: { kind: string }) => item.kind === 'distance')).toBe(true);
    overlay.emitOverlays(camera, false);
    expect(onOverlaysChange).toHaveBeenCalledTimes(1);

    // 3-atom measurement emits angle overlay as well
    overlay.setMeasurementAtoms(sceneData.atoms, camera);
    expect(onOverlaysChange).toHaveBeenCalledTimes(2);
    const itemsWithAngle = onOverlaysChange.mock.calls[1]![0];
    expect(itemsWithAngle.some((item: { kind: string }) => item.kind === 'angle')).toBe(true);

    overlay.dispose();
    polyhedraLayer.dispose();
    sceneMeshes.dispose();
  });

  it('updates outline matrices (ortho & persp), depth fog, shading styles, and toon texture rebuild cleanly', () => {
    const scene = new THREE.Scene();
    const sceneMeshes = new ViewportSceneMeshes(scene);
    const baseData = makeRichSceneData();
    // Include an antiparallel vertical bond (direction [0, -1, 0]) to exercise X_AXIS PI quaternion branch
    const sceneData: RenderSceneData = {
      ...baseData,
      bondHalves: [
        ...baseData.bondHalves,
        {
          from: [0, 2, 0],
          to: [0, 0.5, 0],
          radius: 0.09,
          colorHex: '#a62929',
          fromInstanceKey: '2:0,0,0',
          toInstanceKey: '0:0,0,0',
          fromAtomId: '2:0,0,0',
          toAtomId: '0:0,0,0',
          bondLength: 3.0,
          style: 'solid',
        },
      ],
    };

    sceneMeshes.setSilhouetteOutline(true);
    sceneMeshes.setDepthCueing(true);
    sceneMeshes.setSceneData(sceneData, [sceneData.atoms[1]!]);

    // Switching across all 4 shading styles swaps atom material cleanly
    expect(sceneMeshes.setShadingStyle('standard')).toBe(false);
    expect(sceneMeshes.setShadingStyle('glossy')).toBe(true);
    expect(sceneMeshes.getAtomMesh()!.material).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(sceneMeshes.setShadingStyle('matte')).toBe(true);
    expect(sceneMeshes.getAtomMesh()!.material).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(sceneMeshes.setShadingStyle('toon')).toBe(true);
    expect(sceneMeshes.getAtomMesh()!.material).toBeInstanceOf(THREE.MeshToonMaterial);

    // Rebuilding Toon gradient texture disposes the old texture and rebinds toon material
    const prevToon = sceneMeshes.getToonGradientTexture()!;
    const prevToonDispose = vi.spyOn(prevToon, 'dispose');
    const nextToon = sceneMeshes.rebuildToonGradientTexture();
    expect(prevToonDispose).toHaveBeenCalledTimes(1);
    expect(nextToon).not.toBe(prevToon);
    expect((sceneMeshes.getAtomMesh()!.material as THREE.MeshToonMaterial).gradientMap).toBe(
      nextToon,
    );

    const persp = new THREE.PerspectiveCamera(40, 800 / 600, 0.05, 500);
    persp.position.set(0, 0, 18);
    persp.lookAt(0, 0, 0);
    const ortho = new THREE.OrthographicCamera(-8, 8, 8, -8, -500, 500);
    ortho.position.set(0, 0, 20);
    ortho.lookAt(0, 0, 0);

    // Orthographic dynamic sync
    sceneMeshes.syncDynamicVisuals(ortho, persp, ortho, 600, false);
    expect(scene.fog).toBe(sceneMeshes.getSnapshotResources().depthFog);

    const selectedMesh = sceneMeshes.getSnapshotResources().selectedHighlightMesh!;
    const mat = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    selectedMesh.getMatrixAt(0, mat);
    mat.decompose(pos, quat, scale);
    // Highlight shell radius must strictly exceed base atom radius (0.72)
    expect(scale.x).toBeGreaterThan(0.72);

    // Perspective dynamic sync updates matrices cleanly without NaN
    sceneMeshes.syncDynamicVisuals(persp, persp, ortho, 600, false);
    selectedMesh.getMatrixAt(0, mat);
    mat.decompose(pos, quat, scale);
    expect(Number.isFinite(scale.x)).toBe(true);
    expect(scale.x).toBeGreaterThan(0.72);

    // Disabling depthCueing clears scene.fog
    sceneMeshes.setDepthCueing(false);
    sceneMeshes.syncDynamicVisuals(ortho, persp, ortho, 600, false);
    expect(scene.fog).toBeNull();

    // Switching theme updates outline and unit cell colors
    expect(sceneMeshes.applyTheme('light')).toBe(true);
    expect(sceneMeshes.applyTheme('light')).toBe(false);
    expect(sceneMeshes.getSnapshotResources().unitCellEdgeMaterial.opacity).toBe(1.0);

    // Context restore rebuild re-creates instanced meshes cleanly
    const atomMeshBeforeRestore = sceneMeshes.getAtomMesh();
    sceneMeshes.rebuildForContextRestore([sceneData.atoms[1]!]);
    expect(sceneMeshes.getAtomMesh()).not.toBe(atomMeshBeforeRestore);
    expect(sceneMeshes.getAtomMesh()!.count).toBe(3);

    sceneMeshes.dispose();
  });

  it('disposes all shared geometries, materials, textures, and replaceable meshes on dispose()', () => {
    const scene = new THREE.Scene();
    const sceneMeshes = new ViewportSceneMeshes(scene);
    const polyhedraLayer = new PolyhedraLayer(sceneMeshes.getToonGradientTexture());
    const sceneData = makeRichSceneData();

    sceneMeshes.setSilhouetteOutline(true);
    sceneMeshes.setDepthCueing(true);
    sceneMeshes.setSceneData(sceneData, [sceneData.atoms[1]!]);
    polyhedraLayer.update(sceneData.polyhedra);

    const snap = sceneMeshes.getSnapshotResources();
    const toonTex = sceneMeshes.getToonGradientTexture()!;
    const atomMesh = sceneMeshes.getAtomMesh()!;
    const instancedMeshes = scene.children.filter(
      (c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh,
    );
    const selectiveLines = scene.children.find(
      (c): c is THREE.LineSegments => c instanceof THREE.LineSegments,
    )!;

    const toonDisposeSpy = vi.spyOn(toonTex, 'dispose');
    const allInstancedSpies = instancedMeshes.map((m) => vi.spyOn(m, 'dispose'));
    const selectiveGeoDisposeSpy = vi.spyOn(selectiveLines.geometry, 'dispose');
    const silhouetteMatDisposeSpy = vi.spyOn(snap.silhouetteMaterial, 'dispose');
    const selectedMatDisposeSpy = vi.spyOn(snap.selectedHighlightMaterial, 'dispose');
    const measureMatDisposeSpy = vi.spyOn(snap.measureHighlightMaterial, 'dispose');
    const unitCellMatDisposeSpy = vi.spyOn(snap.unitCellEdgeMaterial, 'dispose');

    // Also spy on one geometry and material from PolyhedraLayer
    const polyBackMesh = polyhedraLayer.group.children.find(
      (c) => c instanceof THREE.Mesh && c.renderOrder === 1,
    ) as THREE.Mesh;
    const polyGeoDisposeSpy = vi.spyOn(polyBackMesh.geometry, 'dispose');

    sceneMeshes.dispose();
    polyhedraLayer.dispose();

    expect(toonDisposeSpy).toHaveBeenCalledTimes(1);
    expect(instancedMeshes).toContain(atomMesh);
    for (const spy of allInstancedSpies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }
    expect(selectiveGeoDisposeSpy).toHaveBeenCalledTimes(1);
    expect(silhouetteMatDisposeSpy).toHaveBeenCalledTimes(1);
    expect(selectedMatDisposeSpy).toHaveBeenCalledTimes(1);
    expect(measureMatDisposeSpy).toHaveBeenCalledTimes(1);
    expect(unitCellMatDisposeSpy).toHaveBeenCalledTimes(1);
    expect(polyGeoDisposeSpy).toHaveBeenCalledTimes(1);
    expect(sceneMeshes.getToonGradientTexture()).toBeNull();
    expect(sceneMeshes.getAtomMesh()).toBeNull();
    expect(scene.fog).toBeNull();
  });

  it('renders multi-measurement dashed LineSegments (order 10), 3D angle arcs (order 9), deduplicated highlights, and disposes cleanly', () => {
    const scene = new THREE.Scene();
    const container = { clientWidth: 800, clientHeight: 600 } as unknown as HTMLElement;
    const onOverlaysChange = vi.fn();

    const sceneMeshes = new ViewportSceneMeshes(scene);
    const overlay = new ViewportMeasurementOverlay(scene, container, onOverlaysChange);
    const sceneData = makeRichSceneData();

    const records: readonly MeasurementRecord[] = [
      { id: 'dist-1', kind: 'distance', instanceKeys: ['0:0,0,0', '1:0,0,0'] },
      { id: 'angle-1', kind: 'angle', instanceKeys: ['1:0,0,0', '0:0,0,0', '2:0,0,0'] },
    ];
    const atomMap = new Map(sceneData.atoms.map((a) => [a.instanceKey, a]));
    const resolved = resolveMeasurements(records, atomMap);
    const pendingAtoms = [sceneData.atoms[2]!];
    const highlighted = collectHighlightedMeasurementAtoms(resolved, pendingAtoms);

    // Atoms 0, 1, 2 are referenced multiple times across dist-1, angle-1, and pending -> deduplicated to 3
    expect(highlighted).toHaveLength(3);
    sceneMeshes.setSceneData(sceneData, highlighted);
    const snap = sceneMeshes.getSnapshotResources();
    const measureMesh = snap.highlightGroup.children[0] as THREE.InstancedMesh;
    expect(measureMesh.count).toBe(3);
    // All selected atoms (0 and 1) were promoted to measurement highlight
    expect(snap.selectedHighlightMesh).toBeNull();

    const camera = new THREE.PerspectiveCamera(40, 800 / 600, 0.05, 500);
    camera.position.set(0, 0, 18);
    camera.lookAt(1.45, 1.45, 0);
    camera.updateMatrixWorld();

    overlay.setMeasurements(resolved, pendingAtoms, camera);

    const group = overlay.getMeasurementGroup();
    const dashedLines = group.children.find(
      (c): c is THREE.LineSegments => c instanceof THREE.LineSegments && c.renderOrder === 10,
    );
    const angleArcs = group.children.find(
      (c): c is THREE.LineSegments => c instanceof THREE.LineSegments && c.renderOrder === 9,
    );
    expect(dashedLines).toBeDefined();
    expect((dashedLines!.material as THREE.LineDashedMaterial).depthTest).toBe(false);
    // 1 segment for dist-1 + 2 leg segments for angle-1 = 3 segments = 6 vertices
    expect(dashedLines!.geometry.getAttribute('position').count).toBe(6);

    expect(angleArcs).toBeDefined();
    expect((angleArcs!.material as THREE.LineBasicMaterial).depthTest).toBe(false);
    expect(angleArcs!.geometry.getAttribute('position').count).toBeGreaterThan(2);

    // Emitted overlays carry measurementId on completed badges and point marker only for pending
    expect(onOverlaysChange).toHaveBeenCalledTimes(1);
    const emitted = onOverlaysChange.mock.calls[0]![0] as readonly {
      readonly kind: string;
      readonly text: string;
      readonly measurementId?: string;
    }[];
    const distItem = emitted.find((i) => i.kind === 'distance');
    const angleItem = emitted.find((i) => i.kind === 'angle');
    const pointItems = emitted.filter((i) => i.kind === 'point');
    expect(distItem?.measurementId).toBe('dist-1');
    expect(angleItem?.measurementId).toBe('angle-1');
    expect(angleItem?.text).toBe('90.00°');
    expect(pointItems).toHaveLength(1);
    expect(pointItems[0]?.text).toBe('1');
    expect(pointItems[0]?.measurementId).toBeUndefined();

    // Dispose cleans up both line and arc geometries & materials
    const lineGeoSpy = vi.spyOn(dashedLines!.geometry, 'dispose');
    const lineMatSpy = vi.spyOn(dashedLines!.material as THREE.Material, 'dispose');
    const arcGeoSpy = vi.spyOn(angleArcs!.geometry, 'dispose');
    const arcMatSpy = vi.spyOn(angleArcs!.material as THREE.Material, 'dispose');

    overlay.dispose();
    sceneMeshes.dispose();

    expect(lineGeoSpy).toHaveBeenCalledTimes(1);
    expect(lineMatSpy).toHaveBeenCalledTimes(1);
    expect(arcGeoSpy).toHaveBeenCalledTimes(1);
    expect(arcMatSpy).toHaveBeenCalledTimes(1);
    expect(group.children).toHaveLength(0);
  });

  it('renders multi-color annotationHighlightMesh (order 4.5), overrides single bondMesh in-place (ADR-034), and manages highlightAngleGroup (order 9) with clean dispose', () => {
    const scene = new THREE.Scene();
    const container = { clientWidth: 800, clientHeight: 600 } as unknown as HTMLElement;
    const onOverlaysChange = vi.fn();

    const sceneMeshes = new ViewportSceneMeshes(scene);
    const overlay = new ViewportMeasurementOverlay(scene, container, onOverlaysChange);
    const sceneData = makeRichSceneData();

    // Atom 0 is selected, atom 1 is measured, atom 2 is neither -> only atom 2 gets custom outline
    sceneMeshes.setSceneData(sceneData, [sceneData.atoms[1]!]);
    const bondMeshBefore = sceneMeshes.getBondMesh()!;
    expect(bondMeshBefore).not.toBeNull();
    const initialBondCount = bondMeshBefore.count;

    const baseBondMatrix = new THREE.Matrix4();
    const basePos = new THREE.Vector3();
    const baseQuat = new THREE.Quaternion();
    const baseScale = new THREE.Vector3();
    bondMeshBefore.getMatrixAt(0, baseBondMatrix);
    baseBondMatrix.decompose(basePos, baseQuat, baseScale);

    sceneMeshes.setHighlightAnnotations({
      atoms: [
        { id: 'atom:0:0,0,0', atomId: '0:0,0,0', colorHex: '#e11d48' }, // shadowed by Selection
        { id: 'atom:1:0,0,0', atomId: '1:0,0,0', colorHex: '#f59e0b' }, // shadowed by Measurement
        { id: 'atom:2:0,0,0', atomId: '2:0,0,0', colorHex: '#06b6d4' }, // rendered in annotationHighlightMesh
      ],
      bonds: [
        {
          id: 'bond:0:0,0,0|1:0,0,0',
          atomIdA: '0:0,0,0',
          atomIdB: '1:0,0,0',
          colorHex: '#e11d48',
          thicknessMultiplier: 2.0,
        },
      ],
      angles: [
        {
          id: 'angle:1:0,0,0|0:0,0,0|2:0,0,0',
          atomIdA: '1:0,0,0',
          vertexAtomId: '0:0,0,0',
          atomIdC: '2:0,0,0',
          colorHex: '#8b5cf6',
          showSector: true,
        },
      ],
    });

    // 1. Multi-color BackSide annotationHighlightMesh at renderOrder = 4.5
    const annotationMesh = sceneMeshes.getAnnotationHighlightMesh()!;
    expect(annotationMesh).not.toBeNull();
    expect(annotationMesh.renderOrder).toBe(4.5);
    expect(annotationMesh.count).toBe(1);
    const annotationMat = annotationMesh.material as THREE.MeshBasicMaterial;
    expect(annotationMat.color.getHex()).toBe(0xffffff);
    expect(annotationMat.side).toBe(THREE.BackSide);
    expect(annotationMat.depthWrite).toBe(false);
    expect(annotationMat.fog).toBe(false);

    const instColor = new THREE.Color();
    annotationMesh.getColorAt(0, instColor);
    expect(instColor.getHex()).toBe(0x06b6d4);

    // 2. Single bondMesh reference and instance count strictly unchanged (ADR-034)
    const bondMeshAfter = sceneMeshes.getBondMesh()!;
    expect(bondMeshAfter).toBe(bondMeshBefore);
    expect(bondMeshAfter.count).toBe(initialBondCount);

    const hlBondMatrix = new THREE.Matrix4();
    const hlScale = new THREE.Vector3();
    bondMeshAfter.getMatrixAt(0, hlBondMatrix);
    hlBondMatrix.decompose(basePos, baseQuat, hlScale);
    expect(hlScale.x).toBeCloseTo(baseScale.x * 2.0, 5);
    bondMeshAfter.getColorAt(0, instColor);
    expect(instColor.getHex()).toBe(0xe11d48);

    // Temporarily hiding highlights hides annotation outline and restores base bond radius in-place
    sceneMeshes.setHighlightsVisible(false);
    expect(annotationMesh.visible).toBe(false);
    expect(sceneMeshes.getBondMesh()).toBe(bondMeshBefore);
    bondMeshAfter.getMatrixAt(0, hlBondMatrix);
    hlBondMatrix.decompose(basePos, baseQuat, hlScale);
    expect(hlScale.x).toBeCloseTo(baseScale.x, 5);

    sceneMeshes.setHighlightsVisible(true);
    expect(annotationMesh.visible).toBe(true);
    bondMeshAfter.getMatrixAt(0, hlBondMatrix);
    hlBondMatrix.decompose(basePos, baseQuat, hlScale);
    expect(hlScale.x).toBeCloseTo(baseScale.x * 2.0, 5);

    // 3. Highlight angle group renders arc + translucent DoubleSide sector at renderOrder = 9
    overlay.setHighlightAngles(
      [
        {
          id: 'angle:1:0,0,0|0:0,0,0|2:0,0,0',
          atomIdA: '1:0,0,0',
          vertexAtomId: '0:0,0,0',
          atomIdC: '2:0,0,0',
          colorHex: '#8b5cf6',
          showSector: true,
        },
      ],
      sceneData.atoms,
    );
    const hlGroup = overlay.getHighlightAngleGroup();
    expect(hlGroup.children).toHaveLength(2);
    const arcObj = hlGroup.children.find((c): c is THREE.LineSegments => c instanceof THREE.LineSegments);
    const sectorObj = hlGroup.children.find((c): c is THREE.Mesh => c instanceof THREE.Mesh);
    expect(arcObj?.renderOrder).toBe(9);
    expect(sectorObj?.renderOrder).toBe(9);
    const sectorMat = sectorObj!.material as THREE.MeshBasicMaterial;
    expect(sectorMat.side).toBe(THREE.DoubleSide);
    expect(sectorMat.depthWrite).toBe(false);
    expect(sectorMat.transparent).toBe(true);

    // Toggling showSector: false removes sector Mesh while keeping arc LineSegments
    const sectorGeoSpy = vi.spyOn(sectorObj!.geometry, 'dispose');
    const sectorMatSpy = vi.spyOn(sectorMat, 'dispose');
    overlay.setHighlightAngles(
      [
        {
          id: 'angle:1:0,0,0|0:0,0,0|2:0,0,0',
          atomIdA: '1:0,0,0',
          vertexAtomId: '0:0,0,0',
          atomIdC: '2:0,0,0',
          colorHex: '#8b5cf6',
          showSector: false,
        },
      ],
      sceneData.atoms,
    );
    expect(sectorGeoSpy).toHaveBeenCalledTimes(1);
    expect(sectorMatSpy).toHaveBeenCalledTimes(1);
    expect(hlGroup.children).toHaveLength(1);
    expect(hlGroup.children[0]).toBeInstanceOf(THREE.LineSegments);

    const remainingArc = hlGroup.children[0] as THREE.LineSegments;
    const remainingArcGeoSpy = vi.spyOn(remainingArc.geometry, 'dispose');
    const remainingArcMatSpy = vi.spyOn(remainingArc.material as THREE.Material, 'dispose');

    overlay.dispose();
    sceneMeshes.dispose();

    expect(remainingArcGeoSpy).toHaveBeenCalledTimes(1);
    expect(remainingArcMatSpy).toHaveBeenCalledTimes(1);
    expect(hlGroup.children).toHaveLength(0);
    expect(sceneMeshes.getAnnotationHighlightMesh()).toBeNull();
  });
});

