import { describe, expect, it, vi } from 'vitest';
import { translate } from '../../src/i18n';
import {
  createHandleConcurrencyLimiter,
  createMemoryProjectStorage,
  extractZipEntryHeadText,
  extractZipEntryTailText,
  readZipIndex,
  savePersistedProject,
  type FileSystemDirectoryHandleLike,
  type FileSystemFileHandleLike,
  type FileSystemFileLike,
  type ProjectFileEntry,
  type ProjectIndex,
  type ProjectStorageBackend,
  type ZipBlobLike,
} from '../../src/project';
import {
  createProjectFileReaderController,
  decodeUtf8HeadBytes,
  decodeUtf8TailBytes,
  resolveDefaultPreviewMode,
  trimPreviewSliceLines,
} from '../../src/hooks/project/projectFileReader';
import type { ProjectWorkspaceRefs } from '../../src/hooks/project/projectWorkspaceTypes';
import { createDeferred } from '../helpers/deferred';

// Standard IEEE 802.3 CRC-32 table for synthetic ZIP test archives
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

async function deflateRaw(input: Uint8Array): Promise<Uint8Array> {
  const stream = new CompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);
  const writePromise = (async () => {
    await writer.write(copy);
    await writer.close();
  })();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  await writePromise;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function buildSyntheticZipBlob(
  entries: readonly { readonly name: string; readonly content: string; readonly method: 0 | 8 }[],
): Promise<ZipBlobLike & { readonly lastModified: number }> {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;

  for (const spec of entries) {
    const raw = encoder.encode(spec.content);
    const compressed = spec.method === 8 ? await deflateRaw(raw) : raw;
    const nameBytes = encoder.encode(spec.name);
    const checksum = crc32(raw);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, spec.method, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, compressed.byteLength, true);
    lv.setUint32(22, raw.byteLength, true);
    lv.setUint16(26, nameBytes.length, true);
    localHeader.set(nameBytes, 30);

    const cdHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, spec.method, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, compressed.byteLength, true);
    cv.setUint32(24, raw.byteLength, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cdHeader.set(nameBytes, 46);

    localParts.push(localHeader, compressed);
    cdParts.push(cdHeader);
    offset += localHeader.byteLength + compressed.byteLength;
  }

  const cdStart = offset;
  let cdSize = 0;
  for (const part of cdParts) cdSize += part.byteLength;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdStart, true);

  const allParts = [...localParts, ...cdParts, eocd];
  const totalBytes = allParts.reduce((sum, p) => sum + p.byteLength, 0);
  const combined = new Uint8Array(totalBytes);
  let cursor = 0;
  for (const p of allParts) {
    combined.set(p, cursor);
    cursor += p.byteLength;
  }

  return {
    size: combined.byteLength,
    lastModified: 1_700_000_000_000,
    slice(start = 0, end = combined.byteLength) {
      const sub = combined.slice(Math.max(0, start), Math.min(combined.byteLength, end));
      return {
        async arrayBuffer() {
          return sub.buffer;
        },
      };
    },
  };
}

function makeFakeFile(
  name: string,
  content: string,
  lastModified = 1_700_000_000_000,
  gate?: Promise<void>,
): FileSystemFileLike {
  const bytes = new TextEncoder().encode(content);
  return {
    name,
    size: bytes.byteLength,
    lastModified,
    async text() {
      if (gate) await gate;
      return content;
    },
    async arrayBuffer() {
      if (gate) await gate;
      return bytes.slice().buffer;
    },
    slice(start = 0, end = bytes.byteLength) {
      const sub = bytes.slice(Math.max(0, start), Math.min(bytes.byteLength, end));
      return {
        async arrayBuffer() {
          if (gate) await gate;
          return sub.buffer;
        },
        async text() {
          if (gate) await gate;
          return new TextDecoder('utf-8').decode(sub);
        },
      };
    },
  };
}

