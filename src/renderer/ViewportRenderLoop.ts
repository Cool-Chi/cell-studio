/**
 * On-demand render scheduler, 5-light rig + camera-following headlamp, PMREM
 * environment baking & fallback, software-WebGL fenceSync throttling, visibility
 * recovery, and WebGL context-loss/restore lifecycle controller for `CrystalViewport`.
 *
 * Ownership contract:
 * - Owns the 5 lights, `envRenderTarget`, active `WebGLSync` handle, and
 *   context/visibility/pageshow listeners.
 * - Zero React imports.
 */
import * as THREE from 'three';
import type { ShadingStyle } from '../viewer';
import { getShadingOpticalProfile, VESTA_KEY_LIGHT_LOCAL_DIR } from './renderingMath';
import { bakePmremEnvironment } from './ViewportMaterials';

export interface ViewportRenderLoopHost {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly isSoftwareGl: boolean;
  readonly getShadingStyle: () => ShadingStyle;
  readonly getActiveCamera: () => THREE.PerspectiveCamera | THREE.OrthographicCamera;
  readonly getControlsTarget: () => THREE.Vector3;
  readonly stepCameraTransition: (now: number) => boolean;
  readonly updateControls: () => boolean;
  readonly isDampingEnabled: () => boolean;
  readonly syncDynamicVisuals: (force: boolean) => void;
  readonly onMaterialsDirty: () => void;
  readonly onCameraQuaternionChange?: (quaternion: THREE.Quaternion) => void;
  readonly onFrameRendered: (cameraQuaternion: THREE.Quaternion) => void;
  readonly onDocumentHidden: () => void;
  readonly onContextLostChange?: (lost: boolean) => void;
  readonly onContextRestoredResources: () => void;
}

export class ViewportRenderLoop {
  private readonly host: ViewportRenderLoopHost;

  // 5-light rig: hemisphere + ambient + camera-following key + fill/rim
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly ambientLight: THREE.AmbientLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly fillLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private keyLightLocalDir: readonly [number, number, number] = VESTA_KEY_LIGHT_LOCAL_DIR;
  private readonly scratchKeyDir = new THREE.Vector3();

  // PMREM environment & document visibility state
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private hasValidEnvironment = false;
  private wasDocumentHidden = false;
  private pendingEnvRebuild = false;

  // Render scheduling, context-loss gate, and software-WebGL fenceSync
  private disposed = false;
  private contextLost = false;
  private renderBusy = false;
  private renderDirty = false;
  private frameHandle = 0;
  private timeoutHandle = 0;
  private activeFenceSync: WebGLSync | null = null;
  private activeFenceGl: WebGL2RenderingContext | null = null;

  constructor(host: ViewportRenderLoopHost) {
    this.host = host;

    this.hemiLight = new THREE.HemisphereLight(0xf0f6ff, 0x1e293b, 0.55);
    this.ambientLight = new THREE.AmbientLight(0xffffff, 0.3);
    this.keyLight = new THREE.DirectionalLight(0xfff7ed, 1.15);
    this.fillLight = new THREE.DirectionalLight(0xdbeafe, 0.45);
    this.fillLight.position.set(-14, -8, -10);
    this.rimLight = new THREE.DirectionalLight(0xe2e8f0, 0.35);
    this.rimLight.position.set(0, 16, -16);
    this.host.scene.add(
      this.hemiLight,
      this.ambientLight,
      this.keyLight,
      this.keyLight.target,
      this.fillLight,
      this.rimLight,
    );

    // Procedural RoomEnvironment reflections with HalfFloat FBO guard & analytical fallback
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      this.wasDocumentHidden = true;
      this.pendingEnvRebuild = true;
      this.applyLightingRig(false);
    } else {
      this.rebuildEnvironment();
    }

