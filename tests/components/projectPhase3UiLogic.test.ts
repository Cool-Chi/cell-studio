import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  filterOverviewTree,
  type OverviewMaterialNode,
  type ProjectFileEntry,
  type ProjectIndex,
  type ProjectOverviewTree,
  type ProjectRawTreeNode,
  type ProjectRegistryEntry,
} from '../../src/project';
import { ProjectFileViewerModal } from '../../src/components/ProjectFileViewerModal';
import {
  ProjectConnectionBar,
  formatCacheUsageFraction,
  isFolderProjectSourceKind,
  sortRegisteredProjectsByLastOpened,
} from '../../src/components/project/ProjectConnectionBar';
import {
  flattenVisibleOverviewRows,
  formatOverviewCapabilityTokens,
  resolveOverviewMaterialRowAction,
} from '../../src/components/project/ProjectOverviewTreeView';
import {
  filterRawTreeNodes,
  flattenVisibleRawRows,
  formatRawFileSize,
  getInitialExpandedRawDirIds,
  isRawFileTextViewable,
  resolveRawRootNodes,
  synthesizeRawRootNodesFallback,
} from '../../src/components/project/ProjectTreeFileView';
import {
  FILE_VIEWER_LINE_HEIGHT_PX,
  computeTargetScrollTopForLine,
  computeVirtualLineWindow,
  findSearchMatchesInLines,
  formatViewerByteSize,
} from '../../src/components/project/ProjectFileViewerContent';
import { EMPTY_CACHE_QUOTA_SUMMARY, IDLE_PROGRESS } from '../../src/hooks/project/projectWorkspaceTypes';
import { flushMicrotasks } from '../helpers/deferred';
import {
  act,
  installTestDomGlobals,
  renderReactTree,
  uninstallTestDomGlobals,
} from '../helpers/reactHookHarness';

describe('ProjectConnectionBar multi-project switcher helpers', () => {
  it('sorts registered projects by lastOpenedAt descending without mutating input', () => {
    const entries: ProjectRegistryEntry[] = [
      {
        projectId: 'p1',
        name: 'Old',
        sourceKind: 'zip-upload',
        createdAt: 100,
        lastOpenedAt: 200,
        fileCount: 5,
        nodeCount: 2,
        cachedFileBytes: 1024,
        cachedElectronicBytes: 0,
        hasPersistedHandle: false,
        rootPathLabel: 'Old.zip',
      },
      {
        projectId: 'p2',
        name: 'Latest',
        sourceKind: 'directory-handle',
        createdAt: 150,
        lastOpenedAt: 500,
        fileCount: 12,
        nodeCount: 4,
        cachedFileBytes: 2048,
        cachedElectronicBytes: 1024,
        hasPersistedHandle: true,
        rootPathLabel: 'Latest',
      },
      {
        projectId: 'p3',
        name: 'Middle',
        sourceKind: 'folder-upload',
        createdAt: 120,
        lastOpenedAt: 350,
        fileCount: 8,
        nodeCount: 3,
        cachedFileBytes: 0,
        cachedElectronicBytes: 0,
        hasPersistedHandle: false,
        rootPathLabel: 'Middle',
      },
    ];
    const sorted = sortRegisteredProjectsByLastOpened(entries);
    expect(sorted.map((e) => e.projectId)).toEqual(['p2', 'p3', 'p1']);
    expect(entries.map((e) => e.projectId)).toEqual(['p1', 'p2', 'p3']);
  });

  it('formats monospace cache usage fractions accurately', () => {
    const MB = 1024 * 1024;
    expect(formatCacheUsageFraction(42 * MB, 250 * MB)).toBe('42 / 250 MB');
    expect(formatCacheUsageFraction(0, 250 * MB)).toBe('0 / 250 MB');
    expect(formatCacheUsageFraction(100 * 1024, 250 * MB)).toBe('0.1 / 250 MB');
    expect(formatCacheUsageFraction(15 * MB, 50 * MB)).toBe('15 / 50 MB');
  });

  it('classifies folder vs zip project source kinds', () => {
    expect(isFolderProjectSourceKind('folder-upload')).toBe(true);
    expect(isFolderProjectSourceKind('directory-handle')).toBe(true);
    expect(isFolderProjectSourceKind('zip-upload')).toBe(false);
    expect(isFolderProjectSourceKind('zip-handle')).toBe(false);
  });
});

