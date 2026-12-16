/**
 * Pure cross-directory and flat-directory VASP electronic structure pairing engine.
 *
 * Resolves paired Band (`EIGENVAL`, `PROCAR`, `KPOINTS`, `POSCAR/CONTCAR`),
 * DOS (`DOSCAR`, `POSCAR/CONTCAR`), and reference Fermi energy sources
 * (`dos/DOSCAR` -> `scf/OUTCAR` -> `relax/OUTCAR` -> `band/DOSCAR` -> `band/OUTCAR`)
 * regardless of whether the user clicks a parent material group (e.g. `Doped_Sn/`),
 * a stage subfolder (e.g. `Doped_Sn/band/` or `Doped_Sn/dos/`), or a flat folder.
 *
 * Architecture invariant: zero React, Three.js, DOM, Node.js, or WASM dependencies.
 */
import { findProjectNodeById, isPotentiallyNonEmptyFile } from './projectScanner';
import type {
  ElectronicGroup,
  ProjectFileEntry,
  ProjectIndex,
  ProjectTreeNode,
} from './types';

export type ElectronicStageKind = 'band' | 'dos' | 'scf' | 'relax';

export interface ElectronicFileSource {
  readonly nodeId: string;
  readonly entry: ProjectFileEntry;
  /** True when the file resides in a sibling/parent directory outside the band directory. */
  readonly isSibling: boolean;
}

export type PairedProjectFile = ElectronicFileSource;

export interface ElectronicFermiCandidate {
  readonly kind: 'doscar' | 'outcar';
  readonly stage: ElectronicStageKind | 'local';
  readonly source: ElectronicFileSource;
}

export interface ResolvedElectronicBundle {
  readonly groupId: string;
  readonly groupName: string;
  readonly targetNodeId: string;
  readonly isFlat: boolean;
  readonly bandNodeId: string | null;
  readonly dosNodeId: string | null;
  readonly scfNodeId: string | null;
  readonly eigenval: ElectronicFileSource | null;
  readonly procar: ElectronicFileSource | null;
  readonly kpoints: ElectronicFileSource | null;
  readonly doscar: ElectronicFileSource | null;
  /** Isolated `WAVECAR` binary source bound strictly from a band-semantic node. */
  readonly wavecar?: PairedProjectFile | null;
  readonly bandStructureFile: ElectronicFileSource | null;
  readonly dosStructureFile: ElectronicFileSource | null;
  readonly fermiCandidates: readonly ElectronicFermiCandidate[];
  readonly primaryFermiCandidate: ElectronicFermiCandidate | null;
  readonly hasBand: boolean;
  readonly hasDos: boolean;
  readonly pairedFiles: readonly ElectronicFileSource[];
}

interface NodeWithParent {
  readonly node: ProjectTreeNode;
  readonly parent: ProjectTreeNode | null;
}

/**
 * Classify standard VASP workflow stage subfolder names (`band*`, `dos*`, `scf*`, `relax*`).
 * Returns `null` for general material/system folder names so unrelated materials are never
 * mistakenly paired across sibling folders.
 */
export function classifyElectronicStageName(folderName: string): ElectronicStageKind | null {
  const lower = folderName.trim().toLowerCase();
  if (!lower) return null;

  if (
    lower === 'band' ||
    lower === 'bands' ||
    lower === 'nscf' ||
    /^bands?(?:[_\-\s.]|$)/.test(lower) ||
    /(?:^|[_\-\s.])bands?$/.test(lower) ||
    /^nscf(?:[_\-\s.]|$)/.test(lower)
  ) {
    return 'band';
  }

  if (
    lower === 'dos' ||
    lower === 'pdos' ||
    /^p?dos(?:[_\-\s.]|$)/.test(lower) ||
    /(?:^|[_\-\s.])p?dos$/.test(lower)
  ) {
    return 'dos';
  }

  if (
    lower === 'scf' ||
    lower === 'static' ||
    /^scf(?:[_\-\s.]|$)/.test(lower) ||
    /^static(?:[_\-\s.]|$)/.test(lower) ||
    /(?:^|[_\-\s.])scf$/.test(lower)
  ) {
    return 'scf';
  }

  if (
    lower === 'relax' ||
    lower === 'opt' ||
    lower === 'geom' ||
    /^relax(?:[_\-\s.]|$)/.test(lower) ||
    /^opt(?:[_\-\s.]|$)/.test(lower) ||
    /^geom(?:[_\-\s.]|$)/.test(lower)
  ) {
    return 'relax';
  }

  return null;
}

