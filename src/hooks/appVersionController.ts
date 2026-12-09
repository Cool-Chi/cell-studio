export const FALLBACK_APP_VERSION = '0.13.3';

export type AppUpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'update-available'
  | 'offline'
  | 'error'
  | 'unsupported';

export interface AppVersionSnapshot {
  readonly version: string;
  readonly status: AppUpdateStatus;
  readonly bannerVisible: boolean;
  readonly isApplyingUpdate: boolean;
  readonly lastCheckedAt: number | null;
}

export interface ServiceWorkerLike {
  readonly state?: string;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
  postMessage?: (message: unknown) => void;
}

export interface ServiceWorkerRegistrationLike {
  readonly waiting?: ServiceWorkerLike | null;
  readonly installing?: ServiceWorkerLike | null;
  readonly active?: ServiceWorkerLike | null;
  update: () => Promise<unknown>;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

export interface RegisterSwOptions {
  readonly immediate?: boolean;
  readonly onNeedRefresh?: () => void;
  readonly onOfflineReady?: () => void;
  readonly onRegisteredSW?: (
    swUrl: string,
    registration: ServiceWorkerRegistrationLike | undefined,
  ) => void;
  readonly onRegisterError?: (error: unknown) => void;
}

export type RegisterSwFn = (
  options?: RegisterSwOptions,
) => (reloadPage?: boolean) => Promise<void>;

export interface AppVersionEnvironment {
  readonly version: string;
  readonly isServiceWorkerSupported: () => boolean;
  readonly hasActiveController: () => boolean;
  readonly isOnline: () => boolean;
  readonly getRegistration: () => Promise<ServiceWorkerRegistrationLike | null>;
  readonly reloadPage: () => void;
  readonly waitForControllerChange: (timeoutMs: number) => Promise<void>;
  readonly now: () => number;
  readonly installWaitTimeoutMs: number;
  readonly controllerChangeTimeoutMs: number;
  readonly applyUpdateResetTimeoutMs: number;
}

export interface AppVersionController {
  init: (registerSwFn: RegisterSwFn) => void;
  getSnapshot: () => AppVersionSnapshot;
  subscribe: (listener: () => void) => () => void;
  checkForUpdates: () => Promise<AppUpdateStatus>;
  applyUpdate: () => Promise<void>;
  dismissBanner: () => void;
  dispose: () => void;
}

export function resolveAppVersion(injectedVersion?: string | null): string {
  if (typeof injectedVersion === 'string' && injectedVersion.trim().length > 0) {
    return injectedVersion.trim();
  }
  return FALLBACK_APP_VERSION;
}

export function getAppVersion(): string {
  try {
    return resolveAppVersion(typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : undefined);
  } catch {
    // Fallback when running under Node / Vitest without Vite define injection
    return FALLBACK_APP_VERSION;
  }
}

function createDefaultEnvironment(): AppVersionEnvironment {
  return {
    version: getAppVersion(),
    isServiceWorkerSupported: () =>
      typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
    hasActiveController: () =>
      typeof navigator !== 'undefined' &&
      'serviceWorker' in navigator &&
      Boolean(navigator.serviceWorker.controller),
    isOnline: () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
    getRegistration: async () => {
      if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
        return null;
      }
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        return (reg as ServiceWorkerRegistrationLike | undefined) ?? null;
      } catch {
        return null;
      }
    },
    reloadPage: () => {
      if (typeof window !== 'undefined') {
        window.location.reload();
      }
    },
    waitForControllerChange: (timeoutMs: number) =>
      new Promise<void>((resolve) => {
        if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
          resolve();
          return;
        }
        const swContainer = navigator.serviceWorker;
        if (typeof swContainer.addEventListener !== 'function') {
          resolve();
          return;
        }
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timerId);
          swContainer.removeEventListener('controllerchange', finish);
          resolve();
        };
        const timerId = setTimeout(finish, Math.max(0, timeoutMs));
        swContainer.addEventListener('controllerchange', finish);
      }),
    now: () => Date.now(),
    installWaitTimeoutMs: 4000,
    controllerChangeTimeoutMs: 1500,
    applyUpdateResetTimeoutMs: 5000,
  };
}