describe('ProjectOverviewTreeView pure helpers (Q1 & Q2)', () => {
  function makeMaterial(
    overrides: Partial<OverviewMaterialNode> & { readonly id: string; readonly name: string },
  ): OverviewMaterialNode {
    return {
      kind: 'material',
      id: overrides.id,
      name: overrides.name,
      displayName: overrides.displayName ?? overrides.name,
      relativePath: overrides.relativePath ?? overrides.name,
      primaryStructureNodeId:
        overrides.primaryStructureNodeId === undefined
          ? null
          : overrides.primaryStructureNodeId,
      primaryStructurePath: overrides.primaryStructurePath ?? null,
      structureCandidates: overrides.structureCandidates ?? [],
      emptyContcarFallback: overrides.emptyContcarFallback ?? false,
      electronicGroupId:
        overrides.electronicGroupId === undefined ? null : overrides.electronicGroupId,
      capabilities: overrides.capabilities ?? {
        has3D: true,
        hasBand: false,
        hasDos: false,
        hasProcar: false,
      },
      isAuxiliary: overrides.isAuxiliary ?? false,
      memberNodeIds: overrides.memberNodeIds ?? [],
    };
  }

  it('resolveOverviewMaterialRowAction follows Q1 view-aware click contract with fallback', () => {
    const both = makeMaterial({
      id: 'm1',
      name: 'CsPbBr3',
      primaryStructureNodeId: 'n1',
      electronicGroupId: 'eg1',
    });
    const only3d = makeMaterial({
      id: 'm2',
      name: 'Mg',
      primaryStructureNodeId: 'n2',
      electronicGroupId: null,
    });
    const onlyElec = makeMaterial({
      id: 'm3',
      name: 'Si_band',
      primaryStructureNodeId: null,
      electronicGroupId: 'eg3',
    });

    expect(resolveOverviewMaterialRowAction(both, '3d')).toBe('3d');
    expect(resolveOverviewMaterialRowAction(both, 'electronic')).toBe('electronic');
    // Electronic view falls back to 3D when material has no electronic group
    expect(resolveOverviewMaterialRowAction(only3d, 'electronic')).toBe('3d');
    // 3D view falls back to electronic when material has no 3D structure
    expect(resolveOverviewMaterialRowAction(onlyElec, '3d')).toBe('electronic');
  });

  it('formatOverviewCapabilityTokens returns monospace capability markers in canonical order', () => {
    expect(
      formatOverviewCapabilityTokens({
        has3D: true,
        hasBand: true,
        hasDos: true,
        hasProcar: true,
      }),
    ).toEqual(['3D', 'B', 'D', 'P']);
    expect(
      formatOverviewCapabilityTokens({
        has3D: true,
        hasBand: false,
        hasDos: true,
        hasProcar: false,
      }),
    ).toEqual(['3D', 'D']);
  });

  it('flattenVisibleOverviewRows respects expansion, auxiliary filtering, and search auto-expansion', () => {
    const tree: ProjectOverviewTree = {
      rootNodes: [
        {
          kind: 'folder',
          id: 'folder::perovskites/halide',
          name: 'perovskites / halide',
          relativePath: 'perovskites/halide',
          segments: ['perovskites', 'halide'],
          compactedPaths: ['perovskites', 'perovskites/halide'],
          materialCount: 2,
          primaryMaterialCount: 1,
          auxiliaryMaterialCount: 1,
          children: [
            makeMaterial({
              id: 'mat:cspbbr3',
              name: 'CsPbBr3',
              relativePath: 'perovskites/halide/CsPbBr3',
              primaryStructureNodeId: 'n1',
            }),
            makeMaterial({
              id: 'mat:conv',
              name: 'conv_test',
              relativePath: 'perovskites/halide/conv_test',
              isAuxiliary: true,
              primaryStructureNodeId: 'n2',
            }),
          ],
        },
      ],
      totalMaterialCount: 2,
      primaryMaterialCount: 1,
      auxiliaryMaterialCount: 1,
    };

    // Collapsed root: only root folder shown
    const collapsed = flattenVisibleOverviewRows(tree.rootNodes, new Set(), false);
    expect(collapsed.map((r) => r.node.id)).toEqual(['folder::perovskites/halide']);

    // Expanded root, auxiliary hidden via filterOverviewTree
    const noAuxTree = filterOverviewTree(tree, { showAuxiliary: false });
    const expandedNoAux = flattenVisibleOverviewRows(
      noAuxTree.rootNodes,
      new Set(['folder::perovskites/halide']),
      false,
    );
    expect(expandedNoAux.map((r) => r.node.id)).toEqual([
      'folder::perovskites/halide',
      'mat:cspbbr3',
    ]);

    // Expanded root, auxiliary shown
    const withAuxTree = filterOverviewTree(tree, { showAuxiliary: true });
    const expandedWithAux = flattenVisibleOverviewRows(
      withAuxTree.rootNodes,
      new Set(['folder::perovskites/halide']),
      false,
    );
    expect(expandedWithAux.map((r) => r.node.id)).toEqual([
      'folder::perovskites/halide',
      'mat:cspbbr3',
      'mat:conv',
    ]);

    // Search auto-expands matching paths even when folder is collapsed
    const searchTree = filterOverviewTree(tree, { query: 'cspb', showAuxiliary: false });
    const searchRows = flattenVisibleOverviewRows(searchTree.rootNodes, new Set(), true);
    expect(searchRows.map((r) => r.node.id)).toEqual([
      'folder::perovskites/halide',
      'mat:cspbbr3',
    ]);
  });
});