function makeFakeDirHandle(
  filesByRelPath: Record<string, { readonly content: string; readonly gate?: Promise<void> }>,
  options?: { readonly throwNotAllowed?: boolean },
): FileSystemDirectoryHandleLike {
  const buildDir = (prefix: string): FileSystemDirectoryHandleLike => ({
    kind: 'directory',
    name: prefix || 'root',
    async queryPermission() {
      return options?.throwNotAllowed ? 'prompt' : 'granted';
    },
    async requestPermission() {
      return options?.throwNotAllowed ? 'denied' : 'granted';
    },
    async getDirectoryHandle(name: string) {
      const next = prefix ? `${prefix}/${name}` : name;
      return buildDir(next);
    },
    async getFileHandle(name: string): Promise<FileSystemFileHandleLike> {
      if (options?.throwNotAllowed) {
        const err = new Error('Permission denied');
        err.name = 'NotAllowedError';
        throw err;
      }
      const key = prefix ? `${prefix}/${name}` : name;
      const spec = filesByRelPath[key];
      if (!spec) {
        const err = new Error(`Not found: ${key}`);
        err.name = 'NotFoundError';
        throw err;
      }
      return {
        kind: 'file',
        name,
        async getFile() {
          return makeFakeFile(name, spec.content, 1_700_000_123_000, spec.gate);
        },
      };
    },
    async *entries() {
      // Not needed by single-file preview tests
    },
  });
  return buildDir('');
}

function makeMinimalProjectIndex(id = 'proj-1'): ProjectIndex {
  return {
    id,
    name: 'TestProject',
    sourceType: 'folder',
    importedAt: 1_700_000_000_000,
    rootNodes: [],
    rawRootNodes: [],
    calculationCount: 1,
    ignoredLargeFileCount: 0,
    commonSubfolderNames: [],
  };
}

function makeFileEntry(
  overrides: Partial<ProjectFileEntry> & { readonly name: string },
): ProjectFileEntry {
  const relativePath = overrides.relativePath ?? `calc/${overrides.name}`;
  return {
    id: overrides.id ?? relativePath,
    relativePath,
    sourcePath: overrides.sourcePath ?? relativePath,
    name: overrides.name,
    role: overrides.role ?? 'other',
    size: overrides.size ?? 128,
    cached: overrides.cached ?? false,
    isTextViewable: overrides.isTextViewable ?? true,
    preferredPreviewMode: overrides.preferredPreviewMode,
    lastModified: overrides.lastModified,
  };
}

function wrapBackendWithWriteSpies(base: ProjectStorageBackend) {
  const writeSpy = vi.fn();
  const spyBackend: ProjectStorageBackend = {
    ...base,
    async saveProject(state, files) {
      writeSpy('saveProject');
      return base.saveProject(state, files);
    },
    async updateMeta(state, projectId) {
      writeSpy('updateMeta');
      return base.updateMeta(state, projectId);
    },
    async putFileRecord(record, projectId) {
      writeSpy('putFileRecord');
      return base.putFileRecord?.(record, projectId);
    },
    async deleteFileRecord(storageKey) {
      writeSpy('deleteFileRecord');
      return base.deleteFileRecord?.(storageKey);
    },
    async putElectronicCache(record) {
      writeSpy('putElectronicCache');
      return base.putElectronicCache?.(record);
    },
    async putProjectRegistryEntry(entry) {
      writeSpy('putProjectRegistryEntry');
      return base.putProjectRegistryEntry?.(entry);
    },
    async clear() {
      writeSpy('clear');
      return base.clear();
    },
  };
  return { spyBackend, writeSpy };
}

