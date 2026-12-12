import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import {
  clearSelection,
  setSelectedAtomIds,
  toggleAtomSelection,
  type EditorState,
  type InteractionMode,
} from '../editor';
import type { PickScreenPoint, ViewportCanvasHandle } from '../renderer';
import {
  DEFAULT_VECTOR_OVERLAY_SETTINGS,
  DEFAULT_VIEWER_SETTINGS,
  VALID_COLOR_PALETTES,
  autoDetectPolyhedronRules,
  buildLatticePlanes,
  buildRenderScene,
  buildVectorField,
  createDefaultBondSpecForPair,
  detectBondSpecs,
  normalizeElementOverrides,
  resolveElementColor,
  type AxisPreset,
  type BondRulesMode,
  type BondSpec,
  type ColorPaletteId,
  type DisplayStyle,
  type HitCandidate,
  type LatticePlaneRule,
  type RenderAtomInstance,
  type RenderLatticePlanesData,
  type RenderSceneData,
  type RenderVectorFieldData,
  type VectorFieldData,
  type VectorOverlaySettings,
  type ViewerSettings,
} from '../viewer';
import { normalizeElementSymbol, type StructureState, type Vec3 } from '../core';
import { useI18n } from '../i18n';
import {
  getStorageItem,
  removeStorageItem,
  setStorageItem,
  type PlatformStorage,
} from '../platform';

export const GLOBAL_ELEMENT_COLORS_STORAGE_KEY = 'cellstudio.globalElementColors.v1';
export const APPLY_ELEMENT_COLOR_GLOBALLY_STORAGE_KEY =
  'cellstudio.applyElementColorGlobally.v1';
export const GLOBAL_COLOR_PALETTE_STORAGE_KEY = 'cellstudio.globalColorPalette.v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

const PLATFORM_STORAGE_ADAPTER: PlatformStorage = {
  getItem: (key) => getStorageItem(key),
  setItem: (key, value) => setStorageItem(key, value),
  removeItem: (key) => removeStorageItem(key),
};

export function loadGlobalElementColors(
  storage: StorageLike | null = PLATFORM_STORAGE_ADAPTER,
): Record<string, string> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(GLOBAL_ELEMENT_COLORS_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return normalizeElementOverrides(parsed);
  } catch {
    return {};
  }
}

