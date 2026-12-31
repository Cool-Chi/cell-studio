import type { StructureState, Vec3 } from '../../core';
import type { InteractionMode } from '../../editor';
import {
  DEFAULT_VECTOR_OVERLAY_SETTINGS,
  DEFAULT_VIEWER_SETTINGS,
  EMPTY_HIGHLIGHT_ANNOTATIONS,
  autoDetectPolyhedronRules,
  buildMeasurementCanonicalKey,
  createDefaultBondSpecForPair,
  detectBondSpecs,
  pruneHighlightAnnotations,
  type BondRulesMode,
  type BondSpec,
  type ColorPaletteId,
  type DisplayStyle,
  type HighlightAnnotationState,
  type LatticePlaneRule,
  type MeasurementMode,
  type MeasurementRecord,
  type VectorFieldData,
  type ViewerSettings,
} from '../../viewer';
import {
  EMPTY_ELEMENT_COLORS,
  EMPTY_HIDDEN_ATOM_IDS,
  EMPTY_LATTICE_PLANES,
  EMPTY_MEASUREMENTS,
  EMPTY_MEASUREMENT_KEYS,
  type BondSpecPatch,
  type DisplayStyleTransitionResult,
  type HydrateViewportSessionInput,
} from './viewportSettingsTypes';

const MAX_BOND_SPEC_LENGTH = 10;
const MIN_BOND_SPEC_GAP = 0.01;

/**
 * Pure M10.8.3 display style transition state machine (Q1):
 * - Switching into `'polyhedral'` automatically enables `showPolyhedra: true`, records
 *   `polyhedraAutoEnabled: true` when polyhedra were previously hidden, and auto-detects
 *   (or re-enables disabled) polyhedron rules when zero enabled rules exist.
 * - Switching away from `'polyhedral'` automatically hides polyhedra ONLY when they were
 *   auto-enabled and not subsequently taken over manually (`polyhedraAutoEnabled === true`).
 */
export function applyDisplayStyleTransition(params: {
  readonly structure: StructureState;
  readonly prevSettings: ViewerSettings;
  readonly nextStyle: DisplayStyle;
  readonly polyhedraAutoEnabled: boolean;
}): DisplayStyleTransitionResult {
  const { structure, prevSettings, nextStyle, polyhedraAutoEnabled } = params;

  if (nextStyle === 'polyhedral') {
    const wasShowing = Boolean(prevSettings.showPolyhedra);
    const nextAutoEnabled = wasShowing ? polyhedraAutoEnabled : true;
    const existingRules = prevSettings.polyhedronRules ?? [];
    const hasEnabledRule = existingRules.some((rule) => rule.enabled);

    let nextRules = existingRules;
    if (!hasEnabledRule) {
      const detected = autoDetectPolyhedronRules(structure, {
        bondSpecs: prevSettings.bondSpecs,
        bondTolerance: prevSettings.bondTolerance,
        customCutoffs: prevSettings.customCutoffs,
      });
      if (detected.length > 0) {
        nextRules = detected;
      } else if (existingRules.length > 0) {
        nextRules = existingRules.map((rule) => ({ ...rule, enabled: true }));
      }
    }

    return {
      settings: {
        ...prevSettings,
        style: 'polyhedral',
        showPolyhedra: true,
        polyhedronRules: nextRules,
      },
      polyhedraAutoEnabled: nextAutoEnabled,
    };
  }

  if (polyhedraAutoEnabled) {
    return {
      settings: {
        ...prevSettings,
        style: nextStyle,
        showPolyhedra: false,
      },
      polyhedraAutoEnabled: false,
    };
  }

  return {
    settings: {
      ...prevSettings,
      style: nextStyle,
    },
    polyhedraAutoEnabled: false,
  };
}

/**
 * Pure M9.9 bond-rule reconciliation when `structure` changes due to editing
 * (substitution, supercell, slab, atom add/delete, undo/redo).
 * - In `'auto'` mode (or when no prior specs exist): recomputes `detectBondSpecs(structure)`.
 * - In `'custom'` mode: preserves all existing customized rules and appends newly detected
 *   rules for element pairs not yet present in `prevSpecs` (e.g. after doping/substitution).
 */
