import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_COPY_FEEDBACK_RESET_MS,
  useCopyFeedback,
} from '../../src/hooks/useCopyFeedback';
import {
  setPlatformBridgeForTesting,
  type PlatformBridge,
} from '../../src/platform';
import {
  act,
  installTestDomGlobals,
  renderHook,
  uninstallTestDomGlobals,
} from '../helpers/reactHookHarness';

function installMockClipboard(writeText: (text: string) => Promise<boolean>): void {
  const mockBridge: PlatformBridge = {
    getCapabilities: () => ({
      runtime: 'web',
      supportsDirectoryHandle: false,
      supportsFileHandle: false,
      supportsLiveDirectoryObserver: false,
      supportsWebkitDirectoryInput: false,
    }),
    picker: {
      pickDirectory: async () => null,
      pickZipArchive: async () => null,
    },
    exporter: {
      downloadBlob: () => {},
      downloadText: () => {},
    },
    clipboard: {
      writeText,
      readText: async () => null,
    },
    storage: {
      getItem: () => null,
      setItem: () => false,
      removeItem: () => false,
    },
  };
  setPlatformBridgeForTesting(mockBridge);
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolveFn!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    resolveFn = resolve;
  });
  return { promise, resolve: resolveFn };
}

describe('useCopyFeedback', () => {
  beforeEach(() => {
    installTestDomGlobals();
    vi.useFakeTimers();
  });

  afterEach(() => {
    setPlatformBridgeForTesting(null);
    vi.useRealTimers();
    vi.restoreAllMocks();
    uninstallTestDomGlobals();
  });

  it('sets copied state on success and automatically resets after 1800ms', async () => {
    const writeText = vi.fn(async () => true);
    installMockClipboard(writeText);

    const harness = await renderHook(() => useCopyFeedback());
    expect(harness.result.current.copied).toBe(false);
    expect(harness.result.current.copiedKey).toBeNull();
    expect(harness.result.current.isCopied()).toBe(false);

    let ok = false;
    await act(async () => {
      ok = await harness.result.current.copy('POSCAR content');
    });

    expect(ok).toBe(true);
    expect(writeText).toHaveBeenCalledWith('POSCAR content');
    expect(harness.result.current.copied).toBe(true);
    expect(harness.result.current.copiedKey).toBe('default');
    expect(harness.result.current.isCopied()).toBe(true);

    await act(async () => {
      vi.advanceTimersByTime(DEFAULT_COPY_FEEDBACK_RESET_MS - 1);
    });
    expect(harness.result.current.copied).toBe(true);

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(harness.result.current.copied).toBe(false);
    expect(harness.result.current.copiedKey).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    await harness.unmount();
  });

  it('does not activate copied state or schedule timers when clipboard write fails', async () => {
    const writeText = vi.fn(async () => false);
    installMockClipboard(writeText);

    const harness = await renderHook(() => useCopyFeedback());
    let ok = true;
    await act(async () => {
      ok = await harness.result.current.copy('fail-payload');
    });

    expect(ok).toBe(false);
    expect(harness.result.current.copied).toBe(false);
    expect(harness.result.current.copiedKey).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    await harness.unmount();
  });

  it('resets the 1800ms timer on consecutive copy calls and supports multi-key tracking', async () => {
    const writeText = vi.fn(async () => true);
    installMockClipboard(writeText);

    const harness = await renderHook(() => useCopyFeedback());

    await act(async () => {
      await harness.result.current.copy('first', 'markdown');
    });
    expect(harness.result.current.copied).toBe(true);
    expect(harness.result.current.copiedKey).toBe('markdown');
    expect(harness.result.current.isCopied('markdown')).toBe(true);
    expect(harness.result.current.isCopied('csv')).toBe(false);

    // Advance 1200ms then trigger a second copy with a different key
    await act(async () => {
      vi.advanceTimersByTime(1200);
    });
    expect(harness.result.current.isCopied('markdown')).toBe(true);

    await act(async () => {
      await harness.result.current.copy('second', 'csv');
    });
    expect(harness.result.current.copiedKey).toBe('csv');
    expect(harness.result.current.isCopied('markdown')).toBe(false);
    expect(harness.result.current.isCopied('csv')).toBe(true);
    expect(vi.getTimerCount()).toBe(1);

    // 1000ms later (2200ms since first copy), second timer must still be active
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(harness.result.current.copied).toBe(true);
    expect(harness.result.current.copiedKey).toBe('csv');

    // Remaining 800ms completes the 1800ms window for the second copy
    await act(async () => {
      vi.advanceTimersByTime(800);
    });
    expect(harness.result.current.copied).toBe(false);
    expect(harness.result.current.copiedKey).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    await harness.unmount();
  });

  it('prevents stale out-of-order async resolutions from overwriting newer copy state via seqRef', async () => {
    const first = createDeferred<boolean>();
    const second = createDeferred<boolean>();
    let callCount = 0;
    installMockClipboard(() => {
      callCount += 1;
      return callCount === 1 ? first.promise : second.promise;
    });

    const harness = await renderHook(() => useCopyFeedback());

    let p1!: Promise<boolean>;
    let p2!: Promise<boolean>;
    await act(async () => {
      p1 = harness.result.current.copy('older', 'key-a');
      p2 = harness.result.current.copy('newer', 'key-b');
    });

    // Newer copy resolves first
    await act(async () => {
      second.resolve(true);
      await p2;
    });
    expect(harness.result.current.copiedKey).toBe('key-b');
    expect(harness.result.current.isCopied('key-b')).toBe(true);

    // Advance 900ms, then stale first copy resolves late
    await act(async () => {
      vi.advanceTimersByTime(900);
      first.resolve(true);
      await p1;
    });

    // Latest key and its remaining 900ms timer must remain intact
    expect(harness.result.current.copiedKey).toBe('key-b');
    expect(harness.result.current.isCopied('key-a')).toBe(false);
    expect(vi.getTimerCount()).toBe(1);

    await act(async () => {
      vi.advanceTimersByTime(900);
    });
    expect(harness.result.current.copied).toBe(false);
    expect(harness.result.current.copiedKey).toBeNull();

    await harness.unmount();
  });

  it('leaks zero timers and skips stale state updates when unmounted during pending copy or active timer', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const pending = createDeferred<boolean>();
    installMockClipboard(() => pending.promise);

    const harness = await renderHook(() => useCopyFeedback());
    const renderCountBeforeCopy = harness.getRenderCount();

    let copyPromise!: Promise<boolean>;
    await act(async () => {
      copyPromise = harness.result.current.copy('unmount-during-await', 'doc');
    });

    // Unmount BEFORE clipboard promise resolves
    await harness.unmount();

    await act(async () => {
      pending.resolve(true);
      await copyPromise;
    });

    expect(vi.getTimerCount()).toBe(0);
    expect(harness.getRenderCount()).toBe(renderCountBeforeCopy);
    expect(consoleErrorSpy).not.toHaveBeenCalled();

    // Also verify unmount clears an already-scheduled 1800ms timer
    installMockClipboard(async () => true);
    const secondHarness = await renderHook(() => useCopyFeedback());
    await act(async () => {
      await secondHarness.result.current.copy('active-timer');
    });
    expect(vi.getTimerCount()).toBe(1);

    await secondHarness.unmount();
    expect(vi.getTimerCount()).toBe(0);

    await act(async () => {
      vi.advanceTimersByTime(DEFAULT_COPY_FEEDBACK_RESET_MS);
    });
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });
});
