import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  copyTextToClipboard,
  createWebPlatformBridge,
  DEFAULT_DOWNLOAD_REVOKE_DELAY_MS,
  DEFAULT_TEXT_DOWNLOAD_MIME,
  downloadBlobFile,
  downloadTextFile,
  getPlatformBridge,
  getStorageItem,
  removeStorageItem,
  setPlatformBridgeForTesting,
  setStorageItem,
  type PlatformBridge,
} from '../../src/platform';

interface MockAnchorElement {
  tagName: 'A';
  href: string;
  download: string;
  style: Record<string, string>;
  clicked: boolean;
  removed: boolean;
  click: () => void;
  remove: () => void;
}

interface MockTextareaElement {
  tagName: 'TEXTAREA';
  value: string;
  attributes: Record<string, string>;
  style: Record<string, string>;
  focused: boolean;
  selected: boolean;
  selectionRange: [number, number] | null;
  removed: boolean;
  setAttribute: (name: string, value: string) => void;
  focus: () => void;
  select: () => void;
  setSelectionRange: (start: number, end: number) => void;
  remove: () => void;
}

interface MockInputElement {
  tagName: 'INPUT';
  webkitdirectory?: boolean;
}

function createMockDocument(options?: {
  execCommandResult?: boolean;
  execCommandThrows?: boolean;
  withWebkitDirectory?: boolean;
}) {
  const appended: Array<MockAnchorElement | MockTextareaElement> = [];
  const anchors: MockAnchorElement[] = [];
  const textareas: MockTextareaElement[] = [];

  const execCommand = vi.fn((command: string) => {
    if (options?.execCommandThrows) {
      throw new Error('execCommand failed');
    }
    return command === 'copy' ? (options?.execCommandResult ?? true) : false;
  });

  const body = {
    appendChild: vi.fn((node: MockAnchorElement | MockTextareaElement) => {
      appended.push(node);
      return node;
    }),
  };

  const createElement = vi.fn((tag: string) => {
    if (tag === 'a') {
      const anchor: MockAnchorElement = {
        tagName: 'A',
        href: '',
        download: '',
        style: {},
        clicked: false,
        removed: false,
        click() {
          anchor.clicked = true;
        },
        remove() {
          anchor.removed = true;
        },
      };
      anchors.push(anchor);
      return anchor;
    }
    if (tag === 'textarea') {
      const textarea: MockTextareaElement = {
        tagName: 'TEXTAREA',
        value: '',
        attributes: {},
        style: {},
        focused: false,
        selected: false,
        selectionRange: null,
        removed: false,
        setAttribute(name: string, value: string) {
          textarea.attributes[name] = value;
        },
        focus() {
          textarea.focused = true;
        },
        select() {
          textarea.selected = true;
        },
        setSelectionRange(start: number, end: number) {
          textarea.selectionRange = [start, end];
        },
        remove() {
          textarea.removed = true;
        },
      };
      textareas.push(textarea);
      return textarea;
    }
    if (tag === 'input') {
      const input: MockInputElement = { tagName: 'INPUT' };
      if (options?.withWebkitDirectory) {
        input.webkitdirectory = false;
      }
      return input;
    }
    return { tagName: tag.toUpperCase() };
  });

  return {
    document: {
      body,
      createElement,
      execCommand,
    },
    appended,
    anchors,
    textareas,
    execCommand,
  };
}