    const dom = this.host.renderer.domElement;
    dom.addEventListener('webglcontextlost', this.handleContextLost, false);
    dom.addEventListener('webglcontextrestored', this.handleContextRestored, false);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pageshow', this.handlePageShow);
    }
  }

  public isDisposed(): boolean {
    return this.disposed;
  }

  public isContextUnavailable(): boolean {
    if (this.disposed || this.contextLost) return true;
    try {
      return this.host.renderer.getContext().isContextLost();
    } catch {
      return true;
    }
  }

  public getActiveFenceSync(): WebGLSync | null {
    return this.activeFenceSync;
  }

  public getActiveFenceGl(): WebGL2RenderingContext | null {
    return this.activeFenceGl;
  }

  public applyLightingRig(hasEnvironment: boolean): void {
    const modeChanged = this.hasValidEnvironment !== hasEnvironment;
    this.hasValidEnvironment = hasEnvironment;

    const profile = getShadingOpticalProfile(this.host.getShadingStyle(), hasEnvironment);
    const nextToneMapping =
      profile.toneMapping === 'none' ? THREE.NoToneMapping : THREE.NeutralToneMapping;
    const toneMappingChanged = this.host.renderer.toneMapping !== nextToneMapping;
    this.host.renderer.toneMapping = nextToneMapping;
    this.host.renderer.toneMappingExposure = profile.exposure;

    const nextSceneEnv =
      profile.usesEnvironmentIbl && hasEnvironment && this.envRenderTarget
        ? this.envRenderTarget.texture
        : null;
    const envChanged = this.host.scene.environment !== nextSceneEnv;
    this.host.scene.environment = nextSceneEnv;

    this.keyLightLocalDir = profile.keyLightLocalDir;
    this.keyLight.color.setHex(profile.keyColor);
    this.keyLight.intensity = profile.keyIntensity;
    this.ambientLight.intensity = profile.ambientIntensity;
    this.hemiLight.color.setHex(profile.hemiSkyColor);
    this.hemiLight.groundColor.setHex(profile.hemiGroundColor);
    this.hemiLight.intensity = profile.hemiIntensity;
    this.fillLight.color.setHex(profile.fillColor);
    this.fillLight.intensity = profile.fillIntensity;
    this.rimLight.color.setHex(profile.rimColor);
    this.rimLight.intensity = profile.rimIntensity;

    if (modeChanged || envChanged || toneMappingChanged) {
      this.host.onMaterialsDirty();
    }
  }

  public syncLightingForShadingStyle(): void {
    this.applyLightingRig(this.hasValidEnvironment);
  }

  public rebuildEnvironment(): boolean {
    if (this.disposed || this.contextLost) {
      this.applyLightingRig(false);
      return false;
    }

    this.host.scene.environment = null;
    if (this.envRenderTarget) {
      this.envRenderTarget.dispose();
      this.envRenderTarget = null;
    }

    const envRT = bakePmremEnvironment(this.host.renderer);
    if (!envRT) {
      this.applyLightingRig(false);
      return false;
    }

    this.envRenderTarget = envRT;
    this.host.scene.environment = envRT.texture;
    this.pendingEnvRebuild = false;
    this.applyLightingRig(true);
    return true;
  }

  public syncKeyLightWithCamera(): void {
    // Style-aware headlamp: near-coaxial (~6.9 deg) for VESTA standard, ~22.4 deg oblique for other styles
    const activeCamera = this.host.getActiveCamera();
    const target = this.host.getControlsTarget();
    this.scratchKeyDir
      .set(
        this.keyLightLocalDir[0],
        this.keyLightLocalDir[1],
        this.keyLightLocalDir[2],
      )
      .normalize()
      .applyQuaternion(activeCamera.quaternion);
    this.keyLight.position.copy(target).addScaledVector(this.scratchKeyDir, 30);
    this.keyLight.target.position.copy(target);
    this.keyLight.target.updateMatrixWorld();
  }

  public renderImmediate(): void {
    if (this.disposed || this.contextLost) return;
    const activeCamera = this.host.getActiveCamera();
    this.syncKeyLightWithCamera();
    this.host.syncDynamicVisuals(true);
    this.host.renderer.render(this.host.scene, activeCamera);
    this.host.onCameraQuaternionChange?.(activeCamera.quaternion);
  }

  public releaseActiveFenceSync(): void {
    const sync = this.activeFenceSync;
    const gl = this.activeFenceGl;
    this.activeFenceSync = null;
    this.activeFenceGl = null;
    if (sync && gl) {
      try {
        gl.deleteSync(sync);
      } catch {
        // Ignore GL errors if context was already torn down
      }
    }
  }

  public afterDraw(cb: () => void): void {
    this.releaseActiveFenceSync();
    if (this.isContextUnavailable()) {
      this.renderBusy = false;
      this.renderDirty = false;
      return;
    }
    const gl = this.host.renderer.getContext();
    if (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (sync) {
        this.activeFenceSync = sync;
        this.activeFenceGl = gl;
      }
      gl.flush();
      const startedAt = performance.now();
      const poll = () => {
        if (this.isContextUnavailable()) {
          this.releaseActiveFenceSync();
          this.renderBusy = false;
          this.renderDirty = false;
          return;
        }
        const timedOut = performance.now() - startedAt >= 200;
        const status =
          !timedOut && sync && this.activeFenceSync === sync
            ? gl.getSyncParameter(sync, gl.SYNC_STATUS)
            : gl.SIGNALED;
        if (status === gl.UNSIGNALED) {
          this.timeoutHandle = window.setTimeout(poll, 8);
        } else {
          if (this.activeFenceSync === sync) {
            this.releaseActiveFenceSync();
          }
          this.timeoutHandle = window.setTimeout(cb, 40);
        }
      };
      this.timeoutHandle = window.setTimeout(poll, 8);
    } else {
      this.timeoutHandle = window.setTimeout(cb, 40);
    }
  }

  public requestRender(): void {
    if (this.isContextUnavailable()) return;
    if (this.renderBusy) {
      this.renderDirty = true;
      return;
    }

    this.renderBusy = true;
    this.frameHandle = window.requestAnimationFrame((now) => {
      if (this.isContextUnavailable()) {
        this.renderBusy = false;
        this.renderDirty = false;
        return;
      }
      this.renderDirty = false;

      const transitioning = this.host.stepCameraTransition(now);
      const damped = this.host.updateControls();
      const activeCamera = this.host.getActiveCamera();
      this.syncKeyLightWithCamera();
      this.host.syncDynamicVisuals(false);
      this.host.renderer.render(this.host.scene, activeCamera);

      this.host.onFrameRendered(activeCamera.quaternion);

      const finishFrame = () => {
        this.renderBusy = false;
        if (
          !this.isContextUnavailable() &&
          (this.renderDirty || transitioning || (this.host.isDampingEnabled() && damped))
        ) {
          this.requestRender();
        }
      };

      if (this.host.isSoftwareGl) {
        this.afterDraw(finishFrame);
      } else {
        finishFrame();
      }
    });
  }

  public readonly handleContextLost = (event: Event): void => {
    event.preventDefault();
    this.contextLost = true;
    window.cancelAnimationFrame(this.frameHandle);
    window.clearTimeout(this.timeoutHandle);
    this.frameHandle = 0;
    this.timeoutHandle = 0;
    this.releaseActiveFenceSync();
    this.renderBusy = false;
    this.renderDirty = false;
    this.host.onContextLostChange?.(true);
  };

  public readonly handleContextRestored = (): void => {
    this.contextLost = false;
    this.host.onContextLostChange?.(false);
    this.rebuildEnvironment();
    this.host.onContextRestoredResources();
    // Re-assert lighting rig and material dirty flags after Toon texture & mesh rebuild
    this.applyLightingRig(this.hasValidEnvironment);
    this.host.onMaterialsDirty();
    this.requestRender();
  };

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    window.cancelAnimationFrame(this.frameHandle);
    window.clearTimeout(this.timeoutHandle);
    this.frameHandle = 0;
    this.timeoutHandle = 0;
    this.releaseActiveFenceSync();
    this.renderBusy = false;
    this.renderDirty = false;

    const dom = this.host.renderer.domElement;
    dom.removeEventListener('webglcontextlost', this.handleContextLost);
    dom.removeEventListener('webglcontextrestored', this.handleContextRestored);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pageshow', this.handlePageShow);
    }

    this.host.scene.environment = null;
    this.envRenderTarget?.dispose();
    this.envRenderTarget = null;
  }

  private readonly handleVisibilityChange = (): void => {
    if (this.disposed) return;
    if (document.visibilityState === 'hidden') {
      this.wasDocumentHidden = true;
      this.host.onDocumentHidden();
      return;
    }
    if (
      document.visibilityState === 'visible' &&
      (this.wasDocumentHidden || this.pendingEnvRebuild || !this.envRenderTarget)
    ) {
      this.wasDocumentHidden = false;
      if (!this.contextLost) {
        this.rebuildEnvironment();
        this.requestRender();
      }
    }
  };

  private readonly handlePageShow = (event: PageTransitionEvent): void => {
    if (this.disposed || this.contextLost) return;
    if (event.persisted || !this.envRenderTarget) {
      this.rebuildEnvironment();
      this.requestRender();
    }
  };
}
