/**
 * Pure electronic group assembly helpers: file evidence predicates, Fermi-level
 * source resolution, capabilities/summary builders, group factory, and immutable
 * manual pairing overrides.
 *
 * Architecture invariant: zero React, Three.js, DOM, IndexedDB, Node.js, or WASM dependencies.
 */
import { isPotentiallyNonEmptyFile } from '../scanner/fileClassifier';
import { findProjectNodeById } from '../scanner/treeBuilder';
import type {
  ElectronicGroup,
  ElectronicGroupCapabilities,
  ElectronicGroupOverride,
  ElectronicGroupRule,
  ElectronicGroupTier,
  ProjectIndex,
  ProjectTreeNode,
  StageKind,
} from '../types';
import { classifyCalculationStage, classifyStageName } from './stageClassifier';

export interface OrderedElectronicGroup {
  readonly group: ElectronicGroup;
  readonly treeOrderIndex: number;
}

export function hasNonEmptyFile(node: ProjectTreeNode | null, lowerFileName: string): boolean {
  if (!node || !node.calculation) return false;
  return node.calculation.files.some(
    (file) =>
      file.name.toLowerCase() === lowerFileName && isPotentiallyNonEmptyFile(file),
  );
}

export function hasLineModeKpoints(node: ProjectTreeNode | null): boolean {
  if (!node || !node.calculation) return false;
  return node.calculation.files.some(
    (file) =>
      file.name.toLowerCase() === 'kpoints' &&
      isPotentiallyNonEmptyFile(file) &&
      file.kpointsLineMode === true,
  );
}

export function hasAnyNonEmptyStructure(node: ProjectTreeNode | null): boolean {
  return Boolean(node?.calculation?.primaryStructurePath);
}

export function hasNonEmptyWavecar(node: ProjectTreeNode | null): boolean {
  const wavecar = node?.calculation?.wavecarFile ?? null;
  return wavecar !== null && isPotentiallyNonEmptyFile(wavecar);
}

function formatRelativeLabel(nodeId: string, containerNodeId: string | null): string {
  if (nodeId === '.') return './';
  if (containerNodeId && containerNodeId !== '.') {
    const prefix = `${containerNodeId}/`;
    if (nodeId.startsWith(prefix)) {
      return `${nodeId.slice(prefix.length)}/`;
    }
  }
  return `${nodeId}/`;
}

function buildSourceSummary(params: {
  containerNodeId: string | null;
  bandNodeId: string | null;
  dosNodeId: string | null;
  fermiNodeId: string | null;
  fermiSourceKind: 'doscar' | 'outcar' | null;
}): string {
  const parts: string[] = [];
  const { containerNodeId, bandNodeId, dosNodeId, fermiNodeId, fermiSourceKind } = params;

  if (bandNodeId !== null) {
    parts.push(`Band: ${formatRelativeLabel(bandNodeId, containerNodeId)}`);
  }
  if (dosNodeId !== null) {
    parts.push(`DOS: ${formatRelativeLabel(dosNodeId, containerNodeId)}`);
  }
  if (fermiNodeId !== null && fermiSourceKind !== null) {
    const fileLabel = fermiSourceKind === 'doscar' ? 'DOSCAR' : 'OUTCAR';
    parts.push(`EF: ${formatRelativeLabel(fermiNodeId, containerNodeId)}${fileLabel}`);
  }

  return parts.join(' · ');
}

