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

describe('Overview persistence across drawer/view lifecycle & sidebar middle-click multi-open', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });

  it('preserves Overview expand/collapse state in ProjectTreeSidebar across overlay drawer unmount/remount and Overview/Files view switches', async () => {
    const { useCallback, useState } = await import('react');
    const { ProjectTreeSidebar } = await import('../../src/components/ProjectTreeSidebar');
    const { buildProjectOverviewTree, getInitialExpandedOverviewFolderIds, scanProjectFiles } =
      await import('../../src/project');

    const index = scanProjectFiles(
      [
        { path: 'RootDir/README.txt', size: 64 },
        { path: 'RootDir/Sub1/Mat1/POSCAR', size: 900 },
        { path: 'RootDir/Sub2/Mat2/CONTCAR', size: 950 },
      ],
      { projectName: 'RootDir', sourceType: 'folder' },
    );
    const overviewTree = buildProjectOverviewTree(index);
    expect(overviewTree.rootNodes).toHaveLength(1);
    expect(overviewTree.rootNodes[0]?.id).toBe('folder::RootDir');

    function SidebarHost({
      drawerOpen,
      onCloseOverlay,
    }: {
      readonly drawerOpen: boolean;
      readonly onCloseOverlay: () => void;
    }) {
      const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(
        () => new Set(getInitialExpandedOverviewFolderIds(overviewTree, 0)),
      );
      const toggleFolder = useCallback((folderId: string) => {
        setExpandedIds((prev) => {
          const next = new Set(prev);
          if (next.has(folderId)) {
            next.delete(folderId);
          } else {
            next.add(folderId);
          }
          return next;
        });
      }, []);
      const setFolder = useCallback((folderId: string, expanded: boolean) => {
        setExpandedIds((prev) => {
          const has = prev.has(folderId);
          if (has === expanded) return prev;
          const next = new Set(prev);
          if (expanded) {
            next.add(folderId);
          } else {
            next.delete(folderId);
          }
          return next;
        });
      }, []);

      return createElement(ProjectTreeSidebar, {
        layout: {
          mode: 'overlay-drawer',
          open: drawerOpen,
          onCloseOverlay,
          mainView: '3d',
        },
        tree: {
          projectIndex: index,
          registeredProjects: [],
          activeProjectId: index.id,
          cacheQuotaSummary: EMPTY_CACHE_QUOTA_SUMMARY,
          overviewTree,
          importProgress: IDLE_PROGRESS,
          storageWarnings: [],
          activeNodeId: null,
          activeFilePath: null,
          overviewExpandedFolderIds: expandedIds,
          onToggleOverviewFolderExpanded: toggleFolder,
          onSetOverviewFolderExpanded: setFolder,
          selectedNodeIds: new Set<string>(),
          projectReferenceNodeId: null,
          onToggleNodeSelected: vi.fn(),
          onClearNodeSelection: vi.fn(),
          onSetReferenceNodeId: vi.fn(),
          onOpenStructureByNodeId: vi.fn(),
          onImportZipFile: vi.fn(),
          onImportFolderFiles: vi.fn(),
          onClearProject: vi.fn(),
        },
        electronic: {},
        liveSync: {},
      });
    }

    const onCloseOverlay = vi.fn();
    const mounted = await renderReactTree(
      createElement(SidebarHost, { drawerOpen: true, onCloseOverlay }),
    );

    const getOverviewTreeItemLabels = (): string[] =>
      Array.from(
        mounted.container.querySelectorAll('[role="treeitem"]'),
      ).map((el) => readAllText(el as unknown as FakeNodeLike));

    // Initially only RootDir (depth 0) is expanded; Sub1 and Sub2 are collapsed so Mat1/Mat2 are hidden
    const initialLabels = getOverviewTreeItemLabels().join(' | ');
    expect(initialLabels).toContain('RootDir');
    expect(initialLabels).toContain('Sub1');
    expect(initialLabels).toContain('Sub2');
    expect(initialLabels).not.toContain('Mat1');
    expect(initialLabels).not.toContain('Mat2');

    // Manually expand Sub1 and collapse RootDir
    const sub1Row = Array.from(mounted.container.querySelectorAll('[role="treeitem"]')).find(
      (el) => readAllText(el as unknown as FakeNodeLike).includes('Sub1'),
    );
    expect(sub1Row).toBeDefined();
    await act(async () => {
      (getReactProps(sub1Row as unknown as FakeNodeLike)?.onClick as (() => void) | undefined)?.();
    });
    expect(getOverviewTreeItemLabels().join(' | ')).toContain('Mat1');

    const rootRow = Array.from(mounted.container.querySelectorAll('[role="treeitem"]')).find(
      (el) => readAllText(el as unknown as FakeNodeLike).includes('RootDir'),
    );
    expect(rootRow).toBeDefined();
    await act(async () => {
      (getReactProps(rootRow as unknown as FakeNodeLike)?.onClick as (() => void) | undefined)?.();
    });
    expect(getOverviewTreeItemLabels().join(' | ')).not.toContain('Sub1');

    // Switch Overview -> Files -> Overview (unmounts and remounts ProjectOverviewTreeView)
    const viewButtons = Array.from(mounted.container.querySelectorAll('[role="radio"]'));
    expect(viewButtons).toHaveLength(2);
    await act(async () => {
      (getReactProps(viewButtons[1] as unknown as FakeNodeLike)?.onClick as (() => void) | undefined)?.();
    });
    expect(mounted.container.querySelector('[data-testid="project-raw-file-tree"]')).not.toBeNull();

    await act(async () => {
      (getReactProps(viewButtons[0] as unknown as FakeNodeLike)?.onClick as (() => void) | undefined)?.();
    });
    // RootDir must stay collapsed after switching back to Overview
    expect(getOverviewTreeItemLabels().join(' | ')).not.toContain('Sub1');

    // Expand RootDir again, then close overlay drawer (drawerOpen: false -> unmounts ProjectOverviewTreeView)
    const rootRowAgain = Array.from(mounted.container.querySelectorAll('[role="treeitem"]')).find(
      (el) => readAllText(el as unknown as FakeNodeLike).includes('RootDir'),
    );
    await act(async () => {
      (getReactProps(rootRowAgain as unknown as FakeNodeLike)?.onClick as (() => void) | undefined)?.();
    });
    expect(getOverviewTreeItemLabels().join(' | ')).toContain('Mat1');

    await mounted.rerender(createElement(SidebarHost, { drawerOpen: false, onCloseOverlay }));
    await act(async () => {
      await flushMicrotasks(8);
    });
    // Reopen overlay drawer -> manual RootDir + Sub1 expansion and Sub2 collapse remain preserved
    await mounted.rerender(createElement(SidebarHost, { drawerOpen: true, onCloseOverlay }));
    const reopenedLabels = getOverviewTreeItemLabels().join(' | ');
    expect(reopenedLabels).toContain('Mat1');
    expect(reopenedLabels).not.toContain('Mat2');

    await mounted.unmount();
  });

  it('middle-clicks in ProjectOverviewTreeView and ProjectTreeFileView open targets without closing overlay drawer and obey Decision 2', async () => {
    const { ProjectOverviewTreeView } = await import(
      '../../src/components/project/ProjectOverviewTreeView'
    );
    const { ProjectTreeFileView } = await import(
      '../../src/components/project/ProjectTreeFileView'
    );

    const makeMouseEvt = (button = 1) => {
      let prevented = false;
      let stopped = false;
      return {
        button,
        get defaultPrevented() {
          return prevented;
        },
        get propagationStopped() {
          return stopped;
        },
        preventDefault() {
          prevented = true;
        },
        stopPropagation() {
          stopped = true;
        },
      };
    };

    const structureFileA: ProjectFileEntry = {
      id: 'MatA/relax/CONTCAR',
      relativePath: 'MatA/relax/CONTCAR',
      sourcePath: 'MatA/relax/CONTCAR',
      name: 'CONTCAR',
      role: 'structure',
      size: 1200,
      cached: true,
      isTextViewable: true,
    };
    const structureFileB: ProjectFileEntry = {
      id: 'MatA/relax/POSCAR',
      relativePath: 'MatA/relax/POSCAR',
      sourcePath: 'MatA/relax/POSCAR',
      name: 'POSCAR',
      role: 'structure',
      size: 1100,
      cached: true,
      isTextViewable: true,
    };

    const overviewTree: ProjectOverviewTree = {
      rootNodes: [
        {
          kind: 'folder',
          id: 'folder::Series',
          name: 'Series',
          relativePath: 'Series',
          segments: ['Series'],
          compactedPaths: ['Series'],
          materialCount: 1,
          primaryMaterialCount: 1,
          auxiliaryMaterialCount: 0,
          children: [
            {
              kind: 'material',
              id: 'mat::MatA',
              name: 'MatA',
              displayName: 'MatA',
              relativePath: 'Series/MatA',
              primaryStructureNodeId: 'node-matA',
              primaryStructurePath: 'MatA/relax/CONTCAR',
              structureCandidates: [structureFileA, structureFileB],
              emptyContcarFallback: false,
              electronicGroupId: 'eg-matA',
              capabilities: { has3D: true, hasBand: true, hasDos: true, hasProcar: false },
              isAuxiliary: false,
              memberNodeIds: ['node-matA'],
            },
          ],
        },
      ],
      totalMaterialCount: 1,
      primaryMaterialCount: 1,
      auxiliaryMaterialCount: 0,
    };

    const onCloseOverlay = vi.fn();
    const onOpenStructureByNodeId = vi.fn();
    const onSelectElectronicGroupById = vi.fn();
    const onToggleNodeSelected = vi.fn();
    const onSetReferenceNodeId = vi.fn();

    const mountedOverview = await renderReactTree(
      createElement(ProjectOverviewTreeView, {
        projectId: 'proj-mid-1',
        overviewTree,
        mainView: '3d',
        activeNodeId: 'node-matA',
        activeFilePath: 'MatA/relax/CONTCAR',
        activeElectronicGroupId: null,
        expandedFolderIds: new Set(['folder::Series']),
        selectedNodeIds: new Set<string>(),
        projectReferenceNodeId: null,
        isOverlayMode: true,
        supportsHoverReveal: true,
        useTouchTargetSizing: false,
        onCloseOverlay,
        onToggleNodeSelected,
        onClearNodeSelection: vi.fn(),
        onSetReferenceNodeId,
        onOpenStructureByNodeId,
        onSelectElectronicGroupById,
      }),
    );

    const treeItems = Array.from(mountedOverview.container.querySelectorAll('[role="treeitem"]'));
    expect(treeItems).toHaveLength(2);
    const folderRow = treeItems[0]!;
    const materialRow = treeItems[1]!;

    // Decision 2: folder row middle-click triggers no open action
    const folderAux = makeMouseEvt(1);
    await act(async () => {
      (getReactProps(folderRow as unknown as FakeNodeLike)?.onAuxClick as ((e: unknown) => void) | undefined)?.(folderAux);
    });
    expect(onOpenStructureByNodeId).not.toHaveBeenCalled();
    expect(onSelectElectronicGroupById).not.toHaveBeenCalled();
    expect(onCloseOverlay).not.toHaveBeenCalled();

    // Material row middle-click opens 3D WITHOUT closing overlay drawer
    const matMd = makeMouseEvt(1);
    const matAux = makeMouseEvt(1);
    await act(async () => {
      (getReactProps(materialRow as unknown as FakeNodeLike)?.onMouseDown as ((e: unknown) => void) | undefined)?.(matMd);
      (getReactProps(materialRow as unknown as FakeNodeLike)?.onAuxClick as ((e: unknown) => void) | undefined)?.(matAux);
    });
    expect(matMd.defaultPrevented).toBe(true);
    expect(matAux.defaultPrevented).toBe(true);
    expect(onOpenStructureByNodeId).toHaveBeenCalledTimes(1);
    expect(onOpenStructureByNodeId).toHaveBeenCalledWith('node-matA', undefined);
    expect(onCloseOverlay).not.toHaveBeenCalled();

    // Nested buttons: [0] checkbox, [1] star, [2] 3D Box, [3] Electronic Activity, [4] CONTCAR, [5] POSCAR
    const rowContainer = materialRow.parentNode!;
    const buttons = Array.from(
      (rowContainer as unknown as { querySelectorAll: (sel: string) => Element[] }).querySelectorAll('button'),
    );
    expect(buttons).toHaveLength(6);

    // Decision 2: checkbox & star stop propagation on button === 1 and do NOT trigger open
    const cbMd = makeMouseEvt(1);
    const cbAux = makeMouseEvt(1);
    const starMd = makeMouseEvt(1);
    const starAux = makeMouseEvt(1);
    await act(async () => {
      (getReactProps(buttons[0] as unknown as FakeNodeLike)?.onMouseDown as ((e: unknown) => void) | undefined)?.(cbMd);
      (getReactProps(buttons[0] as unknown as FakeNodeLike)?.onAuxClick as ((e: unknown) => void) | undefined)?.(cbAux);
      (getReactProps(buttons[1] as unknown as FakeNodeLike)?.onMouseDown as ((e: unknown) => void) | undefined)?.(starMd);
      (getReactProps(buttons[1] as unknown as FakeNodeLike)?.onAuxClick as ((e: unknown) => void) | undefined)?.(starAux);
    });
    expect(cbMd.propagationStopped).toBe(true);
    expect(cbAux.propagationStopped).toBe(true);
    expect(starMd.propagationStopped).toBe(true);
    expect(starAux.propagationStopped).toBe(true);
    expect(onOpenStructureByNodeId).toHaveBeenCalledTimes(1);
    expect(onToggleNodeSelected).not.toHaveBeenCalled();
    expect(onSetReferenceNodeId).not.toHaveBeenCalled();

    // Direct 3D Box button middle-click keeps sidebar open
    const boxAux = makeMouseEvt(1);
    await act(async () => {
      (getReactProps(buttons[2] as unknown as FakeNodeLike)?.onAuxClick as ((e: unknown) => void) | undefined)?.(boxAux);
    });
    expect(boxAux.defaultPrevented).toBe(true);
    expect(boxAux.propagationStopped).toBe(true);
    expect(onOpenStructureByNodeId).toHaveBeenCalledTimes(2);
    expect(onCloseOverlay).not.toHaveBeenCalled();

    // Direct Electronic Activity button middle-click keeps sidebar open
    const elecAux = makeMouseEvt(1);
    await act(async () => {
      (getReactProps(buttons[3] as unknown as FakeNodeLike)?.onAuxClick as ((e: unknown) => void) | undefined)?.(elecAux);
    });
    expect(elecAux.defaultPrevented).toBe(true);
    expect(elecAux.propagationStopped).toBe(true);
    expect(onSelectElectronicGroupById).toHaveBeenCalledWith('eg-matA');
    expect(onCloseOverlay).not.toHaveBeenCalled();

    // Inline candidate switcher button (POSCAR) middle-click opens specific file path and keeps sidebar open
    const poscarAux = makeMouseEvt(1);
    await act(async () => {
      (getReactProps(buttons[5] as unknown as FakeNodeLike)?.onAuxClick as ((e: unknown) => void) | undefined)?.(poscarAux);
    });
    expect(poscarAux.defaultPrevented).toBe(true);
    expect(poscarAux.propagationStopped).toBe(true);
    expect(onOpenStructureByNodeId).toHaveBeenLastCalledWith('node-matA', 'MatA/relax/POSCAR');
    expect(onCloseOverlay).not.toHaveBeenCalled();

    // Control: left-click still closes overlay drawer
    await act(async () => {
      (getReactProps(materialRow as unknown as FakeNodeLike)?.onClick as (() => void) | undefined)?.();
    });
    expect(onCloseOverlay).toHaveBeenCalledTimes(1);
    await mountedOverview.unmount();

    // ProjectTreeFileView middle-click test
    const onFileCloseOverlay = vi.fn();
    const onOpenFileViewer = vi.fn();
    const onBinaryFileNotice = vi.fn();
    const wavecarFile: ProjectFileEntry = {
      id: 'MatA/relax/WAVECAR',
      relativePath: 'MatA/relax/WAVECAR',
      sourcePath: 'MatA/relax/WAVECAR',
      name: 'WAVECAR',
      role: 'other',
      size: 64 * 1024 * 1024,
      cached: false,
      isTextViewable: false,
    };
    const fileIndex: ProjectIndex = {
      id: 'proj-files-1',
      name: 'FilesProj',
      sourceType: 'folder',
      importedAt: 1000,
      calculationCount: 1,
      ignoredLargeFileCount: 0,
      commonSubfolderNames: [],
      rootNodes: [],
      rawRootNodes: [
        {
          id: 'MatA',
          name: 'MatA',
          relativePath: 'MatA',
          children: [],
          files: [structureFileA, wavecarFile],
        },
      ],
    };

    const mountedFiles = await renderReactTree(
      createElement(ProjectTreeFileView, {
        projectIndex: fileIndex,
        isOverlayMode: true,
        useTouchTargetSizing: false,
        onCloseOverlay: onFileCloseOverlay,
        onOpenFileViewer,
        onBinaryFileNotice,
      }),
    );

    const rawItems = Array.from(mountedFiles.container.querySelectorAll('[role="treeitem"]'));
    // [0] MatA directory, [1] CONTCAR, [2] WAVECAR
    expect(rawItems).toHaveLength(3);
    const contcarRow = rawItems[1]!;
    const wavecarRow = rawItems[2]!;

    const fileMd = makeMouseEvt(1);
    const fileAux = makeMouseEvt(1);
    await act(async () => {
      (getReactProps(contcarRow as unknown as FakeNodeLike)?.onMouseDown as ((e: unknown) => void) | undefined)?.(fileMd);
      (getReactProps(contcarRow as unknown as FakeNodeLike)?.onAuxClick as ((e: unknown) => void) | undefined)?.(fileAux);
    });
    expect(fileMd.defaultPrevented).toBe(true);
    expect(fileAux.defaultPrevented).toBe(true);
    expect(onOpenFileViewer).toHaveBeenCalledTimes(1);
    expect(onOpenFileViewer).toHaveBeenCalledWith(structureFileA);
    expect(onFileCloseOverlay).not.toHaveBeenCalled();

    const binAux = makeMouseEvt(1);
    await act(async () => {
      (getReactProps(wavecarRow as unknown as FakeNodeLike)?.onAuxClick as ((e: unknown) => void) | undefined)?.(binAux);
    });
    expect(onBinaryFileNotice).toHaveBeenCalledTimes(1);
    expect(onBinaryFileNotice).toHaveBeenCalledWith(wavecarFile);
    expect(onFileCloseOverlay).not.toHaveBeenCalled();

    // Control: left-click on text-viewable file closes overlay drawer
    await act(async () => {
      (getReactProps(contcarRow as unknown as FakeNodeLike)?.onClick as (() => void) | undefined)?.();
    });
    expect(onOpenFileViewer).toHaveBeenCalledTimes(2);
    expect(onFileCloseOverlay).toHaveBeenCalledTimes(1);

    await mountedFiles.unmount();
  });
});
