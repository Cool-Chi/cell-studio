import type { StructureState } from '../../core';
import type { EditorState, InteractionMode } from '../../editor';
import type { BoxSelectCommitPayload, PickScreenPoint, ViewportCanvasHandle } from '../../renderer';
import type {
  AxisPreset,
  BondSpec,
  ColorPaletteId,
  HighlightAnnotationState,
  HitCandidate,
  LatticePlaneRule,
  MeasurementMode,
  MeasurementRecord,
  RenderAtomInstance,
  RenderLatticePlanesData,
  RenderSceneData,
  RenderVectorFieldData,
  ResolvedMeasurement,
  VectorFieldData,
  VectorOverlaySettings,
  ViewerSettings,
} from '../../viewer';

export const GLOBAL_ELEMENT_COLORS_STORAGE_KEY = 'cellstudio.globalElementColors.v1';
export const APPLY_ELEMENT_COLOR_GLOBALLY_STORAGE_KEY =
  'cellstudio.applyElementColorGlobally.v1';
export const GLOBAL_COLOR_PALETTE_STORAGE_KEY = 'cellstudio.globalColorPalette.v1';

export const EMPTY_LATTICE_PLANES: readonly LatticePlaneRule[] = [];
export const EMPTY_ELEMENT_COLORS: Readonly<Record<string, string>> = Object.freeze({});
export const EMPTY_MEASUREMENT_KEYS: readonly string[] = Object.freeze([]);
export const EMPTY_MEASUREMENTS: readonly MeasurementRecord[] = Object.freeze([]);
export const EMPTY_HIDDEN_ATOM_IDS: readonly string[] = Object.freeze([]);

export interface ViewportMutableBox<T> {
  current: T;
}

export interface ViewportReadonlyBox<T> {
  readonly current: T;
}

export type ViewportStateSetter<T> = (value: T | ((prev: T) => T)) => void;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface DisplayStyleTransitionResult {
  readonly settings: ViewerSettings;
  readonly polyhedraAutoEnabled: boolean;
}

export interface ElementColorMutationResult {
  readonly globalElementColors: Record<string, string>;
  readonly tabElementColors: Record<string, string>;
  readonly changed: boolean;
}

export type BondSpecPatch = Partial<Pick<BondSpec, 'minLength' | 'maxLength' | 'enabled' | 'style'>>;

export type BaseAxis = 'a' | 'b' | 'c' | 'a*' | 'b*' | 'c*';

export interface DisambiguationState {
  readonly candidates: readonly HitCandidate[];
  readonly x: number;
  readonly y: number;
  readonly isToggleMode: boolean;
}

export interface UseViewportSettingsParams {
  readonly editor: EditorState;
  readonly setEditor: ViewportStateSetter<EditorState>;
  readonly viewportRef: ViewportReadonlyBox<ViewportCanvasHandle | null>;
  readonly onInfoNotice: ViewportStateSetter<string | null>;
}

export interface HydrateViewportSessionInput {
  readonly structure: StructureState;
  readonly settings: ViewerSettings;
  readonly vectorField: VectorFieldData | null;
  readonly interactionMode: InteractionMode;
  readonly measurementKeys: readonly string[];
  readonly measurementMode?: MeasurementMode;
  readonly measurements?: readonly MeasurementRecord[];
  readonly pendingMeasurementKeys?: readonly string[];
  readonly activeAxisPreset: AxisPreset | null;
  readonly polyhedraAutoEnabled?: boolean;
  readonly hasCustomColorPalette?: boolean;
}