/**
 * Returns `true` if `node` itself or any descendant calculation contains Band or DOS files.
 */
export function nodeHasElectronicData(node: ProjectTreeNode): boolean {
  if (
    node.isCalculation &&
    node.calculation &&
    (node.calculation.roleFlags.hasBand || node.calculation.roleFlags.hasDos)
  ) {
    return true;
  }
  for (const child of node.children) {
    if (nodeHasElectronicData(child)) return true;
  }
  return false;
}

/**
 * Collect top-level selectable electronic material groups or flat electronic nodes
 * for quick-load UI lists (e.g. empty canvas shortcuts).
 */
export function collectElectronicGroups(
  nodes: readonly ProjectTreeNode[],
): ProjectTreeNode[] {
  const result: ProjectTreeNode[] = [];

  const walk = (list: readonly ProjectTreeNode[]): void => {
    for (const node of list) {
      if (!nodeHasElectronicData(node)) continue;
      const hasDirectStageChild = node.children.some(
        (child) => classifyElectronicStageName(child.name) !== null,
      );
      if (node.isCalculation || hasDirectStageChild) {
        result.push(node);
        continue;
      }
      if (node.children.length > 0) {
        walk(node.children);
      } else {
        result.push(node);
      }
    }
  };

  walk(nodes);
  return result;
}

function findNodeWithParent(
  nodes: readonly ProjectTreeNode[],
  targetNodeId: string,
  parent: ProjectTreeNode | null = null,
): NodeWithParent | null {
  for (const node of nodes) {
    if (node.id === targetNodeId) {
      return { node, parent };
    }
    if (node.children.length > 0) {
      const found = findNodeWithParent(node.children, targetNodeId, node);
      if (found !== null) return found;
    }
  }
  return null;
}

function findExactFile(
  node: ProjectTreeNode | null,
  lowerFileName: string,
): ProjectFileEntry | null {
  if (!node || !node.calculation) return null;
  for (const file of node.calculation.files) {
    if (file.name.toLowerCase() === lowerFileName && isPotentiallyNonEmptyFile(file)) {
      return file;
    }
  }
  return null;
}

function findWavecarFile(node: ProjectTreeNode | null): ProjectFileEntry | null {
  const wavecar = node?.calculation?.wavecarFile ?? null;
  if (!wavecar || !isPotentiallyNonEmptyFile(wavecar)) return null;
  return wavecar;
}

function findPrimaryStructureFile(node: ProjectTreeNode | null): ProjectFileEntry | null {
  if (!node || !node.calculation) return null;
  const primaryPath = node.calculation.primaryStructurePath;
  if (!primaryPath) return null;
  return (
    node.calculation.structureFiles.find((file) => file.relativePath === primaryPath) ??
    node.calculation.structureFiles.find((file) => isPotentiallyNonEmptyFile(file)) ??
    null
  );
}

function makeSource(
  node: ProjectTreeNode,
  entry: ProjectFileEntry,
  bandNodeId: string | null,
): ElectronicFileSource {
  return {
    nodeId: node.id,
    entry,
    isSibling: bandNodeId !== null ? node.id !== bandNodeId : false,
  };
}

