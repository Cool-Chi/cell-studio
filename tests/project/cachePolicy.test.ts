import { describe, expect, it } from 'vitest';
import {
  MAX_ELECTRONIC_CACHE_TOTAL_BYTES,
  MAX_GLOBAL_ELECTRONIC_CACHE_BYTES,
  MAX_GLOBAL_PROJECT_CACHE_BYTES,
  MAX_PROJECT_CACHE_BYTES,
  buildNamespacedFileKey,
  computeDynamicElectronicCacheBudget,
  computeDynamicFileCacheBudget,
  inferFileCacheTier,
  parseNamespacedFileKey,
  planCrossProjectCombinedEvictions,
  planCrossProjectElectronicEvictions,
  planCrossProjectFileEvictions,
  type ElectronicCacheEntrySummary,
  type MultiProjectFileSummary,
  type ProjectRegistryEntry,
} from '../../src/project';

const MB = 1024 * 1024;

function makeRegistryEntry(
  projectId: string,
  lastOpenedAt: number,
): ProjectRegistryEntry {
  return {
    projectId,
    name: projectId,
    sourceKind: 'folder-upload',
    createdAt: lastOpenedAt - 1000,
    lastOpenedAt,
    fileCount: 4,
    nodeCount: 2,
    cachedFileBytes: 0,
    cachedElectronicBytes: 0,
    hasPersistedHandle: false,
    rootPathLabel: projectId,
  };
}