function resolveFermiSelection(params: {
  bandNode: ProjectTreeNode | null;
  dosNode: ProjectTreeNode | null;
  scfNode: ProjectTreeNode | null;
  relaxNode: ProjectTreeNode | null;
  containerNode: ProjectTreeNode | null;
  isLocalFlat: boolean;
}): {
  fermiNodeId: string | null;
  fermiSourceKind: 'doscar' | 'outcar' | null;
  fermiSourceStage: StageKind | 'local' | null;
} {
  const { bandNode, dosNode, scfNode, relaxNode, containerNode, isLocalFlat } = params;
  const bandNodeId = bandNode?.id ?? null;

  if (dosNode && dosNode.id !== bandNodeId && hasNonEmptyFile(dosNode, 'doscar')) {
    return { fermiNodeId: dosNode.id, fermiSourceKind: 'doscar', fermiSourceStage: 'dos' };
  }
  if (scfNode && scfNode.id !== bandNodeId && hasNonEmptyFile(scfNode, 'outcar')) {
    return { fermiNodeId: scfNode.id, fermiSourceKind: 'outcar', fermiSourceStage: 'scf' };
  }
  if (relaxNode && relaxNode.id !== bandNodeId && hasNonEmptyFile(relaxNode, 'outcar')) {
    return { fermiNodeId: relaxNode.id, fermiSourceKind: 'outcar', fermiSourceStage: 'relax' };
  }
  if (
    containerNode &&
    containerNode.isCalculation &&
    containerNode.id !== bandNodeId &&
    hasNonEmptyFile(containerNode, 'outcar')
  ) {
    return {
      fermiNodeId: containerNode.id,
      fermiSourceKind: 'outcar',
      fermiSourceStage: classifyStageName(containerNode.name) ?? 'scf',
    };
  }
  if (bandNode && hasNonEmptyFile(bandNode, 'doscar')) {
    return {
      fermiNodeId: bandNode.id,
      fermiSourceKind: 'doscar',
      fermiSourceStage: isLocalFlat ? 'local' : 'band',
    };
  }
  if (bandNode && hasNonEmptyFile(bandNode, 'outcar')) {
    return {
      fermiNodeId: bandNode.id,
      fermiSourceKind: 'outcar',
      fermiSourceStage: isLocalFlat ? 'local' : 'band',
    };
  }
  if (dosNode && hasNonEmptyFile(dosNode, 'doscar')) {
    return {
      fermiNodeId: dosNode.id,
      fermiSourceKind: 'doscar',
      fermiSourceStage: isLocalFlat ? 'local' : 'dos',
    };
  }
  if (dosNode && hasNonEmptyFile(dosNode, 'outcar')) {
    return {
      fermiNodeId: dosNode.id,
      fermiSourceKind: 'outcar',
      fermiSourceStage: isLocalFlat ? 'local' : 'dos',
    };
  }
  return { fermiNodeId: null, fermiSourceKind: null, fermiSourceStage: null };
}

function resolveStructureNodeId(
  candidates: readonly (ProjectTreeNode | null)[],
): string | null {
  for (const candidate of candidates) {
    if (candidate && hasAnyNonEmptyStructure(candidate)) {
      return candidate.id;
    }
  }
  return null;
}

function buildCapabilities(params: {
  bandNode: ProjectTreeNode | null;
  dosNode: ProjectTreeNode | null;
  structureNodeId: string | null;
  fermiNodeId: string | null;
}): ElectronicGroupCapabilities {
  const { bandNode, dosNode, structureNodeId, fermiNodeId } = params;
  const hasProcar = hasNonEmptyFile(bandNode, 'procar');
  const hasBand = hasNonEmptyFile(bandNode, 'eigenval') || hasProcar;
  const hasDos = hasNonEmptyFile(dosNode, 'doscar');
  const hasKpoints = hasNonEmptyFile(bandNode, 'kpoints');
  const hasWavecar = hasBand && hasNonEmptyWavecar(bandNode);
  return {
    hasBand,
    hasDos,
    hasProcar,
    hasKpoints,
    hasStructure: structureNodeId !== null,
    hasFermi: fermiNodeId !== null,
    ...(hasWavecar ? { hasWavecar: true } : {}),
  };
}