function pickBestStageNode(
  candidates: readonly ProjectTreeNode[],
  stage: ElectronicStageKind,
  predicate: (node: ProjectTreeNode) => boolean,
  preferredNodeId: string | null,
): ProjectTreeNode | null {
  const matching = candidates.filter(predicate);
  if (matching.length === 0) return null;

  // Prefer the exact node clicked if it already matches the stage name (or for band/dos)
  if (preferredNodeId !== null) {
    const clicked = matching.find((n) => n.id === preferredNodeId);
    if (clicked) {
      const clickedStage = classifyElectronicStageName(clicked.name);
      if (clickedStage === stage) return clicked;
      // If no dedicated sibling stage folder exists, allow clicked node directly
      const hasDedicatedStage = matching.some(
        (n) => classifyElectronicStageName(n.name) === stage,
      );
      if (!hasDedicatedStage) return clicked;
    }
  }

  // Prefer exact stage folder name (`band`, `dos`, `scf`, `relax`)
  const exact = matching.find((n) => n.name.trim().toLowerCase() === stage);
  if (exact) return exact;

  // Next prefer stage-prefixed folder name (`band_soc`, `dos_hse`, `scf_pbe`, `relax_1`)
  const prefixed = matching.find((n) => classifyElectronicStageName(n.name) === stage);
  if (prefixed) return prefixed;

  return matching[0] ?? null;
}

function collectDirectCalcNodes(nodes: readonly ProjectTreeNode[]): ProjectTreeNode[] {
  const result: ProjectTreeNode[] = [];
  for (const node of nodes) {
    if (node.isCalculation && node.calculation) {
      result.push(node);
    }
  }
  return result;
}

function collectDescendantCalcNodes(root: ProjectTreeNode): ProjectTreeNode[] {
  const result: ProjectTreeNode[] = [];
  const walk = (node: ProjectTreeNode): void => {
    if (node.isCalculation && node.calculation) {
      result.push(node);
    }
    for (const child of node.children) {
      walk(child);
    }
  };
  walk(root);
  return result;
}

/**
 * Resolve all paired Band, DOS, structure, and Fermi reference files for a target
 * project tree node (either a parent material group, a stage subfolder, or a flat folder).
 */
