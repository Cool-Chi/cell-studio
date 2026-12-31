/**
 * Pure TypeScript serializer and runtime-validated deserializer for `.cellstudio.json` (Schema v1).
 */
import { det3, norm3 } from '../core';
import type { AtomSite, Mat3, ParseWarning, SelectiveDynamicsFlags, StructureState, Vec3 } from '../core';
import {
  DEFAULT_BOND_HIGHLIGHT_THICKNESS,
  DEFAULT_HIGHLIGHT_COLOR_HEX,
  DEFAULT_MIN_BOND_LENGTH,
  DEFAULT_VECTOR_OVERLAY_SETTINGS,
  DEFAULT_VIEWER_SETTINGS,
  EMPTY_HIGHLIGHT_ANNOTATIONS,
  MAX_BOND_HIGHLIGHT_THICKNESS,
  MIN_BOND_HIGHLIGHT_THICKNESS,
  VALID_COLOR_PALETTES,
  buildAngleHighlightId,
  buildAtomHighlightId,
  buildBondHighlightId,
  detectBondSpecs,
  makePairKey,
  normalizeElementOverrides,
  orderBondPairElements,
} from '../viewer';
import type {
  AngleHighlightAnnotation,
  AtomHighlightAnnotation,
  BondHighlightAnnotation,
  BondRulesMode,
  BondSpec,
  BondStyle,
  ColorPaletteId,
  DisplayStyle,
  HighlightAnnotationState,
  LatticePlaneRule,
  PolyhedronRule,
  ProjectionMode,
  ShadingStyle,
  ThemeMode,
  VectorColorMode,
  VectorFieldData,
  VectorOriginMode,
  VectorOverlaySettings,
  ViewerSettings,
} from '../viewer';
import { IoParseError } from './errors';
import type {
  CameraSnapshotState,
  IoWarning,
  ProjectArchiveDeserializeResult,
  ProjectArchiveV1,
} from './types';

const KNOWN_TOP_LEVEL_KEYS = new Set<string>([
  'schemaVersion',
  'appName',
  'savedAt',
  'sourceLabel',
  'structure',
  'viewerSettings',
  'cameraState',
  'symmetry',
  'vectorField',
]);