function createTestRefs(options?: {
  readonly backend?: ProjectStorageBackend;
  readonly projectIndex?: ProjectIndex | null;
}): ProjectWorkspaceRefs {
  const projectIndex =
    options?.projectIndex === undefined ? makeMinimalProjectIndex() : options.projectIndex;
  return {
    tRef: { current: (key, params) => translate('en', key, params) },
    storageOptionsRef: {
      current: {
        backend: options?.backend ?? createMemoryProjectStorage(),
        projectId: projectIndex?.id,
      },
    },
    xyzVacuumPaddingRef: { current: 10 },
    pickerHostRef: { current: undefined },
    watcherOptionsRef: { current: undefined },
    watchContextRef: {
      current: {
        activeView: 'structure',
        structureFilePath: null,
        structureLabel: null,
        electronicSourcePaths: [],
        electronicLabel: null,
      },
    },
    projectIndexRef: { current: projectIndex },
    activeProjectIdRef: { current: projectIndex?.id ?? null },
    registeredProjectsRef: { current: [] },
    groupOverridesRef: { current: {} },
    expandedNodeIdsRef: { current: new Set<string>() },
    overviewExpandedFolderIdsRef: { current: new Set<string>() },
    overviewExpandedByProjectRef: { current: new Map<string, ReadonlySet<string>>() },
    isMountedRef: { current: true },
    memoryTextCacheRef: { current: new Map<string, string>() },
    folderFilesBySourcePathRef: { current: new Map<string, File>() },
    activeZipSessionRef: { current: null },
    persistedHandleRecordRef: { current: null },
    activeHandleSourceRef: { current: null },
    handlePermissionRef: { current: 'none' },
    handleReadLimiterRef: { current: createHandleConcurrencyLimiter(4) },
    watcherRef: { current: null },
    importSeqRef: { current: 1 },
    cacheMutationEpochRef: { current: 0 },
    pathMutationEpochMapRef: { current: new Map<string, number>() },
    dirtyInvalidatedPathsRef: { current: new Set<string>() },
    onProjectPathsInvalidatedRef: { current: undefined },
    onProjectCacheClearedRef: { current: undefined },
  };
}

describe('projectFileReader pure helpers', () => {
  it('resolveDefaultPreviewMode selects tail for OUTCAR/OSZICAR and explicit tail hints', () => {
    expect(resolveDefaultPreviewMode({ name: 'OUTCAR' })).toBe('tail');
    expect(resolveDefaultPreviewMode({ name: 'OSZICAR' })).toBe('tail');
    expect(resolveDefaultPreviewMode({ name: 'OUTCAR.backup' })).toBe('tail');
    expect(resolveDefaultPreviewMode({ name: 'oszicar_01' })).toBe('tail');
    expect(
      resolveDefaultPreviewMode({ name: 'custom.log', preferredPreviewMode: 'tail' }),
    ).toBe('tail');
    expect(resolveDefaultPreviewMode({ name: 'INCAR' })).toBe('head');
    expect(resolveDefaultPreviewMode({ name: 'POSCAR' })).toBe('head');
    expect(resolveDefaultPreviewMode({ name: 'PROCAR' })).toBe('head');
  });

  it('decodeUtf8HeadBytes and decodeUtf8TailBytes cleanly drop partial multi-byte UTF-8 edges', () => {
    const encoder = new TextEncoder();
    // Each CJK char is 3 bytes in UTF-8; '晶體結構' = 12 bytes
    const fullBytes = encoder.encode('\uFEFF晶體結構');
    // Slice head mid-character (3 BOM + 3 '晶' + 2 bytes of '體' = 8 bytes)
    const headTruncated = decodeUtf8HeadBytes(fullBytes.subarray(0, 8), true);
    expect(headTruncated).toBe('晶');

    // Slice tail starting on a continuation byte of '體' (byte offset 7)
    const tailTruncated = decodeUtf8TailBytes(fullBytes.subarray(7), true);
    expect(tailTruncated).toBe('結構');
  });

  it('trimPreviewSliceLines trims partial edge lines only on truncated slices', () => {
    const tailSample = 'partial_start\nline 2\nline 3\n';
    const tailTrimmed = trimPreviewSliceLines(tailSample, 'tail', true);
    expect(tailTrimmed.text).toBe('line 2\nline 3\n');
    expect(tailTrimmed.trimmedStartLine).toBe(true);
    expect(tailTrimmed.trimmedEndLine).toBe(false);

    const headSample = 'line 1\nline 2\npartial_end';
    const headTrimmed = trimPreviewSliceLines(headSample, 'head', true);
    expect(headTrimmed.text).toBe('line 1\nline 2\n');
    expect(headTrimmed.trimmedStartLine).toBe(false);
    expect(headTrimmed.trimmedEndLine).toBe(true);

    const fullSample = 'line 1\npartial_end';
    const fullUntouched = trimPreviewSliceLines(fullSample, 'full', false);
    expect(fullUntouched.text).toBe(fullSample);
    expect(fullUntouched.trimmedStartLine).toBe(false);
    expect(fullUntouched.trimmedEndLine).toBe(false);
  });
});