export interface UseViewportSettingsReturn {
  readonly settings: ViewerSettings;
  readonly setSettings: ViewportStateSetter<ViewerSettings>;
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
  readonly setVectorField: ViewportStateSetter<VectorFieldData | null>;
  readonly interactionMode: InteractionMode;
  readonly setInteractionMode: ViewportStateSetter<InteractionMode>;
  readonly boxSelectMode: boolean;
  readonly setBoxSelectMode: (enabled: boolean) => void;
  readonly handleToggleBoxSelectMode: () => void;
  readonly lastPickedAtom: RenderAtomInstance | null;
  readonly setLastPickedAtom: ViewportStateSetter<RenderAtomInstance | null>;
  readonly measurementMode: MeasurementMode;
  readonly setMeasurementMode: (mode: MeasurementMode) => void;
  readonly measurements: readonly MeasurementRecord[];
  readonly pendingMeasurementKeys: readonly string[];
  readonly resolvedMeasurements: readonly ResolvedMeasurement[];
  readonly pendingMeasurementAtoms: readonly RenderAtomInstance[];
  readonly highlightedMeasurementAtoms: readonly RenderAtomInstance[];
  readonly removeMeasurement: (id: string) => void;
  readonly clearAllMeasurements: () => void;
  readonly clearPendingMeasurement: () => void;
  readonly measurementKeys: readonly string[];
  readonly setMeasurementKeys: ViewportStateSetter<readonly string[]>;
  readonly measurementAtoms: readonly RenderAtomInstance[];
  readonly disambiguation: DisambiguationState | null;
  readonly setDisambiguation: ViewportStateSetter<DisambiguationState | null>;
  readonly activeAxisPreset: AxisPreset | null;
  readonly setActiveAxisPreset: ViewportStateSetter<AxisPreset | null>;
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
  readonly handleViewportBoxSelect: (payload: BoxSelectCommitPayload) => void;
  readonly handleDisambiguationSelect: (candidate: HitCandidate) => void;
  readonly handleAxisClick: (axis: BaseAxis) => void;
  readonly handleResetView: () => void;
  readonly handleToggleMode: (mode: InteractionMode) => void;
  readonly handleCycleMeasurementMode: () => void;
  readonly hideAtoms: (ids: readonly string[]) => void;
  readonly showAtoms: (ids: readonly string[]) => void;
  readonly toggleAtomVisibility: (id: string) => void;
  readonly showAllAtoms: () => void;
  readonly highlightAnnotations: HighlightAnnotationState;
  readonly addAtomHighlights: (atomIds: readonly string[], colorHex: string) => void;
  readonly addBondHighlight: (
    atomIdA: string,
    atomIdB: string,
    colorHex: string,
    thicknessMultiplier?: number,
  ) => void;
  readonly addAngleHighlight: (
    atomIdA: string,
    vertexAtomId: string,
    atomIdC: string,
    colorHex: string,
    showSector?: boolean,
    instanceKeys?: readonly [string, string, string],
  ) => void;
  readonly promoteMeasurementToHighlight: (
    measurement: ResolvedMeasurement,
    colorHex: string,
    thicknessMultiplier?: number,
    showSector?: boolean,
  ) => void;
  readonly toggleAngleHighlightSector: (id: string) => void;
  readonly removeHighlightAnnotation: (kind: 'atom' | 'bond' | 'angle', id: string) => void;
  readonly clearHighlightAnnotations: () => void;
}

export interface ViewportRuntimeContext {
  readonly refs: {
    readonly setEditorRef: ViewportMutableBox<ViewportStateSetter<EditorState>>;
    readonly viewportRefRef: ViewportMutableBox<ViewportReadonlyBox<ViewportCanvasHandle | null>>;
    readonly structureRef: ViewportMutableBox<StructureState>;
    readonly multiSelectModeRef: ViewportMutableBox<boolean>;
    readonly settingsRef: ViewportMutableBox<ViewerSettings>;
    readonly globalColorPaletteRef: ViewportMutableBox<ColorPaletteId>;
    readonly hasCustomColorPaletteRef: ViewportMutableBox<boolean>;
    readonly polyhedraAutoEnabledRef: ViewportMutableBox<boolean>;
    readonly globalElementColorsRef: ViewportMutableBox<Readonly<Record<string, string>>>;
    readonly applyElementColorGloballyRef: ViewportMutableBox<boolean>;
    readonly vectorFieldRef: ViewportMutableBox<VectorFieldData | null>;
    readonly interactionModeRef: ViewportMutableBox<InteractionMode>;
    readonly boxSelectModeRef: ViewportMutableBox<boolean>;
    readonly measurementModeRef: ViewportMutableBox<MeasurementMode>;
    readonly measurementsRef: ViewportMutableBox<readonly MeasurementRecord[]>;
    readonly pendingMeasurementKeysRef: ViewportMutableBox<readonly string[]>;
    readonly disambiguationRef: ViewportMutableBox<DisambiguationState | null>;
    readonly activeAxisPresetRef: ViewportMutableBox<AxisPreset | null>;
    readonly atomByKeyRef: ViewportMutableBox<ReadonlyMap<string, RenderAtomInstance>>;
    readonly skipPruneForStructureRef: ViewportMutableBox<StructureState | null>;
    readonly skipPruneMeasurementsForStructureRef: ViewportMutableBox<StructureState | null>;
    readonly skipBondReconcileForStructureRef: ViewportMutableBox<StructureState | null>;
  };
  readonly setters: {
    readonly setSettings: ViewportStateSetter<ViewerSettings>;
    readonly setPolyhedraAutoEnabledState: ViewportStateSetter<boolean>;
    readonly setGlobalColorPalette: ViewportStateSetter<ColorPaletteId>;
    readonly setHasCustomColorPaletteState: ViewportStateSetter<boolean>;
    readonly setGlobalElementColors: ViewportStateSetter<Readonly<Record<string, string>>>;
    readonly setApplyElementColorGloballyState: ViewportStateSetter<boolean>;
    readonly setVectorField: ViewportStateSetter<VectorFieldData | null>;
    readonly setInteractionMode: ViewportStateSetter<InteractionMode>;
    readonly setBoxSelectModeState: ViewportStateSetter<boolean>;
    readonly setLastPickedAtom: ViewportStateSetter<RenderAtomInstance | null>;
    readonly setMeasurementModeState: ViewportStateSetter<MeasurementMode>;
    readonly setMeasurementsState: ViewportStateSetter<readonly MeasurementRecord[]>;
    readonly setPendingMeasurementKeysState: ViewportStateSetter<readonly string[]>;
    readonly setDisambiguation: ViewportStateSetter<DisambiguationState | null>;
    readonly setActiveAxisPreset: ViewportStateSetter<AxisPreset | null>;
  };
}