export function reconcileBondSpecsForStructure(
  structure: StructureState,
  prevSpecs: readonly BondSpec[] | undefined,
  mode: BondRulesMode | undefined,
): readonly BondSpec[] {
  const detected = detectBondSpecs(structure);
  if (mode !== 'custom' || !prevSpecs) {
    return detected;
  }
  const existingIds = new Set(prevSpecs.map((spec) => spec.id));
  const additions = detected.filter((spec) => !existingIds.has(spec.id));
  if (additions.length === 0) {
    return prevSpecs;
  }
  return [...prevSpecs, ...additions];
}

function clampBondRange(
  rawMinInput: number | undefined,
  fallbackMin: number,
  rawMaxInput: number | undefined,
  fallbackMax: number,
): { readonly safeMin: number; readonly safeMax: number } {
  const rawMin =
    rawMinInput !== undefined && Number.isFinite(rawMinInput)
      ? Math.max(0, Math.min(MAX_BOND_SPEC_LENGTH - MIN_BOND_SPEC_GAP, rawMinInput))
      : Math.max(0, Math.min(MAX_BOND_SPEC_LENGTH - MIN_BOND_SPEC_GAP, fallbackMin));
  const rawMax =
    rawMaxInput !== undefined && Number.isFinite(rawMaxInput)
      ? Math.max(MIN_BOND_SPEC_GAP, Math.min(MAX_BOND_SPEC_LENGTH, rawMaxInput))
      : Math.max(MIN_BOND_SPEC_GAP, Math.min(MAX_BOND_SPEC_LENGTH, fallbackMax));
  const safeMin = rawMin < rawMax ? rawMin : Math.max(0, rawMax - MIN_BOND_SPEC_GAP);
  const safeMax =
    rawMax > safeMin ? rawMax : Math.min(MAX_BOND_SPEC_LENGTH, safeMin + MIN_BOND_SPEC_GAP);
  return { safeMin, safeMax };
}

export function applyUpdateBondSpec(
  specs: readonly BondSpec[],
  id: string,
  patch: BondSpecPatch,
): readonly BondSpec[] {
  let changed = false;
  const next = specs.map((spec) => {
    if (spec.id !== id) return spec;
    const rawMin =
      patch.minLength !== undefined && Number.isFinite(patch.minLength)
        ? Math.max(0, Math.min(MAX_BOND_SPEC_LENGTH - MIN_BOND_SPEC_GAP, patch.minLength))
        : spec.minLength;
    const rawMax =
      patch.maxLength !== undefined && Number.isFinite(patch.maxLength)
        ? Math.max(MIN_BOND_SPEC_GAP, Math.min(MAX_BOND_SPEC_LENGTH, patch.maxLength))
        : spec.maxLength;
    const safeMin = rawMin < rawMax ? rawMin : Math.max(0, rawMax - MIN_BOND_SPEC_GAP);
    const safeMax =
      rawMax > safeMin ? rawMax : Math.min(MAX_BOND_SPEC_LENGTH, safeMin + MIN_BOND_SPEC_GAP);
    const nextEnabled = patch.enabled !== undefined ? patch.enabled : spec.enabled;
    const nextStyle = patch.style !== undefined ? patch.style : spec.style;
    if (
      safeMin === spec.minLength &&
      safeMax === spec.maxLength &&
      nextEnabled === spec.enabled &&
      nextStyle === spec.style
    ) {
      return spec;
    }
    changed = true;
    return {
      ...spec,
      minLength: Number(safeMin.toFixed(3)),
      maxLength: Number(safeMax.toFixed(3)),
      enabled: nextEnabled,
      style: nextStyle,
    };
  });
  return changed ? next : specs;
}

export function applyAddBondSpec(
  structure: StructureState,
  specs: readonly BondSpec[],
  elementA: string,
  elementB: string,
  overrides?: BondSpecPatch,
): readonly BondSpec[] {
  const created = createDefaultBondSpecForPair(structure, elementA, elementB);
  const { safeMin, safeMax } = clampBondRange(
    overrides?.minLength,
    created.minLength,
    overrides?.maxLength,
    created.maxLength,
  );
  const resolved: BondSpec = {
    ...created,
    minLength: Number(safeMin.toFixed(3)),
    maxLength: Number(safeMax.toFixed(3)),
    enabled: overrides?.enabled ?? true,
    style: overrides?.style ?? created.style,
  };
  const existingIdx = specs.findIndex((s) => s.id === resolved.id);
  if (existingIdx >= 0) {
    return specs.map((s, idx) => (idx === existingIdx ? resolved : s));
  }
  return [...specs, resolved];
}

