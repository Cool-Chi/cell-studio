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
  it('uses fallback app version 0.13.3 when build-time version is absent and trims injected versions', () => {
    expect(FALLBACK_APP_VERSION).toBe('0.13.3');
    expect(resolveAppVersion(undefined)).toBe('0.13.3');
    expect(resolveAppVersion('   ')).toBe('0.13.3');
    expect(resolveAppVersion(' 0.13.3 ')).toBe('0.13.3');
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
});
