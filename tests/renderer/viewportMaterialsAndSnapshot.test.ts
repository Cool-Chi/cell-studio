import { createElement } from 'react';
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PREVIEW_DEBOUNCE_MS,
  PREVIEW_MAX_EDGE,
  SnapshotModal,
} from '../../src/components/SnapshotModal';
import type { AxisGizmo } from '../../src/renderer/AxisGizmo';
import {
  DARK_VIEWPORT_BG,
  getOutlineThemeColors,
  getUnitCellEdgeStyle,
  TOON_GRADIENT_LEVELS,
} from '../../src/renderer/renderingMath';
import {
  bakePmremEnvironment,
  canRenderHalfFloatFbo,
  createAtomMaterialSet,
  createBondMaterialSet,
  createToonGradientTexture,
  detectSoftwareGl,
  SHADING_STYLES,
} from '../../src/renderer/ViewportMaterials';
import {
  drawMeasurementOverlaysToContext,
  exportViewportSnapshot,
  type SnapshotOptions,
  type ViewportSnapshotContext,
} from '../../src/renderer/ViewportSnapshotExporter';
import {
  resolveMeasurements,
  type MeasurementRecord,
  type RenderAtomInstance,
} from '../../src/viewer';
import { createDeferred, flushMicrotasks } from '../helpers/deferred';
import {
  act,
  installTestDomGlobals,
  renderReactTree,
  uninstallTestDomGlobals,
} from '../helpers/reactHookHarness';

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
    isSelected: overrides.isSelected ?? false,
    isFixed: overrides.isFixed ?? false,
  };
}

describe('ViewportMaterials', () => {
  const originalDocument = globalThis.document;

  afterEach(() => {
    if (originalDocument === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    } else {
      Object.defineProperty(globalThis, 'document', {
        value: originalDocument,
        configurable: true,
        writable: true,
      });
    }
  });

  it('creates 4-level Toon DataTexture and all 4 shading material sets with clean dispose()', () => {
    const toonMap = createToonGradientTexture();
    expect(toonMap.minFilter).toBe(THREE.NearestFilter);
    expect(toonMap.magFilter).toBe(THREE.NearestFilter);
    expect(toonMap.generateMipmaps).toBe(false);
    expect(toonMap.image.width).toBe(TOON_GRADIENT_LEVELS.length);
    expect(toonMap.image.height).toBe(1);

    const atomSet = createAtomMaterialSet(toonMap);
    const bondSet = createBondMaterialSet(toonMap);

    expect(atomSet.standard).toBeInstanceOf(THREE.MeshPhongMaterial);
    expect(atomSet.glossy).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(atomSet.matte).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(atomSet.toon).toBeInstanceOf(THREE.MeshToonMaterial);
    expect((atomSet.toon as THREE.MeshToonMaterial).gradientMap).toBe(toonMap);

    expect(bondSet.standard).toBeInstanceOf(THREE.MeshPhongMaterial);
    expect(bondSet.glossy).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(bondSet.matte).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(bondSet.toon).toBeInstanceOf(THREE.MeshToonMaterial);
    expect((bondSet.toon as THREE.MeshToonMaterial).gradientMap).toBe(toonMap);

    const disposeSpies = [
      vi.spyOn(toonMap, 'dispose'),
      ...SHADING_STYLES.map((s) => vi.spyOn(atomSet[s], 'dispose')),
      ...SHADING_STYLES.map((s) => vi.spyOn(bondSet[s], 'dispose')),
    ];

    for (const style of SHADING_STYLES) {
      atomSet[style].dispose();
      bondSet[style].dispose();
    }
    toonMap.dispose();

    for (const spy of disposeSpies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }
  });

  it('detects software vs hardware WebGL renderers safely and cleans up probe context', () => {
    delete (globalThis as Record<string, unknown>).document;
    expect(detectSoftwareGl()).toBe(true);

    const loseContext = vi.fn();
    let rendererName = 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))';
    const fakeGl = {
      RENDERER: 0x1f01,
      getExtension: vi.fn((name: string) => {
        if (name === 'WEBGL_debug_renderer_info') return { UNMASKED_RENDERER_WEBGL: 0x9246 };
        if (name === 'WEBGL_lose_context') return { loseContext };
        return null;
      }),
      getParameter: vi.fn(() => rendererName),
    };

    Object.defineProperty(globalThis, 'document', {
      value: {
        createElement: () => ({
          getContext: () => fakeGl,
        }),
      },
      configurable: true,
      writable: true,
    });

    expect(detectSoftwareGl()).toBe(true);
    expect(loseContext).toHaveBeenCalledTimes(1);

    rendererName = 'Apple M2 Pro';
    expect(detectSoftwareGl()).toBe(false);
    expect(loseContext).toHaveBeenCalledTimes(2);
  });

  it('probes half-float FBO capability safely and restores GL bindings on success or failure', () => {
    const origWebGL2 = globalThis.WebGL2RenderingContext;
    class FakeWebGL2 {
      readonly RGBA16F = 0x881a;
      readonly HALF_FLOAT = 0x140b;
      readonly RGBA = 0x1908;
      readonly FRAMEBUFFER_BINDING = 0x8ca6;
      readonly TEXTURE_BINDING_2D = 0x8069;
      readonly TEXTURE_2D = 0x0de1;
      readonly TEXTURE_MIN_FILTER = 0x2801;
      readonly TEXTURE_MAG_FILTER = 0x2800;
      readonly TEXTURE_WRAP_S = 0x2802;
      readonly TEXTURE_WRAP_T = 0x2803;
      readonly NEAREST = 0x2600;
      readonly CLAMP_TO_EDGE = 0x812f;
      readonly FRAMEBUFFER = 0x8d40;
      readonly COLOR_ATTACHMENT0 = 0x8ce0;
      readonly FRAMEBUFFER_COMPLETE = 0x8cd5;
      readonly NO_ERROR = 0;

      lost = false;
      hasExt = true;
      fboStatus = this.FRAMEBUFFER_COMPLETE;
      readonly prevFbo = { prev: 'fbo' };
      readonly prevTex = { prev: 'tex' };
      readonly newFbo = { id: 'fbo' };
      readonly newTex = { id: 'tex' };

      isContextLost = vi.fn(() => this.lost);
      getExtension = vi.fn(() => (this.hasExt ? {} : null));
      getParameter = vi.fn((p: number) =>
        p === this.FRAMEBUFFER_BINDING ? this.prevFbo : this.prevTex,
      );
      createFramebuffer = vi.fn(() => this.newFbo);
      createTexture = vi.fn(() => this.newTex);
      bindTexture = vi.fn();
      texParameteri = vi.fn();
      texImage2D = vi.fn();
      bindFramebuffer = vi.fn();
      framebufferTexture2D = vi.fn();
      checkFramebufferStatus = vi.fn(() => this.fboStatus);
      deleteFramebuffer = vi.fn();
      deleteTexture = vi.fn();
      getError = vi.fn(() => this.NO_ERROR);
    }

    Object.defineProperty(globalThis, 'WebGL2RenderingContext', {
      value: FakeWebGL2,
      configurable: true,
      writable: true,
    });

    try {
      const gl = new FakeWebGL2();
      expect(canRenderHalfFloatFbo(gl as unknown as WebGL2RenderingContext)).toBe(true);
      expect(gl.deleteFramebuffer).toHaveBeenCalledWith(gl.newFbo);
      expect(gl.deleteTexture).toHaveBeenCalledWith(gl.newTex);
      expect(gl.bindFramebuffer).toHaveBeenLastCalledWith(gl.FRAMEBUFFER, gl.prevFbo);
      expect(gl.bindTexture).toHaveBeenLastCalledWith(gl.TEXTURE_2D, gl.prevTex);

      gl.fboStatus = 0x8cd6; // incomplete
      expect(canRenderHalfFloatFbo(gl as unknown as WebGL2RenderingContext)).toBe(false);

      gl.hasExt = false;
      expect(canRenderHalfFloatFbo(gl as unknown as WebGL2RenderingContext)).toBe(false);

      gl.lost = true;
      expect(canRenderHalfFloatFbo(gl as unknown as WebGL2RenderingContext)).toBe(false);

      // WebGL1 fallback path requires both OES_texture_half_float and EXT_color_buffer_half_float
      delete (globalThis as Record<string, unknown>).WebGL2RenderingContext;
      const gl1 = {
        RGBA: 0x1908,
        FRAMEBUFFER_BINDING: 0x8ca6,
        TEXTURE_BINDING_2D: 0x8069,
        TEXTURE_2D: 0x0de1,
        TEXTURE_MIN_FILTER: 0x2801,
        TEXTURE_MAG_FILTER: 0x2800,
        TEXTURE_WRAP_S: 0x2802,
        TEXTURE_WRAP_T: 0x2803,
        NEAREST: 0x2600,
        CLAMP_TO_EDGE: 0x812f,
        FRAMEBUFFER: 0x8d40,
        COLOR_ATTACHMENT0: 0x8ce0,
        FRAMEBUFFER_COMPLETE: 0x8cd5,
        NO_ERROR: 0,
        isContextLost: () => false,
        getExtension: vi.fn((name: string) =>
          name === 'OES_texture_half_float'
            ? { HALF_FLOAT_OES: 0x8d61 }
            : name === 'EXT_color_buffer_half_float'
              ? {}
              : null,
        ),
        getParameter: vi.fn(() => null),
        createFramebuffer: vi.fn(() => ({ id: 'fbo1' })),
        createTexture: vi.fn(() => ({ id: 'tex1' })),
        bindTexture: vi.fn(),
        texParameteri: vi.fn(),
        texImage2D: vi.fn(),
        bindFramebuffer: vi.fn(),
        framebufferTexture2D: vi.fn(),
        checkFramebufferStatus: vi.fn(() => 0x8cd5),
        deleteFramebuffer: vi.fn(),
        deleteTexture: vi.fn(),
        getError: vi.fn(() => 0),
      };
      expect(canRenderHalfFloatFbo(gl1 as unknown as WebGLRenderingContext)).toBe(true);
      expect(gl1.deleteFramebuffer).toHaveBeenCalledTimes(1);
      expect(gl1.deleteTexture).toHaveBeenCalledTimes(1);

      // bakePmremEnvironment returns null safely when context is lost or FBO unsupported
      const fakeRenderer = {
        getContext: () => ({
          isContextLost: () => true,
          getExtension: () => null,
          getError: () => 0,
        }),
      } as unknown as THREE.WebGLRenderer;
      expect(bakePmremEnvironment(fakeRenderer)).toBeNull();
    } finally {
      if (origWebGL2 === undefined) {
        delete (globalThis as Record<string, unknown>).WebGL2RenderingContext;
      } else {
        Object.defineProperty(globalThis, 'WebGL2RenderingContext', {
          value: origWebGL2,
          configurable: true,
          writable: true,
        });
      }
    }
  });
});

