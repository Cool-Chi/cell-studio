import type { ElectronicGroup, ProjectIndex, ProjectTreeNode } from '../../project';

export type BuiltInProjectDemoId = 'cspbbr3-demo';

export const DEFAULT_BUILT_IN_PROJECT_DEMO_ID: BuiltInProjectDemoId = 'cspbbr3-demo';
export const BUILT_IN_PROJECT_DEMO_ID_PREFIX = 'builtin-demo-';
export const DEFAULT_BUILT_IN_DEMO_FETCH_TIMEOUT_MS = 15_000;

export interface BuiltInProjectDemoDescriptor {
  readonly id: BuiltInProjectDemoId;
  readonly fallbackName: string;
  readonly fallbackDescription: string;
  readonly sampleDir: string;
}

export const BUILT_IN_PROJECT_DEMOS: readonly BuiltInProjectDemoDescriptor[] = [
  {
    id: 'cspbbr3-demo',
    fallbackName: 'CsPbBr3 Perovskite Demo',
    fallbackDescription:
      'Built-in VASP band structure (PROCAR orbital projection) and DOS calculation for cubic CsPbBr3.',
    sampleDir: 'samples/cspbbr3-demo',
  },
];

export interface BuiltInProjectDemoManifest {
  readonly id: string;
  readonly name: string;
  readonly overviewName?: string;
  readonly description: string;
  readonly defaultStructurePath: string;
  readonly defaultElectronicGroupHint?: string;
  readonly files: readonly string[];
}

export type BuiltInDemoLoadErrorCode =
  | 'unknown-demo'
  | 'invalid-manifest'
  | 'http-error'
  | 'network-error'
  | 'timeout'
  | 'aborted';

export class BuiltInDemoLoadError extends Error {
  readonly code: BuiltInDemoLoadErrorCode;
  readonly status?: number;
  readonly url?: string;

  constructor(
    code: BuiltInDemoLoadErrorCode,
    message: string,
    options?: {
      readonly status?: number;
      readonly url?: string;
      readonly cause?: unknown;
    },
  ) {
    super(message);
    this.name = 'BuiltInDemoLoadError';
    this.code = code;
    if (options?.status !== undefined) {
      this.status = options.status;
    }
    if (options?.url !== undefined) {
      this.url = options.url;
    }
    if (options?.cause !== undefined) {
      (this as Error & { cause?: unknown }).cause = options.cause;
    }
  }
}

export interface FetchBuiltInDemoOptions {
  readonly signal?: AbortSignal;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}

export interface FetchedBuiltInProjectDemo {
  readonly manifest: BuiltInProjectDemoManifest;
  readonly files: readonly File[];
}

export interface ColdStartDemoGuardInput {
  readonly isHydrating: boolean;
  readonly hasActiveProject: boolean;
  readonly registeredProjectCount: number;
  readonly importSeqUnchanged: boolean;
  readonly isSingleUntouchedDefaultTab: boolean;
  readonly liveActive3DDirty: boolean;
}

export type ColdStartDemoGuardRejectReason =
  | 'hydrating'
  | 'active-project-exists'
  | 'registered-projects-exist'
  | 'import-seq-changed'
  | 'tab-modified';

export type ColdStartDemoGuardResult =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly reason: ColdStartDemoGuardRejectReason };

export function getBuiltInProjectDemoDescriptor(
  demoId: string,
): BuiltInProjectDemoDescriptor | null {
  return BUILT_IN_PROJECT_DEMOS.find((item) => item.id === demoId) ?? null;
}

export function getBuiltInDemoProjectId(demoId: string): string {
  return `${BUILT_IN_PROJECT_DEMO_ID_PREFIX}${demoId}`;
}

/**
 * Normalize Vite `import.meta.env.BASE_URL` (e.g. `'/'`, `'/cell-studio/'`, `'/cell-studio'`, `''`)
 * so asset URL concatenation always has a single trailing slash (ADR-009).
 */
export function normalizeDemoBaseUrl(baseUrl?: string): string {
  const trimmed = (baseUrl ?? '/').trim();
  if (trimmed.length === 0 || trimmed === '/') return '/';
  const collapsed = trimmed.replace(/\/+$/, '');
  return `${collapsed}/`;
}

/**
 * Validate and normalize a manifest-relative POSIX file path.
 * Rejects empty strings, absolute paths, Windows drive letters / protocols,
 * empty segments (`//`), `.` and `..` traversal segments, and null bytes.
 */