describe('ProjectTreeFileView pure raw explorer helpers (Q3)', () => {
  const samplePoscar: ProjectFileEntry = {
    id: 'CsPbBr3/relax/CONTCAR',
    relativePath: 'CsPbBr3/relax/CONTCAR',
    sourcePath: 'CsPbBr3/relax/CONTCAR',
    name: 'CONTCAR',
    role: 'structure',
    size: 2048,
    cached: true,
    isTextViewable: true,
  };
  const sampleWavecar: ProjectFileEntry = {
    id: 'CsPbBr3/relax/WAVECAR',
    relativePath: 'CsPbBr3/relax/WAVECAR',
    sourcePath: 'CsPbBr3/relax/WAVECAR',
    name: 'WAVECAR',
    role: 'other',
    size: 120 * 1024 * 1024,
    cached: false,
    isTextViewable: false,
  };

  it('synthesizes raw tree fallback for legacy cached ProjectIndex without rawRootNodes', () => {
    const legacyIndex: ProjectIndex = {
      id: 'legacy',
      name: 'Legacy',
      sourceType: 'zip',
      importedAt: 1000,
      calculationCount: 1,
      ignoredLargeFileCount: 0,
      commonSubfolderNames: [],
      rootNodes: [
        {
          id: 'CsPbBr3',
          name: 'CsPbBr3',
          relativePath: 'CsPbBr3',
          isCalculation: false,
          calculation: null,
          descendantCalculationCount: 1,
          children: [
            {
              id: 'CsPbBr3/relax',
              name: 'relax',
              relativePath: 'CsPbBr3/relax',
              isCalculation: true,
              descendantCalculationCount: 1,
              children: [],
              calculation: {
                primaryStructurePath: samplePoscar.relativePath,
                structureFiles: [samplePoscar],
                emptyContcarFallback: false,
                roleFlags: {
                  hasContcar: true,
                  hasPoscar: false,
                  hasOtherStructure: false,
                  hasDos: false,
                  hasBand: false,
                  hasEnergy: false,
                  hasConfig: false,
                },
                files: [samplePoscar],
              },
            },
          ],
        },
      ],
    };
    const fallback = synthesizeRawRootNodesFallback(legacyIndex.rootNodes);
    expect(fallback.length).toBe(1);
    expect(fallback[0]!.name).toBe('CsPbBr3');
    expect(resolveRawRootNodes(legacyIndex)).toHaveLength(1);
  });

  it('identifies text-viewable vs binary files and formats file sizes', () => {
    expect(isRawFileTextViewable(samplePoscar)).toBe(true);
    expect(isRawFileTextViewable(sampleWavecar)).toBe(false);
    expect(formatRawFileSize({ size: 0 })).toBe('0 B');
    expect(formatRawFileSize({ size: 512 })).toBe('512 B');
    expect(formatRawFileSize({ size: 2048 })).toBe('2.0 KB');
    expect(formatRawFileSize({ size: 5 * 1024 * 1024 })).toBe('5.0 MB');
    expect(formatRawFileSize({ size: 0, sizeKnown: false })).toBeNull();
  });

  it('filters raw tree nodes and expands depth-0 directories initially', () => {
    const rawTree: ProjectRawTreeNode[] = [
      {
        id: 'CsPbBr3',
        name: 'CsPbBr3',
        relativePath: 'CsPbBr3',
        files: [],
        children: [
          {
            id: 'CsPbBr3/relax',
            name: 'relax',
            relativePath: 'CsPbBr3/relax',
            files: [samplePoscar, sampleWavecar],
            children: [],
          },
        ],
      },
    ];

    const initialExpanded = getInitialExpandedRawDirIds(rawTree);
    expect(initialExpanded).toEqual(['CsPbBr3']);

    const initialRows = flattenVisibleRawRows(rawTree, new Set(initialExpanded), false);
    expect(initialRows.map((r) => r.id)).toEqual(['dir::CsPbBr3', 'dir::CsPbBr3/relax']);

    const filtered = filterRawTreeNodes(rawTree, 'contcar');
    const filteredRows = flattenVisibleRawRows(filtered, new Set(), true);
    expect(filteredRows.map((r) => r.id)).toEqual([
      'dir::CsPbBr3',
      'dir::CsPbBr3/relax',
      'file::CsPbBr3/relax/CONTCAR',
    ]);
  });
});

