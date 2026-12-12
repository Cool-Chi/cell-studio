import {
  resolveReferenceFermi,
  type BandStructureData,
  type DosData,
  type ProjectedBandData,
  type ResolvedFermiResult,
} from '../../analysis/electronic';
import { parsePoscar, type StructureState } from '../../core';
import type { TranslateFn } from '../../i18n';
import { detectImportFormat, parseCif, parseXyz } from '../../io';
import {
  applyManualGroupOverride,
  buildElectronicCacheKey,
  buildElectronicGroups,
  loadElectronicCacheEntry,
  saveElectronicCacheEntry,
  type ElectronicCacheOptions,
  type ElectronicGroup,
  type ElectronicGroupOverride,
  type ProjectIndex,
  type ResolvedElectronicBundle,
} from '../../project';
import type { ElectronicCacheGuard } from '../project/projectWorkspaceTypes';
import {
  EMPTY_FERMI,
  OUTCAR_TAIL_BYTES,
  type ElectronicFermiMode,
  type ElectronicFileRoleKey,
  type ElectronicLoadedFileItem,
  type ElectronicRawStash,
  type RawFermiInputs,
} from './electronicWorkspaceTypes';

export function makeLoadedFileMeta(
  role: ElectronicFileRoleKey,
  entry: {
    readonly name: string;
    readonly relativePath: string;
    readonly size: number;
    readonly sizeKnown?: boolean;
  },
): ElectronicLoadedFileItem {
  return {
    role,
    name: entry.name,
    path: entry.relativePath,
    size: entry.size,
    ...(entry.sizeKnown !== undefined ? { sizeKnown: entry.sizeKnown } : {}),
    status: 'loaded',
  };
}

export function resolveEffectiveElectronicGroups(
  projectIndex: ProjectIndex | null,
  providedElectronicGroups: readonly ElectronicGroup[] | undefined,
  groupOverrides: Readonly<Record<string, ElectronicGroupOverride>> | undefined,
): readonly ElectronicGroup[] {
  if (!projectIndex) return [];
  if (providedElectronicGroups) return providedElectronicGroups;
  const base = buildElectronicGroups(projectIndex);
  if (!groupOverrides || Object.keys(groupOverrides).length === 0) return base;
  return base.map((g) => {
    const ov = groupOverrides[g.id];
    return ov ? applyManualGroupOverride(g, ov, projectIndex) : g;
  });
}

type BundleTrackedEntry = {
  readonly relativePath: string;
  readonly size: number;
  readonly lastModified?: number;
};

function getBundleCoreEntries(bundle: ResolvedElectronicBundle): readonly (BundleTrackedEntry | undefined)[] {
  const outcarCandidate = bundle.fermiCandidates.find((c) => c.kind === 'outcar');
  return [
    bundle.eigenval?.entry,
    bundle.procar?.entry,
    bundle.kpoints?.entry,
    bundle.doscar?.entry,
    bundle.bandStructureFile?.entry,
    bundle.dosStructureFile?.entry,
    outcarCandidate?.source.entry,
    bundle.primaryFermiCandidate?.source.entry,
  ];
}

export function collectBundleSourcePaths(bundle: ResolvedElectronicBundle | null): string[] {
  if (!bundle) return [];
  const paths: string[] = [];
  const seen = new Set<string>();
  const addPath = (path: string | undefined | null) => {
    if (!path || seen.has(path)) return;
    seen.add(path);
    paths.push(path);
  };
  for (const entry of getBundleCoreEntries(bundle)) addPath(entry?.relativePath);
  for (const paired of bundle.pairedFiles) addPath(paired.entry.relativePath);
  return paths;
}

export function computeBundleCacheKey(
  bundle: ResolvedElectronicBundle,
  options?: {
    readonly projectId?: string | null;
    readonly stablePathsOnly?: boolean;
  },
): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  const stablePathsOnly = Boolean(options?.stablePathsOnly);
  for (const entry of getBundleCoreEntries(bundle)) {
    if (!entry || seen.has(entry.relativePath)) continue;
    seen.add(entry.relativePath);
    parts.push(
      stablePathsOnly
        ? entry.relativePath
        : `${entry.relativePath}:${entry.size}:${entry.lastModified ?? 0}`,
    );
  }
  parts.sort();
  const projectPrefix =
    stablePathsOnly && options?.projectId ? `${options.projectId}::` : '';
  return buildElectronicCacheKey(bundle.groupId, `${projectPrefix}${parts.join('|')}`);
}

