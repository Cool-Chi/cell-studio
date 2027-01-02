import {
  resolveReferenceFermi,
  type BandStructureData,
  type DosData,
  type ProjectedBandData,
  type ResolvedFermiResult,
  type UnfoldedBandData,
  type UnfoldingDiagnostics,
  type UnfoldingKpointsMetadata,
  type WavecarMode,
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
  type UnfoldingKPathSpec,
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
  const outcarEntries = bundle.fermiCandidates
    .filter((c) => c.kind === 'outcar')
    .map((c) => c.source.entry);
  return [
    bundle.eigenval?.entry,
    bundle.procar?.entry,
    bundle.kpoints?.entry,
    bundle.doscar?.entry,
    bundle.bandStructureFile?.entry,
    bundle.dosStructureFile?.entry,
    ...outcarEntries,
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
  push('wavecar', bundle.wavecar?.entry);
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
    doscarFile: null,
    doscarProjectSource: null,
    doscarIsSibling: false,
    doscarMeta: null,
    doscarData: null,
    doscarContextKey: null,
    outcarFermi: null,
    outcarIsSibling: false,
    outcarIsNonCollinear: null,
    outcarMeta: null,
    outcarNoFermiWarningName: null,
    pendingUncachedOutcar: null,
    structure: null,
    structureMeta: null,
    procarFile: null,
    procarProjectSource: null,
    procarMeta: null,
    procarProjected: null,
    procarBandStructure: null,
    procarContextKey: null,
    unfoldingKpointsMeta: null,
    wavecarFile: null,
    wavecarMeta: null,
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
  if (matchesVaspFileRole(lower, 'wavecar')) return 'wavecar';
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
  const combined: string[] = [];
  const seen = new Set<string>();
  const appendList = (list: readonly string[] | undefined): void => {
    if (!list) return;
    for (const raw of list) {
      const sp = raw.trim();
      if (!sp || seen.has(sp)) continue;
      seen.add(sp);
      combined.push(sp);
    }
  };

  if (projected && projected.speciesNames.length > 0) {
    appendList(projected.speciesNames);
  }
  if (dos && dos.hasPartial && dos.speciesNames.length > 0) {
    appendList(dos.speciesNames);
  }

  if (combined.length === 0) return [];
  const concrete = combined.filter((sp) => sp !== 'All');
  return concrete.length > 0 ? concrete : ['All'];
}

export function extractAvailableOrbitals(
  projected: ProjectedBandData | null,
  dos: DosData | null,
): readonly string[] {
  const combined: string[] = [];
  const seen = new Set<string>();
  const appendList = (list: readonly string[] | undefined): void => {
    if (!list) return;
    for (const raw of list) {
      const orb = raw.trim();
      if (!orb || orb === 'tot' || seen.has(orb)) continue;
      seen.add(orb);
      combined.push(orb);
    }
  };

  if (projected && projected.orbitalLabels.length > 0) {
    appendList(projected.orbitalLabels);
  }
  if (dos && dos.hasPartial && dos.orbitalLabels.length > 0) {
    appendList(dos.orbitalLabels);
  }

  return combined;
}

export function filterRemainingUncachedFiles(
  currentUncached: readonly ElectronicLoadedFileItem[],
  stash: ElectronicRawStash,
): ElectronicLoadedFileItem[] {
  return currentUncached.filter((item) => {
    if (item.role === 'procar' && stash.procarFile) return false;
    if (item.role === 'outcar' && stash.outcarFermi !== null) return false;
    if (item.role === 'doscar' && (stash.doscarFile !== null || stash.doscarData !== null)) {
      return false;
    }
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
    readonly unfoldingKpointsMeta?: UnfoldingKpointsMetadata | null;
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
  readonly unfoldingKpointsMeta?: UnfoldingKpointsMetadata | null;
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
    unfoldingKpointsMeta,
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
    {
      band,
      projected,
      dos,
      fermi: autoFermi,
      ...(unfoldingKpointsMeta !== undefined ? { unfoldingKpointsMeta } : {}),
      structureFormula,
    },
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

export function deriveFallbackUnfoldingDiagnostics(
  unfolded: UnfoldedBandData,
): UnfoldingDiagnostics {
  let matchedKpoints = 0;
  let missingKpoints = 0;
  for (let i = 0; i < unfolded.primToSuperKIndex.length; i++) {
    if ((unfolded.primToSuperKIndex[i] ?? -1) >= 0) {
      matchedKpoints++;
    } else {
      missingKpoints++;
    }
  }
  const wavecarMode: WavecarMode = unfolded.isSpinorSoc
    ? 'soc'
    : unfolded.isGammaOnly
      ? 'gamma'
      : 'standard';

  return {
    warnings: [],
    matchedKpoints,
    missingKpoints,
    timeReversalKpoints: 0,
    wavecarMode,
    gammaHalfAxis: unfolded.gammaHalfAxis,
  };
}

export interface GuardedUnfoldedCacheReadResult {
  readonly status: 'hit' | 'miss' | 'aborted';
  readonly unfolded?: UnfoldedBandData;
  readonly diagnostics?: UnfoldingDiagnostics;
}

function normalizeUnfoldingCoordForHash(value: number): string {
  if (!Number.isFinite(value)) return 'NaN';
  const cleaned = Math.abs(value) < 1e-12 ? 0 : value;
  return cleaned.toFixed(6).replace(/\.?0+$/, '');
}

/**
 * Deterministic compact hash for primitive k-path specification used in `computeUnfoldedCacheKey`.
 */
export function computeUnfoldingPathHash(kpathSpec: UnfoldingKPathSpec): string {
  const vertexKey = kpathSpec.vertices
    .map(
      (v) =>
        `${v.breakBefore ? '|' : ''}${v.label.trim()}:${normalizeUnfoldingCoordForHash(v.frac[0])},${normalizeUnfoldingCoordForHash(v.frac[1])},${normalizeUnfoldingCoordForHash(v.frac[2])}`,
    )
    .join(';');
  const gammaKey = kpathSpec.gammaHalfAxis ?? 'auto';
  const scfOffset = kpathSpec.scfKpointOffset ?? 0;
  const canonical = `n=${Math.floor(kpathSpec.pointsPerSegment)}|g=${gammaKey}|scf=${scfOffset}|v=${vertexKey}`;
  // 32-bit FNV-1a hash formatted as base36 for compact deterministic keys
  let hash = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i++) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `kp_${(hash >>> 0).toString(36)}_${kpathSpec.vertices.length}x${Math.floor(kpathSpec.pointsPerSegment)}`;
}

export function formatUnfoldingEnergyWindowKey(
  energyWindowRel: readonly [number, number] | null | undefined,
): string {
  if (!energyWindowRel) return 'all';
  const lo = Number.isFinite(energyWindowRel[0]) ? energyWindowRel[0].toFixed(4) : 'NaN';
  const hi = Number.isFinite(energyWindowRel[1]) ? energyWindowRel[1].toFixed(4) : 'NaN';
  return `[${lo},${hi}]`;
}

export function collectUnfoldingSourcePaths(
  bundle: ResolvedElectronicBundle | null,
  wavecarRelativePath: string | null | undefined,
): string[] {
  const paths: string[] = [];
  const seen = new Set<string>();
  const addPath = (path: string | null | undefined) => {
    if (!path) return;
    const clean = path.trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    paths.push(clean);
  };
  addPath(wavecarRelativePath);
  addPath(bundle?.wavecar?.entry.relativePath);
  addPath(bundle?.kpoints?.entry.relativePath);
  addPath(bundle?.bandStructureFile?.entry.relativePath);
  return paths;
}

/**
 * Cache-First lookup for a standalone `UnfoldedBandData` entry in `electronic_cache`,
 * guarded by `electronicCacheGuard` (DW-03). Never caches or reads raw WAVECAR bytes.
 */
export async function tryReadGuardedUnfoldedCache(params: {
  readonly cacheKey: string;
  readonly bypassCache: boolean;
  readonly cacheSourcePaths: readonly string[];
  readonly guard: ElectronicCacheGuard | undefined;
  readonly cacheOptions: ElectronicCacheOptions | undefined;
  readonly isStale: () => boolean;
}): Promise<GuardedUnfoldedCacheReadResult> {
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

  if (!cacheMutatedDuringLookup && cached.data?.unfolded) {
    return {
      status: 'hit',
      unfolded: cached.data.unfolded,
      diagnostics:
        cached.data.unfoldingDiagnostics ??
        deriveFallbackUnfoldingDiagnostics(cached.data.unfolded),
    };
  }
  return { status: 'miss' };
}

/**
 * Guarded Write-Through persistence for compressed `UnfoldedBandData` in `electronic_cache`.
 * Strictly stores only compressed unfolded weights (zero raw WAVECAR bytes) and enforces
 * `DW-03` write-through epoch validation against `sourcePaths` (including `wavecarRelativePath`).
 */
export function writeThroughGuardedUnfoldedCache(params: {
  readonly cacheKey: string | null;
  readonly cacheSourcePaths: readonly string[];
  readonly cacheWriteStartEpoch: number;
  readonly guard: ElectronicCacheGuard | undefined;
  readonly cacheOptions: ElectronicCacheOptions | undefined;
  readonly unfolded: UnfoldedBandData;
  readonly unfoldingDiagnostics?: UnfoldingDiagnostics | null;
  readonly structureFormula: string | null;
}): void {
  const {
    cacheKey,
    cacheSourcePaths,
    cacheWriteStartEpoch,
    guard,
    cacheOptions,
    unfolded,
    unfoldingDiagnostics,
    structureFormula,
  } = params;

  const mutatedDuringCompute =
    cacheSourcePaths.length > 0 &&
    guard !== undefined &&
    guard.hasPathMutatedSince(cacheSourcePaths, cacheWriteStartEpoch);

  if (!cacheKey || mutatedDuringCompute) return;

  void saveElectronicCacheEntry(
    cacheKey,
    {
      band: null,
      projected: null,
      dos: null,
      fermi: null,
      unfolded,
      ...(unfoldingDiagnostics !== undefined ? { unfoldingDiagnostics } : {}),
      structureFormula,
    },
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

/**
 * Lightweight adapter presenting `UnfoldedBandData` (primitive k-path dimensions) as a
 * `BandStructureData` view so `computeBandGap` evaluates spectral weights 1:1 per band/k-point.
 */
export function buildUnfoldedBandGapAdapter(
  unfolded: UnfoldedBandData,
): BandStructureData {
  return {
    spinMode: unfolded.spinMode,
    nKpoints: unfolded.nPrimKpoints,
    nBands: unfolded.nSuperBands,
    nElectrons: null,
    kPointsFrac: unfolded.kPointsPrimFrac,
    kDistances: unfolded.kDistances,
    segmentBreaks: unfolded.segmentBreaks,
    ticks: unfolded.ticks,
    energiesUp: unfolded.energiesUp,
    energiesDown: unfolded.energiesDown,
    occupationsUp: null,
    occupationsDown: null,
    reciprocalCorrected: true,
  };
}
