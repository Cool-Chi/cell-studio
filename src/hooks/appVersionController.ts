export const FALLBACK_APP_VERSION = '1.3.11';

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
  readonly waitForControllerChange: (timeoutMs: number, signal?: AbortSignal) => Promise<void>;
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
    waitForControllerChange: (timeoutMs: number, signal?: AbortSignal) =>
      new Promise<void>((resolve) => {
        if (signal?.aborted) {
          resolve();
          return;
        }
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
          signal?.removeEventListener('abort', finish);
          resolve();
        };
        const timerId = setTimeout(finish, Math.max(0, timeoutMs));
        swContainer.addEventListener('controllerchange', finish);
        signal?.addEventListener('abort', finish, { once: true });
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
  const activeWaiterCleanups = new Set<() => void>();
  const disposeAbortController =
    typeof AbortController === 'function' ? new AbortController() : null;
  let initialized = false;
  let disposed = false;
  let registration: ServiceWorkerRegistrationLike | null = null;
  let updateSwFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
  let detachRegistrationListener: (() => void) | null = null;
  let detachInstallingListener: (() => void) | null = null;
  let applyResetTimerId: ReturnType<typeof setTimeout> | null = null;
  let inFlightCheckPromise: Promise<AppUpdateStatus> | null = null;

  const clearApplyResetTimer = () => {
    if (applyResetTimerId !== null) {
      clearTimeout(applyResetTimerId);
      applyResetTimerId = null;
    }
  };

  const emit = () => {
    if (disposed) return;
    for (const listener of listeners) {
      listener();
    }
  };

  const setSnapshot = (patch: Partial<AppVersionSnapshot>) => {
    if (disposed) return;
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
    if (disposed) return;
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
    if (disposed || !worker || !worker.addEventListener) return;

    const onStateChange = () => {
      if (disposed) return;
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
    if (disposed) return;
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
        if (disposed) return;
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
        disposed ||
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
        activeWaiterCleanups.delete(finish);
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
      activeWaiterCleanups.add(finish);
    });

  const waitForManagedControllerChange = (timeoutMs: number): Promise<void> => {
    if (disposed) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        activeWaiterCleanups.delete(finish);
        resolve();
      };
      activeWaiterCleanups.add(finish);
      void env
        .waitForControllerChange(timeoutMs, disposeAbortController?.signal)
        .then(finish, finish);
    });
  };

  const init = (registerSwFn: RegisterSwFn) => {
    if (disposed || initialized) return;
    initialized = true;

    if (!env.isServiceWorkerSupported()) {
      setSnapshot({ status: 'unsupported', bannerVisible: false });
      return;
    }

    try {
      updateSwFn = registerSwFn({
        immediate: true,
        onNeedRefresh: () => {
          if (disposed) return;
          markUpdateAvailable();
        },
        onRegisteredSW: (_swUrl, reg) => {
          if (disposed) return;
          attachRegistration(reg);
        },
        onRegisterError: () => {
          if (disposed) return;
          if (!env.isOnline()) {
            setSnapshot({ status: 'offline' });
          }
        },
      });
    } catch {
      if (!disposed && !env.isOnline()) {
        setSnapshot({ status: 'offline' });
      }
    }
  };

  const runCheckForUpdates = async (): Promise<AppUpdateStatus> => {
    if (disposed) {
      return snapshot.status;
    }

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
      if (disposed) return snapshot.status;
      if (!reg) {
        setSnapshot({
          status: 'unsupported',
          lastCheckedAt: env.now(),
        });
        return 'unsupported';
      }

      attachRegistration(reg);
      await reg.update();
      if (disposed) return snapshot.status;

      if (reg.installing) {
        watchInstallingWorker(reg.installing);
        await waitForInstallingWorker(reg.installing);
        if (disposed) return snapshot.status;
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
      if (disposed) return snapshot.status;
      const nextStatus: AppUpdateStatus = env.isOnline() ? 'error' : 'offline';
      setSnapshot({
        status: nextStatus,
        lastCheckedAt: env.now(),
      });
      return nextStatus;
    }
  };

  const checkForUpdates = (): Promise<AppUpdateStatus> => {
    if (disposed) {
      return Promise.resolve(snapshot.status);
    }
    if (inFlightCheckPromise) {
      return inFlightCheckPromise;
    }
    const pending = runCheckForUpdates().finally(() => {
      if (inFlightCheckPromise === pending) {
        inFlightCheckPromise = null;
      }
    });
    inFlightCheckPromise = pending;
    return pending;
  };

  const applyUpdate = async (): Promise<void> => {
    if (disposed || snapshot.isApplyingUpdate) return;
    setSnapshot({ isApplyingUpdate: true });
    clearApplyResetTimer();
    applyResetTimerId = setTimeout(() => {
      applyResetTimerId = null;
      if (!disposed && snapshot.isApplyingUpdate) {
        setSnapshot({ isApplyingUpdate: false });
      }
    }, Math.max(0, env.applyUpdateResetTimeoutMs));

    try {
      if (updateSwFn) {
        await updateSwFn(true);
        return;
      }
      const activeReg = registration ?? (await env.getRegistration());
      if (disposed) return;
      if (activeReg?.waiting?.postMessage) {
        const controllerChanged = waitForManagedControllerChange(env.controllerChangeTimeoutMs);
        activeReg.waiting.postMessage({ type: 'SKIP_WAITING' });
        await controllerChanged;
        if (disposed) return;
        env.reloadPage();
        return;
      }
      if (disposed) return;
      env.reloadPage();
    } catch {
      if (disposed) return;
      clearApplyResetTimer();
      setSnapshot({ isApplyingUpdate: false });
    }
  };

  const dismissBanner = () => {
    if (disposed) return;
    setSnapshot({ bannerVisible: false });
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    inFlightCheckPromise = null;
    clearApplyResetTimer();
    disposeAbortController?.abort();
    for (const cancelWaiter of [...activeWaiterCleanups]) {
      cancelWaiter();
    }
    activeWaiterCleanups.clear();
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

export interface RequestApplyPwaUpdateDeps {
  readonly anyTabDirty: boolean;
  readonly openPendingUpdateConfirm: () => void;
  readonly applyUpdate: () => Promise<void> | void;
}

export type PwaUpdateRequestOutcome = 'confirm-required' | 'applying';

/**
 * Single source of truth for dirty-tab PWA update interception.
 * Shared by App.tsx and integration tests so dirty-tab protection is never duplicated.
 */
export function requestApplyPwaUpdate(
  deps: RequestApplyPwaUpdateDeps,
): PwaUpdateRequestOutcome {
  if (deps.anyTabDirty) {
    deps.openPendingUpdateConfirm();
    return 'confirm-required';
  }
  void deps.applyUpdate();
  return 'applying';
}

export interface ConfirmDiscardAndApplyPwaUpdateDeps {
  readonly closePendingUpdateConfirm: () => void;
  readonly allowNextUnloadOnce: () => void;
  readonly applyUpdate: () => Promise<void> | void;
}

/**
 * Single source of truth for confirming dirty-tab discard before applying a PWA update.
 */
export function confirmDiscardAndApplyPwaUpdate(
  deps: ConfirmDiscardAndApplyPwaUpdateDeps,
): void {
  deps.closePendingUpdateConfirm();
  deps.allowNextUnloadOnce();
  void deps.applyUpdate();
}

export const appVersionController = createAppVersionController();

export function initPwaVersionUpdates(registerSwFn: RegisterSwFn): void {
  appVersionController.init(registerSwFn);
}