describe('Phase 1: Dynamic cache quota formulas and cross-project LRU eviction policy', () => {
  it('computes dynamic file cache budget with 50 MB base, 250 MB global cap, and 25% free space clamping', () => {
    expect(MAX_PROJECT_CACHE_BYTES).toBe(50 * MB);
    expect(MAX_GLOBAL_PROJECT_CACHE_BYTES).toBe(250 * MB);

    // Without storage estimate: min(max(1, projectCount) * 50 MB, 250 MB)
    expect(computeDynamicFileCacheBudget(0, null)).toBe(50 * MB);
    expect(computeDynamicFileCacheBudget(1, null)).toBe(50 * MB);
    expect(computeDynamicFileCacheBudget(3, null)).toBe(150 * MB);
    expect(computeDynamicFileCacheBudget(5, null)).toBe(250 * MB);
    expect(computeDynamicFileCacheBudget(12, null)).toBe(250 * MB);

    // With generous free quota (4 GB remaining -> 25% = 1 GB > 250 MB): stays at scaledCap
    expect(
      computeDynamicFileCacheBudget(4, { usage: 100 * MB, quota: 4196 * MB }),
    ).toBe(200 * MB);

    // With tight remaining quota (400 MB remaining -> 25% = 100 MB < 200 MB): clamped to 100 MB
    expect(
      computeDynamicFileCacheBudget(4, { usage: 600 * MB, quota: 1000 * MB }),
    ).toBe(100 * MB);

    // Zero remaining quota clamps cleanly to 0
    expect(
      computeDynamicFileCacheBudget(3, { usage: 500 * MB, quota: 400 * MB }),
    ).toBe(0);
  });

  it('computes dynamic electronic cache budget with 80 MB base, 320 MB global cap, and 25% free space clamping', () => {
    expect(MAX_ELECTRONIC_CACHE_TOTAL_BYTES).toBe(80 * MB);
    expect(MAX_GLOBAL_ELECTRONIC_CACHE_BYTES).toBe(320 * MB);

    // Without storage estimate: min(max(1, projectCount) * 80 MB, 320 MB)
    expect(computeDynamicElectronicCacheBudget(0, null)).toBe(80 * MB);
    expect(computeDynamicElectronicCacheBudget(1, null)).toBe(80 * MB);
    expect(computeDynamicElectronicCacheBudget(3, null)).toBe(240 * MB);
    expect(computeDynamicElectronicCacheBudget(4, null)).toBe(320 * MB);
    expect(computeDynamicElectronicCacheBudget(10, null)).toBe(320 * MB);

    // Tight remaining quota (600 MB remaining -> 25% = 150 MB < 320 MB)
    expect(
      computeDynamicElectronicCacheBudget(6, { usage: 400 * MB, quota: 1000 * MB }),
    ).toBe(150 * MB);
  });

  it('round-trips namespaced file keys and infers cache tiers accurately', () => {
    const key = buildNamespacedFileKey('proj-alpha', './relax\\CONTCAR');
    expect(key).toBe('proj-alpha::relax/CONTCAR');
    expect(parseNamespacedFileKey(key)).toEqual({
      projectId: 'proj-alpha',
      relativePath: 'relax/CONTCAR',
    });

    // Legacy v1/v2 unprefixed key falls back to provided projectId
    expect(parseNamespacedFileKey('relax/POSCAR', 'legacy-id')).toEqual({
      projectId: 'legacy-id',
      relativePath: 'relax/POSCAR',
    });

    expect(inferFileCacheTier('relax/CONTCAR')).toBe('primary-structure');
    expect(inferFileCacheTier('relax/POSCAR')).toBe('primary-structure');
    expect(inferFileCacheTier('dos/DOSCAR')).toBe('electronic');
    expect(inferFileCacheTier('band/EIGENVAL')).toBe('electronic');
    expect(inferFileCacheTier('band/KPOINTS')).toBe('electronic');
    expect(inferFileCacheTier('relax/slab.cif')).toBe('secondary-structure');
  });

  it('evicts non-active electronic_cache by project lastOpenedAt then lastAccessedAt before touching active project', () => {
    const projects = [
      makeRegistryEntry('proj-oldest', 1_000),
      makeRegistryEntry('proj-middle', 2_000),
      makeRegistryEntry('proj-active', 3_000),
    ];

    const existing: ElectronicCacheEntrySummary[] = [
      {
        key: 'active-old',
        projectId: 'proj-active',
        approxBytes: 40,
        savedAt: 100,
        lastAccessedAt: 100, // Even though lastAccessedAt is oldest globally, it belongs to active project
      },
      {
        key: 'middle-1',
        projectId: 'proj-middle',
        approxBytes: 30,
        savedAt: 200,
        lastAccessedAt: 200,
      },
      {
        key: 'oldest-b',
        projectId: 'proj-oldest',
        approxBytes: 25,
        savedAt: 300,
        lastAccessedAt: 500,
      },
      {
        key: 'oldest-a',
        projectId: 'proj-oldest',
        approxBytes: 25,
        savedAt: 250,
        lastAccessedAt: 400,
      },
    ];

    // Total existing = 120, incoming = 40, budget = 100 -> must free >= 60 bytes
    const plan = planCrossProjectElectronicEvictions({
      existingElectronic: existing,
      projects,
      activeProjectId: 'proj-active',
      incomingKey: 'active-new',
      incomingBytes: 40,
      effectiveElectronicBudgetBytes: 100,
    });

    // proj-oldest (oldest-a: 25, oldest-b: 25) -> 50 freed, then proj-middle (middle-1: 30) -> 80 freed
    // active-old must NOT be touched.
    expect(plan.evictedKeys).toEqual(['oldest-a', 'oldest-b', 'middle-1']);
    expect(plan.freedBytes).toBe(80);

    // If budget is tighter (budget = 50 -> need >= 110 freed), active-old is evicted only after all non-active entries
    const tightPlan = planCrossProjectElectronicEvictions({
      existingElectronic: existing,
      projects,
      activeProjectId: 'proj-active',
      incomingKey: 'active-new',
      incomingBytes: 40,
      effectiveElectronicBudgetBytes: 50,
    });
    expect(tightPlan.evictedKeys).toEqual(['oldest-a', 'oldest-b', 'middle-1', 'active-old']);
    expect(tightPlan.freedBytes).toBe(120);
  });

  it('evicts non-active project files in tier priority (electronic -> secondary -> primary) and never evicts active project files', () => {
    const projects = [
      makeRegistryEntry('proj-old', 1_000),
      makeRegistryEntry('proj-mid', 2_000),
      makeRegistryEntry('proj-active', 3_000),
    ];

    const files: MultiProjectFileSummary[] = [
      {
        storageKey: 'proj-active::relax/CONTCAR',
        projectId: 'proj-active',
        relativePath: 'relax/CONTCAR',
        size: 100,
        tier: 'primary-structure',
      },
      {
        storageKey: 'proj-old::relax/CONTCAR',
        projectId: 'proj-old',
        relativePath: 'relax/CONTCAR',
        size: 30,
        tier: 'primary-structure',
      },
      {
        storageKey: 'proj-old::relax/alt.cif',
        projectId: 'proj-old',
        relativePath: 'relax/alt.cif',
        size: 20,
        tier: 'secondary-structure',
      },
      {
        storageKey: 'proj-old::dos/DOSCAR',
        projectId: 'proj-old',
        relativePath: 'dos/DOSCAR',
        size: 25,
        tier: 'electronic',
      },
      {
        storageKey: 'proj-mid::band/EIGENVAL',
        projectId: 'proj-mid',
        relativePath: 'band/EIGENVAL',
        size: 40,
        tier: 'electronic',
      },
    ];

    // Existing = 215, incoming = 50, budget = 175 -> must free >= 90 bytes
    const plan = planCrossProjectFileEvictions({
      existingFiles: files,
      projects,
      activeProjectId: 'proj-active',
      incomingBytes: 50,
      effectiveFileBudgetBytes: 175,
    });

    // Order for proj-old: electronic (25) -> secondary (20) -> primary (30) [subtotal 75],
    // then proj-mid: electronic (40) [total 115 >= 90]. Active project file never touched.
    expect(plan.evictedFiles.map((f) => f.storageKey)).toEqual([
      'proj-old::dos/DOSCAR',
      'proj-old::relax/alt.cif',
      'proj-old::relax/CONTCAR',
      'proj-mid::band/EIGENVAL',
    ]);
    expect(plan.freedBytes).toBe(115);

    // Tight budget (existing = 215, incoming = 50, budget = 50 -> need >= 215 freed,
    // which exceeds all non-active projects' 115 bytes combined):
    // even after exhausting every non-active file, proj-active files must NEVER be evicted.
    const tightPlan = planCrossProjectFileEvictions({
      existingFiles: files,
      projects,
      activeProjectId: 'proj-active',
      incomingBytes: 50,
      effectiveFileBudgetBytes: 50,
    });
    expect(tightPlan.evictedFiles.map((f) => f.storageKey)).toEqual([
      'proj-old::dos/DOSCAR',
      'proj-old::relax/alt.cif',
      'proj-old::relax/CONTCAR',
      'proj-mid::band/EIGENVAL',
    ]);
    expect(tightPlan.evictedFiles.some((f) => f.projectId === 'proj-active')).toBe(false);
    expect(tightPlan.freedBytes).toBe(115);
  });

  it('enforces strict 3-stage cross-project combined eviction order (non-active electronic -> non-active files -> active electronic)', () => {
    const projects = [
      makeRegistryEntry('proj-old', 1_000),
      makeRegistryEntry('proj-active', 5_000),
    ];

    const electronic: ElectronicCacheEntrySummary[] = [
      {
        key: 'old-elec',
        projectId: 'proj-old',
        approxBytes: 30,
        savedAt: 100,
        lastAccessedAt: 100,
      },
      {
        key: 'active-elec-1',
        projectId: 'proj-active',
        approxBytes: 40,
        savedAt: 200,
        lastAccessedAt: 200,
      },
      {
        key: 'active-elec-protected',
        projectId: 'proj-active',
        approxBytes: 50,
        savedAt: 300,
        lastAccessedAt: 300,
      },
    ];

    const files: MultiProjectFileSummary[] = [
      {
        storageKey: 'proj-old::dos/DOSCAR',
        projectId: 'proj-old',
        relativePath: 'dos/DOSCAR',
        size: 25,
        tier: 'electronic',
      },
      {
        storageKey: 'proj-old::relax/CONTCAR',
        projectId: 'proj-old',
        relativePath: 'relax/CONTCAR',
        size: 20,
        tier: 'primary-structure',
      },
      {
        storageKey: 'proj-active::relax/CONTCAR',
        projectId: 'proj-active',
        relativePath: 'relax/CONTCAR',
        size: 90,
        tier: 'primary-structure',
      },
    ];

    // Need 95 bytes -> Stage 1: old-elec (30), Stage 2: proj-old files (25 + 20 = 45), Stage 3: active-elec-1 (40) -> total 115
    const plan = planCrossProjectCombinedEvictions({
      existingElectronic: electronic,
      existingFiles: files,
      projects,
      activeProjectId: 'proj-active',
      bytesToFree: 95,
      protectElectronicKey: 'active-elec-protected',
    });

    expect(plan.evictedElectronicKeys).toEqual(['old-elec', 'active-elec-1']);
    expect(plan.evictedFileRecords.map((f) => f.storageKey)).toEqual([
      'proj-old::dos/DOSCAR',
      'proj-old::relax/CONTCAR',
    ]);
    expect(plan.freedElectronicBytes).toBe(70);
    expect(plan.freedFileBytes).toBe(45);
  });
});