export function createAppVersionController(
  envOverrides?: Partial<AppVersionEnvironment>,
): AppVersionController {
  const env: AppVersionEnvironment = {
    ...createDefaultEnvironment(),
    ...envOverrides,
  };

  let snapshot: AppVersionSnapshot = {
    version: env.version,
    status: 'idle',
    bannerVisible: false,
    isApplyingUpdate: false,
    lastCheckedAt: null,
  };

  const listeners = new Set<() => void>();
  let initialized = false;
  let registration: ServiceWorkerRegistrationLike | null = null;
  let updateSwFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
  let detachRegistrationListener: (() => void) | null = null;
  let detachInstallingListener: (() => void) | null = null;
  let applyResetTimerId: ReturnType<typeof setTimeout> | null = null;

  const clearApplyResetTimer = () => {
    if (applyResetTimerId !== null) {
      clearTimeout(applyResetTimerId);
      applyResetTimerId = null;
    }
  };

  const emit = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const setSnapshot = (patch: Partial<AppVersionSnapshot>) => {
    const next: AppVersionSnapshot = { ...snapshot, ...patch };
    if (
      next.version === snapshot.version &&
      next.status === snapshot.status &&
      next.bannerVisible === snapshot.bannerVisible &&
      next.isApplyingUpdate === snapshot.isApplyingUpdate &&
      next.lastCheckedAt === snapshot.lastCheckedAt
    ) {
      return;
    }
    snapshot = next;
    emit();
  };

  const markUpdateAvailable = () => {
    clearApplyResetTimer();
    setSnapshot({
      status: 'update-available',
      bannerVisible: true,
      isApplyingUpdate: false,
    });
  };

  const watchInstallingWorker = (worker: ServiceWorkerLike | null | undefined) => {
    detachInstallingListener?.();
    detachInstallingListener = null;
    if (!worker || !worker.addEventListener) return;

    const onStateChange = () => {
      if (worker.state === 'installed') {
        if (env.hasActiveController() || registration?.waiting) {
          markUpdateAvailable();
        }
      }
    };
    worker.addEventListener('statechange', onStateChange);
    detachInstallingListener = () => {
      worker.removeEventListener?.('statechange', onStateChange);
    };
  };

  const attachRegistration = (nextReg: ServiceWorkerRegistrationLike | null | undefined) => {
    if (!nextReg || nextReg === registration) {
      if (nextReg?.waiting) {
        markUpdateAvailable();
      }
      return;
    }
    detachRegistrationListener?.();
    detachRegistrationListener = null;
    registration = nextReg;

    if (nextReg.waiting) {
      markUpdateAvailable();
    }
    if (nextReg.installing) {
      watchInstallingWorker(nextReg.installing);
    }

    if (nextReg.addEventListener) {
      const onUpdateFound = () => {
        watchInstallingWorker(nextReg.installing);
      };
      nextReg.addEventListener('updatefound', onUpdateFound);
      detachRegistrationListener = () => {
        nextReg.removeEventListener?.('updatefound', onUpdateFound);
      };
    }
  };

  const waitForInstallingWorker = (worker: ServiceWorkerLike): Promise<void> =>
    new Promise((resolve) => {
      if (
        !worker.addEventListener ||
        worker.state === 'installed' ||
        worker.state === 'activated' ||
        worker.state === 'redundant'
      ) {
        resolve();
        return;
      }

      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timerId);
        worker.removeEventListener?.('statechange', onStateChange);
        resolve();
      };

      const onStateChange = () => {
        if (
          worker.state === 'installed' ||
          worker.state === 'activated' ||
          worker.state === 'redundant'
        ) {
          finish();
        }
      };

      const timerId = setTimeout(finish, Math.max(0, env.installWaitTimeoutMs));
      worker.addEventListener('statechange', onStateChange);
    });

  const init = (registerSwFn: RegisterSwFn) => {
    if (initialized) return;
    initialized = true;

    if (!env.isServiceWorkerSupported()) {
      setSnapshot({ status: 'unsupported', bannerVisible: false });
      return;
    }

    try {
      updateSwFn = registerSwFn({
        immediate: true,
        onNeedRefresh: () => {
          markUpdateAvailable();
        },
        onRegisteredSW: (_swUrl, reg) => {
          attachRegistration(reg);
        },
        onRegisterError: () => {
          if (!env.isOnline()) {
            setSnapshot({ status: 'offline' });
          }
        },
      });
    } catch {
      if (!env.isOnline()) {
        setSnapshot({ status: 'offline' });
      }
    }
  };

  const checkForUpdates = async (): Promise<AppUpdateStatus> => {
    if (!env.isServiceWorkerSupported()) {
      setSnapshot({
        status: 'unsupported',
        bannerVisible: false,
        lastCheckedAt: env.now(),
      });
      return 'unsupported';
    }

    if (!env.isOnline()) {
      setSnapshot({
        status: 'offline',
        lastCheckedAt: env.now(),
      });
      return 'offline';
    }

    if (snapshot.status === 'update-available' || registration?.waiting) {
      setSnapshot({
        status: 'update-available',
        bannerVisible: true,
        lastCheckedAt: env.now(),
      });
      return 'update-available';
    }

    setSnapshot({ status: 'checking' });

    try {
      const reg = registration ?? (await env.getRegistration());
      if (!reg) {
        setSnapshot({
          status: 'unsupported',
          lastCheckedAt: env.now(),
        });
        return 'unsupported';
      }

      attachRegistration(reg);
      await reg.update();

      if (reg.installing) {
        watchInstallingWorker(reg.installing);
        await waitForInstallingWorker(reg.installing);
      }

      const readStatus = (): AppUpdateStatus => snapshot.status;
      if (readStatus() === 'update-available' || reg.waiting) {
        setSnapshot({
          status: 'update-available',
          bannerVisible: true,
          lastCheckedAt: env.now(),
        });
        return 'update-available';
      }

      setSnapshot({
        status: 'up-to-date',
        lastCheckedAt: env.now(),
      });
      return 'up-to-date';
    } catch {
      const nextStatus: AppUpdateStatus = env.isOnline() ? 'error' : 'offline';
      setSnapshot({
        status: nextStatus,
        lastCheckedAt: env.now(),
      });
      return nextStatus;
    }
  };

  const applyUpdate = async (): Promise<void> => {
    if (snapshot.isApplyingUpdate) return;
    setSnapshot({ isApplyingUpdate: true });
    clearApplyResetTimer();
    applyResetTimerId = setTimeout(() => {
      applyResetTimerId = null;
      if (snapshot.isApplyingUpdate) {
        setSnapshot({ isApplyingUpdate: false });
      }
    }, Math.max(0, env.applyUpdateResetTimeoutMs));

    try {
      if (updateSwFn) {
        await updateSwFn(true);
        return;
      }
      const activeReg = registration ?? (await env.getRegistration());
      if (activeReg?.waiting?.postMessage) {
        const controllerChanged = env.waitForControllerChange(env.controllerChangeTimeoutMs);
        activeReg.waiting.postMessage({ type: 'SKIP_WAITING' });
        await controllerChanged;
        env.reloadPage();
        return;
      }
      env.reloadPage();
    } catch {
      clearApplyResetTimer();
      setSnapshot({ isApplyingUpdate: false });
    }
  };

  const dismissBanner = () => {
    setSnapshot({ bannerVisible: false });
  };

  const dispose = () => {
    clearApplyResetTimer();
    detachInstallingListener?.();
    detachInstallingListener = null;
    detachRegistrationListener?.();
    detachRegistrationListener = null;
    listeners.clear();
  };

  return {
    init,
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    checkForUpdates,
    applyUpdate,
    dismissBanner,
    dispose,
  };
}

export const appVersionController = createAppVersionController();

export function initPwaVersionUpdates(registerSwFn: RegisterSwFn): void {
  appVersionController.init(registerSwFn);
}