export function applyRemoveBondSpec(
  specs: readonly BondSpec[],
  id: string,
): readonly BondSpec[] {
  const next = specs.filter((spec) => spec.id !== id);
  return next.length === specs.length ? specs : next;
}

export function createInitialViewerSettings(
  structure: StructureState,
  initialPalette: ColorPaletteId,
): ViewerSettings {
  return {
    ...DEFAULT_VIEWER_SETTINGS,
    colorPalette: initialPalette,
    bondSpecs: detectBondSpecs(structure),
    bondRulesMode: 'auto',
    completeBoundaryLigands: true,
  };
}

export function mergeSettingsPatchWithBondMode(
  base: ViewerSettings,
  patch: Partial<ViewerSettings>,
): ViewerSettings {
  const nextMode =
    patch.bondRulesMode !== undefined
      ? patch.bondRulesMode
      : patch.bondSpecs !== undefined
        ? 'custom'
        : base.bondRulesMode;
  return {
    ...base,
    ...patch,
    ...(nextMode !== undefined ? { bondRulesMode: nextMode } : {}),
  };
}

export function buildHydratedViewportSettings(
  snapshot: HydrateViewportSessionInput,
  globalColorPalette: ColorPaletteId,
): ViewerSettings {
  const nextCustomPalette = snapshot.hasCustomColorPalette ?? false;
  const effectivePalette = nextCustomPalette
    ? (snapshot.settings.colorPalette ?? globalColorPalette)
    : globalColorPalette;

  if (snapshot.settings.bondSpecs !== undefined) {
    return {
      ...snapshot.settings,
      colorPalette: effectivePalette,
    };
  }

  return {
    ...snapshot.settings,
    colorPalette: effectivePalette,
    bondSpecs: detectBondSpecs(snapshot.structure),
    bondRulesMode: snapshot.settings.bondRulesMode ?? 'auto',
    completeBoundaryLigands: snapshot.settings.completeBoundaryLigands ?? true,
  };
}

export interface VectorFieldPruneResult {
  readonly changed: boolean;
  readonly next: VectorFieldData | null;
}

export function pruneVectorFieldForStructure(
  prev: VectorFieldData | null,
  structure: StructureState,
): VectorFieldPruneResult {
  if (!prev) return { changed: false, next: prev };
  const entries = Object.entries(prev.vectorsByAtomId);
  if (entries.length === 0) return { changed: false, next: prev };

  const validIds = new Set(structure.atoms.map((a) => a.id));
  let removed = 0;
  const surviving: Record<string, Vec3> = {};
  for (const [id, vec] of entries) {
    if (validIds.has(id)) {
      surviving[id] = vec;
    } else {
      removed += 1;
    }
  }
  if (removed === 0) return { changed: false, next: prev };

  const next: VectorFieldData | null =
    Object.keys(surviving).length === 0
      ? null
      : {
          ...prev,
          vectorsByAtomId: surviving,
        };
  return { changed: true, next };
}

