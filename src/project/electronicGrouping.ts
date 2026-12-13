/**
 * Lightweight aggregation facade for the CellStudio stage-semantic electronic
 * structure grouping, manual override, and bidirectional same-material lookup engine.
 *
 * Delegates stage classification, group assembly/overrides, material-container
 * pairing, four-pass clustering, and bidirectional lookup to pure headless
 * submodules under `./grouping/`.
 */
export {
  classifyCalculationStage,
  classifyStageName,
  extractStageVariantSuffix,
} from './grouping/stageClassifier';

export { applyManualGroupOverride } from './grouping/groupAssembly';

export { buildElectronicGroups } from './grouping/groupBuilder';

export {
  findElectronicGroupForStructureNode,
  findPrimaryStructureNodeForElectronicGroup,
} from './grouping/materialLookup';

export {
  buildProjectOverviewTree,
  collectOverviewFolderIds,
  collectOverviewMaterials,
  compactOverviewNodes,
  filterOverviewTree,
  getInitialExpandedOverviewFolderIds,
} from './grouping/overviewTreeBuilder';