export function buildLoadedFilesFromBundle(
  bundle: ResolvedElectronicBundle,
): ElectronicLoadedFileItem[] {
  const items: ElectronicLoadedFileItem[] = [];
  const seen = new Set<string>();
  const push = (
    role: ElectronicFileRoleKey,
    entry:
      | {
          readonly name: string;
          readonly relativePath: string;
          readonly size: number;
          readonly sizeKnown?: boolean;
        }
      | null
      | undefined,
  ) => {
    if (!entry || seen.has(`${role}:${entry.relativePath}`)) return;
    seen.add(`${role}:${entry.relativePath}`);
    items.push(makeLoadedFileMeta(role, entry));
  };
  push('structure', bundle.bandStructureFile?.entry ?? bundle.dosStructureFile?.entry);
  push('kpoints', bundle.kpoints?.entry);
  push('eigenval', bundle.eigenval?.entry);
  push('procar', bundle.procar?.entry);
  push('doscar', bundle.doscar?.entry);
  const outcarCandidate = bundle.fermiCandidates.find((c) => c.kind === 'outcar');
  push('outcar', outcarCandidate?.source.entry);
  return items;
}

export function findMatchingGroupForNodeId(
  groups: readonly ElectronicGroup[],
  nodeId: string,
): ElectronicGroup | null {
  const exactId = groups.find((g) => g.id === nodeId);
  if (exactId) return exactId;

  const primaryContainer = groups.find(
    (g) => g.tier === 'primary' && g.containerNodeId === nodeId,
  );
  if (primaryContainer) return primaryContainer;

  const primaryMember = groups.find(
    (g) => g.tier === 'primary' && (g.bandNodeId === nodeId || g.dosNodeId === nodeId),
  );
  if (primaryMember) return primaryMember;

  const anyContainer = groups.find((g) => g.containerNodeId === nodeId);
  if (anyContainer) return anyContainer;

  return groups.find((g) => g.bandNodeId === nodeId || g.dosNodeId === nodeId) ?? null;
}

export function createEmptyStash(): ElectronicRawStash {
  return {
    eigenvalText: null,
    eigenvalMeta: null,
    kpointsText: null,
    kpointsMeta: null,
    doscarText: null,
    doscarIsSibling: false,
    doscarMeta: null,
    outcarFermi: null,
    outcarIsSibling: false,
    outcarMeta: null,
    structure: null,
    structureMeta: null,
    procarFile: null,
    procarProjectSource: null,
    procarMeta: null,
    procarProjected: null,
    procarBandStructure: null,
    procarContextKey: null,
  };
}

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function matchesVaspFileRole(lower: string, token: string): boolean {
  return (
    lower === token ||
    lower.startsWith(`${token}.`) ||
    lower.startsWith(`${token}_`) ||
    lower.startsWith(`${token}-`) ||
    lower.endsWith(`_${token}`) ||
    lower.endsWith(`-${token}`)
  );
}

export function classifyStandaloneFileRole(fileName: string): ElectronicFileRoleKey | null {
  const lower = fileName.trim().toLowerCase();
  if (!lower) return null;
  if (matchesVaspFileRole(lower, 'eigenval')) return 'eigenval';
  if (matchesVaspFileRole(lower, 'procar')) return 'procar';
  if (matchesVaspFileRole(lower, 'doscar')) return 'doscar';
  if (matchesVaspFileRole(lower, 'kpoints')) return 'kpoints';
  if (matchesVaspFileRole(lower, 'outcar')) return 'outcar';
  if (
    lower === 'poscar' ||
    lower === 'contcar' ||
    lower.startsWith('poscar') ||
    lower.startsWith('contcar') ||
    lower.endsWith('.vasp') ||
    lower.endsWith('.cif') ||
    lower.endsWith('.xyz') ||
    lower.endsWith('.extxyz')
  ) {
    return 'structure';
  }
  return null;
}

export function parseStructureTextSafe(
  text: string,
  fileName: string,
): StructureState | null {
  try {
    const format = detectImportFormat(text, fileName);
    if (format === 'cif') return parseCif(text).structure;
    if (format === 'xyz') return parseXyz(text, { vacuumPadding: 10 }).structure;
    return parsePoscar(text);
  } catch {
    return null;
  }
}

export async function readBrowserFileTailText(
  file: File,
  tailBytes: number = OUTCAR_TAIL_BYTES,
): Promise<string> {
  const start = Math.max(0, file.size - tailBytes);
  const raw = await file.slice(start, file.size).text();
  return stripBom(raw);
}