describe('ProjectFileViewerContent virtualization and search helpers', () => {
  it('computes fixed-row virtual scroll window accurately for 50,000 lines', () => {
    const win = computeVirtualLineWindow(50_000, 11_000, 440, FILE_VIEWER_LINE_HEIGHT_PX, 30);
    expect(win.totalHeight).toBe(50_000 * FILE_VIEWER_LINE_HEIGHT_PX);
    // 11000 / 22 = 500; minus 30 overscan = 470
    expect(win.startIndex).toBe(470);
    // visible 20 lines (500..520) + 30 overscan = 550
    expect(win.endIndex).toBe(550);
    expect(win.offsetY).toBe(470 * FILE_VIEWER_LINE_HEIGHT_PX);
  });

  it('clamps virtual window at start and end boundaries and handles 0 lines', () => {
    const emptyWin = computeVirtualLineWindow(0, 0, 400);
    expect(emptyWin).toEqual({ startIndex: 0, endIndex: 0, offsetY: 0, totalHeight: 0 });

    const topWin = computeVirtualLineWindow(100, 0, 220, 22, 30);
    expect(topWin.startIndex).toBe(0);
    expect(topWin.endIndex).toBe(40);

    const bottomWin = computeVirtualLineWindow(100, 2000, 220, 22, 30);
    expect(bottomWin.endIndex).toBe(100);
  });

  it('finds case-insensitive search matches including multiple hits per line and respects cap', () => {
    const lines = [
      'E-fermi : 3.1234',
      'alpha fermi beta FERMI gamma',
      'no match here',
    ];
    const result = findSearchMatchesInLines(lines, 'fermi');
    expect(result.capped).toBe(false);
    expect(result.matches).toEqual([
      { lineIndex: 0, startCol: 2, endCol: 7, matchIndex: 0 },
      { lineIndex: 1, startCol: 6, endCol: 11, matchIndex: 1 },
      { lineIndex: 1, startCol: 17, endCol: 22, matchIndex: 2 },
    ]);

    const cappedResult = findSearchMatchesInLines(lines, 'fermi', 2);
    expect(cappedResult.capped).toBe(true);
    expect(cappedResult.matches).toHaveLength(2);
  });

  it('centers target line scroll position and formats byte sizes', () => {
    expect(computeTargetScrollTopForLine(100, 440, 22)).toBe(100 * 22 - 220 + 11);
    expect(computeTargetScrollTopForLine(2, 440, 22)).toBe(0);
    expect(formatViewerByteSize(0)).toBe('0 B');
    expect(formatViewerByteSize(128 * 1024)).toBe('128 KB');
    expect(formatViewerByteSize(2 * 1024 * 1024)).toBe('2.00 MB');
  });
});