export function buildTier1SceneSettings(settings: ViewerSettings): ViewerSettings {
  return {
    style: settings.style,
    showUnitCell: true,
    showBoundaryAtoms: settings.showBoundaryAtoms,
    showBonds: settings.showBonds,
    showSelectiveDynamics: true,
    boundaryTolerance: settings.boundaryTolerance,
    bondTolerance: settings.bondTolerance,
    atomRadiusScale: settings.atomRadiusScale,
    bondRadius: settings.bondRadius,
    customCutoffs: settings.customCutoffs,
    ...(settings.bondSpecs !== undefined ? { bondSpecs: settings.bondSpecs } : {}),
    bondRulesMode: settings.bondRulesMode ?? 'auto',
    completeBoundaryLigands: settings.completeBoundaryLigands ?? true,
    projection: 'orthographic',
    theme: 'dark',
    showPolyhedra: settings.showPolyhedra ?? false,
    polyhedronOpacity: 0.42,
    showPolyhedronEdges: true,
    completeBoundaryPolyhedra: settings.completeBoundaryPolyhedra ?? true,
    polyhedronRules: settings.polyhedronRules ?? [],
    latticePlanes: EMPTY_LATTICE_PLANES,
    vectorOverlay: DEFAULT_VECTOR_OVERLAY_SETTINGS,
    colorPalette: settings.colorPalette ?? 'cpk',
    elementColorOverrides: settings.elementColorOverrides ?? EMPTY_ELEMENT_COLORS,
    shadingStyle: 'standard',
    silhouetteOutline: false,
    depthCueing: false,
    hiddenAtomIds: settings.hiddenAtomIds ?? EMPTY_HIDDEN_ATOM_IDS,
    highlightAnnotations: EMPTY_HIGHLIGHT_ANNOTATIONS,
  };
}

export function computeLatticePlaneGeoKey(rules: readonly LatticePlaneRule[]): string {
  return rules
    .map((r) => `${r.id}:${r.h},${r.k},${r.l}:${r.offset}:${r.enabled ? 1 : 0}`)
    .join('|');
}

export function resolveMeasurementAtoms<T>(
  measurementKeys: readonly string[],
  atomByKey: ReadonlyMap<string, T>,
): readonly T[] {
  const resolved: T[] = [];
  for (const key of measurementKeys) {
    const atom = atomByKey.get(key);
    if (atom) resolved.push(atom);
  }
  return resolved;
}

export interface MeasurementPickTransitionInput {
  readonly mode: MeasurementMode;
  readonly measurements: readonly MeasurementRecord[];
  readonly pendingKeys: readonly string[];
  readonly pickedKey: string;
  readonly createId: () => string;
}

export interface MeasurementPickTransitionResult {
  readonly measurements: readonly MeasurementRecord[];
  readonly pendingKeys: readonly string[];
  readonly completedRecord: MeasurementRecord | null;
}

/**
 * Pure multi-measurement state machine (zero React/DOM dependencies):
 * - Duplicate/self-pick inside `pendingKeys` is ignored so degenerate 0 Å legs never form.
 * - `'distance'` mode: 1st pick -> pending `[k1]`, 2nd pick -> commit undirected-deduped
 *   distance record & clear pending; 3rd pick opens a fresh distance (never enters angle).
 * - `'angle'` mode: 1st/2nd picks -> pending `[k1]`, `[k1, k2]`, 3rd pick -> commit
 *   undirected-deduped angle record & clear pending; 4th pick opens a fresh angle.
 */
export function commitMeasurementPickState(
  input: MeasurementPickTransitionInput,
): MeasurementPickTransitionResult {
  const { mode, measurements, pendingKeys, pickedKey, createId } = input;

  if (pendingKeys.includes(pickedKey)) {
    return {
      measurements,
      pendingKeys,
      completedRecord: null,
    };
  }

  const targetCount = mode === 'distance' ? 2 : 3;
  const nextPending = [...pendingKeys, pickedKey];
  if (nextPending.length < targetCount) {
    return {
      measurements,
      pendingKeys: nextPending,
      completedRecord: null,
    };
  }

  const candidateKeys = nextPending.slice(0, targetCount);
  const canonical = buildMeasurementCanonicalKey(mode, candidateKeys);
  const isDuplicate = measurements.some(
    (record) =>
      record.kind === mode &&
      buildMeasurementCanonicalKey(record.kind, record.instanceKeys) === canonical,
  );
  if (isDuplicate) {
    return {
      measurements,
      pendingKeys: EMPTY_MEASUREMENT_KEYS,
      completedRecord: null,
    };
  }

  const record: MeasurementRecord = {
    id: createId(),
    kind: mode,
    instanceKeys: candidateKeys,
  };
  return {
    measurements: [...measurements, record],
    pendingKeys: EMPTY_MEASUREMENT_KEYS,
    completedRecord: record,
  };
}

export function removeMeasurementById(
  measurements: readonly MeasurementRecord[],
  id: string,
): readonly MeasurementRecord[] {
  const next = measurements.filter((record) => record.id !== id);
  return next.length === measurements.length ? measurements : next;
}