export function resolveWorkspaceFermi(
  rawFermiInputs: RawFermiInputs,
  vbmEnergy: number | null,
  manualEFermi: number | null,
  fermiMode: ElectronicFermiMode,
): ResolvedFermiResult {
  if (
    !rawFermiInputs.siblingDoscar &&
    !rawFermiInputs.siblingOutcar &&
    !rawFermiInputs.localDoscar &&
    !rawFermiInputs.localOutcar &&
    vbmEnergy === null &&
    manualEFermi === null
  ) {
    return EMPTY_FERMI;
  }
  return resolveReferenceFermi({
    ...rawFermiInputs,
    vbmEnergy,
    manualEFermi,
    preferredMode: fermiMode,
  });
}

export function buildRawFermiInputsFromStash(
  stash: ElectronicRawStash,
  nextDos: DosData | null,
): RawFermiInputs {
  const doscarLabel = stash.doscarMeta?.path ?? 'DOSCAR';
  const outcarLabel = stash.outcarMeta?.path ?? 'OUTCAR';
  return {
    siblingDoscar:
      nextDos && stash.doscarIsSibling ? { eFermi: nextDos.eFermi, label: doscarLabel } : null,
    siblingOutcar:
      stash.outcarFermi !== null && stash.outcarIsSibling
        ? { eFermi: stash.outcarFermi, label: outcarLabel }
        : null,
    localDoscar:
      nextDos && !stash.doscarIsSibling ? { eFermi: nextDos.eFermi, label: doscarLabel } : null,
    localOutcar:
      stash.outcarFermi !== null && !stash.outcarIsSibling
        ? { eFermi: stash.outcarFermi, label: outcarLabel }
        : null,
  };
}

export function buildRawFermiInputsFromCachedEntry(
  cachedFermi: ResolvedFermiResult | null | undefined,
  cachedDos: DosData | null,
  bundle: ResolvedElectronicBundle,
): RawFermiInputs {
  return {
    siblingDoscar:
      cachedFermi?.source === 'sibling-doscar' && cachedFermi.eFermi !== null
        ? { eFermi: cachedFermi.eFermi, label: cachedFermi.sourceLabel ?? 'DOSCAR' }
        : null,
    siblingOutcar:
      cachedFermi?.source === 'sibling-outcar' && cachedFermi.eFermi !== null
        ? { eFermi: cachedFermi.eFermi, label: cachedFermi.sourceLabel ?? 'OUTCAR' }
        : null,
    localDoscar:
      cachedFermi?.source === 'local-doscar' && cachedFermi.eFermi !== null
        ? { eFermi: cachedFermi.eFermi, label: cachedFermi.sourceLabel ?? 'DOSCAR' }
        : cachedDos && (!cachedFermi || cachedFermi.eFermi === null)
          ? {
              eFermi: cachedDos.eFermi,
              label: bundle.doscar?.entry.relativePath ?? 'DOSCAR',
            }
          : null,
    localOutcar:
      cachedFermi?.source === 'local-outcar' && cachedFermi.eFermi !== null
        ? { eFermi: cachedFermi.eFermi, label: cachedFermi.sourceLabel ?? 'OUTCAR' }
        : null,
  };
}

export function collectDosWarnings(dos: DosData | null, t: TranslateFn): string[] {
  if (!dos) return [];
  if (dos.partialTruncation) {
    return [
      t('runtime.electronicDoscarPartialTruncated', {
        parsed: dos.partialTruncation.parsedIonCount,
        expected: dos.partialTruncation.expectedIonCount,
      }),
    ];
  }
  if (dos.warnings && dos.warnings.length > 0) {
    return dos.warnings.map((w) => `DOSCAR: ${w}`);
  }
  return [];
}

export function extractSpeciesForChannels(
  projected: ProjectedBandData | null,
  dos: DosData | null,
): readonly string[] {
  if (projected && projected.speciesNames.length > 0) return projected.speciesNames;
  if (dos && dos.hasPartial && dos.speciesNames.length > 0) return dos.speciesNames;
  return [];
}

export function extractAvailableOrbitals(
  projected: ProjectedBandData | null,
  dos: DosData | null,
): readonly string[] {
  if (projected && projected.orbitalLabels.length > 0) return projected.orbitalLabels;
  if (dos && dos.hasPartial && dos.orbitalLabels.length > 0) return dos.orbitalLabels;
  return [];
}

