/**
 * Pure TypeScript structural contracts for browser File System Access API handles
 * and persisted project handle records.
 *
 * Architecture invariant:
 * - Strictly zero value imports and zero runtime code.
 * - Zero React, Three.js, `src/project/`, `src/components/`, `src/hooks/`, Node.js, or WASM imports.
 */

export type FileSystemPermissionState = 'granted' | 'denied' | 'prompt';

export type HandlePermissionState = 'none' | 'granted' | 'prompt' | 'denied';

export type PersistedHandleKind = 'directory' | 'zip-file';

export type HandleStorageErrorCode =
  | 'UNSUPPORTED'
  | 'INVALID_ZIP'
  | 'INVALID_PATH'
  | 'ENTRY_NOT_FOUND'
  | 'PERMISSION_DENIED';

export interface FileSystemFileSliceLike {
  arrayBuffer(): Promise<ArrayBuffer>;
  text?: () => Promise<string>;
  stream?: () => ReadableStream<Uint8Array>;
}

export interface FileSystemFileLike {
  readonly name: string;
  readonly size: number;
  readonly lastModified: number;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
  slice(start?: number, end?: number): FileSystemFileSliceLike;
  stream?: () => ReadableStream<Uint8Array>;
}

export interface FileSystemHandleLike {
  readonly kind: 'file' | 'directory';
  readonly name: string;
  queryPermission?: (descriptor?: {
    mode?: 'read' | 'readwrite';
  }) => Promise<FileSystemPermissionState>;
  requestPermission?: (descriptor?: {
    mode?: 'read' | 'readwrite';
  }) => Promise<FileSystemPermissionState>;
  isSameEntry?: (other: FileSystemHandleLike) => Promise<boolean>;
}

export interface FileSystemFileHandleLike extends FileSystemHandleLike {
  readonly kind: 'file';
  getFile(): Promise<FileSystemFileLike>;
}

export interface FileSystemDirectoryHandleLike extends FileSystemHandleLike {
  readonly kind: 'directory';
  entries(): AsyncIterable<[string, FileSystemHandleLike]>;
  getDirectoryHandle(name: string): Promise<FileSystemDirectoryHandleLike>;
  getFileHandle(name: string): Promise<FileSystemFileHandleLike>;
}

export interface PersistedProjectHandleRecord {
  readonly key: string;
  readonly projectId?: string;
  readonly kind: PersistedHandleKind;
  readonly handle: FileSystemDirectoryHandleLike | FileSystemFileHandleLike;
  readonly name: string;
  readonly savedAt: number;
}

export interface PickedZipFileHandle {
  readonly handle: FileSystemFileHandleLike;
  readonly file: FileSystemFileLike;
}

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