const VALID_STYLES = new Set<DisplayStyle>([
  'ball-and-stick',
  'space-filling',
  'stick',
  'polyhedral',
]);
const VALID_SHADING_STYLES = new Set<ShadingStyle>(['standard', 'glossy', 'matte', 'toon']);
const VALID_PROJECTIONS = new Set<ProjectionMode>(['orthographic', 'perspective']);
const VALID_THEMES = new Set<ThemeMode>(['dark', 'light']);
const VALID_VECTOR_ORIGINS = new Set<VectorOriginMode>(['atom', 'centered']);
const VALID_VECTOR_COLORS = new Set<VectorColorMode>(['uniform', 'magnitude', 'sign-z']);
const VALID_BOND_STYLES = new Set<BondStyle>(['solid', 'dashed']);
const VALID_BOND_RULES_MODES = new Set<BondRulesMode>(['auto', 'custom']);
const VALID_WARNING_CODES = new Set<ParseWarning['code']>([
  'VASP4_NO_SPECIES',
  'LEFT_HANDED_LATTICE',
  'NON_CONSECUTIVE_SPECIES',
  'COMMENT_TRUNCATED',
  'NEGATIVE_VOLUME_SCALING',
  'VELOCITY_BLOCK_STRIPPED',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parseVec3(value: unknown): Vec3 | null {
  if (!Array.isArray(value) || value.length !== 3) {
    return null;
  }
  const [x, y, z] = value;
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(z)) {
    return null;
  }
  return [x, y, z];
}

function parseMat3(value: unknown): Mat3 | null {
  if (!Array.isArray(value) || value.length !== 3) {
    return null;
  }
  const r0 = parseVec3(value[0]);
  const r1 = parseVec3(value[1]);
  const r2 = parseVec3(value[2]);
  if (!r0 || !r1 || !r2) {
    return null;
  }
  return [r0, r1, r2];
}

function parseSelectiveDynamics(value: unknown): SelectiveDynamicsFlags | undefined {
  if (!isRecord(value)) return undefined;
  if (
    typeof value.x === 'boolean' &&
    typeof value.y === 'boolean' &&
    typeof value.z === 'boolean'
  ) {
    return { x: value.x, y: value.y, z: value.z };
  }
  return undefined;
}

function parseStructureState(value: unknown): StructureState | null {
  if (!isRecord(value)) {
    return null;
  }
  const lattice = parseMat3(value.lattice);
  if (!lattice) {
    return null;
  }
  const det = det3(lattice);
  if (!Number.isFinite(det) || Math.abs(det) <= 1e-8) {
    return null;
  }

  if (!Array.isArray(value.atoms) || value.atoms.length === 0) {
    return null;
  }

  const atoms: AtomSite[] = [];
  for (let i = 0; i < value.atoms.length; i++) {
    const rawAtom = value.atoms[i];
    if (!isRecord(rawAtom)) {
      return null;
    }
    const frac = parseVec3(rawAtom.frac);
    if (!frac) {
      return null;
    }
    const element = typeof rawAtom.element === 'string' ? rawAtom.element.trim() : '';
    if (element.length === 0) {
      return null;
    }
    const id =
      typeof rawAtom.id === 'string' && rawAtom.id.trim().length > 0
        ? rawAtom.id
        : `a${i + 1}`;
    const rawLabel =
      typeof rawAtom.rawLabel === 'string' && rawAtom.rawLabel.trim().length > 0
        ? rawAtom.rawLabel
        : element;
    const selectiveDynamics = parseSelectiveDynamics(rawAtom.selectiveDynamics);
    atoms.push(
      selectiveDynamics
        ? { id, element, rawLabel, frac, selectiveDynamics }
        : { id, element, rawLabel, frac },
    );
  }

  const warnings: ParseWarning[] = [];
  if (Array.isArray(value.warnings)) {
    for (const w of value.warnings) {
      if (
        isRecord(w) &&
        typeof w.code === 'string' &&
        VALID_WARNING_CODES.has(w.code as ParseWarning['code']) &&
        typeof w.message === 'string'
      ) {
        warnings.push({ code: w.code as ParseWarning['code'], message: w.message });
      }
    }
  }

  let sourceSpeciesOrder: string[] | undefined;
  if (
    Array.isArray(value.sourceSpeciesOrder) &&
    value.sourceSpeciesOrder.every((s): s is string => typeof s === 'string' && s.length > 0)
  ) {
    sourceSpeciesOrder = [...value.sourceSpeciesOrder];
  }

  const hasSelectiveDynamics =
    typeof value.hasSelectiveDynamics === 'boolean'
      ? value.hasSelectiveDynamics
      : atoms.some((a) => a.selectiveDynamics !== undefined);

  const originalCoordMode: 'Direct' | 'Cartesian' =
    value.originalCoordMode === 'Cartesian' ? 'Cartesian' : 'Direct';

  const comment = typeof value.comment === 'string' ? value.comment : 'Restored structure';

  return sourceSpeciesOrder
    ? {
        comment,
        lattice,
        atoms,
        hasSelectiveDynamics,
        originalCoordMode,
        warnings,
        sourceSpeciesOrder,
      }
    : {
        comment,
        lattice,
        atoms,
        hasSelectiveDynamics,
        originalCoordMode,
        warnings,
      };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function parseNumberInRange(
  raw: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  return isFiniteNumber(raw) ? clamp(raw, min, max) : fallback;
}

function parseCustomCutoffs(raw: unknown): Record<string, number> {
  if (!isRecord(raw)) {
    return {};
  }
  const out: Record<string, number> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (key.trim().length > 0 && isFiniteNumber(val) && val > 0 && val <= 20) {
      out[key] = val;
    }
  }
  return out;
}

function parseBondSpecs(raw: unknown): BondSpec[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const seenIds = new Set<string>();
  const specs: BondSpec[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!isRecord(item)) continue;
    const rawA = typeof item.elementA === 'string' ? item.elementA.trim() : '';
    const rawB = typeof item.elementB === 'string' ? item.elementB.trim() : '';
    if (rawA.length === 0 || rawB.length === 0) continue;

    const minLength =
      isFiniteNumber(item.minLength) && item.minLength >= 0 && item.minLength < 20
        ? item.minLength
        : DEFAULT_MIN_BOND_LENGTH;
    if (!isFiniteNumber(item.maxLength) || item.maxLength <= minLength || item.maxLength > 20) {
      continue;
    }

    const [elementA, elementB] = orderBondPairElements(rawA, rawB);
    const id = makePairKey(elementA, elementB);
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const enabled = typeof item.enabled === 'boolean' ? item.enabled : true;
    const style: BondStyle =
      typeof item.style === 'string' && VALID_BOND_STYLES.has(item.style as BondStyle)
        ? (item.style as BondStyle)
        : 'solid';

    specs.push({
      id,
      elementA,
      elementB,
      minLength,
      maxLength: item.maxLength,
      enabled,
      style,
    });
  }
  return specs;
}

