/**
 * Centralized structural types and runtime probes for experimental browser
 * File System Access and FileSystemObserver host APIs.
 *
 * Architecture invariant:
 * - Zero React, Three.js, `src/components/`, `src/hooks/`, Node.js, or WASM imports.
 * - Uses type-only imports from `../project/handleStorage` so `src/project/` modules
 *   can import host probes from this module without introducing runtime cycles.
 */
import type {
  FileSystemDirectoryHandleLike,
  FileSystemFileHandleLike,
} from '../project/handleStorage';

export interface FileSystemPickerHost {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: 'read' | 'readwrite';
  }) => Promise<FileSystemDirectoryHandleLike>;
  showOpenFilePicker?: (options?: {
    id?: string;
    multiple?: boolean;
  }) => Promise<readonly FileSystemFileHandleLike[]>;
}

export type FileSystemChangeType =
  | 'appeared'
  | 'disappeared'
  | 'errored'
  | 'modified'
  | 'moved'
  | 'unknown';

export interface FileSystemChangeRecordLike {
  readonly type: FileSystemChangeType | string;
  readonly relativePathComponents?: readonly string[];
  readonly relativePathMovedFrom?: readonly string[] | null;
}

export interface FileSystemObserverInstanceLike {
  observe(
    handle: FileSystemDirectoryHandleLike,
    options?: { readonly recursive?: boolean },
  ): Promise<void>;
  disconnect(): void;
}

export type FileSystemObserverCallbackLike = (
  records: readonly FileSystemChangeRecordLike[],
  observer: FileSystemObserverInstanceLike,
) => void;

export type FileSystemObserverConstructorLike = new (
  callback: FileSystemObserverCallbackLike,
) => FileSystemObserverInstanceLike;

export interface FileSystemObserverHostLike {
  readonly FileSystemObserver?: FileSystemObserverConstructorLike;
}

export interface FocusEventTargetLike {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface VisibilityEventTargetLike extends FocusEventTargetLike {
  readonly visibilityState?: string;
}

/**
 * Safely resolve the default global host exposing `showDirectoryPicker` / `showOpenFilePicker`.
 */
export function getDefaultPickerHost(): FileSystemPickerHost | null {
  try {
    if (typeof globalThis === 'undefined') return null;
    return globalThis as unknown as FileSystemPickerHost;
  } catch {
    return null;
  }
}

/**
 * Safely resolve the default global host exposing `FileSystemObserver`.
 */
export function getDefaultObserverHost(): FileSystemObserverHostLike | null {
  try {
    if (typeof self !== 'undefined') {
      return self as unknown as FileSystemObserverHostLike;
    }
    if (typeof globalThis !== 'undefined') {
      return globalThis as unknown as FileSystemObserverHostLike;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Safely resolve the default `window` focus event target.
 */
export function getDefaultWindowTarget(): FocusEventTargetLike | null {
  try {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      return window as unknown as FocusEventTargetLike;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Safely resolve the default `document` visibilitychange event target.
 */
export function getDefaultDocumentTarget(): VisibilityEventTargetLike | null {
  try {
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      return document as unknown as VisibilityEventTargetLike;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Detect whether the browser supports folder selection via `<input webkitdirectory>`.
 */
export function supportsWebkitDirectoryInput(): boolean {
  try {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return false;
    }
    const probe = document.createElement('input');
    return 'webkitdirectory' in probe;
  } catch {
    return false;
  }
}