export function filterRemainingUncachedFiles(
  currentUncached: readonly ElectronicLoadedFileItem[],
  stash: ElectronicRawStash,
): ElectronicLoadedFileItem[] {
  return currentUncached.filter((item) => {
    if (item.role === 'procar' && stash.procarFile) return false;
    if (item.role === 'outcar' && stash.outcarFermi !== null) return false;
    if (item.role === 'doscar' && stash.doscarText !== null) return false;
    if (item.role === 'eigenval' && stash.eigenvalText !== null) return false;
    if (item.role === 'kpoints' && stash.kpointsText !== null) return false;
    if (item.role === 'structure' && stash.structure !== null) return false;
    return true;
  });
}

export interface GuardedCacheReadResult {
  readonly status: 'hit' | 'miss' | 'aborted';
  readonly data?: {
    readonly band: BandStructureData | null;
    readonly projected: ProjectedBandData | null;
    readonly dos: DosData | null;
    readonly fermi: ResolvedFermiResult | null;
    readonly structureFormula?: string | null;
  };
}

/**
 * Universal Cache-First binary lookup guarded by `electronicCacheGuard` (DW-03).
 */
export async function tryReadGuardedElectronicCache(params: {
  readonly cacheKey: string;
  readonly bypassCache: boolean;
  readonly cacheSourcePaths: readonly string[];
  readonly guard: ElectronicCacheGuard | undefined;
  readonly cacheOptions: ElectronicCacheOptions | undefined;
  readonly isStale: () => boolean;
}): Promise<GuardedCacheReadResult> {
  const { cacheKey, bypassCache, cacheSourcePaths, guard, cacheOptions, isStale } = params;
  const cacheLookupEpoch = guard?.captureReadEpoch() ?? 0;
  const hasDirtyInvalidated = guard?.hasDirtyInvalidatedPath(cacheSourcePaths) ?? false;

  if (!cacheKey || bypassCache || hasDirtyInvalidated) {
    return { status: 'miss' };
  }

  const cached = await loadElectronicCacheEntry(cacheKey, cacheOptions);
  if (isStale()) return { status: 'aborted' };

  const cacheMutatedDuringLookup =
    guard !== undefined &&
    (guard.hasDirtyInvalidatedPath(cacheSourcePaths) ||
      guard.hasPathMutatedSince(cacheSourcePaths, cacheLookupEpoch));

  if (
    !cacheMutatedDuringLookup &&
    cached.data &&
    (cached.data.band !== null || cached.data.dos !== null)
  ) {
    return { status: 'hit', data: cached.data };
  }
  return { status: 'miss' };
}

/**
 * Universal Write-Through binary cache write guarded by `electronicCacheGuard` (DW-03).
 * Never stores raw PROCAR/OUTCAR; skips write when source files mutated during read.
 */
export function writeThroughGuardedElectronicCache(params: {
  readonly cacheKey: string | null;
  readonly promptPartialUncached: boolean;
  readonly cacheSourcePaths: readonly string[];
  readonly cacheWriteStartEpoch: number;
  readonly guard: ElectronicCacheGuard | undefined;
  readonly cacheOptions: ElectronicCacheOptions | undefined;
  readonly band: BandStructureData | null;
  readonly projected: ProjectedBandData | null;
  readonly dos: DosData | null;
  readonly rawFermiInputs: RawFermiInputs;
  readonly structureFormula: string | null;
}): void {
  const {
    cacheKey,
    promptPartialUncached,
    cacheSourcePaths,
    cacheWriteStartEpoch,
    guard,
    cacheOptions,
    band,
    projected,
    dos,
    rawFermiInputs,
    structureFormula,
  } = params;

  const mutatedDuringRead =
    cacheSourcePaths.length > 0 &&
    guard !== undefined &&
    guard.hasPathMutatedSince(cacheSourcePaths, cacheWriteStartEpoch);

  if (!cacheKey || promptPartialUncached || mutatedDuringRead) return;

  const autoFermi = resolveReferenceFermi({ ...rawFermiInputs, preferredMode: 'auto' });

  void saveElectronicCacheEntry(
    cacheKey,
    { band, projected, dos, fermi: autoFermi, structureFormula },
    {
      ...cacheOptions,
      ...(cacheSourcePaths.length > 0 ? { sourcePaths: cacheSourcePaths } : {}),
    },
  )
    .then((saveResult) => {
      if (saveResult.saved && cacheSourcePaths.length > 0) {
        guard?.markPathsRevalidated(cacheSourcePaths, cacheWriteStartEpoch);
      }
    })
    .catch(() => {});
}