function migrateLegacyBondSpecs(
  currentStructure: StructureState,
  customCutoffs: Readonly<Record<string, number>>,
): { readonly bondSpecs: BondSpec[]; readonly bondRulesMode: BondRulesMode } {
  const detected = detectBondSpecs(currentStructure).map((spec) => ({ ...spec }));
  const entries = Object.entries(customCutoffs);
  if (entries.length === 0) {
    return { bondSpecs: detected, bondRulesMode: 'auto' };
  }

  let appliedCustom = false;
  for (const [pairKey, cutoff] of entries) {
    const parts = pairKey.split('-').map((p) => p.trim()).filter(Boolean);
    if (parts.length !== 2) continue;
    const [rawA, rawB] = parts as [string, string];
    const [elementA, elementB] = orderBondPairElements(rawA, rawB);
    const id = makePairKey(elementA, elementB);
    const existingIndex = detected.findIndex((s) => s.id === id);
    if (existingIndex >= 0) {
      const existing = detected[existingIndex]!;
      detected[existingIndex] = {
        ...existing,
        minLength: Math.min(existing.minLength, Math.max(0, cutoff - 0.01)),
        maxLength: cutoff,
        enabled: true,
      };
    } else {
      detected.push({
        id,
        elementA,
        elementB,
        minLength: Math.min(DEFAULT_MIN_BOND_LENGTH, Math.max(0, cutoff - 0.01)),
        maxLength: cutoff,
        enabled: true,
        style: 'solid',
      });
    }
    appliedCustom = true;
  }

  return {
    bondSpecs: detected,
    bondRulesMode: appliedCustom ? 'custom' : 'auto',
  };
}

function parsePolyhedronRules(raw: unknown): PolyhedronRule[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const rules: PolyhedronRule[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!isRecord(item)) continue;
    const centerElement =
      typeof item.centerElement === 'string' ? item.centerElement.trim() : '';
    const ligandElement =
      typeof item.ligandElement === 'string' ? item.ligandElement.trim() : '';
    if (centerElement.length === 0 || ligandElement.length === 0) continue;
    if (!isFiniteNumber(item.maxDistance) || item.maxDistance <= 0 || item.maxDistance > 20) {
      continue;
    }
    const minCoordination = isFiniteNumber(item.minCoordination)
      ? Math.max(3, Math.round(item.minCoordination))
      : 4;
    const id =
      typeof item.id === 'string' && item.id.trim().length > 0
        ? item.id
        : `${centerElement}-${ligandElement}-${i}`;
    const enabled = typeof item.enabled === 'boolean' ? item.enabled : true;
    const colorHex =
      typeof item.colorHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(item.colorHex.trim())
        ? item.colorHex.trim()
        : undefined;
    rules.push(
      colorHex
        ? { id, centerElement, ligandElement, maxDistance: item.maxDistance, minCoordination, colorHex, enabled }
        : { id, centerElement, ligandElement, maxDistance: item.maxDistance, minCoordination, enabled },
    );
  }
  return rules;
}

