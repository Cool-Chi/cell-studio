/**
 * Default Web browser implementation of `PlatformBridge`.
 *
 * Architecture invariant:
 * - Zero React, Three.js, `src/project/`, `src/components/`, `src/hooks/`, Node.js, or WASM imports.
 * - Enforces ADR-002 (zero extension filter on file pickers, validating ZIP magic bytes directly)
 *   and ADR-005 (`application/octet-stream` default text download MIME + deferred `URL.revokeObjectURL`).
 */
import { HandleStorageError, isAbortError } from './handleErrors';
import type {
  FileSystemDirectoryHandleLike,
  FileSystemFileHandleLike,
  FileSystemFileLike,
  FileSystemPickerHost,
  PickedZipFileHandle,
} from './handleTypes';
import type {
  PlatformBridge,
  PlatformCapabilities,
  PlatformDownloadOptions,
} from './types';
import {
  getDefaultPickerHost,
  supportsDirectoryHandlePicker,
  supportsFileHandlePicker,
  supportsFileSystemObserver,
  supportsWebkitDirectoryInput,
} from './webTypes';

export const DEFAULT_DOWNLOAD_REVOKE_DELAY_MS = 1500;
export const DEFAULT_TEXT_DOWNLOAD_MIME = 'application/octet-stream';

const ZIP_MIN_EOCD_BYTES = 22;
const ZIP_SIG_LOCAL_FILE_HEADER = 0x04034b50;
const ZIP_SIG_EOCD = 0x06054b50;

/**
 * Self-contained 4-byte ZIP magic-bytes check (`PK\x03\x04` or empty `PK\x05\x06`).
 */
async function hasZipMagicBytes(
  file: Pick<FileSystemFileLike, 'size' | 'slice'>,
): Promise<boolean> {
  if (file.size < ZIP_MIN_EOCD_BYTES) return false;
  const headBuf = await file.slice(0, 4).arrayBuffer();
  if (headBuf.byteLength < 4) return false;
  const sig = new DataView(headBuf).getUint32(0, true);
  return sig === ZIP_SIG_LOCAL_FILE_HEADER || sig === ZIP_SIG_EOCD;
}

/**
 * Prompt the user to mount a local VASP project directory with read-only access.
 * Returns `null` if the user cancels the picker.
 */
export async function pickWebDirectoryHandle(
  host?: FileSystemPickerHost | null,
  options?: { readonly id?: string },
): Promise<FileSystemDirectoryHandleLike | null> {
  const target = host === undefined ? getDefaultPickerHost() : host;
  const showDirectoryPicker = target?.showDirectoryPicker;
  if (typeof showDirectoryPicker !== 'function') {
    throw new HandleStorageError(
      'UNSUPPORTED',
      'Directory handle picker is not supported in this browser.',
    );
  }
  try {
    return await showDirectoryPicker.call(target, {
      id: options?.id ?? 'cellstudio-project',
      mode: 'read',
    });
  } catch (err) {
    if (isAbortError(err)) return null;
    throw err;
  }
}

/**
 * Prompt the user to select a local `.zip` archive handle without any extension filter
 * (strict ADR-002 compliance), verifying ZIP validity via 4-byte header magic bytes and
 * returning both the handle and the already-fetched `File` snapshot.
 * Returns `null` if the user cancels the picker.
 */
export async function pickWebZipArchiveHandle(
  host?: FileSystemPickerHost | null,
  options?: { readonly id?: string },
): Promise<PickedZipFileHandle | null> {
  const target = host === undefined ? getDefaultPickerHost() : host;
  const showOpenFilePicker = target?.showOpenFilePicker;
  if (typeof showOpenFilePicker !== 'function') {
    throw new HandleStorageError(
      'UNSUPPORTED',
      'File handle picker is not supported in this browser.',
    );
  }
  let picked: readonly FileSystemFileHandleLike[];
  try {
    picked = await showOpenFilePicker.call(target, {
      id: options?.id ?? 'cellstudio-project-zip',
      multiple: false,
    });
  } catch (err) {
    if (isAbortError(err)) return null;
    throw err;
  }

  const fileHandle = picked[0];
  if (!fileHandle) return null;

  const file = await fileHandle.getFile();
  const validZip = await hasZipMagicBytes(file);
  if (!validZip) {
    throw new HandleStorageError(
      'INVALID_ZIP',
      `Selected file "${fileHandle.name}" is not a valid ZIP archive.`,
    );
  }
  return { handle: fileHandle, file };
}

