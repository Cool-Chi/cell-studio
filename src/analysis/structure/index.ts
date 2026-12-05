import type { StructureState } from '../../core/types';
import { analyzeBonds } from './bondAnalysis';
import { compareLatticeToReference, computeLatticeMetrics } from './latticeMetrics';
import { analyzeOctahedra } from './octahedralMetrics';
import { analyzePerovskiteTolerance } from './perovskiteTolerance';
import type { StructureAnalysisOptions, StructureAnalysisReport } from './types';

export * from './types';
export * from './neighborSearch';
export * from './shannonRadii';
export * from './perovskiteTolerance';
export * from './latticeMetrics';
export * from './bondAnalysis';
export * from './octahedralMetrics';
export * from './exportReport';

/**
 * Unified pure-function entry point for crystallographic and perovskite structure analysis.
 *
 * Accepts any CellStudio StructureState (POSCAR, CONTCAR, CIF, XYZ) and an optional
 * reference StructureState for cross-structure strain comparison.
 */
export function analyzeStructure(
  structure: StructureState,
  referenceStructure?: StructureState | null,
  options?: StructureAnalysisOptions,
): StructureAnalysisReport {
  const structureName = options?.structureName?.trim() || structure.comment.trim() || 'Structure';
  const perovskite = analyzePerovskiteTolerance(structure, options);
  const lattice = computeLatticeMetrics(structure, perovskite, options);

  let referenceComparison = null;
  if (referenceStructure) {
    const refPerovskite = analyzePerovskiteTolerance(referenceStructure, {
      siteAssignments: options?.siteAssignments,
      shannonPresetOverrides: options?.shannonPresetOverrides,
      shannonRadiusOverrides: options?.shannonRadiusOverrides,
    });
    const refLattice = computeLatticeMetrics(referenceStructure, refPerovskite);
    const referenceName =
      options?.referenceName?.trim() || referenceStructure.comment.trim() || 'Reference';
    referenceComparison = compareLatticeToReference(lattice, refLattice, referenceName);
  }

  const bonds = analyzeBonds(structure, lattice, perovskite, options);
  const octahedral = analyzeOctahedra(structure, perovskite, bonds, options);

  return {
    structureName,
    lattice,
    referenceComparison,
    perovskite,
    bonds,
    octahedral,
  };
}
