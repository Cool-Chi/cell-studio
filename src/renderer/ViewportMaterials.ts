/**
 * Stateless Three.js material factories, WebGL capability probes, and PMREM
 * environment baking helpers for `CrystalViewport`.
 *
 * Ownership contract:
 * - Every `THREE.Material`, `THREE.DataTexture`, and `THREE.WebGLRenderTarget`
 *   returned by these functions transfers ownership immediately to the caller
 *   (`CrystalViewport`), which remains the sole manager of `.dispose()`.
 * - Zero React or UI imports.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { ShadingStyle } from '../viewer';
import { buildToonGradientBytes, TOON_GRADIENT_LEVELS } from './renderingMath';

export const MAX_DEVICE_PIXEL_RATIO = 2;

export type SurfaceMaterial =
  | THREE.MeshPhongMaterial
  | THREE.MeshStandardMaterial
  | THREE.MeshPhysicalMaterial
  | THREE.MeshToonMaterial;

export const SHADING_STYLES: readonly ShadingStyle[] = ['standard', 'glossy', 'matte', 'toon'];
export const UP_Y = new THREE.Vector3(0, 1, 0);
export const X_AXIS = new THREE.Vector3(1, 0, 0);

export function resolveClampedPixelRatio(
  devicePixelRatio: number | undefined,
  isSoftwareGl: boolean,
): number {
  if (isSoftwareGl) return 1;
  const safeDpr =
    typeof devicePixelRatio === 'number' && Number.isFinite(devicePixelRatio) && devicePixelRatio > 0
      ? devicePixelRatio
      : 1;
  return Math.min(safeDpr, MAX_DEVICE_PIXEL_RATIO);
}

export function createToonGradientTexture(): THREE.DataTexture {
  const bytes = buildToonGradientBytes(TOON_GRADIENT_LEVELS);
  const texture = new THREE.DataTexture(
    bytes,
    TOON_GRADIENT_LEVELS.length,
    1,
    THREE.RGBAFormat,
  );
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

export function createAtomMaterialSet(
  toonGradientMap: THREE.DataTexture,
): Record<ShadingStyle, SurfaceMaterial> {
  return {
    standard: new THREE.MeshPhongMaterial({
      color: 0xffffff,
      specular: 0xd6d6d6,
      shininess: 32,
      envMap: null,
      reflectivity: 0,
    }),
    glossy: new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.1,
      metalness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.25,
    }),
    matte: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.94,
      metalness: 0.0,
      envMapIntensity: 0.25,
    }),
    toon: new THREE.MeshToonMaterial({
      color: 0xffffff,
      gradientMap: toonGradientMap,
    }),
  };
}

export function createBondMaterialSet(
  toonGradientMap: THREE.DataTexture,
): Record<ShadingStyle, SurfaceMaterial> {
  return {
    standard: new THREE.MeshPhongMaterial({
      color: 0xffffff,
      specular: 0xd0d0d0,
      shininess: 28,
      envMap: null,
      reflectivity: 0,
    }),
    glossy: new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.12,
      metalness: 0.06,
      clearcoat: 0.95,
      clearcoatRoughness: 0.07,
      envMapIntensity: 1.18,
    }),
    matte: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.95,
      metalness: 0.0,
      envMapIntensity: 0.22,
    }),
    toon: new THREE.MeshToonMaterial({
      color: 0xffffff,
      gradientMap: toonGradientMap,
    }),
  };
}

export function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') ?? probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export function canRenderHalfFloatFbo(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
): boolean {
  try {
    if (gl.isContextLost()) return false;

    const isWebGL2 =
      typeof WebGL2RenderingContext !== 'undefined' &&
      gl instanceof WebGL2RenderingContext;

    let internalFormat: number;
    let texType: number;

    if (isWebGL2) {
      const hasColorBufferFloat =
        Boolean(gl.getExtension('EXT_color_buffer_float')) ||
        Boolean(gl.getExtension('EXT_color_buffer_half_float'));
      if (!hasColorBufferFloat) return false;
      internalFormat = gl.RGBA16F;
      texType = gl.HALF_FLOAT;
    } else {
      const halfFloatExt = gl.getExtension('OES_texture_half_float');
      const colorBufferHalfFloat = gl.getExtension('EXT_color_buffer_half_float');
      if (!halfFloatExt || !colorBufferHalfFloat) return false;
      internalFormat = gl.RGBA;
      texType = halfFloatExt.HALF_FLOAT_OES;
    }

    const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const prevTex = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    const fbo = gl.createFramebuffer();
    const tex = gl.createTexture();
    if (!fbo || !tex) {
      if (fbo) gl.deleteFramebuffer(fbo);
      if (tex) gl.deleteTexture(tex);
      return false;
    }

    try {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, 2, 2, 0, gl.RGBA, texType, null);

      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      return status === gl.FRAMEBUFFER_COMPLETE;
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
      gl.bindTexture(gl.TEXTURE_2D, prevTex);
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      // Clear any probe-side GL errors so downstream baking starts clean
      for (let i = 0; i < 8; i += 1) {
        if (gl.getError() === gl.NO_ERROR) break;
      }
    }
  } catch {
    return false;
  }
}

/**
 * Bake a PMREM RoomEnvironment render target if the active WebGL context
 * supports half-float FBO rendering. Disposes transient PMREM/RoomEnvironment
 * objects immediately and transfers ownership of the returned render target
 * (when non-null) to `CrystalViewport`.
 */
export function bakePmremEnvironment(
  renderer: THREE.WebGLRenderer,
): THREE.WebGLRenderTarget | null {
  const gl = renderer.getContext();
  if (gl.isContextLost() || !canRenderHalfFloatFbo(gl)) {
    return null;
  }

  // Clear pre-existing GL errors before PMREM baking
  for (let i = 0; i < 8; i += 1) {
    if (gl.getError() === gl.NO_ERROR) break;
  }

  let pmrem: THREE.PMREMGenerator | null = null;
  let roomEnv: RoomEnvironment | null = null;
  let envRT: THREE.WebGLRenderTarget | null = null;

  try {
    pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileCubemapShader();
    roomEnv = new RoomEnvironment();
    envRT = pmrem.fromScene(roomEnv, 0.04);

    const glError = gl.getError();
    if (gl.isContextLost() || glError !== gl.NO_ERROR || !envRT.texture) {
      envRT.dispose();
      return null;
    }
    return envRT;
  } catch {
    envRT?.dispose();
    return null;
  } finally {
    roomEnv?.dispose();
    pmrem?.dispose();
  }
}