export function normalizeManifestRelativePath(rawPath: string): string | null {
  if (typeof rawPath !== 'string') return null;
  const trimmed = rawPath.trim();
  if (trimmed.length === 0 || trimmed.includes('\0')) return null;

  const posix = trimmed.replace(/\\/g, '/');
  if (posix.startsWith('/') || posix.endsWith('/') || posix.includes(':')) {
    return null;
  }

  const segments = posix.split('/');
  if (segments.length === 0) return null;
  for (const segment of segments) {
    if (segment.length === 0 || segment === '.' || segment === '..') {
      return null;
    }
  }
  return segments.join('/');
}

export function buildBuiltInDemoAssetUrl(
  demoId: string,
  relativePath: string,
  baseUrl?: string,
): string {
  const normalizedBase = normalizeDemoBaseUrl(baseUrl);
  const normalizedId = normalizeManifestRelativePath(demoId);
  if (!normalizedId || normalizedId.includes('/')) {
    throw new BuiltInDemoLoadError(
      'unknown-demo',
      `Invalid built-in demo identifier: "${demoId}".`,
    );
  }
  const normalizedRel = normalizeManifestRelativePath(relativePath);
  if (!normalizedRel) {
    throw new BuiltInDemoLoadError(
      'invalid-manifest',
      `Invalid built-in demo relative asset path: "${relativePath}".`,
    );
  }
  const encodedRel = normalizedRel
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `${normalizedBase}samples/${encodeURIComponent(normalizedId)}/${encodedRel}`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readNonEmptyString(
  record: Record<string, unknown>,
  field: string,
): string {
  const value = record[field];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new BuiltInDemoLoadError(
      'invalid-manifest',
      `Built-in demo manifest field "${field}" must be a non-empty string.`,
    );
  }
  return value.trim();
}

/**
 * Strictly validate a parsed JSON payload against the `BuiltInProjectDemoManifest` contract.
 */
export function parseBuiltInDemoManifest(
  raw: unknown,
  expectedDemoId?: string,
): BuiltInProjectDemoManifest {
  if (!isPlainRecord(raw)) {
    throw new BuiltInDemoLoadError(
      'invalid-manifest',
      'Built-in demo manifest must be a JSON object.',
    );
  }

  const id = readNonEmptyString(raw, 'id');
  const normalizedId = normalizeManifestRelativePath(id);
  if (!normalizedId || normalizedId.includes('/')) {
    throw new BuiltInDemoLoadError(
      'invalid-manifest',
      `Built-in demo manifest "id" is not a valid single-segment identifier: "${id}".`,
    );
  }
  if (expectedDemoId !== undefined && normalizedId !== expectedDemoId) {
    throw new BuiltInDemoLoadError(
      'invalid-manifest',
      `Built-in demo manifest "id" mismatch: expected "${expectedDemoId}", received "${normalizedId}".`,
    );
  }

  const name = readNonEmptyString(raw, 'name');
  let overviewName: string | undefined;
  if (raw.overviewName !== undefined) {
    if (
      typeof raw.overviewName !== 'string' ||
      raw.overviewName.trim().length === 0
    ) {
      throw new BuiltInDemoLoadError(
        'invalid-manifest',
        'Built-in demo manifest "overviewName" must be a non-empty string when provided.',
      );
    }
    overviewName = raw.overviewName.trim();
  }
  const description = readNonEmptyString(raw, 'description');

  const rawDefaultPath = readNonEmptyString(raw, 'defaultStructurePath');
  const defaultStructurePath = normalizeManifestRelativePath(rawDefaultPath);
  if (!defaultStructurePath) {
    throw new BuiltInDemoLoadError(
      'invalid-manifest',
      `Built-in demo manifest "defaultStructurePath" is invalid: "${rawDefaultPath}".`,
    );
  }

  let defaultElectronicGroupHint: string | undefined;
  if (raw.defaultElectronicGroupHint !== undefined) {
    if (
      typeof raw.defaultElectronicGroupHint !== 'string' ||
      raw.defaultElectronicGroupHint.trim().length === 0
    ) {
      throw new BuiltInDemoLoadError(
        'invalid-manifest',
        'Built-in demo manifest "defaultElectronicGroupHint" must be a non-empty string when provided.',
      );
    }
    defaultElectronicGroupHint = raw.defaultElectronicGroupHint.trim();
  }

  if (!Array.isArray(raw.files) || raw.files.length === 0) {
    throw new BuiltInDemoLoadError(
      'invalid-manifest',
      'Built-in demo manifest "files" must be a non-empty array of relative file paths.',
    );
  }

  const seenPaths = new Set<string>();
  const normalizedFiles: string[] = [];
  for (const item of raw.files) {
    if (typeof item !== 'string') {
      throw new BuiltInDemoLoadError(
        'invalid-manifest',
        'Every entry in built-in demo manifest "files" must be a string.',
      );
    }
    const normalized = normalizeManifestRelativePath(item);
    if (!normalized) {
      throw new BuiltInDemoLoadError(
        'invalid-manifest',
        `Built-in demo manifest contains an unsafe or invalid file path: "${item}".`,
      );
    }
    if (seenPaths.has(normalized)) {
      throw new BuiltInDemoLoadError(
        'invalid-manifest',
        `Built-in demo manifest contains a duplicate file path: "${normalized}".`,
      );
    }
    seenPaths.add(normalized);
    normalizedFiles.push(normalized);
  }

  if (!seenPaths.has(defaultStructurePath)) {
    throw new BuiltInDemoLoadError(
      'invalid-manifest',
      `Built-in demo manifest "defaultStructurePath" ("${defaultStructurePath}") is not listed in "files".`,
    );
  }

  return {
    id: normalizedId,
    name,
    ...(overviewName !== undefined ? { overviewName } : {}),
    description,
    defaultStructurePath,
    ...(defaultElectronicGroupHint !== undefined ? { defaultElectronicGroupHint } : {}),
    files: normalizedFiles,
  };
}