function parseHexColor(raw: unknown, fallback: string): string {
  return typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.trim())
    ? raw.trim()
    : fallback;
}

function parseLatticePlanes(raw: unknown): LatticePlaneRule[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const planes: LatticePlaneRule[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!isRecord(item)) continue;
    const h = item.h;
    const k = item.k;
    const l = item.l;
    if (
      typeof h !== 'number' ||
      typeof k !== 'number' ||
      typeof l !== 'number' ||
      !Number.isInteger(h) ||
      !Number.isInteger(k) ||
      !Number.isInteger(l) ||
      (h === 0 && k === 0 && l === 0)
    ) {
      continue;
    }
    if (!isFiniteNumber(item.offset)) {
      continue;
    }
    const id =
      typeof item.id === 'string' && item.id.trim().length > 0 ? item.id : `plane-${i}`;
    planes.push({
      id,
      h,
      k,
      l,
      offset: item.offset,
      colorHex: parseHexColor(item.colorHex, '#38BDF8'),
      opacity: parseNumberInRange(item.opacity, 0.35, 0.05, 0.9),
      showBorder: typeof item.showBorder === 'boolean' ? item.showBorder : true,
      enabled: typeof item.enabled === 'boolean' ? item.enabled : true,
    });
  }
  return planes;
}

function parseVectorOverlaySettings(raw: unknown): VectorOverlaySettings {
  const d = DEFAULT_VECTOR_OVERLAY_SETTINGS;
  if (!isRecord(raw)) {
    return { ...d };
  }
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : d.enabled,
    scale: parseNumberInRange(raw.scale, d.scale, 0.1, 20),
    minMagnitude: parseNumberInRange(raw.minMagnitude, d.minMagnitude, 0, 100),
    shaftRadius: parseNumberInRange(raw.shaftRadius, d.shaftRadius, 0.01, 1.0),
    headRadius: parseNumberInRange(raw.headRadius, d.headRadius, 0.02, 2.0),
    headLengthRatio: parseNumberInRange(raw.headLengthRatio, d.headLengthRatio, 0.05, 0.8),
    originMode:
      typeof raw.originMode === 'string' &&
      VALID_VECTOR_ORIGINS.has(raw.originMode as VectorOriginMode)
        ? (raw.originMode as VectorOriginMode)
        : d.originMode,
    colorMode:
      typeof raw.colorMode === 'string' &&
      VALID_VECTOR_COLORS.has(raw.colorMode as VectorColorMode)
        ? (raw.colorMode as VectorColorMode)
        : d.colorMode,
    uniformColorHex: parseHexColor(raw.uniformColorHex, d.uniformColorHex),
    positiveColorHex: parseHexColor(raw.positiveColorHex, d.positiveColorHex),
    negativeColorHex: parseHexColor(raw.negativeColorHex, d.negativeColorHex),
  };
}

function parseVectorField(raw: unknown): VectorFieldData | null {
  if (!isRecord(raw) || !isRecord(raw.vectorsByAtomId)) {
    return null;
  }
  const vectorsByAtomId: Record<string, Vec3> = {};
  for (const [atomId, val] of Object.entries(raw.vectorsByAtomId)) {
    if (atomId.trim().length === 0) continue;
    const vec = parseVec3(val);
    if (vec) {
      vectorsByAtomId[atomId] = vec;
    }
  }
  const label =
    typeof raw.label === 'string' && raw.label.trim().length > 0 ? raw.label.trim() : 'Custom';
  const unit = typeof raw.unit === 'string' ? raw.unit.trim() : 'a.u.';
  return {
    label,
    unit,
    vectorsByAtomId,
  };
}