interface FakeNodeLike {
  readonly tagName?: string;
  readonly childNodes?: readonly FakeNodeLike[];
  readonly nodeValue?: string | null;
  readonly textContent?: string;
  readonly attributes?: ReadonlyMap<string, string>;
}

function getReactProps(node: FakeNodeLike): Record<string, unknown> | null {
  const record = node as unknown as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key.startsWith('__reactProps$')) {
      return (record[key] as Record<string, unknown>) ?? null;
    }
  }
  return null;
}

function readAllText(root: FakeNodeLike): string {
  const parts: string[] = [];
  const walk = (node: FakeNodeLike): void => {
    if (typeof node.nodeValue === 'string') {
      parts.push(node.nodeValue);
    } else if (
      (!node.childNodes || node.childNodes.length === 0)
      && typeof node.textContent === 'string'
      && node.textContent.length > 0
    ) {
      parts.push(node.textContent);
    }
    for (const child of node.childNodes ?? []) {
      walk(child);
    }
  };
  walk(root);
  return parts.join('');
}

function collectSubtreeClasses(root: FakeNodeLike): string {
  const classes: string[] = [];
  const walk = (node: FakeNodeLike): void => {
    const attrClass = node.attributes?.get('class');
    if (attrClass) classes.push(attrClass);
    const props = getReactProps(node);
    if (typeof props?.className === 'string') classes.push(props.className);
    for (const child of node.childNodes ?? []) {
      walk(child);
    }
  };
  walk(root);
  return classes.join(' ');
}