function createAbortError(url: string, timedOut: boolean): BuiltInDemoLoadError {
  if (timedOut) {
    return new BuiltInDemoLoadError(
      'timeout',
      `Timed out while fetching built-in demo asset: ${url}`,
      { url },
    );
  }
  return new BuiltInDemoLoadError(
    'aborted',
    `Aborted fetching built-in demo asset: ${url}`,
    { url },
  );
}

function isAbortLikeError(err: unknown): boolean {
  if (err instanceof BuiltInDemoLoadError) {
    return err.code === 'aborted' || err.code === 'timeout';
  }
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name?: unknown }).name === 'AbortError'
  );
}

function attachWebkitRelativePath(file: File, relativePath: string): File {
  Object.defineProperty(file, 'webkitRelativePath', {
    value: relativePath,
    configurable: true,
    enumerable: true,
  });
  return file;
}

/**
 * Fetch a built-in VASP demo manifest and all referenced files concurrently,
 * wrapping each response as a `File` with `webkitRelativePath = "${demoId}/${relPath}"`
 * so it flows seamlessly into `collectFilesFromList -> scanProjectFiles -> buildElectronicGroups`.
 */
export async function fetchBuiltInProjectDemoFiles(
  demoId: string,
  baseUrl?: string,
  options?: FetchBuiltInDemoOptions,
): Promise<FetchedBuiltInProjectDemo> {
  const fetchFn = options?.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    throw new BuiltInDemoLoadError(
      'network-error',
      'Fetch API is unavailable in the current runtime environment.',
    );
  }

  const manifestUrl = buildBuiltInDemoAssetUrl(demoId, 'manifest.json', baseUrl);
  const timeoutMs = options?.timeoutMs ?? DEFAULT_BUILT_IN_DEMO_FETCH_TIMEOUT_MS;
  const externalSignal = options?.signal;

  if (externalSignal?.aborted) {
    throw createAbortError(manifestUrl, false);
  }

  const controller = new AbortController();
  let timedOut = false;

  const handleExternalAbort = () => {
    controller.abort();
  };
  externalSignal?.addEventListener('abort', handleExternalAbort, { once: true });

  const timerId =
    Number.isFinite(timeoutMs) && timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  const fetchChecked = async (url: string): Promise<Response> => {
    if (controller.signal.aborted) {
      throw createAbortError(url, timedOut);
    }
    let response: Response;
    try {
      response = await fetchFn(url, { signal: controller.signal });
    } catch (err) {
      if (controller.signal.aborted || isAbortLikeError(err)) {
        throw createAbortError(url, timedOut);
      }
      throw new BuiltInDemoLoadError(
        'network-error',
        `Network error while fetching built-in demo asset "${url}": ${
          err instanceof Error ? err.message : String(err)
        }`,
        { url, cause: err },
      );
    }

    if (!response.ok) {
      throw new BuiltInDemoLoadError(
        'http-error',
        `Failed to fetch built-in demo asset "${url}" (HTTP ${response.status}).`,
        { status: response.status, url },
      );
    }
    return response;
  };

  try {
    const manifestRes = await fetchChecked(manifestUrl);
    let rawManifest: unknown;
    try {
      rawManifest = await manifestRes.json();
    } catch (err) {
      if (controller.signal.aborted || isAbortLikeError(err)) {
        throw createAbortError(manifestUrl, timedOut);
      }
      throw new BuiltInDemoLoadError(
        'invalid-manifest',
        `Failed to parse built-in demo manifest JSON from "${manifestUrl}".`,
        { url: manifestUrl, cause: err },
      );
    }

    const manifest = parseBuiltInDemoManifest(rawManifest, demoId);

    const files = await Promise.all(
      manifest.files.map(async (relPath) => {
        const assetUrl = buildBuiltInDemoAssetUrl(manifest.id, relPath, baseUrl);
        const assetRes = await fetchChecked(assetUrl);
        let buffer: ArrayBuffer;
        try {
          buffer = await assetRes.arrayBuffer();
        } catch (err) {
          if (controller.signal.aborted || isAbortLikeError(err)) {
            throw createAbortError(assetUrl, timedOut);
          }
          throw new BuiltInDemoLoadError(
            'network-error',
            `Failed to read response body for built-in demo asset "${assetUrl}".`,
            { url: assetUrl, cause: err },
          );
        }

        const segments = relPath.split('/');
        const fileName = segments[segments.length - 1] ?? relPath;
        const file = new File([buffer], fileName, {
          type: 'application/octet-stream',
        });
        return attachWebkitRelativePath(file, `${manifest.id}/${relPath}`);
      }),
    );

    return { manifest, files };
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
    externalSignal?.removeEventListener('abort', handleExternalAbort);
  }
}