function parseHiddenAtomIds(raw: unknown, currentStructure: StructureState): string[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return [];
  }
  const validIds = new Set<string>();
  for (const atom of currentStructure.atoms) {
    validIds.add(atom.id);
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (typeof item !== 'string' || item.length === 0) continue;
    if (!validIds.has(item) || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

function parseHighlightAnnotations(
  raw: unknown,
  currentStructure: StructureState,
): HighlightAnnotationState {
  if (!isRecord(raw)) {
    return EMPTY_HIGHLIGHT_ANNOTATIONS;
  }

  const validIds = new Set<string>();
  for (const atom of currentStructure.atoms) {
    validIds.add(atom.id);
  }

  const atoms: AtomHighlightAnnotation[] = [];
  const seenAtomIds = new Set<string>();
  if (Array.isArray(raw.atoms)) {
    for (let i = 0; i < raw.atoms.length; i += 1) {
      const item = raw.atoms[i];
      if (!isRecord(item) || typeof item.atomId !== 'string') continue;
      const atomId = item.atomId.trim();
      if (!validIds.has(atomId) || seenAtomIds.has(atomId)) continue;
      seenAtomIds.add(atomId);
      atoms.push({
        id: buildAtomHighlightId(atomId),
        atomId,
        colorHex: parseHexColor(item.colorHex, DEFAULT_HIGHLIGHT_COLOR_HEX).toUpperCase(),
      });
    }
  }

  const bonds: BondHighlightAnnotation[] = [];
  const seenBondIds = new Set<string>();
  if (Array.isArray(raw.bonds)) {
    for (let i = 0; i < raw.bonds.length; i += 1) {
      const item = raw.bonds[i];
      if (
        !isRecord(item) ||
        typeof item.atomIdA !== 'string' ||
        typeof item.atomIdB !== 'string'
      ) {
        continue;
      }
      const rawA = item.atomIdA.trim();
      const rawB = item.atomIdB.trim();
      if (rawA === rawB || !validIds.has(rawA) || !validIds.has(rawB)) continue;
      const [atomIdA, atomIdB] = rawA <= rawB ? [rawA, rawB] : [rawB, rawA];
      const id = buildBondHighlightId(atomIdA, atomIdB);
      if (seenBondIds.has(id)) continue;
      seenBondIds.add(id);
      bonds.push({
        id,
        atomIdA,
        atomIdB,
        colorHex: parseHexColor(item.colorHex, DEFAULT_HIGHLIGHT_COLOR_HEX).toUpperCase(),
        thicknessMultiplier: parseNumberInRange(
          item.thicknessMultiplier,
          DEFAULT_BOND_HIGHLIGHT_THICKNESS,
          MIN_BOND_HIGHLIGHT_THICKNESS,
          MAX_BOND_HIGHLIGHT_THICKNESS,
        ),
      });
    }
  }

  const angles: AngleHighlightAnnotation[] = [];
  const seenAngleIds = new Set<string>();
  if (Array.isArray(raw.angles)) {
    for (let i = 0; i < raw.angles.length; i += 1) {
      const item = raw.angles[i];
      if (
        !isRecord(item) ||
        typeof item.atomIdA !== 'string' ||
        typeof item.vertexAtomId !== 'string' ||
        typeof item.atomIdC !== 'string'
      ) {
        continue;
      }
      const atomIdA = item.atomIdA.trim();
      const vertexAtomId = item.vertexAtomId.trim();
      const atomIdC = item.atomIdC.trim();
      if (
        atomIdA === vertexAtomId ||
        atomIdC === vertexAtomId ||
        atomIdA === atomIdC ||
        !validIds.has(atomIdA) ||
        !validIds.has(vertexAtomId) ||
        !validIds.has(atomIdC)
      ) {
        continue;
      }
      const id = buildAngleHighlightId(atomIdA, vertexAtomId, atomIdC);
      if (seenAngleIds.has(id)) continue;
      seenAngleIds.add(id);
      let instanceKeys: readonly [string, string, string] | undefined;
      if (
        Array.isArray(item.instanceKeys) &&
        item.instanceKeys.length === 3 &&
        item.instanceKeys.every((k): k is string => typeof k === 'string' && k.trim().length > 0)
      ) {
        instanceKeys = [
          item.instanceKeys[0]!.trim(),
          item.instanceKeys[1]!.trim(),
          item.instanceKeys[2]!.trim(),
        ];
      }
      angles.push({
        id,
        atomIdA,
        vertexAtomId,
        atomIdC,
        colorHex: parseHexColor(item.colorHex, DEFAULT_HIGHLIGHT_COLOR_HEX).toUpperCase(),
        showSector: typeof item.showSector === 'boolean' ? item.showSector : true,
        ...(instanceKeys ? { instanceKeys } : {}),
      });
    }
  }

  if (atoms.length === 0 && bonds.length === 0 && angles.length === 0) {
    return EMPTY_HIGHLIGHT_ANNOTATIONS;
  }
  return { atoms, bonds, angles };
}

function mergeViewerSettings(raw: unknown, currentStructure: StructureState): ViewerSettings {
  const defaults = DEFAULT_VIEWER_SETTINGS;
  if (!isRecord(raw)) {
    return {
      ...defaults,
      customCutoffs: {},
      bondSpecs: detectBondSpecs(currentStructure),
      bondRulesMode: 'auto',
      completeBoundaryLigands: defaults.completeBoundaryLigands,
      polyhedronRules: [],
      latticePlanes: [],
      vectorOverlay: { ...DEFAULT_VECTOR_OVERLAY_SETTINGS },
      elementColorOverrides: {},
      hiddenAtomIds: [],
      highlightAnnotations: EMPTY_HIGHLIGHT_ANNOTATIONS,
    };
  }

  const customCutoffs = parseCustomCutoffs(raw.customCutoffs);
  const parsedBondSpecs = parseBondSpecs(raw.bondSpecs);
  let bondSpecs: BondSpec[];
  let bondRulesMode: BondRulesMode;

  if (parsedBondSpecs !== undefined) {
    bondSpecs = parsedBondSpecs;
    bondRulesMode =
      typeof raw.bondRulesMode === 'string' &&
      VALID_BOND_RULES_MODES.has(raw.bondRulesMode as BondRulesMode)
        ? (raw.bondRulesMode as BondRulesMode)
        : 'custom';
  } else {
    // Legacy pre-M9.9 archive: recompute via detectBondSpecs, silently ignore legacy
    // bondTolerance, and overlay only explicitly stored customCutoffs.
    const migrated = migrateLegacyBondSpecs(currentStructure, customCutoffs);
    bondSpecs = migrated.bondSpecs;
    bondRulesMode = migrated.bondRulesMode;
  }

  return {
    style:
      typeof raw.style === 'string' && VALID_STYLES.has(raw.style as DisplayStyle)
        ? (raw.style as DisplayStyle)
        : defaults.style,
    showUnitCell: typeof raw.showUnitCell === 'boolean' ? raw.showUnitCell : defaults.showUnitCell,
    showBoundaryAtoms:
      typeof raw.showBoundaryAtoms === 'boolean'
        ? raw.showBoundaryAtoms
        : defaults.showBoundaryAtoms,
    showBonds: typeof raw.showBonds === 'boolean' ? raw.showBonds : defaults.showBonds,
    showSelectiveDynamics:
      typeof raw.showSelectiveDynamics === 'boolean'
        ? raw.showSelectiveDynamics
        : defaults.showSelectiveDynamics,
    boundaryTolerance: parseNumberInRange(raw.boundaryTolerance, defaults.boundaryTolerance, 0, 0.5),
    bondTolerance: parseNumberInRange(raw.bondTolerance, defaults.bondTolerance, 0.5, 2.5),
    atomRadiusScale: parseNumberInRange(raw.atomRadiusScale, defaults.atomRadiusScale, 0.1, 1.5),
    bondRadius: parseNumberInRange(raw.bondRadius, defaults.bondRadius, 0.02, 0.5),
    customCutoffs,
    bondSpecs,
    bondRulesMode,
    completeBoundaryLigands:
      typeof raw.completeBoundaryLigands === 'boolean'
        ? raw.completeBoundaryLigands
        : defaults.completeBoundaryLigands,
    projection:
      typeof raw.projection === 'string' &&
      VALID_PROJECTIONS.has(raw.projection as ProjectionMode)
        ? (raw.projection as ProjectionMode)
        : defaults.projection,
    theme:
      typeof raw.theme === 'string' && VALID_THEMES.has(raw.theme as ThemeMode)
        ? (raw.theme as ThemeMode)
        : defaults.theme,
    showPolyhedra:
      typeof raw.showPolyhedra === 'boolean' ? raw.showPolyhedra : defaults.showPolyhedra,
    polyhedronOpacity: parseNumberInRange(
      raw.polyhedronOpacity,
      defaults.polyhedronOpacity,
      0.1,
      0.9,
    ),
    showPolyhedronEdges:
      typeof raw.showPolyhedronEdges === 'boolean'
        ? raw.showPolyhedronEdges
        : defaults.showPolyhedronEdges,
    completeBoundaryPolyhedra:
      typeof raw.completeBoundaryPolyhedra === 'boolean'
        ? raw.completeBoundaryPolyhedra
        : defaults.completeBoundaryPolyhedra,
    polyhedronRules: parsePolyhedronRules(raw.polyhedronRules),
    latticePlanes: parseLatticePlanes(raw.latticePlanes),
    vectorOverlay: parseVectorOverlaySettings(raw.vectorOverlay),
    colorPalette:
      typeof raw.colorPalette === 'string' &&
      VALID_COLOR_PALETTES.has(raw.colorPalette as ColorPaletteId)
        ? (raw.colorPalette as ColorPaletteId)
        : defaults.colorPalette,
    elementColorOverrides: normalizeElementOverrides(raw.elementColorOverrides),
    shadingStyle:
      typeof raw.shadingStyle === 'string' &&
      VALID_SHADING_STYLES.has(raw.shadingStyle as ShadingStyle)
        ? (raw.shadingStyle as ShadingStyle)
        : defaults.shadingStyle,
    silhouetteOutline:
      typeof raw.silhouetteOutline === 'boolean'
        ? raw.silhouetteOutline
        : defaults.silhouetteOutline,
    depthCueing: typeof raw.depthCueing === 'boolean' ? raw.depthCueing : defaults.depthCueing,
    hiddenAtomIds: parseHiddenAtomIds(raw.hiddenAtomIds, currentStructure),
    highlightAnnotations: parseHighlightAnnotations(raw.highlightAnnotations, currentStructure),
  };
}

function parseCameraState(raw: unknown): CameraSnapshotState | null {
  if (!isRecord(raw)) {
    return null;
  }
  const position = parseVec3(raw.position);
  const target = parseVec3(raw.target);
  const up = parseVec3(raw.up);
  if (!position || !target || !up) {
    return null;
  }
  if (norm3(up) <= 1e-8) {
    return null;
  }
  if (
    typeof raw.projection !== 'string' ||
    !VALID_PROJECTIONS.has(raw.projection as ProjectionMode)
  ) {
    return null;
  }
  if (!isFiniteNumber(raw.orthoHalfHeight) || raw.orthoHalfHeight <= 0) {
    return null;
  }
  if (!isFiniteNumber(raw.fov) || raw.fov <= 1 || raw.fov >= 179) {
    return null;
  }
  return {
    position,
    target,
    up,
    projection: raw.projection as ProjectionMode,
    orthoHalfHeight: raw.orthoHalfHeight,
    fov: raw.fov,
  };
}

/**
 * Serialize a `ProjectArchiveV1` object into formatted JSON (2-space indent, Unix LF).
 */
export function serializeProjectArchive(archive: ProjectArchiveV1): string {
  return `${JSON.stringify(archive, null, 2)}\n`;
}

/**
 * Parse and strictly validate a `.cellstudio.json` project archive string.
 * Corrupt optional fields (cameraState, symprec, base structure) degrade gracefully;
 * fatal schema or current-structure errors throw `IoParseError`.
 */
export function deserializeProjectArchive(jsonString: string): ProjectArchiveDeserializeResult {
  const clean = jsonString.charCodeAt(0) === 0xfeff ? jsonString.slice(1) : jsonString;

  let parsed: unknown;
  try {
    parsed = JSON.parse(clean);
  } catch (err) {
    throw new IoParseError(
      'project',
      'INVALID_JSON',
      `Failed to parse project archive JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!isRecord(parsed)) {
    throw new IoParseError(
      'project',
      'INVALID_ROOT',
      'Project archive root must be a JSON object',
    );
  }

  if (parsed.schemaVersion !== 1) {
    throw new IoParseError(
      'project',
      'UNSUPPORTED_SCHEMA_VERSION',
      `Unsupported project archive schemaVersion: ${String(parsed.schemaVersion)} (expected 1)`,
    );
  }

  if (parsed.appName !== 'CellStudio') {
    throw new IoParseError(
      'project',
      'INVALID_APP_NAME',
      `Invalid project archive appName: ${String(parsed.appName)} (expected "CellStudio")`,
    );
  }

  const warnings: IoWarning[] = [];
  const unknownKeys = Object.keys(parsed).filter((k) => !KNOWN_TOP_LEVEL_KEYS.has(k));
  if (unknownKeys.length > 0) {
    warnings.push({
      code: 'ARCHIVE_UNKNOWN_FIELDS_IGNORED',
      message: `Ignored unknown top-level field${unknownKeys.length === 1 ? '' : 's'} in project archive: ${unknownKeys.join(', ')}.`,
    });
  }

  if (!isRecord(parsed.structure)) {
    throw new IoParseError(
      'project',
      'MISSING_STRUCTURE',
      'Project archive is missing the "structure" object',
    );
  }

  const currentStructure = parseStructureState(parsed.structure.current);
  if (!currentStructure) {
    throw new IoParseError(
      'project',
      'INVALID_CURRENT_STRUCTURE',
      'Project archive contains an invalid or empty "structure.current"',
    );
  }

  const baseStructure = parseStructureState(parsed.structure.base) ?? currentStructure;
  const viewerSettings = mergeViewerSettings(parsed.viewerSettings, currentStructure);
  const cameraState = parseCameraState(parsed.cameraState);

  let symprec = 1e-3;
  if (
    isRecord(parsed.symmetry) &&
    isFiniteNumber(parsed.symmetry.symprec) &&
    parsed.symmetry.symprec >= 1e-6 &&
    parsed.symmetry.symprec <= 0.5
  ) {
    symprec = parsed.symmetry.symprec;
  }

  const savedAt =
    typeof parsed.savedAt === 'string' && parsed.savedAt.trim().length > 0
      ? parsed.savedAt
      : new Date().toISOString();

  const sourceLabel =
    typeof parsed.sourceLabel === 'string' && parsed.sourceLabel.trim().length > 0
      ? parsed.sourceLabel
      : 'Restored Project';

  const vectorField = parseVectorField(parsed.vectorField);

  const archive: ProjectArchiveV1 = {
    schemaVersion: 1,
    appName: 'CellStudio',
    savedAt,
    sourceLabel,
    structure: {
      base: baseStructure,
      current: currentStructure,
    },
    viewerSettings,
    cameraState,
    symmetry: {
      symprec,
    },
    vectorField,
  };

  return { archive, warnings };
}