describe('zipReader head and tail text slicing', () => {
  it('extractZipEntryHeadText and extractZipEntryTailText work for both STORE and DEFLATE entries', async () => {
    const longLines =
      Array.from(
        { length: 400 },
        (_, i) => `LINE_${String(i).padStart(4, '0')}_PAYLOAD_DATA`,
      ).join('\n') + '\n';
    const zipBlob = await buildSyntheticZipBlob([
      { name: 'proj/store_outcar', content: longLines, method: 0 },
      { name: 'proj/deflate_outcar', content: longLines, method: 8 },
    ]);
    const index = await readZipIndex(zipBlob);
    const storeEntry = index.entries.find((e) => e.path === 'proj/store_outcar')!;
    const deflateEntry = index.entries.find((e) => e.path === 'proj/deflate_outcar')!;

    const storeHead = await extractZipEntryHeadText(zipBlob, storeEntry, 512);
    expect(storeHead.startsWith('LINE_0000_PAYLOAD_DATA')).toBe(true);
    expect(storeHead.length).toBeLessThanOrEqual(512);

    const deflateHead = await extractZipEntryHeadText(zipBlob, deflateEntry, 512);
    expect(deflateHead.startsWith('LINE_0000_PAYLOAD_DATA')).toBe(true);
    expect(deflateHead.length).toBeLessThanOrEqual(512);

    const deflateTail = await extractZipEntryTailText(zipBlob, deflateEntry, 512);
    expect(deflateTail.includes('LINE_0399_PAYLOAD_DATA')).toBe(true);
  });
});