export interface ViewportActionsController {
  readonly setPolyhedraAutoEnabled: UseViewportSettingsReturn['setPolyhedraAutoEnabled'];
  readonly setHasCustomColorPalette: UseViewportSettingsReturn['setHasCustomColorPalette'];
  readonly setMeasurementMode: UseViewportSettingsReturn['setMeasurementMode'];
  readonly setMeasurementKeys: UseViewportSettingsReturn['setMeasurementKeys'];
  readonly removeMeasurement: UseViewportSettingsReturn['removeMeasurement'];
  readonly clearAllMeasurements: UseViewportSettingsReturn['clearAllMeasurements'];
  readonly clearPendingMeasurement: UseViewportSettingsReturn['clearPendingMeasurement'];
  readonly handleSetColorPalette: UseViewportSettingsReturn['handleSetColorPalette'];
  readonly handleSetApplyElementColorGlobally: UseViewportSettingsReturn['handleSetApplyElementColorGlobally'];
  readonly handleSetElementColor: UseViewportSettingsReturn['handleSetElementColor'];
  readonly handleResetElementColor: UseViewportSettingsReturn['handleResetElementColor'];
  readonly handleResetAllElementColors: UseViewportSettingsReturn['handleResetAllElementColors'];
  readonly hydrateViewportSession: UseViewportSettingsReturn['hydrateViewportSession'];
  readonly markBondSpecsHydrated: UseViewportSettingsReturn['markBondSpecsHydrated'];
  readonly handleUpdateSettings: UseViewportSettingsReturn['handleUpdateSettings'];
  readonly handleUpdateBondSpec: UseViewportSettingsReturn['handleUpdateBondSpec'];
  readonly handleAddBondSpec: UseViewportSettingsReturn['handleAddBondSpec'];
  readonly handleRemoveBondSpec: UseViewportSettingsReturn['handleRemoveBondSpec'];
  readonly handleSetBondSpecs: UseViewportSettingsReturn['handleSetBondSpecs'];
  readonly resetBondSpecsAuto: UseViewportSettingsReturn['resetBondSpecsAuto'];
  readonly setBoxSelectMode: UseViewportSettingsReturn['setBoxSelectMode'];
  readonly handleToggleBoxSelectMode: UseViewportSettingsReturn['handleToggleBoxSelectMode'];
  readonly handleViewportPick: UseViewportSettingsReturn['handleViewportPick'];
  readonly handleViewportBoxSelect: UseViewportSettingsReturn['handleViewportBoxSelect'];
  readonly handleDisambiguationSelect: UseViewportSettingsReturn['handleDisambiguationSelect'];
  readonly handleAxisClick: UseViewportSettingsReturn['handleAxisClick'];
  readonly handleResetView: UseViewportSettingsReturn['handleResetView'];
  readonly handleToggleMode: UseViewportSettingsReturn['handleToggleMode'];
  readonly handleCycleMeasurementMode: UseViewportSettingsReturn['handleCycleMeasurementMode'];
  readonly hideAtoms: UseViewportSettingsReturn['hideAtoms'];
  readonly showAtoms: UseViewportSettingsReturn['showAtoms'];
  readonly toggleAtomVisibility: UseViewportSettingsReturn['toggleAtomVisibility'];
  readonly showAllAtoms: UseViewportSettingsReturn['showAllAtoms'];
  readonly addAtomHighlights: UseViewportSettingsReturn['addAtomHighlights'];
  readonly addBondHighlight: UseViewportSettingsReturn['addBondHighlight'];
  readonly addAngleHighlight: UseViewportSettingsReturn['addAngleHighlight'];
  readonly promoteMeasurementToHighlight: UseViewportSettingsReturn['promoteMeasurementToHighlight'];
  readonly toggleAngleHighlightSector: UseViewportSettingsReturn['toggleAngleHighlightSector'];
  readonly removeHighlightAnnotation: UseViewportSettingsReturn['removeHighlightAnnotation'];
  readonly clearHighlightAnnotations: UseViewportSettingsReturn['clearHighlightAnnotations'];
}