export function createGroupFromNodes(params: {
  id: string;
  displayName: string;
  containerNodeId: string | null;
  tier: ElectronicGroupTier;
  rule: ElectronicGroupRule;
  variantSuffix: string | null;
  siblingVariantIds?: readonly string[];
  bandNode: ProjectTreeNode | null;
  dosNode: ProjectTreeNode | null;
  scfNode: ProjectTreeNode | null;
  relaxNode: ProjectTreeNode | null;
  containerNode: ProjectTreeNode | null;
  isLocalFlat: boolean;
}): ElectronicGroup {
  const {
    id,
    displayName,
    containerNodeId,
    tier,
    rule,
    variantSuffix,
    siblingVariantIds,
    bandNode,
    dosNode,
    scfNode,
    relaxNode,
    containerNode,
    isLocalFlat,
  } = params;

  const fermi = resolveFermiSelection({
    bandNode,
    dosNode,
    scfNode,
    relaxNode,
    containerNode,
    isLocalFlat,
  });

  const structureNodeId = resolveStructureNodeId([
    bandNode,
    dosNode,
    scfNode,
    relaxNode,
    containerNode,
  ]);

  const capabilities = buildCapabilities({
    bandNode,
    dosNode,
    structureNodeId,
    fermiNodeId: fermi.fermiNodeId,
  });

  const sourceSummary = buildSourceSummary({
    containerNodeId,
    bandNodeId: bandNode?.id ?? null,
    dosNodeId: dosNode?.id ?? null,
    fermiNodeId: fermi.fermiNodeId,
    fermiSourceKind: fermi.fermiSourceKind,
  });

  return {
    id,
    displayName,
    containerNodeId,
    tier,
    rule,
    variantSuffix,
    ...(siblingVariantIds && siblingVariantIds.length > 0 ? { siblingVariantIds } : {}),
    bandNodeId: bandNode?.id ?? null,
    dosNodeId: dosNode?.id ?? null,
    scfNodeId: scfNode?.id ?? null,
    relaxNodeId: relaxNode?.id ?? null,
    fermiNodeId: fermi.fermiNodeId,
    fermiSourceKind: fermi.fermiSourceKind,
    fermiSourceStage: fermi.fermiSourceStage,
    structureNodeId,
    sourceSummary,
    capabilities,
    hasManualOverride: false,
  };
}

function inferLeafName(nodeId: string): string {
  const parts = nodeId.split('/').filter((seg) => seg.length > 0);
  return parts[parts.length - 1] ?? nodeId;
}

/**
 * Pure immutable manual pairing override for any `ElectronicGroup`.
 * Allows replacing or clearing `bandNodeId`, `dosNodeId`, and/or `fermiNodeId`.
 * When `projectIndex` is provided, file capabilities and Fermi file kind are refreshed directly
 * from the target nodes.
 */