export function cloneMeasurementRecords(
  records: readonly MeasurementRecord[],
): readonly MeasurementRecord[] {
  if (records.length === 0) return [];
  return records.map((record) => ({
    id: record.id,
    kind: record.kind,
    instanceKeys: [...record.instanceKeys],
  }));
}

/**
 * Compatibility bridge for Phase 1 consumers still reading single-record `measurementKeys`:
 * prefers active `pendingKeys`, otherwise exposes the most recently completed record's keys.
 */
export function deriveLegacyMeasurementKeys(
  measurements: readonly MeasurementRecord[],
  pendingKeys: readonly string[],
): readonly string[] {
  if (pendingKeys.length > 0) return pendingKeys;
  if (measurements.length > 0) {
    return measurements[measurements.length - 1]!.instanceKeys;
  }
  return EMPTY_MEASUREMENT_KEYS;
}

export interface MeasurementCycleTransition {
  readonly interactionMode: InteractionMode;
  readonly measurementMode: MeasurementMode;
}

/**
 * Pure 3D `M`-key cycling state machine:
 * Inspect -> Measure(distance) -> Measure(angle) -> Inspect.
 */
export function resolveNextMeasurementCycleState(
  interactionMode: InteractionMode,
  measurementMode: MeasurementMode,
): MeasurementCycleTransition {
  if (interactionMode !== 'measure') {
    return {
      interactionMode: 'measure',
      measurementMode: 'distance',
    };
  }
  if (measurementMode === 'distance') {
    return {
      interactionMode: 'measure',
      measurementMode: 'angle',
    };
  }
  return {
    interactionMode: 'inspect',
    measurementMode: 'distance',
  };
}

/**
 * Remove stale or duplicate `hiddenAtomIds` that no longer exist in `structure.atoms`.
 * Preserves array reference identity when no pruning is needed to avoid redundant renders.
 */
export function pruneHiddenAtomIdsForStructure(
  hiddenAtomIds: readonly string[] | undefined,
  structure: StructureState,
): readonly string[] {
  if (!hiddenAtomIds || hiddenAtomIds.length === 0) {
    return hiddenAtomIds ?? EMPTY_HIDDEN_ATOM_IDS;
  }

  const validIds = new Set<string>();
  for (let i = 0; i < structure.atoms.length; i += 1) {
    validIds.add(structure.atoms[i]!.id);
  }

  const seen = new Set<string>();
  let changed = false;
  const surviving: string[] = [];

  for (let i = 0; i < hiddenAtomIds.length; i += 1) {
    const id = hiddenAtomIds[i]!;
    if (!validIds.has(id) || seen.has(id)) {
      changed = true;
      continue;
    }
    seen.add(id);
    surviving.push(id);
  }

  if (!changed) return hiddenAtomIds;
  return surviving.length === 0 ? EMPTY_HIDDEN_ATOM_IDS : surviving;
}

/**
 * Remove stale highlight annotations referencing atoms deleted from `structure.atoms`.
 * Preserves reference identity when unaffected to avoid redundant Tier-2 updates.
 */
export function pruneHighlightAnnotationsForStructure(
  annotations: HighlightAnnotationState | undefined,
  structure: StructureState,
): HighlightAnnotationState {
  if (!annotations) return EMPTY_HIGHLIGHT_ANNOTATIONS;
  const validIds = new Set<string>();
  for (let i = 0; i < structure.atoms.length; i += 1) {
    validIds.add(structure.atoms[i]!.id);
  }
  return pruneHighlightAnnotations(annotations, validIds);
}

export interface HideAtomIdsResult {
  readonly settings: ViewerSettings;
  readonly newlyHiddenIds: readonly string[];
}

/**
 * Pure non-destructive hide transition (ADR-066): appends valid, currently visible atom IDs
 * into `settings.hiddenAtomIds` without touching `StructureState`.
 */