describe('createProjectFileReaderController', () => {
  it('reads small files in full and large files as head/tail without writing to IndexedDB or memory cache', async () => {
    const { spyBackend, writeSpy } = wrapBackendWithWriteSpies(createMemoryProjectStorage());

    const smallContent = 'SYSTEM = CsPbBr3\nENCUT = 500\nISMEAR = 0\n';
    const largeOutcar =
      Array.from(
        { length: 200 },
        (_, i) => `OUTCAR_LINE_${String(i).padStart(4, '0')}  E-fermi : ${(3.1 + i * 0.001).toFixed(4)}`,
      ).join('\n') + '\n';

    const refs = createTestRefs({ backend: spyBackend });
    refs.activeHandleSourceRef.current = {
      kind: 'directory',
      handle: makeFakeDirHandle({
        'calc/INCAR': { content: smallContent },
        'calc/OUTCAR': { content: largeOutcar },
      }),
    };
    refs.handlePermissionRef.current = 'granted';

    const downgradeSpy = vi.fn();
    const reader = createProjectFileReaderController(
      { refs },
      { handlePermissionDowngradeToPrompt: downgradeSpy },
    );

    // 1. Small file -> full mode
    const smallRes = await reader.readProjectFilePreview(
      makeFileEntry({
        name: 'INCAR',
        relativePath: 'calc/INCAR',
        sourcePath: 'calc/INCAR',
        size: smallContent.length,
      }),
      { fullLimitBytes: 1024, headBytes: 256, tailBytes: 512 },
    );
    expect(smallRes.status).toBe('ok');
    if (smallRes.status === 'ok') {
      expect(smallRes.mode).toBe('full');
      expect(smallRes.isTruncated).toBe(false);
      expect(smallRes.text).toBe(smallContent);
      expect(smallRes.sourceKind).toBe('handle');
    }

    // 2. Large OUTCAR -> auto tail mode
    const outcarEntry = makeFileEntry({
      name: 'OUTCAR',
      relativePath: 'calc/OUTCAR',
      sourcePath: 'calc/OUTCAR',
      size: largeOutcar.length,
      preferredPreviewMode: 'tail',
    });
    const tailRes = await reader.readProjectFilePreview(outcarEntry, {
      fullLimitBytes: 1024,
      headBytes: 256,
      tailBytes: 512,
    });
    expect(tailRes.status).toBe('ok');
    if (tailRes.status === 'ok') {
      expect(tailRes.mode).toBe('tail');
      expect(tailRes.isTruncated).toBe(true);
      expect(tailRes.text).toContain('OUTCAR_LINE_0199');
      expect(tailRes.text).not.toContain('OUTCAR_LINE_0000');
    }

    // 3. Explicit head switch on large OUTCAR
    const headRes = await reader.readProjectFilePreview(outcarEntry, {
      mode: 'head',
      fullLimitBytes: 1024,
      headBytes: 256,
      tailBytes: 512,
    });
    expect(headRes.status).toBe('ok');
    if (headRes.status === 'ok') {
      expect(headRes.mode).toBe('head');
      expect(headRes.isTruncated).toBe(true);
      expect(headRes.text).toContain('OUTCAR_LINE_0000');
      expect(headRes.text).not.toContain('OUTCAR_LINE_0199');
    }

    // 4. Strictly ZERO IndexedDB writes and ZERO memory cache writes
    expect(writeSpy).not.toHaveBeenCalled();
    expect(refs.memoryTextCacheRef.current.size).toBe(0);
    expect(downgradeSpy).not.toHaveBeenCalled();
  });

  it('reads from read-only IDB cache without mutating it, and returns permission-required when handle is in prompt state', async () => {
    const backend = createMemoryProjectStorage();
    const incarEntry = makeFileEntry({
      name: 'INCAR',
      relativePath: 'calc/INCAR',
      role: 'config',
      size: 12,
      cached: true,
    });
    const index: ProjectIndex = {
      ...makeMinimalProjectIndex('proj-cached'),
      rootNodes: [
        {
          id: 'calc',
          name: 'calc',
          relativePath: 'calc',
          isCalculation: true,
          calculation: {
            primaryStructurePath: null,
            structureFiles: [],
            emptyContcarFallback: false,
            roleFlags: {
              hasContcar: false,
              hasPoscar: false,
              hasOtherStructure: false,
              hasDos: false,
              hasBand: false,
              hasEnergy: false,
              hasConfig: true,
            },
            files: [incarEntry],
          },
          children: [],
          descendantCalculationCount: 1,
        },
      ],
    };

    await savePersistedProject(
      {
        index,
        referenceNodeId: null,
        expandedNodeIds: [],
        activeNodeId: null,
      },
      new Map([['calc/INCAR', 'ENCUT = 450\n']]),
      { backend, projectId: index.id },
    );
    // Explicitly seed the config file in storage backend so loadCachedProjectFile finds it
    await backend.putFileRecord?.(
      {
        path: `${index.id}::calc/INCAR`,
        projectId: index.id,
        relativePath: 'calc/INCAR',
        text: 'ENCUT = 450\n',
        size: 12,
        tier: 'secondary-structure',
      },
      index.id,
    );

    const { spyBackend, writeSpy } = wrapBackendWithWriteSpies(backend);
    const refs = createTestRefs({ backend: spyBackend, projectIndex: index });
    refs.handlePermissionRef.current = 'prompt';
    refs.persistedHandleRecordRef.current = {
      key: 'proj-cached',
      projectId: 'proj-cached',
      kind: 'directory',
      name: 'TestProject',
      savedAt: 1_700_000_000_000,
      handle: makeFakeDirHandle({}),
    };

    const reader = createProjectFileReaderController(
      { refs },
      { handlePermissionDowngradeToPrompt: vi.fn() },
    );

    // Cached file still reads from IDB read-only cache even when permission is prompt
    const cachedRes = await reader.readProjectFilePreview(incarEntry);
    expect(cachedRes.status).toBe('ok');
    if (cachedRes.status === 'ok') {
      expect(cachedRes.sourceKind).toBe('idb-cache');
      expect(cachedRes.text).toBe('ENCUT = 450\n');
    }

    // Uncached file while handle is prompt returns structured permission-required
    const uncachedRes = await reader.readProjectFilePreview(
      makeFileEntry({ name: 'OUTCAR', relativePath: 'calc/OUTCAR', cached: false }),
    );
    expect(uncachedRes.status).toBe('permission-required');
    expect(writeSpy).not.toHaveBeenCalled();
  });

  it('guards against AbortSignal cancellation and rapid consecutive request races', async () => {
    const slowGate = createDeferred<void>();
    const refs = createTestRefs();
    refs.activeHandleSourceRef.current = {
      kind: 'directory',
      handle: makeFakeDirHandle({
        'calc/SLOW': { content: 'SLOW_RESULT\n', gate: slowGate.promise },
        'calc/FAST': { content: 'FAST_RESULT\n' },
      }),
    };
    refs.handlePermissionRef.current = 'granted';

    const reader = createProjectFileReaderController(
      { refs },
      { handlePermissionDowngradeToPrompt: vi.fn() },
    );

    // Pre-aborted signal returns immediately
    const preAborted = new AbortController();
    preAborted.abort();
    const abortedRes = await reader.readProjectFilePreview(
      makeFileEntry({ name: 'FAST', relativePath: 'calc/FAST', sourcePath: 'calc/FAST' }),
      { signal: preAborted.signal },
    );
    expect(abortedRes.status).toBe('aborted');

    // Start slow request first, then immediately fire fast request
    const slowPromise = reader.readProjectFilePreview(
      makeFileEntry({ name: 'SLOW', relativePath: 'calc/SLOW', sourcePath: 'calc/SLOW' }),
    );
    const fastPromise = reader.readProjectFilePreview(
      makeFileEntry({ name: 'FAST', relativePath: 'calc/FAST', sourcePath: 'calc/FAST' }),
    );

    const fastRes = await fastPromise;
    expect(fastRes.status).toBe('ok');
    if (fastRes.status === 'ok') {
      expect(fastRes.text).toBe('FAST_RESULT\n');
    }

    slowGate.resolve();
    const slowRes = await slowPromise;
    expect(slowRes.status).toBe('aborted');
  });

  it('downgrades handle permission and returns permission-required on NotAllowedError', async () => {
    const refs = createTestRefs();
    refs.activeHandleSourceRef.current = {
      kind: 'directory',
      handle: makeFakeDirHandle({}, { throwNotAllowed: true }),
    };
    refs.handlePermissionRef.current = 'granted';

    const downgradeSpy = vi.fn();
    const reader = createProjectFileReaderController(
      { refs },
      { handlePermissionDowngradeToPrompt: downgradeSpy },
    );

    const res = await reader.readProjectFilePreview(
      makeFileEntry({ name: 'OUTCAR', relativePath: 'calc/OUTCAR', sourcePath: 'calc/OUTCAR' }),
    );
    expect(res.status).toBe('permission-required');
    expect(downgradeSpy).toHaveBeenCalledTimes(1);
  });

  it('reads large files from active session ZIP via head/tail extraction', async () => {
    const bigText =
      Array.from(
        { length: 180 },
        (_, i) => `ZIP_LINE_${String(i).padStart(4, '0')}_DATA`,
      ).join('\n') + '\n';
    const zipBlob = await buildSyntheticZipBlob([
      { name: 'root/OUTCAR', content: bigText, method: 8 },
    ]);
    const zipIndex = await readZipIndex(zipBlob);
    const entryMap = new Map(zipIndex.entries.map((e) => [e.path, e]));

    const refs = createTestRefs();
    refs.activeZipSessionRef.current = {
      file: zipBlob as unknown as File,
      entryBySourcePath: entryMap,
    };

    const reader = createProjectFileReaderController(
      { refs },
      { handlePermissionDowngradeToPrompt: vi.fn() },
    );

    const fileEntry = makeFileEntry({
      name: 'OUTCAR',
      relativePath: 'OUTCAR',
      sourcePath: 'root/OUTCAR',
      size: bigText.length,
      preferredPreviewMode: 'tail',
    });

    const tailRes = await reader.readProjectFilePreview(fileEntry, {
      fullLimitBytes: 512,
      headBytes: 256,
      tailBytes: 300,
    });
    expect(tailRes.status).toBe('ok');
    if (tailRes.status === 'ok') {
      expect(tailRes.sourceKind).toBe('session-zip');
      expect(tailRes.mode).toBe('tail');
      expect(tailRes.isTruncated).toBe(true);
      expect(tailRes.text).toContain('ZIP_LINE_0179');
    }

    const headRes = await reader.readProjectFilePreview(fileEntry, {
      mode: 'head',
      fullLimitBytes: 512,
      headBytes: 256,
      tailBytes: 300,
    });
    expect(headRes.status).toBe('ok');
    if (headRes.status === 'ok') {
      expect(headRes.sourceKind).toBe('session-zip');
      expect(headRes.mode).toBe('head');
      expect(headRes.isTruncated).toBe(true);
      expect(headRes.text).toContain('ZIP_LINE_0000');
    }
  });
});