describe('ViewportSnapshotExporter', () => {
  const originalDocument = globalThis.document;

  afterEach(() => {
    if (originalDocument === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    } else {
      Object.defineProperty(globalThis, 'document', {
        value: originalDocument,
        configurable: true,
        writable: true,
      });
    }
  });

  function createSnapshotHarness(opts?: {
    contextUnavailable?: boolean;
    has2dCtx?: boolean;
    blobResult?: Blob | null;
    renderThrows?: boolean;
    depthCueing?: boolean;
  }) {
    const contextUnavailable = opts?.contextUnavailable ?? false;
    const has2dCtx = opts?.has2dCtx ?? true;
    const blobResult =
      opts?.blobResult === undefined ? new Blob(['png'], { type: 'image/png' }) : opts.blobResult;

    const canvasCtx2d = {
      save: vi.fn(),
      restore: vi.fn(),
      clearRect: vi.fn(),
      drawImage: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      roundRect: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillText: vi.fn(),
      strokeText: vi.fn(),
      measureText: vi.fn((text: string) => ({ width: text.length * 8 })),
      font: '',
      textAlign: 'start',
      textBaseline: 'alphabetic',
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineJoin: 'miter',
      miterLimit: 10,
    };

    const createdCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => (has2dCtx ? canvasCtx2d : null)),
      toBlob: vi.fn((cb: (b: Blob | null) => void) => cb(blobResult)),
    };

    Object.defineProperty(globalThis, 'document', {
      value: {
        createElement: vi.fn(() => createdCanvas),
      },
      configurable: true,
      writable: true,
    });

    let rendererW = 800;
    let rendererH = 600;
    let pixelRatio = 2;
    const clearColor = new THREE.Color(DARK_VIEWPORT_BG);
    let clearAlpha = 1;

    const capturedFogAtRender: Array<THREE.Fog | THREE.FogExp2 | null> = [];
    const capturedFogHexAtRender: Array<number | null> = [];
    const capturedBgAtRender: Array<THREE.Color | THREE.Texture | THREE.CubeTexture | null> = [];
    const capturedSilhouetteHexAtRender: number[] = [];
    const capturedUnitCellHexAtRender: number[] = [];
    const capturedUnitCellOpacityAtRender: number[] = [];

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(DARK_VIEWPORT_BG);
    const depthFog = new THREE.Fog(DARK_VIEWPORT_BG, 10, 40);
    scene.fog = opts?.depthCueing ? depthFog : null;

    const perspCamera = new THREE.PerspectiveCamera(40, 800 / 600, 0.05, 500);
    const orthoCamera = new THREE.OrthographicCamera(-8 * (800 / 600), 8 * (800 / 600), 8, -8, -500, 500);
    orthoCamera.position.set(0, 0, 20);
    orthoCamera.lookAt(0, 0, 0);

    const darkColors = getOutlineThemeColors('dark');
    const darkEdge = getUnitCellEdgeStyle('dark');
    const silhouetteMaterial = new THREE.MeshBasicMaterial({ color: darkColors.silhouette });
    const selectedHighlightMaterial = new THREE.MeshBasicMaterial({ color: darkColors.selection });
    const measureHighlightMaterial = new THREE.MeshBasicMaterial({ color: darkColors.measurement });
    const unitCellEdgeMaterial = new THREE.LineBasicMaterial({
      color: darkEdge.color,
      transparent: true,
      opacity: darkEdge.opacity,
    });

    const selectedHighlightMesh = new THREE.InstancedMesh(
      new THREE.SphereGeometry(1, 8, 6),
      selectedHighlightMaterial,
      1,
    );
    const highlightGroup = new THREE.Group();
    const measurementLine = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineDashedMaterial(),
    );

    const renderer = {
      domElement: { id: 'webgl-canvas' },
      getSize: vi.fn((out: THREE.Vector2) => out.set(rendererW, rendererH)),
      setSize: vi.fn((w: number, h: number) => {
        rendererW = w;
        rendererH = h;
      }),
      getPixelRatio: vi.fn(() => pixelRatio),
      setPixelRatio: vi.fn((r: number) => {
        pixelRatio = r;
      }),
      getClearColor: vi.fn((out: THREE.Color) => out.copy(clearColor)),
      getClearAlpha: vi.fn(() => clearAlpha),
      setClearColor: vi.fn((color: THREE.ColorRepresentation, alpha = 1) => {
        clearColor.set(color);
        clearAlpha = alpha;
      }),
      render: vi.fn(() => {
        if (opts?.renderThrows && capturedFogAtRender.length === 0) {
          throw new Error('simulated render error');
        }
        capturedFogAtRender.push(scene.fog);
        capturedFogHexAtRender.push(
          scene.fog instanceof THREE.Fog ? scene.fog.color.getHex() : null,
        );
        capturedBgAtRender.push(scene.background);
        capturedSilhouetteHexAtRender.push(silhouetteMaterial.color.getHex());
        capturedUnitCellHexAtRender.push(unitCellEdgeMaterial.color.getHex());
        capturedUnitCellOpacityAtRender.push(unitCellEdgeMaterial.opacity);
      }),
    } as unknown as THREE.WebGLRenderer;

    const snapshotCtx: ViewportSnapshotContext = {
      renderer,
      scene,
      perspCamera,
      orthoCamera,
      activeCamera: orthoCamera,
      orthoHalfHeight: 8,
      theme: 'dark',
      depthCueing: opts?.depthCueing ?? true,
      depthFog,
      silhouetteMaterial,
      selectedHighlightMaterial,
      measureHighlightMaterial,
      unitCellEdgeMaterial,
      selectedHighlightMesh,
      highlightGroup,
      measurementLine,
      measurementAtoms: [
        makeAtom({ instanceKey: '0:0,0,0', cart: [0, 0, 0] }),
        makeAtom({ instanceKey: '1:0,0,0', cart: [2.5, 0, 0] }),
        makeAtom({ instanceKey: '2:0,0,0', cart: [2.5, 2.5, 0] }),
      ],
      scratchVecA: new THREE.Vector3(),
      isContextUnavailable: () => contextUnavailable,
      getMaxRenderSize: () => 2048,
      getEffectiveVisibleHeight: (totalH) => totalH,
      updateDepthFogRange: vi.fn(),
      syncKeyLightWithCamera: vi.fn(),
      updateOutlineMatricesForCamera: vi.fn(),
      applyCameraProjection: vi.fn(),
      syncDynamicVisualsAfterRestore: vi.fn(),
      requestRender: vi.fn(),
    };

    const gizmo = {
      renderToContext: vi.fn(),
    } as unknown as AxisGizmo;

    return {
      snapshotCtx,
      gizmo,
      createdCanvas,
      canvasCtx2d,
      scene,
      depthFog,
      silhouetteMaterial,
      selectedHighlightMaterial,
      measureHighlightMaterial,
      unitCellEdgeMaterial,
      selectedHighlightMesh,
      highlightGroup,
      measurementLine,
      capturedFogAtRender,
      capturedFogHexAtRender,
      capturedBgAtRender,
      capturedSilhouetteHexAtRender,
      capturedUnitCellHexAtRender,
      capturedUnitCellOpacityAtRender,
      getRendererState: () => ({ rendererW, rendererH, pixelRatio, clearAlpha }),
    };
  }

  it('clears scene fog on transparent background, draws gizmo/overlays, restores state, and zeros canvas', async () => {
    const h = createSnapshotHarness({ depthCueing: true });

    const blob = await exportViewportSnapshot(
      h.snapshotCtx,
      {
        width: 3000, // clamped to maxGpuSize 2048
        height: 1500,
        background: 'transparent',
        includeGizmo: true,
        includeSelection: false,
        includeMeasurements: true,
      },
      h.gizmo,
    );

    expect(blob).toBeInstanceOf(Blob);
    // Render 0 = snapshot frame (fog must be null, background must be null)
    expect(h.capturedFogAtRender[0]).toBeNull();
    expect(h.capturedFogHexAtRender[0]).toBeNull();
    expect(h.capturedBgAtRender[0]).toBeNull();

    // Gizmo & measurement overlay drawn on offscreen canvas
    expect(h.gizmo.renderToContext).toHaveBeenCalledWith(
      h.canvasCtx2d,
      expect.objectContaining({ size: expect.any(Number) }),
      { transparentBg: true },
    );
    expect(h.canvasCtx2d.fillText).toHaveBeenCalledWith(
      '2.500 Å',
      expect.any(Number),
      expect.any(Number),
    );
    expect(h.canvasCtx2d.fillText).toHaveBeenCalledWith(
      '90.00°',
      expect.any(Number),
      expect.any(Number),
    );

    // Offscreen canvas dimensions immediately zeroed (DW-07)
    expect(h.createdCanvas.width).toBe(0);
    expect(h.createdCanvas.height).toBe(0);

    // Live viewport state fully restored
    expect(h.getRendererState()).toEqual({
      rendererW: 800,
      rendererH: 600,
      pixelRatio: 2,
      clearAlpha: 1,
    });
    expect(h.scene.fog).toBe(h.depthFog);
    expect((h.scene.background as THREE.Color).getHex()).toBe(DARK_VIEWPORT_BG);
    expect(h.selectedHighlightMesh.visible).toBe(true);
    expect(h.snapshotCtx.applyCameraProjection).toHaveBeenCalledWith(800, 600);
    expect(h.snapshotCtx.syncDynamicVisualsAfterRestore).toHaveBeenCalledTimes(1);
    expect(h.snapshotCtx.requestRender).toHaveBeenCalledTimes(1);

    h.selectedHighlightMesh.geometry.dispose();
    h.measurementLine.geometry.dispose();
  });

  it('switches to pure white fog and light ink outlines in white background mode and restores dark colors', async () => {
    const h = createSnapshotHarness({ depthCueing: true });

    await exportViewportSnapshot(h.snapshotCtx, {
      width: 1200,
      height: 900,
      background: 'white',
      includeGizmo: false,
      includeSelection: true,
      includeMeasurements: false,
    });

    const lightOutline = getOutlineThemeColors('light');
    const darkOutline = getOutlineThemeColors('dark');
    const lightEdge = getUnitCellEdgeStyle('light');
    const darkEdge = getUnitCellEdgeStyle('dark');

    // Snapshot frame used pure white background + white fog + light ink silhouette & unit cell edge
    expect((h.capturedBgAtRender[0] as THREE.Color).getHex()).toBe(0xffffff);
    expect(h.capturedFogHexAtRender[0]).toBe(0xffffff);
    expect(h.capturedSilhouetteHexAtRender[0]).toBe(lightOutline.silhouette);
    expect(h.capturedUnitCellHexAtRender[0]).toBe(lightEdge.color);
    expect(h.capturedUnitCellOpacityAtRender[0]).toBe(lightEdge.opacity);

    // Restored back to dark theme after export
    expect(h.silhouetteMaterial.color.getHex()).toBe(darkOutline.silhouette);
    expect(h.selectedHighlightMaterial.color.getHex()).toBe(darkOutline.selection);
    expect(h.measureHighlightMaterial.color.getHex()).toBe(darkOutline.measurement);
    expect(h.unitCellEdgeMaterial.color.getHex()).toBe(darkEdge.color);
    expect(h.unitCellEdgeMaterial.opacity).toBe(darkEdge.opacity);
    expect(h.depthFog.color.getHex()).toBe(DARK_VIEWPORT_BG);
    expect(h.createdCanvas.width).toBe(0);
    expect(h.createdCanvas.height).toBe(0);

    h.selectedHighlightMesh.geometry.dispose();
    h.measurementLine.geometry.dispose();
  });

  it('preserves theme fog color for current background when depthCueing is active and omits fog when disabled', async () => {
    const withFog = createSnapshotHarness({ depthCueing: true });
    await exportViewportSnapshot(withFog.snapshotCtx, {
      width: 1000,
      height: 750,
      background: 'current',
      includeGizmo: false,
      includeSelection: true,
      includeMeasurements: false,
    });
    expect(withFog.capturedFogHexAtRender[0]).toBe(DARK_VIEWPORT_BG);
    expect(withFog.createdCanvas.width).toBe(0);
    expect(withFog.createdCanvas.height).toBe(0);

    const withoutFog = createSnapshotHarness({ depthCueing: false });
    await exportViewportSnapshot(withoutFog.snapshotCtx, {
      width: 1000,
      height: 750,
      background: 'white',
      includeGizmo: false,
      includeSelection: true,
      includeMeasurements: false,
    });
    expect(withoutFog.capturedFogAtRender[0]).toBeNull();
    expect(withoutFog.createdCanvas.width).toBe(0);
    expect(withoutFog.createdCanvas.height).toBe(0);

    withFog.selectedHighlightMesh.geometry.dispose();
    withFog.measurementLine.geometry.dispose();
    withoutFog.selectedHighlightMesh.geometry.dispose();
    withoutFog.measurementLine.geometry.dispose();
  });

  it('zeros offscreen canvas and restores live state on render, 2D context, or toBlob errors', async () => {
    // 1. Context unavailable throws immediately
    const unavailable = createSnapshotHarness({ contextUnavailable: true });
    await expect(
      exportViewportSnapshot(unavailable.snapshotCtx, {
        width: 800,
        height: 600,
        background: 'current',
        includeGizmo: false,
        includeSelection: true,
        includeMeasurements: false,
      }),
    ).rejects.toThrow('Viewport is unavailable');

    // 2. Missing 2D context zeros canvas
    const no2d = createSnapshotHarness({ has2dCtx: false });
    await expect(
      exportViewportSnapshot(no2d.snapshotCtx, {
        width: 800,
        height: 600,
        background: 'current',
        includeGizmo: false,
        includeSelection: true,
        includeMeasurements: false,
      }),
    ).rejects.toThrow('Unable to create 2D canvas context');
    expect(no2d.createdCanvas.width).toBe(0);
    expect(no2d.createdCanvas.height).toBe(0);

    // 3. toBlob returning null rejects and still zeros canvas
    const nullBlob = createSnapshotHarness({ blobResult: null });
    await expect(
      exportViewportSnapshot(nullBlob.snapshotCtx, {
        width: 800,
        height: 600,
        background: 'current',
        includeGizmo: false,
        includeSelection: true,
        includeMeasurements: false,
      }),
    ).rejects.toThrow('Failed to encode snapshot PNG image');
    expect(nullBlob.createdCanvas.width).toBe(0);
    expect(nullBlob.createdCanvas.height).toBe(0);

    // 4. Render error still restores live renderer size/pixelRatio and zeros canvas
    const renderErr = createSnapshotHarness({ renderThrows: true });
    await expect(
      exportViewportSnapshot(renderErr.snapshotCtx, {
        width: 1600,
        height: 1200,
        background: 'white',
        includeGizmo: false,
        includeSelection: true,
        includeMeasurements: false,
      }),
    ).rejects.toThrow('simulated render error');
    expect(renderErr.createdCanvas.width).toBe(0);
    expect(renderErr.createdCanvas.height).toBe(0);
    expect(renderErr.getRendererState().rendererW).toBe(800);
    expect(renderErr.getRendererState().pixelRatio).toBe(2);
  });

  it('drawMeasurementOverlaysToContext renders point markers, distances, and degenerate/valid angles', () => {
    const texts: string[] = [];
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      roundRect: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillText: vi.fn((text: string) => texts.push(text)),
      strokeText: vi.fn(),
      measureText: vi.fn((text: string) => ({ width: text.length * 7 })),
      font: '',
      textAlign: 'start',
      textBaseline: 'alphabetic',
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineJoin: 'miter',
      miterLimit: 10,
    } as unknown as CanvasRenderingContext2D;

    const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, -100, 100);
    camera.position.set(0, 0, 20);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    const scratch = new THREE.Vector3();
    // Collinear atoms -> degenerate angle
    drawMeasurementOverlaysToContext(
      ctx,
      720,
      720,
      false,
      [
        makeAtom({ instanceKey: 'a', cart: [0, 0, 0] }),
        makeAtom({ instanceKey: 'b', cart: [2, 0, 0] }),
        makeAtom({ instanceKey: 'c', cart: [2, 0, 0] }),
      ],
      camera,
      scratch,
    );

    expect(texts).toContain('1');
    expect(texts).toContain('2');
    expect(texts).toContain('3');
    expect(texts).toContain('2.000 Å');
    expect(texts).toContain('Degenerate');

    // Valid right angle (90.00 deg) on transparent background uses strokeText + fillText
    texts.length = 0;
    drawMeasurementOverlaysToContext(
      ctx,
      720,
      720,
      true,
      [
        makeAtom({ instanceKey: 'a', cart: [0, 0, 0] }),
        makeAtom({ instanceKey: 'b', cart: [2, 0, 0] }),
        makeAtom({ instanceKey: 'c', cart: [2, 2, 0] }),
      ],
      camera,
      scratch,
    );
    expect(texts).toContain('90.00°');
    expect(ctx.strokeText).toHaveBeenCalledTimes(3);
    expect(ctx.strokeText).toHaveBeenCalledWith('2.000 Å', expect.any(Number), expect.any(Number));
    expect(ctx.strokeText).toHaveBeenCalledWith('90.00°', expect.any(Number), expect.any(Number));
  });

  it('exports 1024x1024 Standard square snapshot cleanly with fog isolation and offscreen canvas zeroing', async () => {
    const h = createSnapshotHarness({ depthCueing: true });

    const blob = await exportViewportSnapshot(h.snapshotCtx, {
      width: 1024,
      height: 1024,
      background: 'transparent',
      includeGizmo: true,
      includeSelection: false,
      includeMeasurements: false,
    });

    expect(blob).toBeInstanceOf(Blob);
    expect(h.capturedFogAtRender[0]).toBeNull();
    expect(h.capturedBgAtRender[0]).toBeNull();
    expect(h.canvasCtx2d.drawImage).toHaveBeenCalledWith(
      h.snapshotCtx.renderer.domElement,
      0,
      0,
      1024,
      1024,
    );
    expect(h.createdCanvas.width).toBe(0);
    expect(h.createdCanvas.height).toBe(0);
    expect(h.getRendererState().rendererW).toBe(800);
    expect(h.getRendererState().rendererH).toBe(600);

    h.selectedHighlightMesh.geometry.dispose();
    h.measurementLine.geometry.dispose();
  });

  it('exports multi-measurement PNG with 2D dashed lines, 3D-projected arcs, >=13px font at 720p, WebGL line isolation, and ADR-065 canvas zeroing', async () => {
    const h = createSnapshotHarness({ depthCueing: false });
    const drawnTexts: Array<{ readonly text: string; readonly fontPx: number }> = [];
    const setLineDashSpy = vi.fn();
    const moveToSpy = vi.fn();
    const lineToSpy = vi.fn();

    const richCtx = {
      ...h.canvasCtx2d,
      setLineDash: setLineDashSpy,
      moveTo: moveToSpy,
      lineTo: lineToSpy,
      fillText: vi.fn((text: string) => {
        const match = /(\d+(?:\.\d+)?)px/.exec(richCtx.font);
        drawnTexts.push({ text, fontPx: match ? Number(match[1]) : 0 });
      }),
    };
    h.createdCanvas.getContext = vi.fn(
      () => richCtx,
    ) as unknown as typeof h.createdCanvas.getContext;

    const atoms: readonly RenderAtomInstance[] = [
      makeAtom({ instanceKey: '0:0,0,0', cart: [0, 0, 0] }),
      makeAtom({ instanceKey: '1:0,0,0', cart: [2.5, 0, 0] }),
      makeAtom({ instanceKey: '2:0,0,0', cart: [2.5, 2.5, 0] }),
      makeAtom({ instanceKey: '3:0,0,0', cart: [-2.0, 0, 0] }),
    ];
    const atomMap = new Map(atoms.map((a) => [a.instanceKey, a]));
    const records: readonly MeasurementRecord[] = [
      { id: 'd1', kind: 'distance', instanceKeys: ['0:0,0,0', '1:0,0,0'] },
      { id: 'd2', kind: 'distance', instanceKeys: ['0:0,0,0', '3:0,0,0'] },
      { id: 'a1', kind: 'angle', instanceKeys: ['0:0,0,0', '1:0,0,0', '2:0,0,0'] },
    ];
    const resolvedMeasurements = resolveMeasurements(records, atomMap);
    const pendingMeasurementAtoms = [atoms[3]!];

    const measurementGroup = new THREE.Group();
    measurementGroup.visible = true;
    const measurementGroupVisibleAtRender: boolean[] = [];
    const highlightGroupVisibleAtRender: boolean[] = [];
    const origRender = h.snapshotCtx.renderer.render as ReturnType<typeof vi.fn>;
    h.snapshotCtx.renderer.render = vi.fn((...args: unknown[]) => {
      measurementGroupVisibleAtRender.push(measurementGroup.visible);
      highlightGroupVisibleAtRender.push(h.highlightGroup.visible);
      return origRender(...args);
    }) as unknown as THREE.WebGLRenderer['render'];

    const multiCtx: ViewportSnapshotContext = {
      ...h.snapshotCtx,
      measurementGroup,
      resolvedMeasurements,
      pendingMeasurementAtoms,
    };

    for (const bg of ['white', 'transparent'] as const) {
      drawnTexts.length = 0;
      setLineDashSpy.mockClear();
      moveToSpy.mockClear();
      lineToSpy.mockClear();
      measurementGroupVisibleAtRender.length = 0;
      highlightGroupVisibleAtRender.length = 0;

      const blob = await exportViewportSnapshot(multiCtx, {
        width: 1280,
        height: 720,
        background: bg,
        includeGizmo: false,
        includeSelection: false,
        includeMeasurements: true,
      });

      expect(blob).toBeInstanceOf(Blob);
      // WebGL measurementGroup is hidden during capture (Q4) and restored afterwards, while highlightGroup stays visible
      expect(measurementGroupVisibleAtRender[0]).toBe(false);
      expect(highlightGroupVisibleAtRender[0]).toBe(true);
      expect(measurementGroup.visible).toBe(true);

      // 2D dashed lines + angle arc polylines drawn on 2D canvas
      expect(setLineDashSpy).toHaveBeenCalled();
      expect(moveToSpy).toHaveBeenCalled();
      expect(lineToSpy).toHaveBeenCalled();

      // Labels: 2 distances + 1 angle-only badge (no leg distance duplicate for angle) + 1 pending point marker
      const labels = drawnTexts.map((d) => d.text);
      expect(labels.filter((t) => t === '2.500 Å')).toHaveLength(1);
      expect(labels.filter((t) => t === '2.000 Å')).toHaveLength(1);
      expect(labels.filter((t) => t === '90.00°')).toHaveLength(1);
      expect(labels.filter((t) => t === '1')).toHaveLength(1);
      expect(labels).not.toContain('2');
      expect(labels).not.toContain('3');

      // Every badge and point marker maintains >= 13px legibility even at 720p
      expect(drawnTexts.length).toBeGreaterThanOrEqual(4);
      for (const entry of drawnTexts) {
        expect(entry.fontPx).toBeGreaterThanOrEqual(13);
      }

      // Offscreen canvas zeroed immediately (ADR-065)
      expect(h.createdCanvas.width).toBe(0);
      expect(h.createdCanvas.height).toBe(0);
    }

    h.selectedHighlightMesh.geometry.dispose();
    h.measurementLine.geometry.dispose();
  });

  it('toggles custom highlights and highlightAngleGroup via includeHighlights and restores unconditionally in finally (ADR-065, ADR-087)', async () => {
    const h = createSnapshotHarness({ depthCueing: false });
    const highlightAngleGroup = new THREE.Group();
    highlightAngleGroup.visible = true;
    let highlightsVisibleState = true;
    const observedHighlightsDuringRender: Array<{ readonly mesh: boolean; readonly angleGroup: boolean }> = [];

    const origRender = h.snapshotCtx.renderer.render as ReturnType<typeof vi.fn>;
    h.snapshotCtx.renderer.render = vi.fn((...args: unknown[]) => {
      observedHighlightsDuringRender.push({
        mesh: highlightsVisibleState,
        angleGroup: highlightAngleGroup.visible,
      });
      return origRender(...args);
    }) as unknown as THREE.WebGLRenderer['render'];

    const ctxWithHighlights: ViewportSnapshotContext = {
      ...h.snapshotCtx,
      highlightAngleGroup,
      isHighlightsVisible: () => highlightsVisibleState,
      setHighlightsVisible: (visible: boolean) => {
        highlightsVisibleState = visible;
      },
    };

    // 1. includeHighlights: false hides both during capture and restores both after
    await exportViewportSnapshot(ctxWithHighlights, {
      width: 800,
      height: 800,
      background: 'transparent',
      includeGizmo: false,
      includeSelection: false,
      includeMeasurements: false,
      includeHighlights: false,
    });
    expect(observedHighlightsDuringRender[0]).toEqual({ mesh: false, angleGroup: false });
    expect(highlightsVisibleState).toBe(true);
    expect(highlightAngleGroup.visible).toBe(true);
    expect(h.createdCanvas.width).toBe(0);
    expect(h.createdCanvas.height).toBe(0);

    // 2. includeHighlights: true keeps both visible during capture
    observedHighlightsDuringRender.length = 0;
    await exportViewportSnapshot(ctxWithHighlights, {
      width: 800,
      height: 800,
      background: 'white',
      includeGizmo: false,
      includeSelection: false,
      includeMeasurements: false,
      includeHighlights: true,
    });
    expect(observedHighlightsDuringRender[0]).toEqual({ mesh: true, angleGroup: true });
    expect(highlightsVisibleState).toBe(true);
    expect(highlightAngleGroup.visible).toBe(true);

    // 3. Even when render throws, finally unconditionally restores highlight visibility and zeros canvas
    const errHarness = createSnapshotHarness({ renderThrows: true });
    const errAngleGroup = new THREE.Group();
    errAngleGroup.visible = true;
    let errHighlightsVisible = true;
    await expect(
      exportViewportSnapshot(
        {
          ...errHarness.snapshotCtx,
          highlightAngleGroup: errAngleGroup,
          isHighlightsVisible: () => errHighlightsVisible,
          setHighlightsVisible: (visible: boolean) => {
            errHighlightsVisible = visible;
          },
        },
        {
          width: 800,
          height: 800,
          background: 'transparent',
          includeGizmo: false,
          includeSelection: false,
          includeMeasurements: false,
          includeHighlights: false,
        },
      ),
    ).rejects.toThrow('simulated render error');
    expect(errHighlightsVisible).toBe(true);
    expect(errAngleGroup.visible).toBe(true);
    expect(errHarness.createdCanvas.width).toBe(0);
    expect(errHarness.createdCanvas.height).toBe(0);

    h.selectedHighlightMesh.geometry.dispose();
    h.measurementLine.geometry.dispose();
    errHarness.selectedHighlightMesh.geometry.dispose();
    errHarness.measurementLine.geometry.dispose();
  });
});