export function resolveElectronicBundle(
  projectIndex: ProjectIndex,
  targetNodeId: string,
): ResolvedElectronicBundle | null {
  const located = findNodeWithParent(projectIndex.rootNodes, targetNodeId);
  if (!located) return null;

  const { node: targetNode, parent } = located;

  let groupId = targetNode.id;
  let groupName = targetNode.name;
  let scopeNodes: ProjectTreeNode[] = [];
  let isFlat = false;

  const targetStage = classifyElectronicStageName(targetNode.name);

  if (!targetNode.isCalculation) {
    // User clicked a parent material group (e.g. `Doped_Sn/`).
    // Prefer direct calculation children; fall back to full subtree if nested another level.
    const directCalcs = collectDirectCalcNodes(targetNode.children);
    scopeNodes =
      directCalcs.length > 0 ? directCalcs : collectDescendantCalcNodes(targetNode);
    isFlat = scopeNodes.length <= 1;
  } else {
    // Target is a calculation node. Check whether it belongs to a staged material group
    // (siblings like `band/`, `dos/`, `scf/`, `relax/`, or composite parent + stage children).
    const siblingList = parent ? parent.children : projectIndex.rootNodes;
    const siblingCalcs = collectDirectCalcNodes(siblingList);
    const hasStageSibling = siblingCalcs.some(
      (sib) => classifyElectronicStageName(sib.name) !== null,
    );

    const targetChildCalcs = collectDirectCalcNodes(targetNode.children);
    const hasStageChild = targetChildCalcs.some(
      (child) => classifyElectronicStageName(child.name) !== null,
    );

    if ((targetStage !== null || hasStageSibling) && siblingCalcs.length > 1) {
      // Staged siblings under `parent` (or unwrapped single-material project root)
      groupId = parent ? parent.id : projectIndex.id;
      groupName = parent ? parent.name : projectIndex.name;
      scopeNodes = [...siblingCalcs];
      if (parent && parent.isCalculation && parent.calculation) {
        scopeNodes.push(parent);
      }
      isFlat = false;
    } else if (hasStageChild) {
      // Composite parent calculation node (e.g. `CsPbBr3/` with `OUTCAR` and child `band/` + `dos/`)
      groupId = targetNode.id;
      groupName = targetNode.name;
      scopeNodes = [targetNode, ...targetChildCalcs];
      isFlat = false;
    } else if (parent && parent.isCalculation && parent.calculation && targetStage !== null) {
      // Child stage folder under a composite parent calculation folder
      groupId = parent.id;
      groupName = parent.name;
      scopeNodes = [parent, ...siblingCalcs];
      isFlat = false;
    } else {
      // Flat single calculation folder (keep isolated from unrelated sibling materials)
      groupId = targetNode.id;
      groupName = targetNode.name;
      scopeNodes = [targetNode];
      isFlat = true;
    }
  }

  if (scopeNodes.length === 0) return null;

  // 1. Identify Band node
  const bandNode = pickBestStageNode(
    scopeNodes,
    'band',
    (n) => Boolean(n.calculation?.roleFlags.hasBand),
    targetNode.id,
  );
  const bandNodeId = bandNode ? bandNode.id : null;

  // 2. Identify DOS node:
  // If a dedicated `dos*` folder has DOSCAR, prefer it over a low-density `band/DOSCAR`.
  const dedicatedDosNode = pickBestStageNode(
    scopeNodes,
    'dos',
    (n) =>
      classifyElectronicStageName(n.name) === 'dos' &&
      findExactFile(n, 'doscar') !== null,
    targetNode.id,
  );
  const nonBandDosNode =
    dedicatedDosNode ??
    scopeNodes.find(
      (n) => n.id !== bandNodeId && findExactFile(n, 'doscar') !== null,
    ) ??
    null;
  const fallbackLocalDosNode =
    nonBandDosNode === null && bandNode && findExactFile(bandNode, 'doscar') !== null
      ? bandNode
      : null;
  const dosNode = dedicatedDosNode ?? nonBandDosNode ?? fallbackLocalDosNode;
  const dosNodeId = dosNode ? dosNode.id : null;

  // 3. Identify SCF & Relax nodes (for Fermi energy & fallback structure)
  const scfNode = pickBestStageNode(
    scopeNodes,
    'scf',
    (n) =>
      classifyElectronicStageName(n.name) === 'scf' &&
      (findExactFile(n, 'outcar') !== null || findPrimaryStructureFile(n) !== null),
    null,
  );
  const relaxNode = pickBestStageNode(
    scopeNodes,
    'relax',
    (n) =>
      classifyElectronicStageName(n.name) === 'relax' &&
      (findExactFile(n, 'outcar') !== null || findPrimaryStructureFile(n) !== null),
    null,
  );

  // 4. Resolve Band files
  const eigenvalEntry = findExactFile(bandNode, 'eigenval');
  const procarEntry = findExactFile(bandNode, 'procar');
  const kpointsEntry = findExactFile(bandNode, 'kpoints');

  const eigenval =
    bandNode && eigenvalEntry ? makeSource(bandNode, eigenvalEntry, bandNodeId) : null;
  const procar =
    bandNode && procarEntry ? makeSource(bandNode, procarEntry, bandNodeId) : null;
  const kpoints =
    bandNode && kpointsEntry ? makeSource(bandNode, kpointsEntry, bandNodeId) : null;

  // 5. Resolve DOS file
  const doscarEntry = findExactFile(dosNode, 'doscar');
  const doscar =
    dosNode && doscarEntry ? makeSource(dosNode, doscarEntry, bandNodeId) : null;

  // 6. Resolve structures for reciprocal lattice & element ordering
  const resolveStructureFor = (
    preferred: ProjectTreeNode | null,
  ): ElectronicFileSource | null => {
    const order: (ProjectTreeNode | null)[] = [
      preferred,
      bandNode,
      dosNode,
      scfNode,
      relaxNode,
      ...scopeNodes,
    ];
    for (const candidate of order) {
      if (!candidate) continue;
      const entry = findPrimaryStructureFile(candidate);
      if (entry) {
        return makeSource(candidate, entry, bandNodeId);
      }
    }
    return null;
  };

  const bandStructureFile = bandNode ? resolveStructureFor(bandNode) : null;
  const dosStructureFile = dosNode ? resolveStructureFor(dosNode) : null;

  // 7. Build ordered Fermi reference candidates:
  // Priority: dos/DOSCAR -> scf/OUTCAR -> relax/OUTCAR -> other sibling OUTCAR -> band/DOSCAR -> band/OUTCAR
  const fermiCandidates: ElectronicFermiCandidate[] = [];
  const seenFermiPaths = new Set<string>();
  const pushFermiCandidate = (
    kind: 'doscar' | 'outcar',
    stage: ElectronicStageKind | 'local',
    node: ProjectTreeNode | null,
    entry: ProjectFileEntry | null,
  ): void => {
    if (!node || !entry) return;
    if (seenFermiPaths.has(entry.relativePath)) return;
    seenFermiPaths.add(entry.relativePath);
    fermiCandidates.push({
      kind,
      stage,
      source: makeSource(node, entry, bandNodeId),
    });
  };

  if (dosNode && dosNode.id !== bandNodeId) {
    pushFermiCandidate('doscar', 'dos', dosNode, findExactFile(dosNode, 'doscar'));
  }
  if (scfNode && scfNode.id !== bandNodeId) {
    pushFermiCandidate('outcar', 'scf', scfNode, findExactFile(scfNode, 'outcar'));
  }
  if (relaxNode && relaxNode.id !== bandNodeId) {
    pushFermiCandidate('outcar', 'relax', relaxNode, findExactFile(relaxNode, 'outcar'));
  }
  // Any other non-band calculation node in scope (e.g. composite parent folder with OUTCAR)
  for (const node of scopeNodes) {
    if (node.id === bandNodeId) continue;
    const outcar = findExactFile(node, 'outcar');
    if (outcar) {
      pushFermiCandidate(
        'outcar',
        classifyElectronicStageName(node.name) ?? 'scf',
        node,
        outcar,
      );
    }
  }
  if (bandNode) {
    pushFermiCandidate(
      'doscar',
      isFlat ? 'local' : 'band',
      bandNode,
      findExactFile(bandNode, 'doscar'),
    );
    pushFermiCandidate(
      'outcar',
      isFlat ? 'local' : 'band',
      bandNode,
      findExactFile(bandNode, 'outcar'),
    );
  }
  // Pure DOS-only flat node without bandNode
  if (!bandNode && dosNode) {
    pushFermiCandidate('doscar', 'dos', dosNode, findExactFile(dosNode, 'doscar'));
    pushFermiCandidate('outcar', 'local', dosNode, findExactFile(dosNode, 'outcar'));
  }

  // 8. Deduplicated paired file list for UI inspection
  const pairedFiles: ElectronicFileSource[] = [];
  const seenPaired = new Set<string>();
  const addPaired = (src: ElectronicFileSource | null): void => {
    if (!src || seenPaired.has(src.entry.relativePath)) return;
    seenPaired.add(src.entry.relativePath);
    pairedFiles.push(src);
  };
  addPaired(eigenval);
  addPaired(procar);
  addPaired(kpoints);
  addPaired(doscar);
  addPaired(bandStructureFile);
  addPaired(dosStructureFile);
  if (fermiCandidates[0]) {
    addPaired(fermiCandidates[0].source);
  }

  const hasBand = eigenval !== null || procar !== null;
  const hasDos = doscar !== null;
  const wavecarEntry = hasBand ? findWavecarFile(bandNode) : null;
  const wavecar =
    bandNode && wavecarEntry ? makeSource(bandNode, wavecarEntry, bandNodeId) : null;

  return {
    groupId,
    groupName,
    targetNodeId,
    isFlat,
    bandNodeId,
    dosNodeId,
    scfNodeId: scfNode ? scfNode.id : null,
    eigenval,
    procar,
    kpoints,
    doscar,
    wavecar,
    bandStructureFile,
    dosStructureFile,
    fermiCandidates,
    primaryFermiCandidate: fermiCandidates[0] ?? null,
    hasBand,
    hasDos,
    pairedFiles,
  };
}

