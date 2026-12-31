/**
 * Platform-neutral I/O capability and bridge contracts for CellStudio.
 *
 * Architecture invariant:
 * - Zero React, Three.js, `src/components/`, `src/hooks/`, Node.js, or WASM imports.
 * - Isolates browser/desktop file pickers, Blob/text export downloads, and clipboard
 *   operations behind a single replaceable boundary for future native shells (e.g. Tauri).
 */
import type {
  FileSystemDirectoryHandleLike,
  PickedZipFileHandle,
} from './handleTypes';

export type PlatformRuntimeKind = 'web' | 'tauri';

export interface PlatformCapabilities {
  readonly runtime: PlatformRuntimeKind;
  readonly supportsDirectoryHandle: boolean;
  readonly supportsFileHandle: boolean;
  readonly supportsLiveDirectoryObserver: boolean;
  readonly supportsWebkitDirectoryInput: boolean;
}

export interface PlatformFilePicker {
  /** Open native read-only directory picker; returns `null` if cancelled. */
  pickDirectory(options?: {
    readonly id?: string;
  }): Promise<FileSystemDirectoryHandleLike | null>;
  /**
   * Open native archive file picker with zero extension filtering (ADR-002/ADR-043;
   * callers validate ZIP magic bytes). Returns `null` if cancelled.
   */
  pickZipArchive(options?: {
    readonly id?: string;
  }): Promise<PickedZipFileHandle | null>;
}

export interface PlatformDownloadOptions {
  /**
   * Milliseconds to wait before calling `URL.revokeObjectURL` after triggering
   * a download (default `1500ms` for Safari/Chromium async download start).
   */
  readonly revokeDelayMs?: number;
}

export interface PlatformExporter {
  /** Download a binary `Blob` and manage its temporary ObjectURL lifecycle. */
  downloadBlob(
    blob: Blob,
    filename: string,
    options?: PlatformDownloadOptions,
  ): void;
  /**
   * Download plain text or crystal structure content (default MIME
   * `'application/octet-stream'` per ADR-005 to prevent browsers appending `.txt`).
   */
  downloadText(
    content: string,
    filename: string,
    mimeType?: string,
    options?: PlatformDownloadOptions,
  ): void;
}

export interface PlatformClipboard {
  /**
   * Write plain text to the system clipboard (with offscreen `<textarea>` fallback
   * for restricted contexts). Never throws; resolves `true` on success.
   */
  writeText(text: string): Promise<boolean>;
  /**
   * Read plain text from the system clipboard. Never throws; resolves `null` when
   * permission is denied or the Clipboard API is unsupported.
   */
  readText(): Promise<string | null>;
}

export interface PlatformStorage {
  /**
   * Read a persisted string value by key; returns `null` if absent or unavailable.
   * Never throws in restricted storage contexts.
   */
  getItem(key: string): string | null;
  /**
   * Persist a string value by key; returns `true` on success, `false` if blocked.
   * Never throws in restricted storage contexts.
   */
  setItem(key: string, value: string): boolean;
  /**
   * Remove a persisted key; returns `true` on success, `false` if blocked.
   * Never throws in restricted storage contexts.
   */
  removeItem(key: string): boolean;
}

export interface PlatformBridge {
  getCapabilities(): PlatformCapabilities;
  readonly picker: PlatformFilePicker;
  readonly exporter: PlatformExporter;
  readonly clipboard: PlatformClipboard;
  readonly storage: PlatformStorage;
}