afterEach(() => {
  setPlatformBridgeForTesting(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('platform/webPlatform', () => {
  it('downloads a Blob via anchor click and revokes ObjectURL after default 1500ms delay', () => {
    vi.useFakeTimers();
    const mockDoc = createMockDocument();
    const createdBlobs: Blob[] = [];
    const createObjectURL = vi.fn((blob: Blob) => {
      createdBlobs.push(blob);
      return 'blob:mock-download-1';
    });
    const revokeObjectURL = vi.fn();

    vi.stubGlobal('document', mockDoc.document);
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });

    const blob = new Blob(['binary-png-data'], { type: 'image/png' });
    downloadBlobFile(blob, 'cellstudio-snapshot.png');

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(createdBlobs[0]).toBe(blob);
    expect(mockDoc.anchors).toHaveLength(1);
    expect(mockDoc.anchors[0].href).toBe('blob:mock-download-1');
    expect(mockDoc.anchors[0].download).toBe('cellstudio-snapshot.png');
    expect(mockDoc.anchors[0].clicked).toBe(true);
    expect(mockDoc.anchors[0].removed).toBe(true);
    expect(revokeObjectURL).not.toHaveBeenCalled();

    vi.advanceTimersByTime(DEFAULT_DOWNLOAD_REVOKE_DELAY_MS - 1);
    expect(revokeObjectURL).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-download-1');
  });

  it('respects custom revokeDelayMs and safely no-ops when document is unavailable', () => {
    vi.useFakeTimers();
    const mockDoc = createMockDocument();
    const createObjectURL = vi.fn(() => 'blob:custom-delay');
    const revokeObjectURL = vi.fn();

    vi.stubGlobal('document', mockDoc.document);
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });

    downloadBlobFile(new Blob(['abc']), 'custom.bin', { revokeDelayMs: 250 });
    vi.advanceTimersByTime(249);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:custom-delay');

    vi.stubGlobal('document', undefined);
    expect(() => downloadBlobFile(new Blob(['abc']), 'noop.bin')).not.toThrow();
    expect(createObjectURL).toHaveBeenCalledTimes(1);
  });

  it('defaults downloadTextFile MIME to application/octet-stream (ADR-005) and supports custom MIME', async () => {
    vi.useFakeTimers();
    const mockDoc = createMockDocument();
    const capturedBlobs: Blob[] = [];
    const createObjectURL = vi.fn((blob: Blob) => {
      capturedBlobs.push(blob);
      return `blob:text-${capturedBlobs.length}`;
    });
    const revokeObjectURL = vi.fn();

    vi.stubGlobal('document', mockDoc.document);
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });

    downloadTextFile('POSCAR\n1.0\n', 'POSCAR');
    downloadTextFile('a,b\n1,2\n', 'report.csv', 'text/csv;charset=utf-8');

    expect(capturedBlobs).toHaveLength(2);
    expect(capturedBlobs[0].type).toBe(DEFAULT_TEXT_DOWNLOAD_MIME);
    expect(capturedBlobs[0].type).toBe('application/octet-stream');
    expect(await capturedBlobs[0].text()).toBe('POSCAR\n1.0\n');
    expect(mockDoc.anchors[0].download).toBe('POSCAR');

    expect(capturedBlobs[1].type).toBe('text/csv;charset=utf-8');
    expect(await capturedBlobs[1].text()).toBe('a,b\n1,2\n');
    expect(mockDoc.anchors[1].download).toBe('report.csv');
  });

  it('copies via navigator.clipboard.writeText first without invoking execCommand', async () => {
    const mockDoc = createMockDocument({ execCommandResult: true });
    const writeText = vi.fn(async () => undefined);

    vi.stubGlobal('document', mockDoc.document);
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    const ok = await copyTextToClipboard('MAGMOM = 4*1.0');

    expect(ok).toBe(true);
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith('MAGMOM = 4*1.0');
    expect(mockDoc.execCommand).not.toHaveBeenCalled();
    expect(mockDoc.textareas).toHaveLength(0);
  });

  it('falls back to offscreen readonly textarea + execCommand when navigator.clipboard rejects or is missing', async () => {
    const mockDoc = createMockDocument({ execCommandResult: true });
    const writeText = vi.fn(async () => {
      throw new Error('Clipboard permission denied');
    });

    vi.stubGlobal('document', mockDoc.document);
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    const okRejected = await copyTextToClipboard('fallback-after-reject');
    expect(okRejected).toBe(true);
    expect(mockDoc.execCommand).toHaveBeenCalledWith('copy');
    expect(mockDoc.textareas).toHaveLength(1);
    expect(mockDoc.textareas[0].value).toBe('fallback-after-reject');
    expect(mockDoc.textareas[0].attributes.readonly).toBe('');
    expect(mockDoc.textareas[0].selected).toBe(true);
    expect(mockDoc.textareas[0].selectionRange).toEqual([0, 'fallback-after-reject'.length]);
    expect(mockDoc.textareas[0].removed).toBe(true);

    vi.stubGlobal('navigator', {});
    const okMissing = await copyTextToClipboard('fallback-no-api');
    expect(okMissing).toBe(true);
    expect(mockDoc.textareas).toHaveLength(2);
    expect(mockDoc.textareas[1].removed).toBe(true);
  });

  it('returns false without throwing when both clipboard API and execCommand fallback fail', async () => {
    const mockDoc = createMockDocument({ execCommandThrows: true });
    const writeText = vi.fn(async () => {
      throw new Error('denied');
    });

    vi.stubGlobal('document', mockDoc.document);
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    const ok = await copyTextToClipboard('will-fail');
    expect(ok).toBe(false);
    expect(mockDoc.textareas).toHaveLength(1);
    expect(mockDoc.textareas[0].removed).toBe(true);

    vi.stubGlobal('document', undefined);
    vi.stubGlobal('navigator', undefined);
    await expect(copyTextToClipboard('no-env')).resolves.toBe(false);
  });

  it('reports runtime capabilities and delegates native pickers with zero extension filters', async () => {
    const mockDirHandle = {
      kind: 'directory' as const,
      name: 'vasp_project',
      async *values() {
        // empty directory
      },
    };
    const emptyZipBytes = new Uint8Array(22);
    emptyZipBytes[0] = 0x50;
    emptyZipBytes[1] = 0x4b;
    emptyZipBytes[2] = 0x05;
    emptyZipBytes[3] = 0x06;
    const mockZipFile = new File([emptyZipBytes], 'project.zip');
    const mockFileHandle = {
      kind: 'file' as const,
      name: 'project.zip',
      getFile: vi.fn(async () => mockZipFile),
    };

    const showDirectoryPicker = vi.fn(async () => mockDirHandle);
    const showOpenFilePicker = vi.fn(async () => [mockFileHandle]);
    const mockDoc = createMockDocument({ withWebkitDirectory: true });

    vi.stubGlobal('document', mockDoc.document);
    vi.stubGlobal('showDirectoryPicker', showDirectoryPicker);
    vi.stubGlobal('showOpenFilePicker', showOpenFilePicker);
    vi.stubGlobal('FileSystemObserver', function MockObserver() {});

    const bridge = createWebPlatformBridge();
    const caps = bridge.getCapabilities();
    expect(caps).toEqual({
      runtime: 'web',
      supportsDirectoryHandle: true,
      supportsFileHandle: true,
      supportsLiveDirectoryObserver: true,
      supportsWebkitDirectoryInput: true,
    });

    const pickedDir = await bridge.picker.pickDirectory({ id: 'cellstudio-project-folder' });
    expect(pickedDir).toBe(mockDirHandle);
    expect(showDirectoryPicker).toHaveBeenCalledWith({
      mode: 'read',
      id: 'cellstudio-project-folder',
    });

    const pickedZip = await bridge.picker.pickZipArchive({ id: 'cellstudio-project-zip' });
    expect(pickedZip).toEqual({ file: mockZipFile, handle: mockFileHandle });
    expect(showOpenFilePicker).toHaveBeenCalledWith({
      multiple: false,
      id: 'cellstudio-project-zip',
    });
  });

  it('reads, writes, and removes items via window.localStorage and handles restricted contexts safely', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
          store.set(key, value);
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
      },
    });

    expect(getStorageItem('cellstudio.locale')).toBeNull();
    expect(setStorageItem('cellstudio.locale', 'zh-TW')).toBe(true);
    expect(getStorageItem('cellstudio.locale')).toBe('zh-TW');
    expect(removeStorageItem('cellstudio.locale')).toBe(true);
    expect(getStorageItem('cellstudio.locale')).toBeNull();

    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => {
          throw new Error('SecurityError');
        },
        setItem: () => {
          throw new Error('QuotaExceededError');
        },
        removeItem: () => {
          throw new Error('SecurityError');
        },
      },
    });
    expect(getStorageItem('cellstudio.locale')).toBeNull();
    expect(setStorageItem('cellstudio.locale', 'en')).toBe(false);
    expect(removeStorageItem('cellstudio.locale')).toBe(false);
  });

  it('allows setPlatformBridgeForTesting to intercept helpers and restores default bridge on null', async () => {
    const downloadBlob = vi.fn();
    const downloadText = vi.fn();
    const writeText = vi.fn(async () => true);
    const getItem = vi.fn(() => 'zh-TW');
    const setItem = vi.fn(() => true);
    const removeItem = vi.fn(() => true);

    const mockBridge: PlatformBridge = {
      getCapabilities: () => ({
        runtime: 'tauri',
        supportsDirectoryHandle: true,
        supportsFileHandle: true,
        supportsLiveDirectoryObserver: true,
        supportsWebkitDirectoryInput: false,
      }),
      picker: {
        pickDirectory: vi.fn(async () => null),
        pickZipArchive: vi.fn(async () => null),
      },
      exporter: {
        downloadBlob,
        downloadText,
      },
      clipboard: {
        writeText,
        readText: vi.fn(async () => null),
      },
      storage: {
        getItem,
        setItem,
        removeItem,
      },
    };

    setPlatformBridgeForTesting(mockBridge);
    expect(getPlatformBridge()).toBe(mockBridge);
    expect(getPlatformBridge().getCapabilities().runtime).toBe('tauri');

    const blob = new Blob(['test']);
    downloadBlobFile(blob, 'out.png', { revokeDelayMs: 500 });
    expect(downloadBlob).toHaveBeenCalledWith(blob, 'out.png', { revokeDelayMs: 500 });

    downloadTextFile('hello', 'POSCAR', 'application/octet-stream', { revokeDelayMs: 100 });
    expect(downloadText).toHaveBeenCalledWith(
      'hello',
      'POSCAR',
      'application/octet-stream',
      { revokeDelayMs: 100 },
    );

    await expect(copyTextToClipboard('copied')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('copied');

    await expect(getPlatformBridge().clipboard.readText()).resolves.toBeNull();

    expect(getStorageItem('cellstudio.locale')).toBe('zh-TW');
    expect(getItem).toHaveBeenCalledWith('cellstudio.locale');
    expect(setStorageItem('cellstudio.locale', 'en')).toBe(true);
    expect(setItem).toHaveBeenCalledWith('cellstudio.locale', 'en');
    expect(removeStorageItem('cellstudio.locale')).toBe(true);
    expect(removeItem).toHaveBeenCalledWith('cellstudio.locale');

    setPlatformBridgeForTesting(null);
    expect(getPlatformBridge()).not.toBe(mockBridge);
    expect(getPlatformBridge().getCapabilities().runtime).toBe('web');
  });
});