export function applyManualGroupOverride(
  group: ElectronicGroup,
  override: ElectronicGroupOverride,
  projectIndex?: ProjectIndex,
): ElectronicGroup {
  const hasBandOverride = override.bandNodeId !== undefined;
  const hasDosOverride = override.dosNodeId !== undefined;
  const hasFermiOverride = override.fermiNodeId !== undefined;

  if (!hasBandOverride && !hasDosOverride && !hasFermiOverride) {
    return group;
  }

  const nextBandNodeId =
    override.bandNodeId !== undefined ? override.bandNodeId : group.bandNodeId;
  const nextDosNodeId =
    override.dosNodeId !== undefined ? override.dosNodeId : group.dosNodeId;
  const nextFermiNodeId =
    override.fermiNodeId !== undefined ? override.fermiNodeId : group.fermiNodeId;

  let nextFermiSourceKind = group.fermiSourceKind;
  let nextFermiSourceStage = group.fermiSourceStage;
  let nextStructureNodeId = group.structureNodeId;
  let nextCapabilities: ElectronicGroupCapabilities;

  if (projectIndex) {
    const bandNode = nextBandNodeId
      ? findProjectNodeById(projectIndex.rootNodes, nextBandNodeId)
      : null;
    const dosNode = nextDosNodeId
      ? findProjectNodeById(projectIndex.rootNodes, nextDosNodeId)
      : null;
    const scfNode = group.scfNodeId
      ? findProjectNodeById(projectIndex.rootNodes, group.scfNodeId)
      : null;
    const relaxNode = group.relaxNodeId
      ? findProjectNodeById(projectIndex.rootNodes, group.relaxNodeId)
      : null;
    const fermiNode = nextFermiNodeId
      ? findProjectNodeById(projectIndex.rootNodes, nextFermiNodeId)
      : null;

    if (hasFermiOverride) {
      if (!fermiNode) {
        nextFermiSourceKind = null;
        nextFermiSourceStage = null;
      } else {
        const fermiStage = classifyCalculationStage(fermiNode.name, fermiNode.calculation);
        const hasDoscar = hasNonEmptyFile(fermiNode, 'doscar');
        const hasOutcar = hasNonEmptyFile(fermiNode, 'outcar');
        if (hasDoscar && (fermiNode.id === nextDosNodeId || fermiStage === 'dos' || !hasOutcar)) {
          nextFermiSourceKind = 'doscar';
        } else if (hasOutcar) {
          nextFermiSourceKind = 'outcar';
        } else if (hasDoscar) {
          nextFermiSourceKind = 'doscar';
        } else {
          nextFermiSourceKind = null;
        }
        nextFermiSourceStage =
          nextFermiSourceKind !== null
            ? fermiStage === 'generic'
              ? 'local'
              : fermiStage
            : null;
      }
    }

    nextStructureNodeId =
      resolveStructureNodeId([bandNode, dosNode, scfNode, relaxNode, fermiNode]) ??
      group.structureNodeId;

    nextCapabilities = buildCapabilities({
      bandNode,
      dosNode,
      structureNodeId: nextStructureNodeId,
      fermiNodeId: nextFermiNodeId,
    });
  } else {
    if (hasFermiOverride) {
      if (nextFermiNodeId === null) {
        nextFermiSourceKind = null;
        nextFermiSourceStage = null;
      } else if (nextFermiNodeId !== group.fermiNodeId) {
        const inferredStage = classifyStageName(inferLeafName(nextFermiNodeId));
        nextFermiSourceKind =
          nextFermiNodeId === nextDosNodeId || inferredStage === 'dos'
            ? 'doscar'
            : 'outcar';
        nextFermiSourceStage = inferredStage ?? 'local';
      }
    }

    nextCapabilities = {
      hasBand: nextBandNodeId !== null,
      hasDos: nextDosNodeId !== null,
      hasProcar:
        nextBandNodeId === group.bandNodeId ? group.capabilities.hasProcar : false,
      hasKpoints:
        nextBandNodeId === group.bandNodeId ? group.capabilities.hasKpoints : false,
      hasStructure: nextStructureNodeId !== null,
      hasFermi: nextFermiNodeId !== null,
      ...(nextBandNodeId === group.bandNodeId && group.capabilities.hasWavecar
        ? { hasWavecar: true }
        : {}),
    };
  }

  const nextSourceSummary = buildSourceSummary({
    containerNodeId: group.containerNodeId,
    bandNodeId: nextBandNodeId,
    dosNodeId: nextDosNodeId,
    fermiNodeId: nextFermiNodeId,
    fermiSourceKind: nextFermiSourceKind,
  });

  return {
    ...group,
    bandNodeId: nextBandNodeId,
    dosNodeId: nextDosNodeId,
    fermiNodeId: nextFermiNodeId,
    fermiSourceKind: nextFermiSourceKind,
    fermiSourceStage: nextFermiSourceStage,
    structureNodeId: nextStructureNodeId,
    sourceSummary: nextSourceSummary,
    capabilities: nextCapabilities,
    hasManualOverride: true,
  };
}