export function hideAtomIdsInSettings(
  settings: ViewerSettings,
  idsToHide: readonly string[],
  structure: StructureState,
): HideAtomIdsResult {
  if (idsToHide.length === 0) {
    return { settings, newlyHiddenIds: EMPTY_HIDDEN_ATOM_IDS };
  }

  const validIds = new Set<string>();
  for (let i = 0; i < structure.atoms.length; i += 1) {
    validIds.add(structure.atoms[i]!.id);
  }

  const prevHidden = settings.hiddenAtomIds ?? EMPTY_HIDDEN_ATOM_IDS;
  const existingSet = new Set<string>(prevHidden);
  const newlyHidden: string[] = [];

  for (let i = 0; i < idsToHide.length; i += 1) {
    const id = idsToHide[i]!;
    if (!validIds.has(id) || existingSet.has(id)) continue;
    existingSet.add(id);
    newlyHidden.push(id);
  }

  if (newlyHidden.length === 0) {
    return { settings, newlyHiddenIds: EMPTY_HIDDEN_ATOM_IDS };
  }

  return {
    settings: {
      ...settings,
      hiddenAtomIds: [...prevHidden, ...newlyHidden],
    },
    newlyHiddenIds: newlyHidden,
  };
}

/**
 * Pure non-destructive unhide transition: removes requested atom IDs from `settings.hiddenAtomIds`.
 */
export function showAtomIdsInSettings(
  settings: ViewerSettings,
  idsToShow: readonly string[],
): ViewerSettings {
  const prevHidden = settings.hiddenAtomIds;
  if (!prevHidden || prevHidden.length === 0 || idsToShow.length === 0) {
    return settings;
  }

  const showSet = new Set<string>(idsToShow);
  const nextHidden = prevHidden.filter((id) => !showSet.has(id));
  if (nextHidden.length === prevHidden.length) {
    return settings;
  }

  return {
    ...settings,
    hiddenAtomIds: nextHidden.length === 0 ? EMPTY_HIDDEN_ATOM_IDS : nextHidden,
  };
}

function resolveAtomIdForInstanceKey(
  instanceKey: string,
  structure: StructureState,
  atomByKey?: ReadonlyMap<string, { readonly atomId: string }>,
): string | null {
  const resolved = atomByKey?.get(instanceKey);
  if (resolved) return resolved.atomId;
  const colonIdx = instanceKey.indexOf(':');
  if (colonIdx <= 0) return null;
  const atomIndex = Number(instanceKey.slice(0, colonIdx));
  if (!Number.isInteger(atomIndex) || atomIndex < 0 || atomIndex >= structure.atoms.length) {
    return null;
  }
  return structure.atoms[atomIndex]?.id ?? null;
}

export interface HiddenMeasurementPruneResult {
  readonly measurements: readonly MeasurementRecord[];
  readonly pendingKeys: readonly string[];
}

/**
 * Prune completed measurements and pending measurement picks whose endpoints reference
 * any hidden physical atom ID. Preserves reference identity when unaffected.
 */
export function pruneMeasurementsForHiddenAtoms(
  measurements: readonly MeasurementRecord[],
  pendingKeys: readonly string[],
  hiddenIdSet: ReadonlySet<string>,
  structure: StructureState,
  atomByKey?: ReadonlyMap<string, { readonly atomId: string }>,
): HiddenMeasurementPruneResult {
  if (hiddenIdSet.size === 0) {
    return { measurements, pendingKeys };
  }

  const isHiddenKey = (key: string): boolean => {
    const atomId = resolveAtomIdForInstanceKey(key, structure, atomByKey);
    return atomId !== null && hiddenIdSet.has(atomId);
  };

  let nextMeasurements = measurements;
  if (measurements.length > 0) {
    const surviving = measurements.filter(
      (record) => !record.instanceKeys.some((key) => isHiddenKey(key)),
    );
    if (surviving.length !== measurements.length) {
      nextMeasurements = surviving.length === 0 ? EMPTY_MEASUREMENTS : surviving;
    }
  }

  let nextPendingKeys = pendingKeys;
  if (pendingKeys.length > 0) {
    const survivingKeys = pendingKeys.filter((key) => !isHiddenKey(key));
    if (survivingKeys.length !== pendingKeys.length) {
      nextPendingKeys = survivingKeys.length === 0 ? EMPTY_MEASUREMENT_KEYS : survivingKeys;
    }
  }

  return {
    measurements: nextMeasurements,
    pendingKeys: nextPendingKeys,
  };
}