describe('Phase 5 cross-device modal and dropdown boundary guards', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });

  it('ProjectFileViewerModal recovers cleanly from rejected readProjectFilePreview instead of stalling in loading state', async () => {
    const targetFile: ProjectFileEntry = {
      id: 'calc/OUTCAR',
      relativePath: 'calc/OUTCAR',
      sourcePath: 'calc/OUTCAR',
      name: 'OUTCAR',
      role: 'other',
      size: 4096,
      cached: false,
      isTextViewable: true,
    };

    const failingReader = vi.fn(async () => {
      throw new Error('Disk handle disconnected');
    });

    const mounted = await renderReactTree(
      createElement(ProjectFileViewerModal, {
        open: true,
        fileEntry: targetFile,
        readProjectFilePreview: failingReader,
        onReconnectHandle: vi.fn(async () => false),
        onOpenStructureFileEntry: vi.fn(async () => false),
        onClose: vi.fn(),
      }),
    );

    await act(async () => {
      await flushMicrotasks(12);
    });

    // ModalShell portals into document.body
    const bodyText = readAllText(document.body as unknown as FakeNodeLike);
    expect(bodyText).toContain('Disk handle disconnected');
    expect(bodyText).not.toContain('Loading file preview');

    await mounted.unmount();
  });

  it('ProjectConnectionBar marks dropdown with data-no-drawer-swipe, touch-pan-y, truncation, and >= 36px touch controls', async () => {
    const projectEntry: ProjectRegistryEntry = {
      projectId: 'proj-touch-1',
      name: 'VeryLongPerovskiteSupercellProjectName',
      sourceKind: 'directory-handle',
      createdAt: 1000,
      lastOpenedAt: 2000,
      fileCount: 18,
      nodeCount: 4,
      cachedFileBytes: 12 * 1024 * 1024,
      cachedElectronicBytes: 8 * 1024 * 1024,
      hasPersistedHandle: true,
      rootPathLabel: 'VeryLongPerovskiteSupercellProjectName',
    };
    const projectIndex: ProjectIndex = {
      id: projectEntry.projectId,
      name: projectEntry.name,
      sourceType: 'folder',
      importedAt: 1000,
      calculationCount: 1,
      ignoredLargeFileCount: 0,
      commonSubfolderNames: [],
      rootNodes: [],
    };

    const mounted = await renderReactTree(
      createElement(ProjectConnectionBar, {
        projectIndex,
        registeredProjects: [projectEntry],
        activeProjectId: projectEntry.projectId,
        cacheQuotaSummary: EMPTY_CACHE_QUOTA_SUMMARY,
        importProgress: IDLE_PROGRESS,
        storageWarnings: [],
        isOverlayMode: true,
        useTouchTargetSizing: true,
        canOpenFolder: true,
        supportsDirectoryHandle: true,
        mountedHandleKind: 'directory',
        handlePermission: 'prompt',
        syncEngineMode: 'foreground',
        isSyncing: false,
        syncProgress: null,
        onOpenZipAction: vi.fn(),
        onOpenFolderAction: vi.fn(),
        onSwitchProject: vi.fn(),
        onClearProjectCache: vi.fn(),
        onRemoveProject: vi.fn(),
        onClearProject: vi.fn(),
        onCloseOverlay: vi.fn(),
        onReconnectHandle: vi.fn(),
      }),
    );

    // Reconnect button must use h-9! (>= 36px) under useTouchTargetSizing
    const statusBar = mounted.container.querySelector('[data-testid="project-handle-status-bar"]');
    const reconnectBtn = statusBar?.querySelector('button');
    expect(reconnectBtn?.getAttribute('class') ?? '').toContain('h-9!');

    // Open dropdown menu via React onClick handler on trigger button
    const trigger = mounted.container.querySelector('[data-testid="project-switcher-trigger"]');
    expect(trigger).not.toBeNull();
    const triggerProps = getReactProps(trigger as unknown as FakeNodeLike);
    expect(typeof triggerProps?.onClick).toBe('function');
    await act(async () => {
      (triggerProps!.onClick as () => void)();
    });

    const menu = mounted.container.querySelector('[data-testid="project-switcher-menu"]');
    expect(menu).not.toBeNull();
    expect(menu?.hasAttribute('data-no-drawer-swipe')).toBe(true);

    // Scrollable list container must allow vertical touch scrolling and truncate metadata line
    const menuClasses = collectSubtreeClasses(menu as unknown as FakeNodeLike);
    expect(menuClasses).toContain('touch-pan-y');
    expect(menuClasses).toContain('overscroll-contain');
    expect(menuClasses).toContain('truncate');

    await mounted.unmount();
  });
});