interface FakeNodeLike {
  readonly tagName?: string;
  readonly childNodes?: readonly FakeNodeLike[];
  readonly nodeValue?: string | null;
  readonly textContent?: string;
  readonly getAttribute?: (name: string) => string | null;
}

function getReactProps(node: FakeNodeLike): Record<string, unknown> | null {
  const record = node as unknown as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key.startsWith('__reactProps$')) {
      return (record[key] as Record<string, unknown>) ?? null;
    }
  }
  return null;
}

function collectElements(
  root: FakeNodeLike,
  predicate: (node: FakeNodeLike, props: Record<string, unknown> | null) => boolean,
): Array<{ readonly node: FakeNodeLike; readonly props: Record<string, unknown> | null }> {
  const found: Array<{ readonly node: FakeNodeLike; readonly props: Record<string, unknown> | null }> = [];
  const walk = (node: FakeNodeLike) => {
    const props = getReactProps(node);
    if (predicate(node, props)) {
      found.push({ node, props });
    }
    for (const child of node.childNodes ?? []) {
      walk(child);
    }
  };
  walk(root);
  return found;
}

function findByTestId(
  root: FakeNodeLike,
  testId: string,
): { readonly node: FakeNodeLike; readonly props: Record<string, unknown> | null } | null {
  return (
    collectElements(
      root,
      (node, props) =>
        props?.['data-testid'] === testId || node.getAttribute?.('data-testid') === testId,
    )[0] ?? null
  );
}