function triggerWebBlobDownload(
  blob: Blob,
  filename: string,
  options?: PlatformDownloadOptions,
): void {
  if (
    typeof document === 'undefined' ||
    typeof document.createElement !== 'function' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return;
  }

  const rawDelay = options?.revokeDelayMs;
  const revokeDelayMs =
    typeof rawDelay === 'number' && Number.isFinite(rawDelay) && rawDelay >= 0
      ? rawDelay
      : DEFAULT_DOWNLOAD_REVOKE_DELAY_MS;

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';

  const container = document.body ?? document.documentElement;
  if (container && typeof container.appendChild === 'function') {
    container.appendChild(anchor);
  }

  try {
    anchor.click();
  } finally {
    if (typeof anchor.remove === 'function') {
      anchor.remove();
    } else if (anchor.parentNode && typeof anchor.parentNode.removeChild === 'function') {
      anchor.parentNode.removeChild(anchor);
    }
    if (typeof URL.revokeObjectURL === 'function') {
      setTimeout(() => {
        URL.revokeObjectURL(url);
      }, revokeDelayMs);
    }
  }
}

async function writeWebClipboardText(text: string): Promise<boolean> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to offscreen textarea fallback for restricted contexts
    }
  }

  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return false;
  }

  const container = document.body ?? document.documentElement;
  if (!container || typeof container.appendChild !== 'function') {
    return false;
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  textarea.style.top = '0';
  textarea.style.opacity = '0';
  container.appendChild(textarea);

  try {
    if (typeof textarea.focus === 'function') {
      textarea.focus();
    }
    if (typeof textarea.select === 'function') {
      textarea.select();
    }
    if (typeof textarea.setSelectionRange === 'function') {
      textarea.setSelectionRange(0, text.length);
    }
    if (typeof document.execCommand === 'function') {
      return Boolean(document.execCommand('copy'));
    }
    return false;
  } catch {
    return false;
  } finally {
    if (typeof textarea.remove === 'function') {
      textarea.remove();
    } else if (textarea.parentNode && typeof textarea.parentNode.removeChild === 'function') {
      textarea.parentNode.removeChild(textarea);
    }
  }
}

async function readWebClipboardText(): Promise<string | null> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof navigator.clipboard.readText !== 'function'
  ) {
    return null;
  }
  try {
    const text = await navigator.clipboard.readText();
    return typeof text === 'string' ? text : null;
  } catch {
    return null;
  }
}

function readWebStorageItem(key: string): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(key);
    }
  } catch {
    // Ignore storage read errors in restricted contexts
  }
  return null;
}

function writeWebStorageItem(key: string, value: string): boolean {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
      return true;
    }
  } catch {
    // Ignore storage write errors in restricted contexts
  }
  return false;
}

function removeWebStorageItem(key: string): boolean {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(key);
      return true;
    }
  } catch {
    // Ignore storage removal errors in restricted contexts
  }
  return false;
}

/**
 * Create a Web browser `PlatformBridge` backed by File System Access API,
 * Blob anchor downloads, Async Clipboard API with `<textarea>` fallback,
 * and guarded `window.localStorage`.
 */
export function createWebPlatformBridge(): PlatformBridge {
  return {
    getCapabilities(): PlatformCapabilities {
      return {
        runtime: 'web',
        supportsDirectoryHandle: supportsDirectoryHandlePicker(),
        supportsFileHandle: supportsFileHandlePicker(),
        supportsLiveDirectoryObserver: supportsFileSystemObserver(),
        supportsWebkitDirectoryInput: supportsWebkitDirectoryInput(),
      };
    },
    picker: {
      pickDirectory(options) {
        return pickWebDirectoryHandle(undefined, options);
      },
      pickZipArchive(options) {
        return pickWebZipArchiveHandle(undefined, options);
      },
    },
    exporter: {
      downloadBlob(blob, filename, options) {
        triggerWebBlobDownload(blob, filename, options);
      },
      downloadText(
        content,
        filename,
        mimeType = DEFAULT_TEXT_DOWNLOAD_MIME,
        options,
      ) {
        const blob = new Blob([content], { type: mimeType });
        triggerWebBlobDownload(blob, filename, options);
      },
    },
    clipboard: {
      writeText(text) {
        return writeWebClipboardText(text);
      },
      readText() {
        return readWebClipboardText();
      },
    },
    storage: {
      getItem(key) {
        return readWebStorageItem(key);
      },
      setItem(key, value) {
        return writeWebStorageItem(key, value);
      },
      removeItem(key) {
        return removeWebStorageItem(key);
      },
    },
  };
}
