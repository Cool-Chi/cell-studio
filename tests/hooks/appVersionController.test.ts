import { describe, expect, it, vi } from 'vitest';
import {
  FALLBACK_APP_VERSION,
  createAppVersionController,
  getAppVersion,
  resolveAppVersion,
  type RegisterSwOptions,
  type ServiceWorkerLike,
  type ServiceWorkerRegistrationLike,
} from '../../src/hooks/appVersionController';

function createMockWorker(initialState: string): ServiceWorkerLike & {
  state: string;
  postedMessages: unknown[];
  setState: (next: string) => void;
} {
  const listeners = new Set<() => void>();
  const worker = {
    state: initialState,
    postedMessages: [] as unknown[],
    addEventListener(type: string, listener: () => void) {
      if (type === 'statechange') listeners.add(listener);
    },
    removeEventListener(type: string, listener: () => void) {
      if (type === 'statechange') listeners.delete(listener);
    },
    postMessage(message: unknown) {
      worker.postedMessages.push(message);
    },
    setState(next: string) {
      worker.state = next;
      for (const listener of [...listeners]) {
        listener();
      }
    },
  };
  return worker;
}

function createMockRegistration(
  overrides?: Partial<ServiceWorkerRegistrationLike>,
): ServiceWorkerRegistrationLike & {
  waiting: ServiceWorkerLike | null;
  installing: ServiceWorkerLike | null;
  active: ServiceWorkerLike | null;
  triggerUpdateFound: () => void;
} {
  const listeners = new Set<() => void>();
  const reg = {
    waiting: overrides?.waiting ?? null,
    installing: overrides?.installing ?? null,
    active: overrides?.active ?? null,
    update: overrides?.update ?? vi.fn(async () => {}),
    addEventListener(type: string, listener: () => void) {
      if (type === 'updatefound') listeners.add(listener);
    },
    removeEventListener(type: string, listener: () => void) {
      if (type === 'updatefound') listeners.delete(listener);
    },
    triggerUpdateFound() {
      for (const listener of [...listeners]) {
        listener();
      }
    },
  };
  return reg;
}

