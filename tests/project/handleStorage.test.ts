import { describe, expect, it, vi } from 'vitest';
import {
  HandleStorageError,
  createHandleConcurrencyLimiter,
  isHandlePermissionError,
  isZipSignature,
  openHandleFile,
  openHandleFileStreamWithMeta,
  pickProjectZipFileWithHandle,
  queryHandlePermission,
  readHandleFileText,
  readZipIndex,
  requestHandlePermission,
  resolveHandleZipEntry,
  scanProjectFiles,
  type FileSystemDirectoryHandleLike,
  type FileSystemFileHandleLike,
  type FileSystemFileLike,
  type FileSystemPermissionState,
  type FileSystemPickerHost,
  type HandleFileSource,
} from '../../src/project';
import { createProjectFileAccessController } from '../../src/hooks/project/projectFileAccess';
import type {
  ProjectLiveSyncController,
  ProjectWorkspaceRefs,
  ProjectWorkspaceRuntimeContext,
  ProjectWorkspaceSetters,
} from '../../src/hooks/project/projectWorkspaceTypes';
import { createDeferred, flushMicrotasks } from '../helpers/deferred';

// Standard IEEE 802.3 CRC-32 table for constructing valid stored ZIP archives in tests
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildStoredZipBytes(entries: ReadonlyArray<{ readonly name: string; readonly content: string }>): Uint8Array {
  const encoder = new TextEncoder();
  const localChunks: Uint8Array[] = [];
  const cdChunks: Uint8Array[] = [];
  let offset = 0;

  for (const spec of entries) {
    const nameBytes = encoder.encode(spec.name);
    const dataBytes = encoder.encode(spec.content);
    const checksum = crc32(dataBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true); // stored
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    localHeader.set(nameBytes, 30);

    localChunks.push(localHeader, dataBytes);

    const cdHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cdHeader.set(nameBytes, 46);
    cdChunks.push(cdHeader);

    offset += localHeader.length + dataBytes.length;
  }

  const cdOffset = offset;
  let cdSize = 0;
  for (const chunk of cdChunks) cdSize += chunk.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdOffset, true);

  const totalSize = offset + cdSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let cursor = 0;
  for (const chunk of [...localChunks, ...cdChunks, eocd]) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  return out;
}

function makeFakeFile(
  name: string,
  payload: string | Uint8Array,
  lastModified: number = 1_710_000_000_000,
): FileSystemFileLike {
  const bytes = typeof payload === 'string' ? new TextEncoder().encode(payload) : payload;
  return {
    name,
    size: bytes.byteLength,
    lastModified,
    async text(): Promise<string> {
      return new TextDecoder('utf-8').decode(bytes);
    },
    async arrayBuffer(): Promise<ArrayBuffer> {
      return bytes.slice().buffer;
    },
    slice(start = 0, end = bytes.byteLength) {
      const s = Math.max(0, Math.min(bytes.byteLength, start));
      const e = Math.max(s, Math.min(bytes.byteLength, end));
      const sub = bytes.slice(s, e);
      return {
        async arrayBuffer(): Promise<ArrayBuffer> {
          return sub.buffer;
        },
        async text(): Promise<string> {
          return new TextDecoder('utf-8').decode(sub);
        },
        stream(): ReadableStream<Uint8Array> {
          return new ReadableStream<Uint8Array>({
            start(controller) {
              if (sub.byteLength > 0) controller.enqueue(sub);
              controller.close();
            },
          });
        },
      };
    },
    stream(): ReadableStream<Uint8Array> {
      const chunkSize = 16;
      let cursor = 0;
      return new ReadableStream<Uint8Array>({
        pull(controller) {
          if (cursor >= bytes.byteLength) {
            controller.close();
            return;
          }
          const end = Math.min(bytes.byteLength, cursor + chunkSize);
          controller.enqueue(bytes.slice(cursor, end));
          cursor = end;
        },
      });
    },
  };
}

async function collectUtf8Stream(stream: AsyncIterable<Uint8Array>): Promise<string> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of stream) {
    chunks.push(chunk);
    total += chunk.byteLength;
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(merged);
}