function readAllText(root: FakeNodeLike): string {
  const parts: string[] = [];
  const walk = (node: FakeNodeLike) => {
    if (typeof node.nodeValue === 'string') {
      parts.push(node.nodeValue);
    } else if (
      (!node.childNodes || node.childNodes.length === 0) &&
      typeof node.textContent === 'string' &&
      node.textContent.length > 0
    ) {
      parts.push(node.textContent);
    }
    for (const child of node.childNodes ?? []) {
      walk(child);
    }
  };
  walk(root);
  return parts.join('').trim();
}

describe('SnapshotModal decoupled aspect/resolution presets and live auto-preview', () => {
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  let createdUrls: string[];
  let revokedUrls: string[];

  beforeEach(() => {
    vi.useFakeTimers();
    installTestDomGlobals();
    createdUrls = [];
    revokedUrls = [];
    let urlCounter = 0;
    URL.createObjectURL = vi.fn(() => {
      const next = `blob:snapshot-preview-${++urlCounter}`;
      createdUrls.push(next);
      return next;
    });
    URL.revokeObjectURL = vi.fn((url: string) => {
      revokedUrls.push(url);
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    uninstallTestDomGlobals();
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it('defaults to 1:1 low resolution (800x800 PNG), clamps >1280px previews while exporting full dimensions, and supports custom pixel dimensions', async () => {
    const capturedOptions: SnapshotOptions[] = [];
    const onCapture = vi.fn(async (options: SnapshotOptions) => {
      capturedOptions.push(options);
      return new Blob(['png'], { type: 'image/png' });
    });

    const mounted = await renderReactTree(
      createElement(SnapshotModal, {
        open: true,
        sourceLabel: 'CsPbBr3.poscar',
        viewportSize: { width: 1200, height: 800 },
        maxRenderSize: 4096,
        hasSelection: false,
        hasMeasurements: false,
        onCapture,
        onClose: vi.fn(),
      }),
      'en',
    );
    await act(async () => {
      await flushMicrotasks(8);
    });

    // Default initial capture: 1:1 + low = 800x800, transparent background, includeHighlights true
    expect(capturedOptions[0]).toEqual({
      width: 800,
      height: 800,
      background: 'transparent',
      includeGizmo: false,
      includeSelection: false,
      includeMeasurements: true,
      includeHighlights: true,
    });
    expect(readAllText(findByTestId(mounted.container, 'snapshot-output-dims')!.node)).toContain(
      '800 × 800 px',
    );

    const findRadioByLabel = (label: string) =>
      collectElements(
        mounted.container,
        (node, props) => node.tagName === 'BUTTON' && props?.role === 'radio',
      ).find((b) => readAllText(b.node) === label);

    // Switch to 16:9 + High (3840x2160): preview MUST stay clamped to <= 1280px (1280x720)
    await act(async () => {
      (findRadioByLabel('16:9')!.props?.onClick as () => void)();
    });
    await act(async () => {
      (findRadioByLabel('High')!.props?.onClick as () => void)();
    });
    await act(async () => {
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
      await flushMicrotasks(8);
    });

    expect(readAllText(findByTestId(mounted.container, 'snapshot-output-dims')!.node)).toContain(
      '3840 × 2160 px',
    );
    const highPreviewOpts = capturedOptions[capturedOptions.length - 1]!;
    expect(highPreviewOpts.width).toBe(PREVIEW_MAX_EDGE);
    expect(highPreviewOpts.height).toBe(720);
    expect(Math.max(highPreviewOpts.width, highPreviewOpts.height)).toBeLessThanOrEqual(
      PREVIEW_MAX_EDGE,
    );

    // Clicking Download PNG exports full 3840x2160 target dimensions
    const downloadBtn = collectElements(
      mounted.container,
      (node) => node.tagName === 'BUTTON' && readAllText(node).includes('Download PNG'),
    )[0]!;
    await act(async () => {
      (downloadBtn.props?.onClick as () => void)();
      await flushMicrotasks(8);
    });
    const exportHighOpts = capturedOptions[capturedOptions.length - 1]!;
    expect(exportHighOpts.width).toBe(3840);
    expect(exportHighOpts.height).toBe(2160);

    // Switch to Custom aspect ratio and enter 2000x1000: preview clamped to 1280x640, export 2000x1000
    await act(async () => {
      (findRadioByLabel('Custom')!.props?.onClick as () => void)();
    });
    const customWidthInput = findByTestId(mounted.container, 'snapshot-custom-width')!;
    const customHeightInput = findByTestId(mounted.container, 'snapshot-custom-height')!;
    await act(async () => {
      (customWidthInput.props?.onChange as (e: { target: { value: string } }) => void)({
        target: { value: '2000' },
      });
      (customHeightInput.props?.onChange as (e: { target: { value: string } }) => void)({
        target: { value: '1000' },
      });
    });
    await act(async () => {
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
      await flushMicrotasks(8);
    });

    const customPreviewOpts = capturedOptions[capturedOptions.length - 1]!;
    expect(customPreviewOpts.width).toBe(1280);
    expect(customPreviewOpts.height).toBe(640);
    expect(readAllText(findByTestId(mounted.container, 'snapshot-output-dims')!.node)).toContain(
      '2000 × 1000 px',
    );

    const downloadBtnAfterCustom = collectElements(
      mounted.container,
      (node) => node.tagName === 'BUTTON' && readAllText(node).includes('Download PNG'),
    )[0]!;
    await act(async () => {
      (downloadBtnAfterCustom.props?.onClick as () => void)();
      await flushMicrotasks(8);
    });
    const customExportOpts = capturedOptions[capturedOptions.length - 1]!;
    expect(customExportOpts.width).toBe(2000);
    expect(customExportOpts.height).toBe(1000);

    await mounted.unmount();
  });

  it('auto-renders initial preview, coalesces rapid parameter changes via debounce, discards out-of-order stale captures, and revokes ObjectURLs cleanly', async () => {
    const captureGates: Array<{
      readonly options: SnapshotOptions;
      readonly deferred: ReturnType<typeof createDeferred<Blob>>;
    }> = [];
    const onCapture = vi.fn((options: SnapshotOptions) => {
      const deferred = createDeferred<Blob>();
      captureGates.push({ options, deferred });
      return deferred.promise;
    });

    const mounted = await renderReactTree(
      createElement(SnapshotModal, {
        open: true,
        sourceLabel: 'CsPbBr3',
        viewportSize: { width: 1200, height: 800 },
        maxRenderSize: 4096,
        hasSelection: true,
        hasMeasurements: true,
        onCapture,
        onClose: vi.fn(),
      }),
    );

    // 1. Initial open triggers automatic preview immediately (0ms) with default 1:1 low (800x800)
    expect(onCapture).toHaveBeenCalledTimes(1);
    expect(captureGates[0]!.options).toEqual({
      width: 800,
      height: 800,
      background: 'transparent',
      includeGizmo: false,
      includeSelection: false,
      includeMeasurements: true,
      includeHighlights: true,
    });
    expect(findByTestId(mounted.container, 'snapshot-preview-loading')).not.toBeNull();
    expect(findByTestId(mounted.container, 'preview-outdated-badge')).toBeNull();
    // No manual Generate/Refresh Preview button exists
    const buttons = collectElements(mounted.container, (node) => node.tagName === 'BUTTON');
    expect(
      buttons.some((b) => /generate preview|refresh preview/i.test(readAllText(b.node))),
    ).toBe(false);

    // Resolve initial capture -> image appears
    await act(async () => {
      captureGates[0]!.deferred.resolve(new Blob(['img-1'], { type: 'image/png' }));
      await flushMicrotasks(8);
    });
    const firstImg = findByTestId(mounted.container, 'snapshot-preview-img');
    expect(firstImg).not.toBeNull();
    expect(firstImg!.props?.src).toBe('blob:snapshot-preview-1');
    expect(findByTestId(mounted.container, 'snapshot-preview-loading')).toBeNull();

    // 2. Rapidly switch aspect ratio to 4:3, resolution to Medium (1600x1200 -> 1280x960 preview),
    // and background to White within debounce window -> coalesced to 1 capture
    const radioButtons = collectElements(
      mounted.container,
      (node, props) => node.tagName === 'BUTTON' && props?.role === 'radio',
    );
    const ratio43Btn = radioButtons.find((b) => readAllText(b.node) === '4:3')!;
    const mediumTierBtn = radioButtons.find((b) => readAllText(b.node) === 'Medium')!;
    const whiteBtn = radioButtons.find((b) => readAllText(b.node) === 'White')!;
    const currentBtn = radioButtons.find((b) => readAllText(b.node) === 'Match canvas')!;

    await act(async () => {
      (ratio43Btn.props?.onClick as () => void)();
      (mediumTierBtn.props?.onClick as () => void)();
    });
    await act(async () => {
      vi.advanceTimersByTime(60);
    });
    expect(onCapture).toHaveBeenCalledTimes(1);

    await act(async () => {
      (whiteBtn.props?.onClick as () => void)();
    });
    await act(async () => {
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
      await flushMicrotasks(6);
    });

    // Only ONE debounced capture fired with the latest combined parameters (1280x960 clamped preview + white)
    expect(onCapture).toHaveBeenCalledTimes(2);
    expect(captureGates[1]!.options).toEqual({
      width: 1280,
      height: 960,
      background: 'white',
      includeGizmo: false,
      includeSelection: false,
      includeMeasurements: true,
      includeHighlights: true,
    });

    // While second preview is rendering, previous image stays mounted (no white flash) alongside loading indicator
    const imgDuringReload = findByTestId(mounted.container, 'snapshot-preview-img');
    expect(imgDuringReload?.props?.src).toBe('blob:snapshot-preview-1');
    expect(findByTestId(mounted.container, 'snapshot-preview-loading')).not.toBeNull();

    // 3. Trigger a 3rd preview (Match canvas) BEFORE #2 resolves, then resolve #3 FIRST and #2 SECOND (out-of-order)
    await act(async () => {
      (currentBtn.props?.onClick as () => void)();
    });
    await act(async () => {
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
      await flushMicrotasks(6);
    });
    expect(onCapture).toHaveBeenCalledTimes(3);
    expect(captureGates[2]!.options.background).toBe('current');

    // Resolve newest (#3) first
    await act(async () => {
      captureGates[2]!.deferred.resolve(new Blob(['img-3'], { type: 'image/png' }));
      await flushMicrotasks(8);
    });
    expect(findByTestId(mounted.container, 'snapshot-preview-img')?.props?.src).toBe(
      'blob:snapshot-preview-2',
    );
    expect(revokedUrls).toEqual(['blob:snapshot-preview-1']);
    expect(findByTestId(mounted.container, 'snapshot-preview-loading')).toBeNull();

    // Now resolve stale (#2) late -> MUST be discarded with ZERO extra createObjectURL calls or src overwrite
    const createdBeforeStale = createdUrls.length;
    await act(async () => {
      captureGates[1]!.deferred.resolve(new Blob(['img-2-stale'], { type: 'image/png' }));
      await flushMicrotasks(8);
    });
    expect(createdUrls.length).toBe(createdBeforeStale);
    expect(findByTestId(mounted.container, 'snapshot-preview-img')?.props?.src).toBe(
      'blob:snapshot-preview-2',
    );

    // 4. Unmount revokes the active preview ObjectURL cleanly
    await mounted.unmount();
    expect(revokedUrls).toEqual(['blob:snapshot-preview-1', 'blob:snapshot-preview-2']);
  });

  it('toggles includeHighlights switch (default true) and propagates to both preview and Download PNG', async () => {
    const capturedOptions: SnapshotOptions[] = [];
    const onCapture = vi.fn(async (options: SnapshotOptions) => {
      capturedOptions.push(options);
      return new Blob(['png'], { type: 'image/png' });
    });

    const mounted = await renderReactTree(
      createElement(SnapshotModal, {
        open: true,
        sourceLabel: 'CsPbBr3.poscar',
        viewportSize: { width: 1200, height: 800 },
        maxRenderSize: 4096,
        hasSelection: false,
        hasMeasurements: false,
        hasHighlights: true,
        onCapture,
        onClose: vi.fn(),
      }),
      'en',
    );
    await act(async () => {
      await flushMicrotasks(8);
    });

    expect(capturedOptions[0]?.includeHighlights).toBe(true);
    const switches = collectElements(
      mounted.container,
      (node, props) => node.tagName === 'BUTTON' && props?.role === 'switch',
    );
    // 4th switch in Overlays is Include custom highlights
    const highlightsSwitch = switches[switches.length - 1]!;
    expect(highlightsSwitch.props?.['aria-checked']).toBe(true);

    await act(async () => {
      (highlightsSwitch.props?.onClick as () => void)();
    });
    await act(async () => {
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
      await flushMicrotasks(8);
    });
    expect(capturedOptions[capturedOptions.length - 1]?.includeHighlights).toBe(false);

    const downloadBtn = collectElements(
      mounted.container,
      (node) => node.tagName === 'BUTTON' && readAllText(node).includes('Download PNG'),
    )[0]!;
    await act(async () => {
      (downloadBtn.props?.onClick as () => void)();
      await flushMicrotasks(8);
    });
    expect(capturedOptions[capturedOptions.length - 1]?.includeHighlights).toBe(false);

    await mounted.unmount();
  });

  it('defaults includeGizmo switch to false and propagates includeGizmo: true when toggled on (ADR-090)', async () => {
    const capturedOptions: SnapshotOptions[] = [];
    const onCapture = vi.fn(async (options: SnapshotOptions) => {
      capturedOptions.push(options);
      return new Blob(['png'], { type: 'image/png' });
    });

    const mounted = await renderReactTree(
      createElement(SnapshotModal, {
        open: true,
        sourceLabel: 'CsPbBr3.poscar',
        viewportSize: { width: 1200, height: 800 },
        maxRenderSize: 4096,
        hasSelection: false,
        hasMeasurements: false,
        hasHighlights: false,
        onCapture,
        onClose: vi.fn(),
      }),
      'en',
    );
    await act(async () => {
      await flushMicrotasks(8);
    });

    expect(capturedOptions[0]?.includeGizmo).toBe(false);
    const switches = collectElements(
      mounted.container,
      (node, props) => node.tagName === 'BUTTON' && props?.role === 'switch',
    );
    // 1st switch in Overlays is Include axis gizmo
    const gizmoSwitch = switches[0]!;
    expect(gizmoSwitch.props?.['aria-checked']).toBe(false);

    await act(async () => {
      (gizmoSwitch.props?.onClick as () => void)();
    });
    await act(async () => {
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
      await flushMicrotasks(8);
    });
    expect(getReactProps(gizmoSwitch.node)?.['aria-checked']).toBe(true);
    expect(capturedOptions[capturedOptions.length - 1]?.includeGizmo).toBe(true);

    const downloadBtn = collectElements(
      mounted.container,
      (node) => node.tagName === 'BUTTON' && readAllText(node).includes('Download PNG'),
    )[0]!;
    await act(async () => {
      (downloadBtn.props?.onClick as () => void)();
      await flushMicrotasks(8);
    });
    expect(capturedOptions[capturedOptions.length - 1]?.includeGizmo).toBe(true);

    await mounted.unmount();
  });
});