/**
 * Resolve a full `ResolvedElectronicBundle` directly from a stage-semantic `ElectronicGroup`
 * (including any manual `applyManualGroupOverride` assignments).
 */
export function resolveElectronicBundleForGroup(
  projectIndex: ProjectIndex,
  group: ElectronicGroup,
): ResolvedElectronicBundle | null {
  const lookup = (nodeId: string | null): ProjectTreeNode | null =>
    nodeId ? findProjectNodeById(projectIndex.rootNodes, nodeId) : null;

  const bandNode = lookup(group.bandNodeId);
  const dosNode = lookup(group.dosNodeId);
  const scfNode = lookup(group.scfNodeId);
  const relaxNode = lookup(group.relaxNodeId);
  const fermiNode = lookup(group.fermiNodeId);
  const structureNode = lookup(group.structureNodeId);
  const containerNode = lookup(group.containerNodeId);

  if (!bandNode && !dosNode && !fermiNode) {
    return null;
  }

  const bandNodeId = bandNode?.id ?? null;
  const dosNodeId = dosNode?.id ?? null;
  const isFlat =
    group.rule === 'flat-electronic' || group.rule === 'auxiliary-candidate';

  const eigenvalEntry = findExactFile(bandNode, 'eigenval');
  const procarEntry = findExactFile(bandNode, 'procar');
  const kpointsEntry = findExactFile(bandNode, 'kpoints');
  const doscarEntry = findExactFile(dosNode, 'doscar');

  const eigenval =
    bandNode && eigenvalEntry ? makeSource(bandNode, eigenvalEntry, bandNodeId) : null;
  const procar =
    bandNode && procarEntry ? makeSource(bandNode, procarEntry, bandNodeId) : null;
  const kpoints =
    bandNode && kpointsEntry ? makeSource(bandNode, kpointsEntry, bandNodeId) : null;
  const doscar =
    dosNode && doscarEntry ? makeSource(dosNode, doscarEntry, bandNodeId) : null;

  const resolveStructureFor = (
    preferred: ProjectTreeNode | null,
  ): ElectronicFileSource | null => {
    const order: (ProjectTreeNode | null)[] = [
      preferred,
      structureNode,
      bandNode,
      dosNode,
      scfNode,
      relaxNode,
      containerNode,
      fermiNode,
    ];
    for (const candidate of order) {
      if (!candidate) continue;
      const entry = findPrimaryStructureFile(candidate);
      if (entry) {
        return makeSource(candidate, entry, bandNodeId);
      }
    }
    return null;
  };

  const bandStructureFile = bandNode ? resolveStructureFor(bandNode) : null;
  const dosStructureFile = dosNode ? resolveStructureFor(dosNode) : null;

  const fermiCandidates: ElectronicFermiCandidate[] = [];
  const seenFermiPaths = new Set<string>();
  const pushFermiCandidate = (
    kind: 'doscar' | 'outcar',
    stage: ElectronicStageKind | 'local',
    node: ProjectTreeNode | null,
    entry: ProjectFileEntry | null,
  ): void => {
    if (!node || !entry) return;
    if (seenFermiPaths.has(entry.relativePath)) return;
    seenFermiPaths.add(entry.relativePath);
    fermiCandidates.push({
      kind,
      stage,
      source: makeSource(node, entry, bandNodeId),
    });
  };

  const toFermiStage = (
    stage: ElectronicGroup['fermiSourceStage'],
    fallback: ElectronicStageKind | 'local',
  ): ElectronicStageKind | 'local' => {
    if (
      stage === 'band' ||
      stage === 'dos' ||
      stage === 'scf' ||
      stage === 'relax' ||
      stage === 'local'
    ) {
      return stage;
    }
    return fallback;
  };

  // Honor explicit/selected group Fermi source first (critical for manual overrides)
  if (fermiNode) {
    const resolvedStage = toFermiStage(
      group.fermiSourceStage,
      classifyElectronicStageName(fermiNode.name) ?? 'local',
    );
    if (group.fermiSourceKind === 'doscar') {
      pushFermiCandidate('doscar', resolvedStage, fermiNode, findExactFile(fermiNode, 'doscar'));
      pushFermiCandidate('outcar', resolvedStage, fermiNode, findExactFile(fermiNode, 'outcar'));
    } else if (group.fermiSourceKind === 'outcar') {
      pushFermiCandidate('outcar', resolvedStage, fermiNode, findExactFile(fermiNode, 'outcar'));
      pushFermiCandidate('doscar', resolvedStage, fermiNode, findExactFile(fermiNode, 'doscar'));
    } else {
      pushFermiCandidate('doscar', resolvedStage, fermiNode, findExactFile(fermiNode, 'doscar'));
      pushFermiCandidate('outcar', resolvedStage, fermiNode, findExactFile(fermiNode, 'outcar'));
    }
  }

  // Append standard self-consistent fallbacks in priority order
  if (dosNode && dosNode.id !== bandNodeId) {
    pushFermiCandidate('doscar', 'dos', dosNode, findExactFile(dosNode, 'doscar'));
  }
  if (scfNode && scfNode.id !== bandNodeId) {
    pushFermiCandidate('outcar', 'scf', scfNode, findExactFile(scfNode, 'outcar'));
  }
  if (relaxNode && relaxNode.id !== bandNodeId) {
    pushFermiCandidate('outcar', 'relax', relaxNode, findExactFile(relaxNode, 'outcar'));
  }
  if (containerNode && containerNode.isCalculation && containerNode.id !== bandNodeId) {
    pushFermiCandidate(
      'outcar',
      classifyElectronicStageName(containerNode.name) ?? 'scf',
      containerNode,
      findExactFile(containerNode, 'outcar'),
    );
  }
  if (bandNode) {
    pushFermiCandidate(
      'doscar',
      isFlat ? 'local' : 'band',
      bandNode,
      findExactFile(bandNode, 'doscar'),
    );
    pushFermiCandidate(
      'outcar',
      isFlat ? 'local' : 'band',
      bandNode,
      findExactFile(bandNode, 'outcar'),
    );
  }
  if (!bandNode && dosNode) {
    pushFermiCandidate('doscar', 'dos', dosNode, findExactFile(dosNode, 'doscar'));
    pushFermiCandidate('outcar', 'local', dosNode, findExactFile(dosNode, 'outcar'));
  }

  const pairedFiles: ElectronicFileSource[] = [];
  const seenPaired = new Set<string>();
  const addPaired = (src: ElectronicFileSource | null): void => {
    if (!src || seenPaired.has(src.entry.relativePath)) return;
    seenPaired.add(src.entry.relativePath);
    pairedFiles.push(src);
  };
  addPaired(eigenval);
  addPaired(procar);
  addPaired(kpoints);
  addPaired(doscar);
  addPaired(bandStructureFile);
  addPaired(dosStructureFile);
  if (fermiCandidates[0]) {
    addPaired(fermiCandidates[0].source);
  }

  const targetNodeId =
    group.containerNodeId ?? bandNodeId ?? dosNodeId ?? fermiNode?.id ?? group.id;

  const hasBand = eigenval !== null || procar !== null;
  const wavecarEntry = hasBand ? findWavecarFile(bandNode) : null;
  const wavecar =
    bandNode && wavecarEntry ? makeSource(bandNode, wavecarEntry, bandNodeId) : null;

  return {
    groupId: group.id,
    groupName: group.displayName,
    targetNodeId,
    isFlat,
    bandNodeId,
    dosNodeId,
    scfNodeId: scfNode ? scfNode.id : null,
    eigenval,
    procar,
    kpoints,
    doscar,
    wavecar,
    bandStructureFile,
    dosStructureFile,
    fermiCandidates,
    primaryFermiCandidate: fermiCandidates[0] ?? null,
    hasBand,
    hasDos: doscar !== null,
    pairedFiles,
  };
}