describe('project/handleStorage concurrency, stream metadata, ZIP magic, and permissions', () => {
  it('enforces FIFO max concurrency of 4 where task #5 waits for one of the first 4 to release', async () => {
    const limiter = createHandleConcurrencyLimiter(4);
    expect(limiter.maxConcurrency).toBe(4);

    const gates = Array.from({ length: 6 }, () => createDeferred<number>());
    const startedOrder: number[] = [];
    let activeCount = 0;
    let peakActive = 0;

    const runs = gates.map((gate, idx) =>
      limiter.run(async () => {
        const taskId = idx + 1;
        startedOrder.push(taskId);
        activeCount += 1;
        peakActive = Math.max(peakActive, activeCount);
        try {
          return await gate.promise;
        } finally {
          activeCount -= 1;
        }
      }),
    );

    await flushMicrotasks();

    // First 4 start immediately; #5 and #6 must wait in FIFO queue
    expect(startedOrder).toEqual([1, 2, 3, 4]);
    expect(activeCount).toBe(4);
    expect(peakActive).toBe(4);

    // Release task #2 -> task #5 must start before task #6
    gates[1]!.resolve(20);
    await flushMicrotasks();
    expect(startedOrder).toEqual([1, 2, 3, 4, 5]);
    expect(activeCount).toBe(4);
    expect(peakActive).toBe(4);

    // Release task #1 -> task #6 now starts
    gates[0]!.resolve(10);
    await flushMicrotasks();
    expect(startedOrder).toEqual([1, 2, 3, 4, 5, 6]);
    expect(activeCount).toBe(4);
    expect(peakActive).toBe(4);

    gates[2]!.resolve(30);
    gates[3]!.resolve(40);
    gates[4]!.resolve(50);
    gates[5]!.resolve(60);

    const results = await Promise.all(runs);
    expect(results).toEqual([10, 20, 30, 40, 50, 60]);
    expect(activeCount).toBe(0);
    expect(peakActive).toBe(4);
  });

  it('releases the concurrency lock when a task throws so queued tasks never deadlock', async () => {
    const limiter = createHandleConcurrencyLimiter(4);
    const gates = Array.from({ length: 5 }, () => createDeferred<string>());
    const startedOrder: number[] = [];
    let activeCount = 0;

    const runs = gates.map((gate, idx) =>
      limiter.run(async () => {
        startedOrder.push(idx + 1);
        activeCount += 1;
        try {
          return await gate.promise;
        } finally {
          activeCount -= 1;
        }
      }),
    );

    await flushMicrotasks();
    expect(startedOrder).toEqual([1, 2, 3, 4]);
    expect(activeCount).toBe(4);

    // Reject task #3 while queue has waiter #5
    gates[2]!.reject(new Error('SAF read failure'));
    await expect(runs[2]).rejects.toThrow('SAF read failure');
    await flushMicrotasks();

    // Waiter #5 must immediately acquire the released slot
    expect(startedOrder).toEqual([1, 2, 3, 4, 5]);
    expect(activeCount).toBe(4);

    gates[0]!.resolve('ok-1');
    gates[1]!.resolve('ok-2');
    gates[3]!.resolve('ok-4');
    gates[4]!.resolve('ok-5');

    expect(await Promise.all([runs[0], runs[1], runs[3], runs[4]])).toEqual([
      'ok-1',
      'ok-2',
      'ok-4',
      'ok-5',
    ]);
    expect(activeCount).toBe(0);

    // Confirm all 4 slots remain usable after the error
    const followUp = await Promise.all(
      [1, 2, 3, 4].map((n) => limiter.run(async () => n * 2)),
    );
    expect(followUp).toEqual([2, 4, 6, 8]);
  });

  it('resolves true totalBytes in a single getFile() pass for directory handles via openHandleFileStreamWithMeta', async () => {
    const procarText = 'PROCAR lm decomposed\n# of k-points: 1 # of bands: 1 # of ions: 1\n';
    const expectedBytes = new TextEncoder().encode(procarText).byteLength;
    let getFileCalls = 0;
    let getDirCalls = 0;

    const procarHandle: FileSystemFileHandleLike = {
      kind: 'file',
      name: 'PROCAR',
      async getFile(): Promise<FileSystemFileLike> {
        getFileCalls += 1;
        return makeFakeFile('PROCAR', procarText, 1_720_000_000_123);
      },
    };

    const bandDirHandle: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'band',
      async getFileHandle(name: string): Promise<FileSystemFileHandleLike> {
        if (name === 'PROCAR') return procarHandle;
        throw new DOMException(`Missing file ${name}`, 'NotFoundError');
      },
      async getDirectoryHandle(name: string): Promise<FileSystemDirectoryHandleLike> {
        throw new DOMException(`Missing dir ${name}`, 'NotFoundError');
      },
      async *entries() {
        yield ['PROCAR', procarHandle] as [string, FileSystemFileHandleLike];
      },
    };

    const rootDirHandle: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'CsPbBr3',
      async getDirectoryHandle(name: string): Promise<FileSystemDirectoryHandleLike> {
        getDirCalls += 1;
        if (name === 'band') return bandDirHandle;
        throw new DOMException(`Missing dir ${name}`, 'NotFoundError');
      },
      async getFileHandle(name: string): Promise<FileSystemFileHandleLike> {
        throw new DOMException(`Missing file ${name}`, 'NotFoundError');
      },
      async *entries() {
        yield ['band', bandDirHandle] as [string, FileSystemDirectoryHandleLike];
      },
    };

    const source: HandleFileSource = { kind: 'directory', handle: rootDirHandle };
    const opened = await openHandleFileStreamWithMeta(source, 'band/PROCAR');

    expect(getDirCalls).toBe(1);
    expect(getFileCalls).toBe(1);
    expect(opened.totalBytes).toBe(expectedBytes);
    expect(opened.lastModified).toBe(1_720_000_000_123);
    expect(await collectUtf8Stream(opened.stream)).toBe(procarText);
    expect(getFileCalls).toBe(1);
  });

  it('resolves uncompressedSize as totalBytes for zip-file handles and retries once on non-permission stale snapshot', async () => {
    const content = 'EIGENVAL test payload\nline 2\nline 3\n';
    const expectedBytes = new TextEncoder().encode(content).byteLength;
    const zipBytes = buildStoredZipBytes([{ name: 'calc/band/EIGENVAL', content }]);
    const freshZipFile = makeFakeFile('project.zip', zipBytes, 1_730_000_000_000);
    const zipIndex = await readZipIndex(freshZipFile);

    let getFileCalls = 0;
    const zipHandle: FileSystemFileHandleLike = {
      kind: 'file',
      name: 'project.zip',
      async getFile(): Promise<FileSystemFileLike> {
        getFileCalls += 1;
        return freshZipFile;
      },
    };

    // Case 1: cachedFile + pre-built zipEntriesByPath -> zero handle.getFile() IPC calls
    const entriesByPath = new Map(zipIndex.entries.map((entry) => [entry.path, entry]));
    const openedCached = await openHandleFileStreamWithMeta(
      {
        kind: 'zip-file',
        handle: zipHandle,
        cachedFile: freshZipFile,
        zipEntriesByPath: entriesByPath,
      },
      'calc/band/EIGENVAL',
    );
    expect(getFileCalls).toBe(0);
    expect(openedCached.totalBytes).toBe(expectedBytes);
    expect(openedCached.lastModified).toBe(1_730_000_000_000);
    expect(await collectUtf8Stream(openedCached.stream)).toBe(content);

    // Case 2: stale cachedFile fails with non-permission error -> retries handle.getFile() once
    const staleCachedFile: FileSystemFileLike = {
      ...makeFakeFile('project.zip', new Uint8Array(4), 1),
      slice() {
        throw new Error('Stale File snapshot invalidated');
      },
    };
    const openedRetried = await openHandleFileStreamWithMeta(
      {
        kind: 'zip-file',
        handle: zipHandle,
        cachedFile: staleCachedFile,
      },
      'calc/band/EIGENVAL',
    );
    expect(getFileCalls).toBe(1);
    expect(openedRetried.totalBytes).toBe(expectedBytes);
    expect(await collectUtf8Stream(openedRetried.stream)).toBe(content);

    // Case 3: permission error on cachedFile must NOT silently retry handle.getFile()
    // Buffer size >= 22 bytes so readZipIndex proceeds to slice() instead of failing header-length check first
    const permissionFailingCachedFile: FileSystemFileLike = {
      ...makeFakeFile('project.zip', new Uint8Array(1024), 1),
      slice() {
        throw new DOMException('Permission revoked', 'NotAllowedError');
      },
    };
    await expect(
      openHandleFileStreamWithMeta(
        {
          kind: 'zip-file',
          handle: zipHandle,
          cachedFile: permissionFailingCachedFile,
        },
        'calc/band/EIGENVAL',
      ),
    ).rejects.toMatchObject({ name: 'NotAllowedError' });
    expect(getFileCalls).toBe(1);
  });

  it('validates ZIP magic bytes in pickProjectZipFileWithHandle with zero extension filter', async () => {
    const zipBytes = buildStoredZipBytes([{ name: 'POSCAR', content: 'CsPbBr3\n1.0\n' }]);
    const validZipFile = makeFakeFile('vasp_project_archive', zipBytes);
    const invalidPlainFile = makeFakeFile('POSCAR', 'CsPbBr3\n1.0\n5 0 0\n');

    expect(await isZipSignature(validZipFile)).toBe(true);
    expect(await isZipSignature(invalidPlainFile)).toBe(false);

    let capturedPickerOptions: Record<string, unknown> | undefined;
    const validHost: FileSystemPickerHost = {
      async showOpenFilePicker(options) {
        capturedPickerOptions = options as Record<string, unknown>;
        return [
          {
            kind: 'file',
            name: validZipFile.name,
            async getFile() {
              return validZipFile;
            },
          },
        ];
      },
    };

    const picked = await pickProjectZipFileWithHandle(validHost);
    expect(picked).not.toBeNull();
    expect(picked?.file).toBe(validZipFile);
    expect(picked?.handle.name).toBe('vasp_project_archive');
    // Strict ADR-002 / Redline 6: picker must NOT pass extension whitelists
    expect(capturedPickerOptions).toBeDefined();
    expect('types' in (capturedPickerOptions ?? {})).toBe(false);
    expect('excludeAcceptAllOption' in (capturedPickerOptions ?? {})).toBe(false);

    // Non-ZIP file throws HandleStorageError('INVALID_ZIP')
    const invalidHost: FileSystemPickerHost = {
      async showOpenFilePicker() {
        return [
          {
            kind: 'file',
            name: 'POSCAR',
            async getFile() {
              return invalidPlainFile;
            },
          },
        ];
      },
    };
    await expect(pickProjectZipFileWithHandle(invalidHost)).rejects.toSatisfy((err: unknown) => {
      return err instanceof HandleStorageError && err.code === 'INVALID_ZIP';
    });

    // User cancellation (AbortError) returns null
    const abortHost: FileSystemPickerHost = {
      async showOpenFilePicker() {
        throw new DOMException('User cancelled', 'AbortError');
      },
    };
    expect(await pickProjectZipFileWithHandle(abortHost)).toBeNull();

    // Unsupported host throws HandleStorageError('UNSUPPORTED')
    await expect(pickProjectZipFileWithHandle({})).rejects.toSatisfy((err: unknown) => {
      return err instanceof HandleStorageError && err.code === 'UNSUPPORTED';
    });
  });

  it('classifies permission states and permission-denied errors accurately', async () => {
    const makeHandleWithPerm = (
      queryResult: FileSystemPermissionState | 'throw',
      requestResult: FileSystemPermissionState | 'throw',
    ): FileSystemFileHandleLike => ({
      kind: 'file',
      name: 'POSCAR',
      async getFile() {
        throw new DOMException('Denied', 'NotAllowedError');
      },
      async queryPermission() {
        if (queryResult === 'throw') throw new DOMException('Blocked', 'SecurityError');
        return queryResult;
      },
      async requestPermission() {
        if (requestResult === 'throw') throw new DOMException('Denied', 'NotAllowedError');
        return requestResult;
      },
    });

    expect(await queryHandlePermission(makeHandleWithPerm('granted', 'granted'))).toBe('granted');
    expect(await queryHandlePermission(makeHandleWithPerm('prompt', 'granted'))).toBe('prompt');
    expect(await queryHandlePermission(makeHandleWithPerm('denied', 'denied'))).toBe('denied');
    expect(await queryHandlePermission(makeHandleWithPerm('throw', 'denied'))).toBe('denied');

    expect(await requestHandlePermission(makeHandleWithPerm('prompt', 'granted'))).toBe('granted');
    expect(await requestHandlePermission(makeHandleWithPerm('prompt', 'throw'))).toBe('denied');

    // Permission error classification via isHandlePermissionError
    const permErr = new HandleStorageError('PERMISSION_DENIED', 'Permission denied');
    const notFoundErr = new HandleStorageError('ENTRY_NOT_FOUND', 'Missing entry');
    const invalidZipErr = new HandleStorageError('INVALID_ZIP', 'Bad magic');

    expect(isHandlePermissionError(permErr)).toBe(true);
    expect(isHandlePermissionError(new DOMException('Not allowed', 'NotAllowedError'))).toBe(true);
    expect(isHandlePermissionError(new DOMException('Security error', 'SecurityError'))).toBe(true);
    expect(isHandlePermissionError(notFoundErr)).toBe(false);
    expect(isHandlePermissionError(invalidZipErr)).toBe(false);
    expect(isHandlePermissionError(new Error('Transient IO error'))).toBe(false);

    // Propagated NotAllowedError from directory fileHandle.getFile() is recognized as permission error
    const deniedDir: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'locked',
      async getDirectoryHandle() {
        throw new DOMException('Access denied', 'NotAllowedError');
      },
      async getFileHandle(name) {
        return {
          kind: 'file',
          name,
          async getFile() {
            throw new DOMException('Access denied', 'NotAllowedError');
          },
        };
      },
      async *entries() {
        // empty
      },
    };
    let caughtError: unknown = null;
    try {
      await readHandleFileText({ kind: 'directory', handle: deniedDir }, 'POSCAR');
    } catch (err) {
      caughtError = err;
    }
    expect(caughtError).not.toBeNull();
    expect(isHandlePermissionError(caughtError)).toBe(true);
  });

  it('classifies NotAllowedError and SecurityError during directory path resolution as PERMISSION_DENIED instead of ENTRY_NOT_FOUND', async () => {
    const dirWithDeniedSubdir: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'root',
      async getDirectoryHandle() {
        throw new DOMException('Directory access denied', 'NotAllowedError');
      },
      async getFileHandle() {
        throw new DOMException('Not found', 'NotFoundError');
      },
      async *entries() {
        // empty
      },
    };

    const dirWithSecurityFileErr: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'root',
      async getDirectoryHandle(name) {
        return {
          kind: 'directory',
          name,
          async getDirectoryHandle() {
            throw new DOMException('Not found', 'NotFoundError');
          },
          async getFileHandle() {
            throw new DOMException('Blocked by browser security policy', 'SecurityError');
          },
          async *entries() {
            // empty
          },
        };
      },
      async getFileHandle() {
        throw new DOMException('Not found', 'NotFoundError');
      },
      async *entries() {
        // empty
      },
    };

    const dirWithMissingFile: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'root',
      async getDirectoryHandle() {
        throw new DOMException('Missing directory', 'NotFoundError');
      },
      async getFileHandle() {
        throw new DOMException('Missing file', 'NotFoundError');
      },
      async *entries() {
        // empty
      },
    };

    await expect(
      readHandleFileText({ kind: 'directory', handle: dirWithDeniedSubdir }, 'band/POSCAR'),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof HandleStorageError &&
        err.code === 'PERMISSION_DENIED' &&
        isHandlePermissionError(err)
      );
    });

    await expect(
      openHandleFileStreamWithMeta(
        { kind: 'directory', handle: dirWithSecurityFileErr },
        'band/PROCAR',
      ),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof HandleStorageError &&
        err.code === 'PERMISSION_DENIED' &&
        isHandlePermissionError(err)
      );
    });

    await expect(
      readHandleFileText({ kind: 'directory', handle: dirWithMissingFile }, 'band/POSCAR'),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof HandleStorageError &&
        err.code === 'ENTRY_NOT_FOUND' &&
        !isHandlePermissionError(err)
      );
    });
  });

  it('opens a single File via openHandleFile with strict PERMISSION_DENIED vs ENTRY_NOT_FOUND classification', async () => {
    const wavecarBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    let getFileCalls = 0;

    const wavecarHandle: FileSystemFileHandleLike = {
      kind: 'file',
      name: 'WAVECAR',
      async getFile(): Promise<FileSystemFileLike> {
        getFileCalls += 1;
        return makeFakeFile('WAVECAR', wavecarBytes, 1_740_000_000_000);
      },
    };
    const bandDir: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'band',
      async getDirectoryHandle() {
        throw new DOMException('Missing', 'NotFoundError');
      },
      async getFileHandle(name) {
        if (name === 'WAVECAR') return wavecarHandle;
        if (name === 'LOCKED') throw new DOMException('Denied', 'NotAllowedError');
        throw new DOMException('Missing', 'NotFoundError');
      },
      async *entries() {
        yield ['WAVECAR', wavecarHandle] as [string, FileSystemFileHandleLike];
      },
    };
    const rootDir: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'Study',
      async getDirectoryHandle(name) {
        if (name === 'band') return bandDir;
        throw new DOMException('Missing', 'NotFoundError');
      },
      async getFileHandle() {
        throw new DOMException('Missing', 'NotFoundError');
      },
      async *entries() {
        yield ['band', bandDir] as [string, FileSystemDirectoryHandleLike];
      },
    };

    const opened = await openHandleFile(rootDir, 'band/WAVECAR');
    expect(getFileCalls).toBe(1);
    expect(opened.size).toBe(8);
    expect(new Uint8Array(await opened.arrayBuffer())).toEqual(wavecarBytes);

    await expect(openHandleFile(rootDir, 'band/LOCKED')).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof HandleStorageError &&
        err.code === 'PERMISSION_DENIED' &&
        isHandlePermissionError(err),
    );

    await expect(openHandleFile(rootDir, 'band/MISSING')).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof HandleStorageError &&
        err.code === 'ENTRY_NOT_FOUND' &&
        !isHandlePermissionError(err),
    );
  });

  it('resolves WAVECAR via openProjectBinarySource across directory handle, session folder, and STORE/DEFLATE ZIP sources', async () => {
    const wavecarPayload = new Uint8Array(256);
    for (let i = 0; i < wavecarPayload.length; i++) {
      wavecarPayload[i] = (i * 13 + 5) & 0xff;
    }

    const index = scanProjectFiles(
      [
        { path: 'Study/band/POSCAR', size: 1200 },
        { path: 'Study/band/EIGENVAL', size: 42_000 },
        { path: 'Study/band/WAVECAR', size: 0, sizeKnown: false },
      ],
      { projectName: 'Study', sourceType: 'folder' },
    );

    const makeAccessHarness = () => {
      const downgradeSpy = vi.fn();
      const refs: ProjectWorkspaceRefs = {
        tRef: { current: (key: string) => key },
        storageOptionsRef: { current: undefined },
        xyzVacuumPaddingRef: { current: 8 },
        pickerHostRef: { current: undefined },
        watcherOptionsRef: { current: undefined },
        watchContextRef: {
          current: {},
        },
        projectIndexRef: { current: index },
        activeProjectIdRef: { current: index.id },
        registeredProjectsRef: { current: [] },
        groupOverridesRef: { current: {} },
        expandedNodeIdsRef: { current: new Set() },
        overviewExpandedFolderIdsRef: { current: new Set() },
        overviewExpandedByProjectRef: { current: new Map() },
        isMountedRef: { current: true },
        memoryTextCacheRef: { current: new Map() },
        folderFilesBySourcePathRef: { current: new Map() },
        activeZipSessionRef: { current: null },
        persistedHandleRecordRef: { current: null },
        activeHandleSourceRef: { current: null },
        handlePermissionRef: { current: 'granted' },
        handleReadLimiterRef: { current: createHandleConcurrencyLimiter(4) },
        watcherRef: { current: null },
        importSeqRef: { current: 1 },
        cacheMutationEpochRef: { current: 0 },
        pathMutationEpochMapRef: { current: new Map() },
        dirtyInvalidatedPathsRef: { current: new Set() },
        onProjectPathsInvalidatedRef: { current: undefined },
        onProjectCacheClearedRef: { current: undefined },
      };

      const noop = () => {};
      const setters = new Proxy({} as ProjectWorkspaceSetters, {
        get: () => noop,
      });

      const ctx: ProjectWorkspaceRuntimeContext = {
        refs,
        setters,
        resetElectronicCacheGuard: noop,
        persistUiPatch: noop,
        refreshRegistryAndQuota: async () => [],
      };
      const liveSync: ProjectLiveSyncController = {
        stopActiveWatcher: noop,
        stopStaleWatcher: noop,
        handlePermissionDowngradeToPrompt: downgradeSpy,
        handleZipRestoreFailure: noop,
        startLiveWatcher: async () => {
          throw new Error('unused');
        },
        syncNow: async () => null,
      };
      const accessors = createProjectFileAccessController(ctx, liveSync);
      return { refs, accessors, downgradeSpy };
    };

    // 1. Native directory handle source -> kind: 'file'
    const dirHarness = makeAccessHarness();
    const realWavecarFile = new File([wavecarPayload], 'WAVECAR');
    const bandDir: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'band',
      async getDirectoryHandle() {
        throw new DOMException('Missing', 'NotFoundError');
      },
      async getFileHandle(name) {
        if (name === 'WAVECAR') {
          return {
            kind: 'file',
            name: 'WAVECAR',
            async getFile() {
              return realWavecarFile as unknown as FileSystemFileLike;
            },
          };
        }
        throw new DOMException('Missing', 'NotFoundError');
      },
      async *entries() {
        // empty
      },
    };
    const rootDir: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'Study',
      async getDirectoryHandle(name) {
        if (name === 'Study') return rootDir;
        if (name === 'band') return bandDir;
        throw new DOMException('Missing', 'NotFoundError');
      },
      async getFileHandle() {
        throw new DOMException('Missing', 'NotFoundError');
      },
      async *entries() {
        // empty
      },
    };
    dirHarness.refs.activeHandleSourceRef.current = { kind: 'directory', handle: rootDir };

    const dirResult = await dirHarness.accessors.openProjectBinarySource('band', 'band/WAVECAR');
    expect(dirResult.ok).toBe(true);
    if (dirResult.ok) {
      expect(dirResult.kind).toBe('file');
      expect(dirResult.size).toBe(wavecarPayload.byteLength);
      if (dirResult.kind === 'file') {
        expect(new Uint8Array(await dirResult.file.arrayBuffer())).toEqual(wavecarPayload);
      }
    }

    // 2. Session folder source -> kind: 'file'
    const folderHarness = makeAccessHarness();
    folderHarness.refs.folderFilesBySourcePathRef.current.set('Study/band/WAVECAR', realWavecarFile);
    const folderResult = await folderHarness.accessors.openProjectBinarySource(
      'band',
      'band/WAVECAR',
    );
    expect(folderResult.ok).toBe(true);
    if (folderResult.ok) {
      expect(folderResult.kind).toBe('file');
      expect(folderResult.size).toBe(wavecarPayload.byteLength);
    }

    // 3A. Session ZIP METHOD_STORE (0) -> kind: 'zip-store-slice' with O(1) bit-exact Blob slice
    const storeZipBytes = buildStoredZipBytes([
      { name: 'Study/band/WAVECAR', content: new TextDecoder('latin1').decode(wavecarPayload) },
    ]);
    // Build raw binary STORE ZIP directly so bytes >= 128 stay exact
    const encoder = new TextEncoder();
    const nameBytes = encoder.encode('Study/band/WAVECAR');
    const checksum = crc32(wavecarPayload);
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, wavecarPayload.byteLength, true);
    lv.setUint32(22, wavecarPayload.byteLength, true);
    lv.setUint16(26, nameBytes.length, true);
    localHeader.set(nameBytes, 30);
    const cdHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, wavecarPayload.byteLength, true);
    cv.setUint32(24, wavecarPayload.byteLength, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, 0, true);
    cdHeader.set(nameBytes, 46);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, 1, true);
    ev.setUint16(10, 1, true);
    ev.setUint32(12, cdHeader.byteLength, true);
    ev.setUint32(16, localHeader.byteLength + wavecarPayload.byteLength, true);
    const rawZipBytes = new Uint8Array(
      localHeader.byteLength + wavecarPayload.byteLength + cdHeader.byteLength + eocd.byteLength,
    );
    let pos = 0;
    for (const part of [localHeader, wavecarPayload, cdHeader, eocd]) {
      rawZipBytes.set(part, pos);
      pos += part.byteLength;
    }
    expect(storeZipBytes.byteLength).toBeGreaterThan(0);

    const zipFile = new File([rawZipBytes.buffer as ArrayBuffer], 'study.zip');
    const zipIndex = await readZipIndex(zipFile);
    const zipEntriesByPath = new Map(zipIndex.entries.map((e) => [e.path, e]));

    const zipHarness = makeAccessHarness();
    zipHarness.refs.activeZipSessionRef.current = {
      file: zipFile,
      entryBySourcePath: zipEntriesByPath,
    };

    const storeResult = await zipHarness.accessors.openProjectBinarySource('band', 'band/WAVECAR');
    expect(storeResult.ok).toBe(true);
    if (storeResult.ok) {
      expect(storeResult.kind).toBe('zip-store-slice');
      expect(storeResult.size).toBe(wavecarPayload.byteLength);
      if (storeResult.kind === 'zip-store-slice') {
        expect(new Uint8Array(await storeResult.blob.arrayBuffer())).toEqual(wavecarPayload);
      }
    }

    // Also verify resolveHandleZipEntry resolves the entry from a zip-file handle source
    const zipFileHandle: FileSystemFileHandleLike = {
      kind: 'file',
      name: 'study.zip',
      async getFile() {
        return makeFakeFile('study.zip', rawZipBytes);
      },
    };
    const resolvedEntry = await resolveHandleZipEntry(
      {
        kind: 'zip-file',
        handle: zipFileHandle,
        cachedFile: zipFile as unknown as FileSystemFileLike,
        zipEntriesByPath,
      },
      'Study/band/WAVECAR',
    );
    expect(resolvedEntry.entry.compressionMethod).toBe(0);
    expect(resolvedEntry.entry.uncompressedSize).toBe(wavecarPayload.byteLength);

    // 3B. Session ZIP DEFLATE (8) entry -> explicit zip-deflate-unsupported rejection
    const deflateEntry = {
      ...zipEntriesByPath.get('Study/band/WAVECAR')!,
      compressionMethod: 8,
    };
    zipHarness.refs.activeZipSessionRef.current = {
      file: zipFile,
      entryBySourcePath: new Map([['Study/band/WAVECAR', deflateEntry]]),
    };
    const deflateResult = await zipHarness.accessors.openProjectBinarySource(
      'band',
      'band/WAVECAR',
    );
    expect(deflateResult.ok).toBe(false);
    if (!deflateResult.ok) {
      expect(deflateResult.reason).toBe('zip-deflate-unsupported');
    }

    // 4. Permission-denied handle triggers permission-required + downgrade callback
    const deniedHarness = makeAccessHarness();
    const deniedRoot: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'Study',
      async getDirectoryHandle() {
        throw new DOMException('Access denied', 'NotAllowedError');
      },
      async getFileHandle() {
        throw new DOMException('Access denied', 'NotAllowedError');
      },
      async *entries() {
        // empty
      },
    };
    deniedHarness.refs.activeHandleSourceRef.current = { kind: 'directory', handle: deniedRoot };
    const deniedResult = await deniedHarness.accessors.openProjectBinarySource(
      'band',
      'band/WAVECAR',
    );
    expect(deniedResult.ok).toBe(false);
    if (!deniedResult.ok) {
      expect(deniedResult.reason).toBe('permission-required');
    }
    expect(deniedHarness.downgradeSpy).toHaveBeenCalledTimes(1);

    // 5. Missing file returns not-found
    const missingResult = await folderHarness.accessors.openProjectBinarySource(
      'band',
      'band/NON_EXISTENT',
    );
    expect(missingResult.ok).toBe(false);
    if (!missingResult.ok) {
      expect(missingResult.reason).toBe('not-found');
    }
  });
});