describe('appVersionController (M10.8.3 PWA update detection)', () => {
  it('uses FALLBACK_APP_VERSION when build-time version is absent and trims injected versions', () => {
    expect(FALLBACK_APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(resolveAppVersion(undefined)).toBe(FALLBACK_APP_VERSION);
    expect(resolveAppVersion('   ')).toBe(FALLBACK_APP_VERSION);
    expect(resolveAppVersion(' 2.4.6 ')).toBe('2.4.6');
    expect(getAppVersion()).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('reports unsupported when service workers are unavailable', async () => {
    const controller = createAppVersionController({
      version: '0.13.2',
      isServiceWorkerSupported: () => false,
      isOnline: () => true,
      now: () => 1000,
    });
    const registerSpy = vi.fn(() => async () => {});

    controller.init(registerSpy);
    expect(registerSpy).not.toHaveBeenCalled();
    expect(controller.getSnapshot().status).toBe('unsupported');
    expect(controller.getSnapshot().bannerVisible).toBe(false);

    const status = await controller.checkForUpdates();
    expect(status).toBe('unsupported');
    expect(controller.getSnapshot().lastCheckedAt).toBe(1000);
    controller.dispose();
  });

  it('surfaces update-available banner onNeedRefresh, preserves status on dismiss, and reloads on applyUpdate', async () => {
    let capturedOptions: RegisterSwOptions | undefined;
    const updateSwSpy = vi.fn(async (_reloadPage?: boolean) => {});
    const controller = createAppVersionController({
      version: '0.13.2',
      isServiceWorkerSupported: () => true,
      hasActiveController: () => true,
      isOnline: () => true,
    });

    const snapshots: string[] = [];
    const unsubscribe = controller.subscribe(() => {
      const snap = controller.getSnapshot();
      snapshots.push(`${snap.status}:${snap.bannerVisible}:${snap.isApplyingUpdate}`);
    });

    controller.init((options) => {
      capturedOptions = options;
      return updateSwSpy;
    });

    expect(capturedOptions?.immediate).toBe(true);
    capturedOptions?.onNeedRefresh?.();

    expect(controller.getSnapshot().status).toBe('update-available');
    expect(controller.getSnapshot().bannerVisible).toBe(true);

    // Dismissing banner keeps update-available status visible in ShortcutsModal
    controller.dismissBanner();
    expect(controller.getSnapshot().status).toBe('update-available');
    expect(controller.getSnapshot().bannerVisible).toBe(false);

    await controller.applyUpdate();
    expect(updateSwSpy).toHaveBeenCalledTimes(1);
    expect(updateSwSpy).toHaveBeenCalledWith(true);
    expect(snapshots).toContain('update-available:true:false');
    expect(snapshots).toContain('update-available:false:false');

    unsubscribe();
    controller.dispose();
  });

  it('immediately marks update-available when an existing waiting worker is registered', () => {
    let capturedOptions: RegisterSwOptions | undefined;
    const waitingWorker = createMockWorker('installed');
    const reg = createMockRegistration({ waiting: waitingWorker });

    const controller = createAppVersionController({
      version: '0.13.2',
      isServiceWorkerSupported: () => true,
      hasActiveController: () => true,
      isOnline: () => true,
    });

    controller.init((options) => {
      capturedOptions = options;
      return async () => {};
    });

    capturedOptions?.onRegisteredSW?.('/sw.js', reg);
    expect(controller.getSnapshot().status).toBe('update-available');
    expect(controller.getSnapshot().bannerVisible).toBe(true);
    controller.dispose();
  });

  it('reports offline when checking for updates without network connectivity', async () => {
    const controller = createAppVersionController({
      version: '0.13.2',
      isServiceWorkerSupported: () => true,
      isOnline: () => false,
      now: () => 2000,
    });

    const status = await controller.checkForUpdates();
    expect(status).toBe('offline');
    expect(controller.getSnapshot().status).toBe('offline');
    expect(controller.getSnapshot().lastCheckedAt).toBe(2000);
    controller.dispose();
  });

  it('reports up-to-date when registration.update() finds no newer worker', async () => {
    const reg = createMockRegistration();
    const controller = createAppVersionController({
      version: '0.13.2',
      isServiceWorkerSupported: () => true,
      hasActiveController: () => true,
      isOnline: () => true,
      getRegistration: async () => reg,
      now: () => 3000,
    });

    const status = await controller.checkForUpdates();
    expect(reg.update).toHaveBeenCalledTimes(1);
    expect(status).toBe('up-to-date');
    expect(controller.getSnapshot().status).toBe('up-to-date');
    expect(controller.getSnapshot().bannerVisible).toBe(false);
    expect(controller.getSnapshot().lastCheckedAt).toBe(3000);
    controller.dispose();
  });

  it('waits for an installing worker discovered during checkForUpdates and resolves update-available', async () => {
    const installingWorker = createMockWorker('installing');
    const reg = createMockRegistration({
      update: vi.fn(async () => {
        reg.installing = installingWorker;
        reg.triggerUpdateFound();
        queueMicrotask(() => {
          reg.waiting = installingWorker;
          installingWorker.setState('installed');
        });
      }),
    });

    const controller = createAppVersionController({
      version: '0.13.2',
      isServiceWorkerSupported: () => true,
      hasActiveController: () => true,
      isOnline: () => true,
      getRegistration: async () => reg,
      installWaitTimeoutMs: 500,
      now: () => 4000,
    });

    const status = await controller.checkForUpdates();
    expect(status).toBe('update-available');
    expect(controller.getSnapshot().status).toBe('update-available');
    expect(controller.getSnapshot().bannerVisible).toBe(true);
    expect(controller.getSnapshot().lastCheckedAt).toBe(4000);
    controller.dispose();
  });

  it('reports error (not offline) when online registration.update() rejects', async () => {
    const reg = createMockRegistration({
      update: vi.fn(async () => {
        throw new Error('500 Server Error');
      }),
    });
    const controller = createAppVersionController({
      version: '0.13.3',
      isServiceWorkerSupported: () => true,
      hasActiveController: () => true,
      isOnline: () => true,
      getRegistration: async () => reg,
      now: () => 5000,
    });

    const status = await controller.checkForUpdates();
    expect(status).toBe('error');
    expect(controller.getSnapshot().status).toBe('error');
    expect(controller.getSnapshot().lastCheckedAt).toBe(5000);
    controller.dispose();
  });

  it('awaits waitForControllerChange before reloadPage on fallback SKIP_WAITING path', async () => {
    const waitingWorker = createMockWorker('installed');
    const reg = createMockRegistration({ waiting: waitingWorker });
    const callOrder: string[] = [];
    let resolveControllerChange!: () => void;

    const controller = createAppVersionController({
      version: '0.13.3',
      isServiceWorkerSupported: () => true,
      hasActiveController: () => true,
      isOnline: () => true,
      getRegistration: async () => reg,
      waitForControllerChange: () => {
        callOrder.push('waitForControllerChange:registered');
        return new Promise<void>((resolve) => {
          resolveControllerChange = () => {
            callOrder.push('waitForControllerChange:resolved');
            resolve();
          };
        });
      },
      reloadPage: () => {
        callOrder.push('reloadPage');
      },
    });

    // No init() updateSW registered -> exercises fallback registration.waiting path
    const origPostMessage = waitingWorker.postMessage?.bind(waitingWorker);
    waitingWorker.postMessage = (message: unknown) => {
      callOrder.push('postMessage');
      origPostMessage?.(message);
    };

    const applyPromise = controller.applyUpdate();
    await Promise.resolve();
    await Promise.resolve();

    expect(waitingWorker.postedMessages).toEqual([{ type: 'SKIP_WAITING' }]);
    expect(callOrder).toEqual(['waitForControllerChange:registered', 'postMessage']);

    resolveControllerChange();
    await applyPromise;

    expect(callOrder).toEqual([
      'waitForControllerChange:registered',
      'postMessage',
      'waitForControllerChange:resolved',
      'reloadPage',
    ]);
    controller.dispose();
  });

  it('auto-resets isApplyingUpdate after applyUpdateResetTimeoutMs if reload does not unload page', async () => {
    vi.useFakeTimers();
    try {
      const updateSwSpy = vi.fn(async () => {});
      const controller = createAppVersionController({
        version: '0.13.3',
        isServiceWorkerSupported: () => true,
        hasActiveController: () => true,
        isOnline: () => true,
        applyUpdateResetTimeoutMs: 5000,
      });

      controller.init(() => updateSwSpy);
      await controller.applyUpdate();
      expect(controller.getSnapshot().isApplyingUpdate).toBe(true);

      vi.advanceTimersByTime(4999);
      expect(controller.getSnapshot().isApplyingUpdate).toBe(true);

      vi.advanceTimersByTime(1);
      expect(controller.getSnapshot().isApplyingUpdate).toBe(false);
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('deduplicates concurrent checkForUpdates() calls into a single in-flight update check', async () => {
    let resolveUpdate!: () => void;
    const updateSpy = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveUpdate = resolve;
        }),
    );
    const reg = createMockRegistration({ update: updateSpy });

    const controller = createAppVersionController({
      version: '1.0.1',
      isServiceWorkerSupported: () => true,
      hasActiveController: () => true,
      isOnline: () => true,
      getRegistration: async () => reg,
      now: () => 6000,
    });

    const p1 = controller.checkForUpdates();
    const p2 = controller.checkForUpdates();
    const p3 = controller.checkForUpdates();

    // Flush microtasks so getRegistration() resolves and reg.update() is invoked
    await Promise.resolve();
    await Promise.resolve();
    expect(updateSpy).toHaveBeenCalledTimes(1);

    resolveUpdate();
    const [s1, s2, s3] = await Promise.all([p1, p2, p3]);
    expect(s1).toBe('up-to-date');
    expect(s2).toBe('up-to-date');
    expect(s3).toBe('up-to-date');
    expect(updateSpy).toHaveBeenCalledTimes(1);

    // Subsequent check after completion runs a fresh reg.update()
    const nextCheck = controller.checkForUpdates();
    await Promise.resolve();
    await Promise.resolve();
    expect(updateSpy).toHaveBeenCalledTimes(2);
    resolveUpdate();
    const nextStatus = await nextCheck;
    expect(nextStatus).toBe('up-to-date');
    controller.dispose();
  });

  it('guards against post-dispose state updates and immediately cleans up waitForInstallingWorker timers and listeners', async () => {
    vi.useFakeTimers();
    try {
      let stateListenerCount = 0;
      const baseWorker = createMockWorker('installing');
      const trackedWorker: ServiceWorkerLike & { setState: (next: string) => void } = {
        get state() {
          return baseWorker.state;
        },
        addEventListener(type, listener) {
          if (type === 'statechange') stateListenerCount += 1;
          baseWorker.addEventListener?.(type, listener);
        },
        removeEventListener(type, listener) {
          if (type === 'statechange') stateListenerCount -= 1;
          baseWorker.removeEventListener?.(type, listener);
        },
        postMessage(message) {
          baseWorker.postMessage?.(message);
        },
        setState(next) {
          baseWorker.setState(next);
        },
      };

      const reg = createMockRegistration({
        update: vi.fn(async () => {
          reg.installing = trackedWorker;
        }),
      });

      const controller = createAppVersionController({
        version: '1.0.1',
        isServiceWorkerSupported: () => true,
        hasActiveController: () => true,
        isOnline: () => true,
        getRegistration: async () => reg,
        installWaitTimeoutMs: 10_000,
      });

      const subscriber = vi.fn();
      controller.subscribe(subscriber);

      const checkPromise = controller.checkForUpdates();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      // Both watchInstallingWorker and waitForInstallingWorker attach statechange listeners
      expect(stateListenerCount).toBe(2);
      expect(vi.getTimerCount()).toBe(1);
      const callsBeforeDispose = subscriber.mock.calls.length;

      // Disposing must immediately remove the statechange listener, clear the timeout, and settle cleanly
      controller.dispose();
      expect(stateListenerCount).toBe(0);
      expect(vi.getTimerCount()).toBe(0);

      await checkPromise;
      // Late worker state change after dispose must never notify or mutate snapshot
      trackedWorker.setState('installed');
      expect(subscriber.mock.calls.length).toBe(callsBeforeDispose);
      expect(controller.getSnapshot().status).toBe('checking');
    } finally {
      vi.useRealTimers();
    }
  });

  it('immediately clears waitForControllerChange timers and listeners on dispose() without reloading page', async () => {
    vi.useFakeTimers();
    const origNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const controllerListeners = new Set<() => void>();
    const fakeServiceWorkerContainer = {
      controller: {},
      addEventListener: vi.fn((type: string, listener: () => void) => {
        if (type === 'controllerchange') controllerListeners.add(listener);
      }),
      removeEventListener: vi.fn((type: string, listener: () => void) => {
        if (type === 'controllerchange') controllerListeners.delete(listener);
      }),
    };

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        serviceWorker: fakeServiceWorkerContainer,
        onLine: true,
      },
    });

    try {
      const waitingWorker = createMockWorker('installed');
      const reg = createMockRegistration({ waiting: waitingWorker });
      const reloadSpy = vi.fn();

      // Exercise the default navigator.serviceWorker waitForControllerChange implementation
      const controller = createAppVersionController({
        version: '1.0.1',
        isServiceWorkerSupported: () => true,
        hasActiveController: () => true,
        isOnline: () => true,
        getRegistration: async () => reg,
        reloadPage: reloadSpy,
        applyUpdateResetTimeoutMs: 5000,
      });

      const applyPromise = controller.applyUpdate();
      await Promise.resolve();
      await Promise.resolve();

      expect(waitingWorker.postedMessages).toEqual([{ type: 'SKIP_WAITING' }]);
      expect(controllerListeners.size).toBe(1);
      // Both the 5000ms reset timer and the 1500ms controllerchange fallback timer are active
      expect(vi.getTimerCount()).toBe(2);

      // dispose() must remove the controllerchange listener, clear all timers, settle applyUpdate(), and skip reloadPage()
      controller.dispose();
      expect(controllerListeners.size).toBe(0);
      expect(vi.getTimerCount()).toBe(0);

      await applyPromise;
      expect(reloadSpy).not.toHaveBeenCalled();

      // Also verify injected waitForControllerChange receives an AbortSignal that aborts on dispose()
      let capturedSignal: AbortSignal | undefined;
      const injectedReloadSpy = vi.fn();
      const injectedController = createAppVersionController({
        version: '1.0.1',
        isServiceWorkerSupported: () => true,
        hasActiveController: () => true,
        isOnline: () => true,
        getRegistration: async () => reg,
        waitForControllerChange: (_timeoutMs, signal) => {
          capturedSignal = signal;
          return new Promise<void>(() => {
            // intentionally never resolves on its own
          });
        },
        reloadPage: injectedReloadSpy,
      });

      const injectedApply = injectedController.applyUpdate();
      await Promise.resolve();
      await Promise.resolve();
      expect(capturedSignal?.aborted).toBe(false);

      injectedController.dispose();
      expect(capturedSignal?.aborted).toBe(true);
      await injectedApply;
      expect(injectedReloadSpy).not.toHaveBeenCalled();
    } finally {
      if (origNavigatorDescriptor) {
        Object.defineProperty(globalThis, 'navigator', origNavigatorDescriptor);
      }
      vi.useRealTimers();
    }
  });
});
