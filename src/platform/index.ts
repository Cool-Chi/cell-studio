/**
 * Public entry point for CellStudio's platform I/O abstraction layer.
 *
 * Architecture invariant:
 * - Zero React, Three.js, `src/project/`, `src/components/`, `src/hooks/`, Node.js, or WASM imports.
 */
import type { PlatformBridge, PlatformDownloadOptions, PlatformStorage } from './types';
import {
  createWebPlatformBridge,
  DEFAULT_DOWNLOAD_REVOKE_DELAY_MS,
  DEFAULT_TEXT_DOWNLOAD_MIME,
  pickWebDirectoryHandle,
  pickWebZipArchiveHandle,
} from './webPlatform';

export type {
  FileSystemDirectoryHandleLike,
  FileSystemFileHandleLike,
  FileSystemFileLike,
  FileSystemFileSliceLike,
  FileSystemHandleLike,
  FileSystemPermissionState,
  FileSystemPickerHost,
  HandlePermissionState,
  HandleStorageErrorCode,
  PersistedHandleKind,
  PersistedProjectHandleRecord,
  PickedZipFileHandle,
} from './handleTypes';

export {
  HandleStorageError,
  isAbortError,
  isHandlePermissionError,
} from './handleErrors';

export type {
  PlatformBridge,
  PlatformCapabilities,
  PlatformClipboard,
  PlatformDownloadOptions,
  PlatformExporter,
  PlatformFilePicker,
  PlatformRuntimeKind,
  PlatformStorage,
} from './types';

export type {
  FileSystemChangeRecordLike,
  FileSystemChangeType,
  FileSystemObserverCallbackLike,
  FileSystemObserverConstructorLike,
  FileSystemObserverHostLike,
  FileSystemObserverInstanceLike,
  FocusEventTargetLike,
  VisibilityEventTargetLike,
} from './webTypes';

export {
  getDefaultDocumentTarget,
  getDefaultObserverHost,
  getDefaultPickerHost,
  getDefaultWindowTarget,
  supportsDirectoryHandlePicker,
  supportsFileHandlePicker,
  supportsFileSystemObserver,
  supportsWebkitDirectoryInput,
} from './webTypes';

export {
  createWebPlatformBridge,
  DEFAULT_DOWNLOAD_REVOKE_DELAY_MS,
  DEFAULT_TEXT_DOWNLOAD_MIME,
  pickWebDirectoryHandle,
  pickWebZipArchiveHandle,
};

let defaultBridge: PlatformBridge | null = null;
let testingBridgeOverride: PlatformBridge | null = null;

/**
 * Return the active `PlatformBridge` singleton (or the active test override).
 */
export function getPlatformBridge(): PlatformBridge {
  if (testingBridgeOverride !== null) {
    return testingBridgeOverride;
  }
  if (defaultBridge === null) {
    defaultBridge = createWebPlatformBridge();
  }
  return defaultBridge;
}

/**
 * Replace the active `PlatformBridge` for deterministic unit tests.
 * Pass `null` to restore the default Web bridge.
 */
export function setPlatformBridgeForTesting(override: PlatformBridge | null): void {
  testingBridgeOverride = override;
}

/**
 * Download a binary `Blob` through the active `PlatformBridge`.
 */
export function downloadBlobFile(
  blob: Blob,
  filename: string,
  options?: PlatformDownloadOptions,
): void {
  getPlatformBridge().exporter.downloadBlob(blob, filename, options);
}

/**
 * Download plain text or structure file content through the active `PlatformBridge`
 * (defaults to `'application/octet-stream'` per ADR-005).
 */
export function downloadTextFile(
  content: string,
  filename: string,
  mimeType?: string,
  options?: PlatformDownloadOptions,
): void {
  getPlatformBridge().exporter.downloadText(content, filename, mimeType, options);
}

/**
 * Copy plain text to the system clipboard through the active `PlatformBridge`.
 */
export function copyTextToClipboard(text: string): Promise<boolean> {
  return getPlatformBridge().clipboard.writeText(text);
}

/**
 * Read plain text from the system clipboard through the active `PlatformBridge`.
 * Safely resolves `null` if permission is denied or the API is unavailable.
 */
export function readTextFromClipboard(): Promise<string | null> {
  return getPlatformBridge().clipboard.readText();
}

/**
 * Read a string value from persistent key-value storage through the active `PlatformBridge`.
 */
export function getStorageItem(key: string): string | null {
  return getPlatformBridge().storage.getItem(key);
}

/**
 * Persist a string value in key-value storage through the active `PlatformBridge`.
 */
export function setStorageItem(key: string, value: string): boolean {
  return getPlatformBridge().storage.setItem(key, value);
}

/**
 * Remove a key from persistent key-value storage through the active `PlatformBridge`.
 */
export function removeStorageItem(key: string): boolean {
  return getPlatformBridge().storage.removeItem(key);
}

/**
 * Storage adapter delegating dynamically to the active `PlatformBridge` singleton.
 */
export const PLATFORM_STORAGE_ADAPTER: PlatformStorage = {
  getItem: (key) => getStorageItem(key),
  setItem: (key, value) => setStorageItem(key, value),
  removeItem: (key) => removeStorageItem(key),
};
