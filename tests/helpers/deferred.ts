/**
 * Deterministic async concurrency test utilities (zero timers, zero external deps).
 */

export interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T | PromiseLike<T>) => void;
  readonly reject: (reason?: unknown) => void;
  readonly isSettled: () => boolean;
}

export function createDeferred<T = void>(): Deferred<T> {
  let settled = false;
  let resolveFn!: (value: T | PromiseLike<T>) => void;
  let rejectFn!: (reason?: unknown) => void;

  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    rejectFn = (reason) => {
      if (settled) return;
      settled = true;
      reject(reason);
    };
  });

  return {
    promise,
    resolve: resolveFn,
    reject: rejectFn,
    isSettled: () => settled,
  };
}

/**
 * Flush pending Promise microtasks deterministically without timers.
 */
export async function flushMicrotasks(turns: number = 6): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

export interface ControlledByteStream {
  readonly iterable: AsyncIterable<Uint8Array>;
  readonly push: (chunk: Uint8Array | string) => void;
  readonly close: () => void;
  readonly fail: (error: unknown) => void;
  readonly waitForPull: (pullIndex?: number) => Promise<void>;
  readonly getPullCount: () => number;
  readonly isClosed: () => boolean;
  readonly isReturned: () => boolean;
}

type StreamEvent =
  | { readonly kind: 'chunk'; readonly value: Uint8Array }
  | { readonly kind: 'close' }
  | { readonly kind: 'error'; readonly error: unknown };

/**
 * Controlled AsyncIterable<Uint8Array> that pauses deterministically between chunks
 * so tests can interleave abort/cancel/mutation events mid-stream without timers.
 */
export function createControlledByteStream(): ControlledByteStream {
  const encoder = new TextEncoder();
  const buffered: StreamEvent[] = [];
  const waitingReaders: Array<Deferred<IteratorResult<Uint8Array>>> = [];
  const pullWaiters: Array<{ readonly target: number; readonly deferred: Deferred<void> }> = [];
  let closed = false;
  let returned = false;
  let pullCount = 0;

  const notifyPullWaiters = (): void => {
    for (let i = pullWaiters.length - 1; i >= 0; i -= 1) {
      const waiter = pullWaiters[i]!;
      if (pullCount >= waiter.target) {
        pullWaiters.splice(i, 1);
        waiter.deferred.resolve();
      }
    }
  };

  const deliver = (event: StreamEvent): void => {
    const reader = waitingReaders.shift();
    if (reader) {
      if (event.kind === 'chunk') {
        reader.resolve({ value: event.value, done: false });
      } else if (event.kind === 'close') {
        reader.resolve({ value: undefined, done: true });
      } else {
        reader.reject(event.error);
      }
      return;
    }
    buffered.push(event);
  };

  const push = (chunk: Uint8Array | string): void => {
    if (closed) return;
    const bytes = typeof chunk === 'string' ? encoder.encode(chunk) : chunk;
    deliver({ kind: 'chunk', value: bytes });
  };

  const close = (): void => {
    if (closed) return;
    closed = true;
    deliver({ kind: 'close' });
  };

  const fail = (error: unknown): void => {
    if (closed) return;
    closed = true;
    deliver({ kind: 'error', error });
  };

  const iterable: AsyncIterable<Uint8Array> = {
    [Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
      return {
        next(): Promise<IteratorResult<Uint8Array>> {
          pullCount += 1;
          notifyPullWaiters();
          const queued = buffered.shift();
          if (queued) {
            if (queued.kind === 'chunk') {
              return Promise.resolve({ value: queued.value, done: false });
            }
            if (queued.kind === 'close') {
              return Promise.resolve({ value: undefined, done: true });
            }
            return Promise.reject(queued.error);
          }
          if (closed) {
            return Promise.resolve({ value: undefined, done: true });
          }
          const waiter = createDeferred<IteratorResult<Uint8Array>>();
          waitingReaders.push(waiter);
          return waiter.promise;
        },
        return(): Promise<IteratorResult<Uint8Array>> {
          returned = true;
          closed = true;
          while (waitingReaders.length > 0) {
            waitingReaders.shift()?.resolve({ value: undefined, done: true });
          }
          return Promise.resolve({ value: undefined, done: true });
        },
      };
    },
  };

  const waitForPull = (pullIndex: number = 1): Promise<void> => {
    if (pullCount >= pullIndex) {
      return Promise.resolve();
    }
    const deferred = createDeferred<void>();
    pullWaiters.push({ target: pullIndex, deferred });
    return deferred.promise;
  };

  return {
    iterable,
    push,
    close,
    fail,
    waitForPull,
    getPullCount: () => pullCount,
    isClosed: () => closed,
    isReturned: () => returned,
  };
}