export function saveGlobalElementColors(
  overrides: Readonly<Record<string, string>>,
  storage: StorageLike | null = PLATFORM_STORAGE_ADAPTER,
): void {
  if (!storage) return;
  try {
    const normalized = normalizeElementOverrides(overrides);
    storage.setItem(GLOBAL_ELEMENT_COLORS_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage quota or private-browsing write errors
  }
}

export function loadApplyElementColorGlobally(
  storage: StorageLike | null = PLATFORM_STORAGE_ADAPTER,
): boolean {
  if (!storage) return true;
  try {
    const raw = storage.getItem(APPLY_ELEMENT_COLOR_GLOBALLY_STORAGE_KEY);
    if (raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function saveApplyElementColorGlobally(
  enabled: boolean,
  storage: StorageLike | null = PLATFORM_STORAGE_ADAPTER,
): void {
  if (!storage) return;
  try {
    storage.setItem(APPLY_ELEMENT_COLOR_GLOBALLY_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota or private-browsing write errors
  }
}

export function loadGlobalColorPalette(
  storage: StorageLike | null = PLATFORM_STORAGE_ADAPTER,
): ColorPaletteId {
  if (!storage) return 'cpk';
  try {
    const raw = storage.getItem(GLOBAL_COLOR_PALETTE_STORAGE_KEY);
    if (raw && VALID_COLOR_PALETTES.has(raw as ColorPaletteId)) {
      return raw as ColorPaletteId;
    }
    return 'cpk';
  } catch {
    return 'cpk';
  }
}

export function saveGlobalColorPalette(
  palette: ColorPaletteId,
  storage: StorageLike | null = PLATFORM_STORAGE_ADAPTER,
): void {
  if (!storage) return;
  try {
    if (!VALID_COLOR_PALETTES.has(palette)) return;
    storage.setItem(GLOBAL_COLOR_PALETTE_STORAGE_KEY, palette);
  } catch {
    // Ignore storage quota or private-browsing write errors
  }
}

export interface DisplayStyleTransitionResult {
  readonly settings: ViewerSettings;
  readonly polyhedraAutoEnabled: boolean;
}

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

function canonicalOverrideSymbol(symbol: string): string {
  const trimmed = symbol.trim();
  if (trimmed.length === 0) return '';
  const norm = normalizeElementSymbol(trimmed);
  return norm.isKnown ? norm.element : trimmed;
}

export interface ElementColorMutationResult {
  readonly globalElementColors: Record<string, string>;
  readonly tabElementColors: Record<string, string>;
  readonly changed: boolean;
}

export function applyElementColorOverride(params: {
  readonly symbol: string;
  readonly hex: string;
  readonly applyGlobally: boolean;
  readonly globalElementColors: Readonly<Record<string, string>>;
  readonly tabElementColors: Readonly<Record<string, string>>;
}): ElementColorMutationResult {
  const sanitized = normalizeElementOverrides({ [params.symbol]: params.hex });
  const entries = Object.entries(sanitized);
  if (entries.length === 0) {
    return {
      globalElementColors: { ...params.globalElementColors },
      tabElementColors: { ...params.tabElementColors },
      changed: false,
    };
  }

  const [canonicalKey, validHex] = entries[0]!;
  const trimmedRaw = params.symbol.trim();
  const nextGlobal: Record<string, string> = { ...params.globalElementColors };
  const nextTab: Record<string, string> = { ...params.tabElementColors };

  if (params.applyGlobally) {
    nextGlobal[canonicalKey] = validHex;
    delete nextTab[canonicalKey];
    if (trimmedRaw !== canonicalKey) {
      delete nextTab[trimmedRaw];
    }
  } else {
    nextTab[canonicalKey] = validHex;
  }

  return {
    globalElementColors: nextGlobal,
    tabElementColors: nextTab,
    changed: true,
  };
}

export function applyResetElementColor(params: {
  readonly symbol: string;
  readonly applyGlobally: boolean;
  readonly globalElementColors: Readonly<Record<string, string>>;
  readonly tabElementColors: Readonly<Record<string, string>>;
}): ElementColorMutationResult {
  const canonicalKey = canonicalOverrideSymbol(params.symbol);
  const trimmedRaw = params.symbol.trim();
  const nextGlobal: Record<string, string> = { ...params.globalElementColors };
  const nextTab: Record<string, string> = { ...params.tabElementColors };

  if (canonicalKey.length === 0) {
    return { globalElementColors: nextGlobal, tabElementColors: nextTab, changed: false };
  }

  let changed = false;
  if (Object.prototype.hasOwnProperty.call(nextTab, canonicalKey)) {
    delete nextTab[canonicalKey];
    changed = true;
  }
  if (trimmedRaw !== canonicalKey && Object.prototype.hasOwnProperty.call(nextTab, trimmedRaw)) {
    delete nextTab[trimmedRaw];
    changed = true;
  }

  if (params.applyGlobally) {
    if (Object.prototype.hasOwnProperty.call(nextGlobal, canonicalKey)) {
      delete nextGlobal[canonicalKey];
      changed = true;
    }
    if (trimmedRaw !== canonicalKey && Object.prototype.hasOwnProperty.call(nextGlobal, trimmedRaw)) {
      delete nextGlobal[trimmedRaw];
      changed = true;
    }
  }

  return { globalElementColors: nextGlobal, tabElementColors: nextTab, changed };
}

export function applyResetAllElementColors(params: {
  readonly applyGlobally: boolean;
  readonly globalElementColors: Readonly<Record<string, string>>;
  readonly tabElementColors: Readonly<Record<string, string>>;
}): ElementColorMutationResult {
  const hadGlobal = Object.keys(params.globalElementColors).length > 0;
  const hadTab = Object.keys(params.tabElementColors).length > 0;
  if (params.applyGlobally) {
    return {
      globalElementColors: {},
      tabElementColors: {},
      changed: hadGlobal || hadTab,
    };
  }
  return {
    globalElementColors: { ...params.globalElementColors },
    tabElementColors: {},
    changed: hadTab,
  };
}

export type BondSpecPatch = Partial<Pick<BondSpec, 'minLength' | 'maxLength' | 'enabled' | 'style'>>;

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

const MAX_BOND_SPEC_LENGTH = 10;
const MIN_BOND_SPEC_GAP = 0.01;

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
  const rawMin =
    overrides?.minLength !== undefined && Number.isFinite(overrides.minLength)
      ? Math.max(0, Math.min(MAX_BOND_SPEC_LENGTH - MIN_BOND_SPEC_GAP, overrides.minLength))
      : Math.max(0, Math.min(MAX_BOND_SPEC_LENGTH - MIN_BOND_SPEC_GAP, created.minLength));
  const rawMax =
    overrides?.maxLength !== undefined && Number.isFinite(overrides.maxLength)
      ? Math.max(MIN_BOND_SPEC_GAP, Math.min(MAX_BOND_SPEC_LENGTH, overrides.maxLength))
      : Math.max(MIN_BOND_SPEC_GAP, Math.min(MAX_BOND_SPEC_LENGTH, created.maxLength));
  const safeMin = rawMin < rawMax ? rawMin : Math.max(0, rawMax - MIN_BOND_SPEC_GAP);
  const safeMax =
    rawMax > safeMin ? rawMax : Math.min(MAX_BOND_SPEC_LENGTH, safeMin + MIN_BOND_SPEC_GAP);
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

export type BaseAxis = 'a' | 'b' | 'c' | 'a*' | 'b*' | 'c*';

export interface DisambiguationState {
  readonly candidates: readonly HitCandidate[];
  readonly x: number;
  readonly y: number;
  readonly isToggleMode: boolean;
}

const EMPTY_LATTICE_PLANES: readonly LatticePlaneRule[] = [];
const EMPTY_ELEMENT_COLORS: Readonly<Record<string, string>> = Object.freeze({});

export interface UseViewportSettingsParams {
  readonly editor: EditorState;
  readonly setEditor: Dispatch<SetStateAction<EditorState>>;
  readonly viewportRef: RefObject<ViewportCanvasHandle | null>;
  readonly onInfoNotice: Dispatch<SetStateAction<string | null>>;
}

export interface HydrateViewportSessionInput {
  readonly structure: StructureState;
  readonly settings: ViewerSettings;
  readonly vectorField: VectorFieldData | null;
  readonly interactionMode: InteractionMode;
  readonly measurementKeys: readonly string[];
  readonly activeAxisPreset: AxisPreset | null;
  readonly polyhedraAutoEnabled?: boolean;
  readonly hasCustomColorPalette?: boolean;
}

export interface UseViewportSettingsReturn {
  readonly settings: ViewerSettings;
  readonly setSettings: Dispatch<SetStateAction<ViewerSettings>>;
  readonly polyhedraAutoEnabled: boolean;
  readonly setPolyhedraAutoEnabled: (enabled: boolean) => void;
  readonly globalColorPalette: ColorPaletteId;
  readonly hasCustomColorPalette: boolean;
  readonly setHasCustomColorPalette: (custom: boolean) => void;
  readonly globalElementColors: Readonly<Record<string, string>>;
  readonly applyElementColorGlobally: boolean;
  readonly resolveEffectiveElementColor: (symbol: string) => string;
  readonly handleSetColorPalette: (
    palette: ColorPaletteId,
  ) => { readonly syncedGlobally: boolean };
  readonly handleSetApplyElementColorGlobally: (enabled: boolean) => void;
  readonly handleSetElementColor: (symbol: string, hex: string, applyGlobally?: boolean) => void;
  readonly handleResetElementColor: (symbol: string, applyGlobally?: boolean) => void;
  readonly handleResetAllElementColors: (applyGlobally?: boolean) => void;
  readonly vectorField: VectorFieldData | null;
  readonly setVectorField: Dispatch<SetStateAction<VectorFieldData | null>>;
  readonly interactionMode: InteractionMode;
  readonly setInteractionMode: Dispatch<SetStateAction<InteractionMode>>;
  readonly lastPickedAtom: RenderAtomInstance | null;
  readonly setLastPickedAtom: Dispatch<SetStateAction<RenderAtomInstance | null>>;
  readonly measurementKeys: readonly string[];
  readonly setMeasurementKeys: Dispatch<SetStateAction<readonly string[]>>;
  readonly measurementAtoms: readonly RenderAtomInstance[];
  readonly disambiguation: DisambiguationState | null;
  readonly setDisambiguation: Dispatch<SetStateAction<DisambiguationState | null>>;
  readonly activeAxisPreset: AxisPreset | null;
  readonly setActiveAxisPreset: Dispatch<SetStateAction<AxisPreset | null>>;
  readonly sceneData: RenderSceneData;
  readonly latticePlaneRules: readonly LatticePlaneRule[];
  readonly latticePlanesData: RenderLatticePlanesData;
  readonly vectorOverlaySettings: VectorOverlaySettings;
  readonly vectorFieldRenderData: RenderVectorFieldData;
  readonly hydrateViewportSession: (snapshot: HydrateViewportSessionInput) => void;
  readonly markBondSpecsHydrated: (targetStructure: StructureState) => void;
  readonly handleUpdateSettings: (patch: Partial<ViewerSettings>) => void;
  readonly handleUpdateBondSpec: (id: string, patch: BondSpecPatch) => void;
  readonly handleAddBondSpec: (
    elementA: string,
    elementB: string,
    overrides?: BondSpecPatch,
  ) => void;
  readonly handleRemoveBondSpec: (id: string) => void;
  readonly handleSetBondSpecs: (specs: readonly BondSpec[]) => void;
  readonly resetBondSpecsAuto: () => void;
  readonly handleViewportPick: (
    candidates: readonly HitCandidate[],
    point: PickScreenPoint,
  ) => void;
  readonly handleDisambiguationSelect: (candidate: HitCandidate) => void;
  readonly handleAxisClick: (axis: BaseAxis) => void;
  readonly handleResetView: () => void;
  readonly handleToggleMode: (mode: InteractionMode) => void;
}

export function useViewportSettings({
  editor,
  setEditor,
  viewportRef,
  onInfoNotice,
}: UseViewportSettingsParams): UseViewportSettingsReturn {
  const { t } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;

  const [globalColorPalette, setGlobalColorPalette] = useState<ColorPaletteId>(() =>
    loadGlobalColorPalette(),
  );
  const globalColorPaletteRef = useRef<ColorPaletteId>(globalColorPalette);
  globalColorPaletteRef.current = globalColorPalette;

  const [hasCustomColorPalette, setHasCustomColorPaletteState] = useState<boolean>(false);
  const hasCustomColorPaletteRef = useRef<boolean>(hasCustomColorPalette);
  hasCustomColorPaletteRef.current = hasCustomColorPalette;

  const [polyhedraAutoEnabled, setPolyhedraAutoEnabledState] = useState<boolean>(false);
  const polyhedraAutoEnabledRef = useRef<boolean>(polyhedraAutoEnabled);
  polyhedraAutoEnabledRef.current = polyhedraAutoEnabled;

  const setPolyhedraAutoEnabled = useCallback((enabled: boolean) => {
    polyhedraAutoEnabledRef.current = enabled;
    setPolyhedraAutoEnabledState(enabled);
  }, []);

  const setHasCustomColorPalette = useCallback((custom: boolean) => {
    hasCustomColorPaletteRef.current = custom;
    setHasCustomColorPaletteState(custom);
  }, []);

  const [settings, setSettings] = useState<ViewerSettings>(() => ({
    ...DEFAULT_VIEWER_SETTINGS,
    colorPalette: globalColorPaletteRef.current,
    bondSpecs: detectBondSpecs(editor.current),
    bondRulesMode: 'auto',
    completeBoundaryLigands: true,
  }));
  const settingsRef = useRef<ViewerSettings>(settings);
  settingsRef.current = settings;
  const [globalElementColors, setGlobalElementColors] = useState<Readonly<Record<string, string>>>(
    () => loadGlobalElementColors(),
  );
  const [applyElementColorGlobally, setApplyElementColorGloballyState] = useState<boolean>(() =>
    loadApplyElementColorGlobally(),
  );
  const globalElementColorsRef = useRef(globalElementColors);
  globalElementColorsRef.current = globalElementColors;
  const applyElementColorGloballyRef = useRef(applyElementColorGlobally);
  applyElementColorGloballyRef.current = applyElementColorGlobally;

  const [vectorField, setVectorField] = useState<VectorFieldData | null>(null);
  const vectorFieldRef = useRef<VectorFieldData | null>(vectorField);
  vectorFieldRef.current = vectorField;
  const [interactionMode, setInteractionMode] = useState<InteractionMode>('inspect');
  const [lastPickedAtom, setLastPickedAtom] = useState<RenderAtomInstance | null>(null);
  const [measurementKeys, setMeasurementKeys] = useState<readonly string[]>([]);
  const [disambiguation, setDisambiguation] = useState<DisambiguationState | null>(null);
  const [activeAxisPreset, setActiveAxisPreset] = useState<AxisPreset | null>(null);
  const interactionModeRef = useRef<InteractionMode>(interactionMode);
  interactionModeRef.current = interactionMode;
  const disambiguationRef = useRef<DisambiguationState | null>(disambiguation);
  disambiguationRef.current = disambiguation;
  const activeAxisPresetRef = useRef<AxisPreset | null>(activeAxisPreset);
  activeAxisPresetRef.current = activeAxisPreset;
  const multiSelectModeRef = useRef<boolean>(editor.multiSelectMode);
  multiSelectModeRef.current = editor.multiSelectMode;
  const skipPruneForStructureRef = useRef<StructureState | null>(null);
  const skipBondReconcileForStructureRef = useRef<StructureState | null>(null);

  const structure = editor.current;
  const prevStructureRef = useRef<StructureState>(structure);
  const structureRef = useRef<StructureState>(structure);
  structureRef.current = structure;

  // Sync Tailwind v4 `.dark` class and PWA theme-color meta tag with ViewerSettings.theme
  useEffect(() => {
    const isDark = settings.theme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) {
      meta.content = isDark ? '#0B0D10' : '#F5F7FA';
    }
  }, [settings.theme]);

  // Tier 1: Isolate geometry/topology/color-affecting settings so changing pure shader fields
  // (shadingStyle, silhouetteOutline, depthCueing), latticePlanes, or vectorOverlay
  // NEVER reruns buildRenderScene or recomputes bonds/polyhedra.
  const sceneSettings = useMemo<ViewerSettings>(
    () => ({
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
    }),
    [
      settings.style,
      settings.showBoundaryAtoms,
      settings.showBonds,
      settings.boundaryTolerance,
      settings.bondTolerance,
      settings.atomRadiusScale,
      settings.bondRadius,
      settings.customCutoffs,
      settings.bondSpecs,
      settings.bondRulesMode,
      settings.completeBoundaryLigands,
      settings.showPolyhedra,
      settings.completeBoundaryPolyhedra,
      settings.polyhedronRules,
      settings.colorPalette,
      settings.elementColorOverrides,
    ],
  );

  // Pure deterministic visual projection (includes selectedAtomIds and 3-tier element colors)
  const sceneData = useMemo(
    () => buildRenderScene(structure, sceneSettings, editor.selectedAtomIds, undefined, globalElementColors),
    [structure, sceneSettings, editor.selectedAtomIds, globalElementColors],
  );

  // Tier 2: Dedicated Miller-index lattice planes memo keyed on geometry signature only so
  // editing color/opacity/showBorder updates Three.js materials without re-clipping polygons.
  const latticePlaneRules = settings.latticePlanes ?? EMPTY_LATTICE_PLANES;
  const latticePlaneRulesRef = useRef(latticePlaneRules);
  latticePlaneRulesRef.current = latticePlaneRules;

  const latticePlaneGeoKey = useMemo(
    () =>
      latticePlaneRules
        .map((r) => `${r.id}:${r.h},${r.k},${r.l}:${r.offset}:${r.enabled ? 1 : 0}`)
        .join('|'),
    [latticePlaneRules],
  );

  const latticePlanesData = useMemo(
    () => buildLatticePlanes(structure.lattice, latticePlaneRulesRef.current),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [structure.lattice, latticePlaneGeoKey],
  );

  // Tier 3: Dedicated 3D vector overlay memo (never triggers atoms/bonds/polyhedra rebuilds)
  const vectorOverlaySettings = settings.vectorOverlay ?? DEFAULT_VECTOR_OVERLAY_SETTINGS;
  const vectorFieldRenderData = useMemo(
    () => buildVectorField(sceneData.atoms, vectorField, vectorOverlaySettings),
    [sceneData.atoms, vectorField, vectorOverlaySettings],
  );

  // Prune or clear vectorField when atoms are deleted or replaced (e.g. supercell, slab, standardize)
  useEffect(() => {
    if (skipPruneForStructureRef.current === structure) {
      skipPruneForStructureRef.current = null;
      return;
    }
    skipPruneForStructureRef.current = null;

    const prev = vectorFieldRef.current;
    if (!prev) return;
    const entries = Object.entries(prev.vectorsByAtomId);
    if (entries.length === 0) return;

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
    if (removed === 0) return;

    const nextVectorField: VectorFieldData | null =
      Object.keys(surviving).length === 0
        ? null
        : {
            ...prev,
            vectorsByAtomId: surviving,
          };
    vectorFieldRef.current = nextVectorField;
    setVectorField(nextVectorField);
    if (nextVectorField === null) {
      onInfoNotice((curr) => curr ?? tRef.current('runtime.vectorOverlayCleared'));
    }
  }, [structure, onInfoNotice]);

  // Reconcile M9.9 bondSpecs whenever structure edits occur (substitution, supercell, slab, undo/redo)
  useEffect(() => {
    if (prevStructureRef.current === structure) {
      return;
    }
    prevStructureRef.current = structure;
    if (skipBondReconcileForStructureRef.current === structure) {
      skipBondReconcileForStructureRef.current = null;
      return;
    }
    skipBondReconcileForStructureRef.current = null;

    setSettings((prev) => {
      const nextSpecs = reconcileBondSpecsForStructure(
        structure,
        prev.bondSpecs,
        prev.bondRulesMode,
      );
      if (nextSpecs === prev.bondSpecs) {
        return prev;
      }
      return {
        ...prev,
        bondSpecs: nextSpecs,
      };
    });
  }, [structure]);

  const atomByKey = useMemo(
    () => new Map(sceneData.atoms.map((a) => [a.instanceKey, a])),
    [sceneData.atoms],
  );
  const atomByKeyRef = useRef<ReadonlyMap<string, RenderAtomInstance>>(atomByKey);
  atomByKeyRef.current = atomByKey;

  const measurementAtoms: readonly RenderAtomInstance[] = useMemo(() => {
    const resolved: RenderAtomInstance[] = [];
    for (const key of measurementKeys) {
      const atom = atomByKey.get(key);
      if (atom) resolved.push(atom);
    }
    return resolved;
  }, [measurementKeys, atomByKey]);

  const resolveCandidateAtomId = useCallback((candidate: HitCandidate): string | null => {
    if (candidate.atomId) return candidate.atomId;
    const inst = atomByKeyRef.current.get(candidate.instanceKey);
    if (inst) return inst.atomId;
    return structureRef.current.atoms[candidate.atomIndex]?.id ?? null;
  }, []);

  const commitAtomPick = useCallback(
    (candidate: HitCandidate, isToggleMode: boolean) => {
      if (interactionModeRef.current === 'inspect') {
        const atomId = resolveCandidateAtomId(candidate);
        if (!atomId) return;
        const pickedInst = atomByKeyRef.current.get(candidate.instanceKey) ?? null;
        setLastPickedAtom(pickedInst);
        setEditor((prev) =>
          isToggleMode ? toggleAtomSelection(prev, atomId) : setSelectedAtomIds(prev, [atomId]),
        );
      } else {
        // Measure mode: 4th atom automatically resets and starts a new measurement at point 1
        setMeasurementKeys((prev) =>
          prev.length >= 3 ? [candidate.instanceKey] : [...prev, candidate.instanceKey],
        );
      }
    },
    [resolveCandidateAtomId, setEditor],
  );

  const handleViewportPick = useCallback(
    (candidates: readonly HitCandidate[], point: PickScreenPoint) => {
      const isToggleMode =
        multiSelectModeRef.current || point.shiftKey || point.ctrlKey || point.metaKey;

      if (candidates.length === 0) {
        setDisambiguation(null);
        // Empty click clears selection in inspect mode (unless in multi-select toggle);
        // preserves measurement points in measure mode.
        if (interactionModeRef.current === 'inspect' && !isToggleMode) {
          setEditor((prev) => clearSelection(prev));
          setLastPickedAtom(null);
        }
        return;
      }

      if (candidates.length === 1) {
        setDisambiguation(null);
        commitAtomPick(candidates[0]!, isToggleMode);
        return;
      }

      // Multiple overlapping hits along ray: do NOT pre-mutate selection.
      // Store isToggleMode captured at click time so releasing Shift before menu click keeps intent.
      setDisambiguation({
        candidates,
        x: point.clientX,
        y: point.clientY,
        isToggleMode,
      });
    },
    [commitAtomPick, setEditor],
  );

  const handleDisambiguationSelect = useCallback(
    (candidate: HitCandidate) => {
      const isToggleMode = disambiguationRef.current?.isToggleMode ?? false;
      commitAtomPick(candidate, isToggleMode);
      setDisambiguation(null);
    },
    [commitAtomPick],
  );

  const handleUpdateSettings = useCallback((patch: Partial<ViewerSettings>) => {
    const manualPolyhedraInteraction =
      patch.showPolyhedra !== undefined || patch.polyhedronRules !== undefined;

    if (manualPolyhedraInteraction) {
      polyhedraAutoEnabledRef.current = false;
      setPolyhedraAutoEnabledState(false);
    }

    if (patch.style !== undefined && !manualPolyhedraInteraction) {
      const transitioned = applyDisplayStyleTransition({
        structure: structureRef.current,
        prevSettings: settingsRef.current,
        nextStyle: patch.style,
        polyhedraAutoEnabled: polyhedraAutoEnabledRef.current,
      });
      polyhedraAutoEnabledRef.current = transitioned.polyhedraAutoEnabled;
      setPolyhedraAutoEnabledState(transitioned.polyhedraAutoEnabled);

      const { style: _style, ...restPatch } = patch;
      const nextMode =
        restPatch.bondRulesMode !== undefined
          ? restPatch.bondRulesMode
          : restPatch.bondSpecs !== undefined
            ? 'custom'
            : transitioned.settings.bondRulesMode;
      const mergedNext: ViewerSettings = {
        ...transitioned.settings,
        ...restPatch,
        ...(nextMode !== undefined ? { bondRulesMode: nextMode } : {}),
      };
      settingsRef.current = mergedNext;
      setSettings((prev) => ({
        ...prev,
        ...mergedNext,
      }));
      return;
    }

    setSettings((prev) => {
      const nextMode =
        patch.bondRulesMode !== undefined
          ? patch.bondRulesMode
          : patch.bondSpecs !== undefined
            ? 'custom'
            : prev.bondRulesMode;
      return {
        ...prev,
        ...patch,
        ...(nextMode !== undefined ? { bondRulesMode: nextMode } : {}),
      };
    });
  }, []);

  const handleUpdateBondSpec = useCallback((id: string, patch: BondSpecPatch) => {
    setSettings((prev) => {
      const base = prev.bondSpecs ?? detectBondSpecs(structureRef.current);
      const nextSpecs = applyUpdateBondSpec(base, id, patch);
      if (nextSpecs === base) {
        return prev;
      }
      return {
        ...prev,
        bondSpecs: nextSpecs,
        bondRulesMode: 'custom',
      };
    });
  }, []);

  const handleAddBondSpec = useCallback(
    (elementA: string, elementB: string, overrides?: BondSpecPatch) => {
      setSettings((prev) => {
        const base = prev.bondSpecs ?? detectBondSpecs(structureRef.current);
        const nextSpecs = applyAddBondSpec(
          structureRef.current,
          base,
          elementA,
          elementB,
          overrides,
        );
        return {
          ...prev,
          bondSpecs: nextSpecs,
          bondRulesMode: 'custom',
        };
      });
    },
    [],
  );

  const handleRemoveBondSpec = useCallback((id: string) => {
    setSettings((prev) => {
      const base = prev.bondSpecs ?? detectBondSpecs(structureRef.current);
      const nextSpecs = applyRemoveBondSpec(base, id);
      if (nextSpecs === base) {
        return prev;
      }
      return {
        ...prev,
        bondSpecs: nextSpecs,
        bondRulesMode: 'custom',
      };
    });
  }, []);

  const handleSetBondSpecs = useCallback((specs: readonly BondSpec[]) => {
    setSettings((prev) => ({
      ...prev,
      bondSpecs: specs.map((spec) => ({ ...spec })),
      bondRulesMode: 'custom',
    }));
  }, []);

  const resetBondSpecsAuto = useCallback(() => {
    setSettings((prev) => ({
      ...prev,
      bondSpecs: detectBondSpecs(structureRef.current),
      bondRulesMode: 'auto',
      customCutoffs: {},
    }));
  }, []);

  const markBondSpecsHydrated = useCallback((targetStructure: StructureState) => {
    skipBondReconcileForStructureRef.current = targetStructure;
  }, []);

  const handleAxisClick = useCallback(
    (axis: BaseAxis) => {
      const posPreset = `+${axis}` as AxisPreset;
      const negPreset = `-${axis}` as AxisPreset;
      const nextPreset = activeAxisPresetRef.current === posPreset ? negPreset : posPreset;
      activeAxisPresetRef.current = nextPreset;
      setActiveAxisPreset(nextPreset);
      viewportRef.current?.alignToAxis(nextPreset);
    },
    [viewportRef],
  );

  const handleResetView = useCallback(() => {
    activeAxisPresetRef.current = null;
    setActiveAxisPreset(null);
    viewportRef.current?.resetView();
  }, [viewportRef]);

  const hydrateViewportSession = useCallback((snapshot: HydrateViewportSessionInput) => {
    skipPruneForStructureRef.current = snapshot.structure;
    skipBondReconcileForStructureRef.current = snapshot.structure;
    const nextAutoEnabled = snapshot.polyhedraAutoEnabled ?? false;
    const nextCustomPalette = snapshot.hasCustomColorPalette ?? false;
    polyhedraAutoEnabledRef.current = nextAutoEnabled;
    setPolyhedraAutoEnabledState(nextAutoEnabled);
    hasCustomColorPaletteRef.current = nextCustomPalette;
    setHasCustomColorPaletteState(nextCustomPalette);

    const effectivePalette = nextCustomPalette
      ? (snapshot.settings.colorPalette ?? globalColorPaletteRef.current)
      : globalColorPaletteRef.current;

    const hydratedSettings: ViewerSettings =
      snapshot.settings.bondSpecs !== undefined
        ? {
            ...snapshot.settings,
            colorPalette: effectivePalette,
          }
        : {
            ...snapshot.settings,
            colorPalette: effectivePalette,
            bondSpecs: detectBondSpecs(snapshot.structure),
            bondRulesMode: snapshot.settings.bondRulesMode ?? 'auto',
            completeBoundaryLigands: snapshot.settings.completeBoundaryLigands ?? true,
          };
    settingsRef.current = hydratedSettings;
    setSettings(hydratedSettings);
    vectorFieldRef.current = snapshot.vectorField;
    setVectorField(snapshot.vectorField);
    setInteractionMode(snapshot.interactionMode);
    setMeasurementKeys(snapshot.measurementKeys);
    setActiveAxisPreset(snapshot.activeAxisPreset);
    setLastPickedAtom(null);
    setDisambiguation(null);
  }, []);

  const handleSetColorPalette = useCallback(
    (palette: ColorPaletteId): { readonly syncedGlobally: boolean } => {
      const applyGlobally = applyElementColorGloballyRef.current;
      if (applyGlobally) {
        globalColorPaletteRef.current = palette;
        setGlobalColorPalette(palette);
        saveGlobalColorPalette(palette);
        hasCustomColorPaletteRef.current = false;
        setHasCustomColorPaletteState(false);
        setSettings((prev) =>
          prev.colorPalette === palette ? prev : { ...prev, colorPalette: palette },
        );
        return { syncedGlobally: true };
      }
      hasCustomColorPaletteRef.current = true;
      setHasCustomColorPaletteState(true);
      setSettings((prev) =>
        prev.colorPalette === palette ? prev : { ...prev, colorPalette: palette },
      );
      return { syncedGlobally: false };
    },
    [],
  );

  const handleSetApplyElementColorGlobally = useCallback((enabled: boolean) => {
    applyElementColorGloballyRef.current = enabled;
    setApplyElementColorGloballyState(enabled);
    saveApplyElementColorGlobally(enabled);
  }, []);

  const handleSetElementColor = useCallback(
    (symbol: string, hex: string, applyGloballyOverride?: boolean) => {
      const effectiveGlobal = applyGloballyOverride ?? applyElementColorGloballyRef.current;
      if (effectiveGlobal) {
        const globalMutation = applyElementColorOverride({
          symbol,
          hex,
          applyGlobally: true,
          globalElementColors: globalElementColorsRef.current,
          tabElementColors: EMPTY_ELEMENT_COLORS,
        });
        if (!globalMutation.changed) return;
        const nextGlobal = globalMutation.globalElementColors;
        globalElementColorsRef.current = nextGlobal;
        setGlobalElementColors(nextGlobal);
        saveGlobalElementColors(nextGlobal);

        setSettings((prev) => {
          const tabMutation = applyElementColorOverride({
            symbol,
            hex,
            applyGlobally: true,
            globalElementColors: nextGlobal,
            tabElementColors: prev.elementColorOverrides ?? EMPTY_ELEMENT_COLORS,
          });
          return {
            ...prev,
            elementColorOverrides: tabMutation.tabElementColors,
          };
        });
        return;
      }

      setSettings((prev) => {
        const result = applyElementColorOverride({
          symbol,
          hex,
          applyGlobally: false,
          globalElementColors: globalElementColorsRef.current,
          tabElementColors: prev.elementColorOverrides ?? EMPTY_ELEMENT_COLORS,
        });
        if (!result.changed) return prev;
        return {
          ...prev,
          elementColorOverrides: result.tabElementColors,
        };
      });
    },
    [],
  );

  const handleResetElementColor = useCallback(
    (symbol: string, applyGloballyOverride?: boolean) => {
      const effectiveGlobal = applyGloballyOverride ?? applyElementColorGloballyRef.current;
      if (effectiveGlobal) {
        const globalMutation = applyResetElementColor({
          symbol,
          applyGlobally: true,
          globalElementColors: globalElementColorsRef.current,
          tabElementColors: EMPTY_ELEMENT_COLORS,
        });
        const nextGlobal = globalMutation.globalElementColors;
        globalElementColorsRef.current = nextGlobal;
        setGlobalElementColors(nextGlobal);
        saveGlobalElementColors(nextGlobal);

        setSettings((prev) => {
          const result = applyResetElementColor({
            symbol,
            applyGlobally: true,
            globalElementColors: nextGlobal,
            tabElementColors: prev.elementColorOverrides ?? EMPTY_ELEMENT_COLORS,
          });
          if (!result.changed && !globalMutation.changed) return prev;
          return {
            ...prev,
            elementColorOverrides: result.tabElementColors,
          };
        });
        return;
      }

      setSettings((prev) => {
        const result = applyResetElementColor({
          symbol,
          applyGlobally: false,
          globalElementColors: globalElementColorsRef.current,
          tabElementColors: prev.elementColorOverrides ?? EMPTY_ELEMENT_COLORS,
        });
        if (!result.changed) return prev;
        return {
          ...prev,
          elementColorOverrides: result.tabElementColors,
        };
      });
    },
    [],
  );

  const handleResetAllElementColors = useCallback((applyGloballyOverride?: boolean) => {
    const effectiveGlobal = applyGloballyOverride ?? applyElementColorGloballyRef.current;
    if (effectiveGlobal) {
      globalElementColorsRef.current = {};
      setGlobalElementColors({});
      saveGlobalElementColors({});
      setSettings((prev) => {
        const prevOverrides = prev.elementColorOverrides ?? EMPTY_ELEMENT_COLORS;
        if (Object.keys(prevOverrides).length === 0) return prev;
        return {
          ...prev,
          elementColorOverrides: {},
        };
      });
      return;
    }

    setSettings((prev) => {
      const result = applyResetAllElementColors({
        applyGlobally: false,
        globalElementColors: globalElementColorsRef.current,
        tabElementColors: prev.elementColorOverrides ?? EMPTY_ELEMENT_COLORS,
      });
      if (!result.changed) return prev;
      return {
        ...prev,
        elementColorOverrides: result.tabElementColors,
      };
    });
  }, []);

  const resolveEffectiveElementColor = useCallback(
    (symbol: string) =>
      resolveElementColor(
        symbol,
        settings.colorPalette ?? 'cpk',
        globalElementColors,
        settings.elementColorOverrides,
      ),
    [settings.colorPalette, globalElementColors, settings.elementColorOverrides],
  );

  const handleToggleMode = useCallback((mode: InteractionMode) => {
    setInteractionMode(mode);
    setDisambiguation(null);
  }, []);

  return useMemo(
    () => ({
      settings,
      setSettings,
      polyhedraAutoEnabled,
      setPolyhedraAutoEnabled,
      globalColorPalette,
      hasCustomColorPalette,
      setHasCustomColorPalette,
      globalElementColors,
      applyElementColorGlobally,
      resolveEffectiveElementColor,
      handleSetColorPalette,
      handleSetApplyElementColorGlobally,
      handleSetElementColor,
      handleResetElementColor,
      handleResetAllElementColors,
      vectorField,
      setVectorField,
      interactionMode,
      setInteractionMode,
      lastPickedAtom,
      setLastPickedAtom,
      measurementKeys,
      setMeasurementKeys,
      measurementAtoms,
      disambiguation,
      setDisambiguation,
      activeAxisPreset,
      setActiveAxisPreset,
      sceneData,
      latticePlaneRules,
      latticePlanesData,
      vectorOverlaySettings,
      vectorFieldRenderData,
      hydrateViewportSession,
      markBondSpecsHydrated,
      handleUpdateSettings,
      handleUpdateBondSpec,
      handleAddBondSpec,
      handleRemoveBondSpec,
      handleSetBondSpecs,
      resetBondSpecsAuto,
      handleViewportPick,
      handleDisambiguationSelect,
      handleAxisClick,
      handleResetView,
      handleToggleMode,
    }),
    [
      settings,
      polyhedraAutoEnabled,
      setPolyhedraAutoEnabled,
      globalColorPalette,
      hasCustomColorPalette,
      setHasCustomColorPalette,
      globalElementColors,
      applyElementColorGlobally,
      resolveEffectiveElementColor,
      handleSetColorPalette,
      handleSetApplyElementColorGlobally,
      handleSetElementColor,
      handleResetElementColor,
      handleResetAllElementColors,
      vectorField,
      interactionMode,
      lastPickedAtom,
      measurementKeys,
      measurementAtoms,
      disambiguation,
      activeAxisPreset,
      sceneData,
      latticePlaneRules,
      latticePlanesData,
      vectorOverlaySettings,
      vectorFieldRenderData,
      hydrateViewportSession,
      markBondSpecsHydrated,
      handleUpdateSettings,
      handleUpdateBondSpec,
      handleAddBondSpec,
      handleRemoveBondSpec,
      handleSetBondSpecs,
      resetBondSpecsAuto,
      handleViewportPick,
      handleDisambiguationSelect,
      handleAxisClick,
      handleResetView,
      handleToggleMode,
    ],
  );
}
