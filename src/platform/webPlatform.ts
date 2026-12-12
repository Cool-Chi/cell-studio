/**
 * Default Web browser implementation of `PlatformBridge`.
 *
 * Architecture invariant:
 * - Zero React, Three.js, `src/components/`, `src/hooks/`, Node.js, or WASM imports.
 * - Enforces ADR-05 (`application/octet-stream` default text download MIME) and
 *   deferred `URL.revokeObjectURL` (`1500ms` default) for Safari/Chromium safety.
 */
import {
  pickProjectDirectoryHandle,
  pickProjectZipFileWithHandle,
  supportsDirectoryHandlePicker,
  supportsFileHandlePicker,
} from '../project/handleStorage';
import { supportsFileSystemObserver } from '../project/liveFolderSync';
import type {
  PlatformBridge,
  PlatformCapabilities,
  PlatformDownloadOptions,
} from './types';
import { supportsWebkitDirectoryInput } from './webTypes';

export const DEFAULT_DOWNLOAD_REVOKE_DELAY_MS = 1500;
export const DEFAULT_TEXT_DOWNLOAD_MIME = 'application/octet-stream';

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
        return pickProjectDirectoryHandle(undefined, options);
      },
      pickZipArchive(options) {
        return pickProjectZipFileWithHandle(undefined, options);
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