/**
 * Pure 4-layer cold-start anti-overwrite guard evaluator.
 * Auto-loading is permitted only when hydration is complete, no active or
 * registered user project exists, no concurrent user import occurred, and
 * the workspace still holds the single untouched default sample tab.
 */
export function evaluateColdStartDemoGuard(
  input: ColdStartDemoGuardInput,
): ColdStartDemoGuardResult {
  if (input.isHydrating) {
    return { allowed: false, reason: 'hydrating' };
  }
  if (input.hasActiveProject) {
    return { allowed: false, reason: 'active-project-exists' };
  }
  if (input.registeredProjectCount > 0) {
    return { allowed: false, reason: 'registered-projects-exist' };
  }
  if (!input.importSeqUnchanged) {
    return { allowed: false, reason: 'import-seq-changed' };
  }
  if (!input.isSingleUntouchedDefaultTab || input.liveActive3DDirty) {
    return { allowed: false, reason: 'tab-modified' };
  }
  return { allowed: true };
}

/**
 * Resolve the calculation tree node and file path for a manifest's `defaultStructurePath`.
 */
export function resolveBuiltInDemoStructureTarget(
  index: ProjectIndex,
  defaultStructurePath: string,
): { readonly nodeId: string; readonly filePath: string } | null {
  const normalizedTarget = normalizeManifestRelativePath(defaultStructurePath);
  if (!normalizedTarget) return null;

  const findExact = (
    nodes: readonly ProjectTreeNode[],
  ): { readonly nodeId: string; readonly filePath: string } | null => {
    for (const node of nodes) {
      if (node.calculation) {
        const matched =
          node.calculation.structureFiles.find(
            (entry) => entry.relativePath === normalizedTarget,
          ) ??
          node.calculation.files.find(
            (entry) => entry.relativePath === normalizedTarget,
          ) ??
          null;
        if (matched) {
          return { nodeId: node.id, filePath: matched.relativePath };
        }
      }
      if (node.children.length > 0) {
        const nested = findExact(node.children);
        if (nested) return nested;
      }
    }
    return null;
  };

  return findExact(index.rootNodes);
}

/**
 * Fallback resolver when switching to Band & DOS view for a built-in demo project
 * with an optional `defaultElectronicGroupHint`.
 */
export function resolveBuiltInDemoElectronicGroup(
  groups: readonly ElectronicGroup[],
  hint?: string | null,
): ElectronicGroup | null {
  if (groups.length === 0) return null;
  const trimmedHint = hint?.trim().toLowerCase() ?? '';
  if (trimmedHint.length > 0) {
    const exactMatch =
      groups.find(
        (group) =>
          group.id.toLowerCase() === trimmedHint ||
          group.displayName.toLowerCase() === trimmedHint ||
          (group.containerNodeId?.toLowerCase() ?? '') === trimmedHint ||
          (group.bandNodeId?.toLowerCase() ?? '') === trimmedHint ||
          (group.dosNodeId?.toLowerCase() ?? '') === trimmedHint,
      ) ?? null;
    if (exactMatch) return exactMatch;

    const partialMatch =
      groups.find(
        (group) =>
          group.id.toLowerCase().includes(trimmedHint) ||
          group.displayName.toLowerCase().includes(trimmedHint),
      ) ?? null;
    if (partialMatch) return partialMatch;
  }

  return groups.find((group) => group.tier === 'primary') ?? groups[0] ?? null;
}
