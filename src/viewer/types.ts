/**
 * Pure TypeScript data types for the M2 viewer projection layer.
 *
 * Architecture invariant: zero Three.js, React, DOM, or Node.js dependencies;
 * depends exclusively on `../core`.
 */
import type { Vec3 } from '../core';

export type DisplayStyle = 'ball-and-stick' | 'space-filling' | 'stick' | 'polyhedral';

export type ColorPaletteId = 'cpk' | 'vesta' | 'muted';

export type ShadingStyle = 'standard' | 'glossy' | 'matte' | 'toon';

export type ProjectionMode = 'orthographic' | 'perspective';

export type ThemeMode = 'dark' | 'light';

export type AxisPreset =
  | '+a'
  | '-a'
  | '+b'
  | '-b'
  | '+c'
  | '-c'
  | '+a*'
  | '-a*'
  | '+b*'
  | '-b*'
  | '+c*'
  | '-c*';

export interface PolyhedronRule {
  readonly id: string;
  readonly centerElement: string;
  readonly ligandElement: string;
  /** Maximum center–ligand bond distance in Å. */
  readonly maxDistance: number;
  /** Minimum coordination number required to render a polyhedron (typically 4). */
  readonly minCoordination: number;
  /** Optional custom hex color; defaults to the resolved center element color. */
  readonly colorHex?: string;
  readonly enabled: boolean;
}

export interface PolyhedronMetrics {
  readonly coordinationNumber: number;
  readonly avgBondLength: number;
  readonly minBondLength: number;
  readonly maxBondLength: number;
  /** Baur bond-length distortion index Δd = (1/N) Σ |l_i - l_avg| / l_avg. */
  readonly distortionIndex: number;
  /** Polyhedron volume in Å³. */
  readonly volume: number;
}

export interface RenderPolyhedron {
  readonly centerInstanceKey: string;
  readonly centerAtomIndex: number;
  readonly centerAtomId: string;
  readonly centerElement: string;
  readonly ligandElement: string;
  readonly colorHex: string;
  /** Ligand vertex positions in Cartesian Å. */
  readonly vertices: readonly Vec3[];
  /** Flat triangle index triplets [i0, i1, i2, ...] with outward-facing winding. */
  readonly triangleIndices: readonly number[];
  /** Flat deduplicated outer-edge index pairs [a0, b0, ...] excluding coplanar diagonals. */
  readonly edgeIndices: readonly number[];
  readonly metrics: PolyhedronMetrics;
}

export interface RenderPolyhedraData {
  readonly polyhedra: readonly RenderPolyhedron[];
}

export interface LatticePlaneRule {
  readonly id: string;
  /** Integer Miller indices (h, k, l). */
  readonly h: number;
  readonly k: number;
  readonly l: number;
  /** Plane equation h*f1 + k*f2 + l*f3 = offset (in multiples of d_hkl, default 1.0). */
  readonly offset: number;
  /** Hex fill color (default '#38BDF8'). */
  readonly colorHex: string;
  /** Plane face opacity in [0.05, 0.9] (default 0.35). */
  readonly opacity: number;
  /** Draw closed polygon border outline (default true). */
  readonly showBorder: boolean;
  readonly enabled: boolean;
}

export interface RenderLatticePlane {
  readonly id: string;
  readonly hkl: readonly [number, number, number];
  readonly offset: number;
  /** Interplanar spacing d_hkl (Å). */
  readonly dSpacing: number;
  /** Perpendicular distance from origin |offset| * d_hkl (Å). */
  readonly distanceAngstrom: number;
  readonly colorHex: string;
  readonly opacity: number;
  readonly showBorder: boolean;
  /** 3–6 Cartesian polygon vertices (Å) ordered CCW around outward `normal`. */
  readonly vertices: readonly Vec3[];
  /** Unit Cartesian outward normal vector. */
  readonly normal: Vec3;
}

export interface RenderLatticePlanesData {
  readonly planes: readonly RenderLatticePlane[];
}

export type VectorOriginMode = 'atom' | 'centered';

export type VectorColorMode = 'uniform' | 'magnitude' | 'sign-z';

export interface VectorOverlaySettings {
  readonly enabled: boolean;
  /** Length scale multiplier (Å per vector unit, default 1.0, range 0.1–20). */
  readonly scale: number;
  /** Vectors with raw magnitude below this threshold are hidden (default 1e-3). */
  readonly minMagnitude: number;
  /** Arrow shaft cylinder radius in Å (default 0.08). */
  readonly shaftRadius: number;
  /** Arrow head cone radius in Å (default 0.18). */
  readonly headRadius: number;
  /** Max fraction of total displayed length occupied by the cone head (default 0.28). */
  readonly headLengthRatio: number;
  /** 'atom' starts at atom center; 'centered' centers the arrow through the atom. */
  readonly originMode: VectorOriginMode;
  readonly colorMode: VectorColorMode;
  readonly uniformColorHex: string;
  readonly positiveColorHex: string;
  readonly negativeColorHex: string;
}

export const DEFAULT_VECTOR_OVERLAY_SETTINGS: VectorOverlaySettings = Object.freeze({
  enabled: false,
  scale: 1.0,
  minMagnitude: 1e-3,
  shaftRadius: 0.08,
  headRadius: 0.18,
  headLengthRatio: 0.28,
  originMode: 'centered',
  colorMode: 'sign-z',
  uniformColorHex: '#F59E0B',
  positiveColorHex: '#EF4444',
  negativeColorHex: '#3B82F6',
});

export interface VectorFieldData {
  readonly label: string;
  readonly unit: string;
  /** Per-atom 3D Cartesian vectors keyed by physical `AtomSite.id`. */
  readonly vectorsByAtomId: Readonly<Record<string, Vec3>>;
}

export interface RenderVectorInstance {
  readonly atomId: string;
  /** Arrow shaft start position in Cartesian Å. */
  readonly start: Vec3;
  /** Arrow tip end position in Cartesian Å. */
  readonly end: Vec3;
  /** Unit Cartesian direction vector. */
  readonly direction: Vec3;
  /** Scaled rendered length in Å. */
  readonly displayLength: number;
  /** Raw physical vector magnitude. */
  readonly rawMagnitude: number;
  readonly colorHex: string;
}

export interface RenderVectorFieldData {
  readonly vectors: readonly RenderVectorInstance[];
  readonly maxMagnitude: number;
}

export type BondStyle = 'solid' | 'dashed';

export type BondRulesMode = 'auto' | 'custom';

export interface BondSpec {
  /** Canonical sorted element-pair lookup key (e.g. "Br-Pb"). */
  readonly id: string;
  /** Lower-electronegativity center/cation element (e.g. "Pb"). */
  readonly elementA: string;
  /** Higher-electronegativity ligand/anion element (e.g. "Br"). */
  readonly elementB: string;
  /** Minimum valid bond length in Å (default 0.40). */
  readonly minLength: number;
  /** Maximum valid bond length in Å. */
  readonly maxLength: number;
  /** Whether bonds matching this rule are rendered. */
  readonly enabled: boolean;
  /** Bond cylinder style ('solid' or 'dashed'). */
  readonly style: BondStyle;
}

export type BondHighlightThickness = 1.5 | 2.0 | 2.5;

export interface AtomHighlightAnnotation {
  readonly id: string;
  readonly atomId: string;
  readonly colorHex: string;
}

export interface BondHighlightAnnotation {
  readonly id: string;
  readonly atomIdA: string;
  readonly atomIdB: string;
  readonly colorHex: string;
  /** Cylinder radius multiplier applied to matching half-bonds (default 2.0, presets 1.5 / 2.0 / 2.5). */
  readonly thicknessMultiplier: number;
}

export interface AngleHighlightAnnotation {
  readonly id: string;
  readonly atomIdA: string;
  readonly vertexAtomId: string;
  readonly atomIdC: string;
  readonly colorHex: string;
  /** Render translucent 3D sector fill inside the angle arc (default true). */
  readonly showSector: boolean;
  /** Optional periodic instance keys captured when promoted from a measurement record. */
  readonly instanceKeys?: readonly [string, string, string];
}

export interface HighlightAnnotationState {
  readonly atoms: readonly AtomHighlightAnnotation[];
  readonly bonds: readonly BondHighlightAnnotation[];
  readonly angles: readonly AngleHighlightAnnotation[];
}

export interface ViewerSettings {
  readonly style: DisplayStyle;
  readonly showUnitCell: boolean;
  readonly showBoundaryAtoms: boolean;
  /** Toggle bond cylinder generation (default true; disable for large supercells). */
  readonly showBonds: boolean;
  /** Toggle Selective dynamics fixed-atom visual markers (default true). */
  readonly showSelectiveDynamics: boolean;
  /** Fractional tolerance for expanding periodic boundary atoms (default 0.05). */
  readonly boundaryTolerance: number;
  /** Multiplier applied to sum of covalent radii for legacy bond detection fallback (default 1.15). */
  readonly bondTolerance: number;
  /** Scale factor applied to covalent radius in ball-and-stick mode (default 0.45). */
  readonly atomRadiusScale: number;
  /** Bond cylinder radius in Å; also used as joint radius in stick mode (default 0.09). */
  readonly bondRadius: number;
  /** Per-element-pair custom bond cutoffs in Å, keyed by sorted pair (e.g. "Br-Pb"). */
  readonly customCutoffs: Readonly<Record<string, number>>;
  /** Explicit M9.9 element-pair bond rules; when undefined, sceneBuilder falls back to legacy cutoffs. */
  readonly bondSpecs?: readonly BondSpec[];
  /** Whether bondSpecs are auto-managed ('auto') or user-edited ('custom'). */
  readonly bondRulesMode?: BondRulesMode;
  /** VESTA Boundary Mode 2: complete external ligands and pure covalent molecules across boundaries (default true). */
  readonly completeBoundaryLigands?: boolean;
  readonly projection: ProjectionMode;
  readonly theme: ThemeMode;
  /** Toggle coordination polyhedra rendering (default false). */
  readonly showPolyhedra?: boolean;
  /** Polyhedron face opacity in [0.1, 0.9] (default 0.42). */
  readonly polyhedronOpacity?: number;
  /** Toggle polyhedron outer wireframe edges (default true). */
  readonly showPolyhedronEdges?: boolean;
  /** Complete polyhedra across periodic unit-cell boundaries via MIC neighbors (default true). */
  readonly completeBoundaryPolyhedra?: boolean;
  /** Active center-ligand polyhedron rules (default []). */
  readonly polyhedronRules?: readonly PolyhedronRule[];
  /** Active Miller-index (hkl) lattice plane rules (default []). */
  readonly latticePlanes?: readonly LatticePlaneRule[];
  /** Visual settings for 3D atomic vector overlay (default DEFAULT_VECTOR_OVERLAY_SETTINGS). */
  readonly vectorOverlay?: VectorOverlaySettings;
  /** Built-in base element color palette (default 'cpk'). */
  readonly colorPalette?: ColorPaletteId;
  /** Per-tab element color overrides keyed by element symbol, values in #RRGGBB (default {}). */
  readonly elementColorOverrides?: Readonly<Record<string, string>>;
  /** Unified 3D material shading style (default 'standard'). */
  readonly shadingStyle?: ShadingStyle;
  /** Toggle screen-space silhouette outline on atoms (default false). */
  readonly silhouetteOutline?: boolean;
  /** Toggle depth-cueing atmospheric fog matched to canvas background (default false). */
  readonly depthCueing?: boolean;
  /** Non-destructive list of hidden physical `AtomSite.id` values excluded from 3D rendering (default []). */
  readonly hiddenAtomIds?: readonly string[];
  /** Non-destructive Tier-2 custom highlight annotations for atoms, bonds, and angles (ADR-087). */
  readonly highlightAnnotations?: HighlightAnnotationState;
}

export const DEFAULT_VIEWER_SETTINGS: Omit<Required<ViewerSettings>, 'bondSpecs'> & {
  readonly bondSpecs?: readonly BondSpec[];
} = Object.freeze({
  style: 'ball-and-stick',
  showUnitCell: true,
  showBoundaryAtoms: true,
  showBonds: true,
  showSelectiveDynamics: true,
  boundaryTolerance: 0.05,
  bondTolerance: 1.15,
  atomRadiusScale: 0.45,
  bondRadius: 0.09,
  customCutoffs: Object.freeze({}),
  bondRulesMode: 'auto',
  completeBoundaryLigands: true,
  projection: 'orthographic',
  theme: 'dark',
  showPolyhedra: false,
  polyhedronOpacity: 0.42,
  showPolyhedronEdges: true,
  completeBoundaryPolyhedra: true,
  polyhedronRules: Object.freeze([]),
  latticePlanes: Object.freeze([]),
  vectorOverlay: DEFAULT_VECTOR_OVERLAY_SETTINGS,
  colorPalette: 'cpk',
  elementColorOverrides: Object.freeze({}),
  shadingStyle: 'standard',
  silhouetteOutline: false,
  depthCueing: false,
  hiddenAtomIds: Object.freeze([]),
  highlightAnnotations: Object.freeze({
    atoms: Object.freeze([]),
    bonds: Object.freeze([]),
    angles: Object.freeze([]),
  }),
});

export interface RenderAtomInstance {
  /** Unique deterministic key: `${atomIndex}:${nx},${ny},${nz}`. */
  readonly instanceKey: string;
  /** 0-based index into `StructureState.atoms`. */
  readonly atomIndex: number;
  /** Stable `AtomSite.id` from core `StructureState`. */
  readonly atomId: string;
  /** Normalized standard element symbol (or original raw label if unknown). */
  readonly element: string;
  /** Original raw label from POSCAR/CONTCAR (e.g. "Pb_d"). */
  readonly rawLabel: string;
  /** Expanded fractional coordinates = atom.frac + imageShift. */
  readonly frac: Vec3;
  /** Cartesian coordinates (Å) = fracToCart(frac, lattice). */
  readonly cart: Vec3;
  /** Integer lattice shift applied to `atom.frac`. */
  readonly imageShift: Vec3;
  /** True when expanded across a unit cell boundary (non-zero delta shift). */
  readonly isBoundaryImage: boolean;
  /** True when added outside the primary cell+boundary box by VESTA Boundary Mode 2. */
  readonly isBoundaryCompleted?: boolean;
  /** Display sphere radius (Å). */
  readonly radius: number;
  /** Hex color string (e.g. "#575961"). */
  readonly colorHex: string;
  /** True when the underlying physical atom (`atomId`) is in the active editor selection. */
  readonly isSelected: boolean;
  /** True when `atom.selectiveDynamics` has at least one fixed (`false`) axis. */
  readonly isFixed: boolean;
}

export interface RenderBondHalf {
  /** Atom endpoint in Cartesian Å. */
  readonly from: Vec3;
  /** Bond midpoint in Cartesian Å. */
  readonly to: Vec3;
  /** Cylinder radius (Å). */
  readonly radius: number;
  /** Color of the owning atom at `from`. */
  readonly colorHex: string;
  /** Instance key of the owning atom at `from`. */
  readonly fromInstanceKey: string;
  /** Instance key of the bonded partner atom. */
  readonly toInstanceKey: string;
  /** Physical `AtomSite.id` of the owning atom at `from`. */
  readonly fromAtomId: string;
  /** Physical `AtomSite.id` of the bonded partner atom. */
  readonly toAtomId: string;
  /** Full Euclidean bond length between the two bonded atoms (Å). */
  readonly bondLength: number;
  /** Bond cylinder rendering style ('solid' or 'dashed'). */
  readonly style?: BondStyle;
  /** Canonical BondSpec id that produced this bond half (e.g. "Br-Pb"). */
  readonly specId?: string;
}

export interface UnitCellEdge {
  readonly from: Vec3;
  readonly to: Vec3;
}

export interface UnitCellAxisSegment {
  readonly axis: 'a' | 'b' | 'c';
  readonly from: Vec3;
  readonly to: Vec3;
  readonly colorHex: string;
}

export interface LatticeSummary {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly alpha: number;
  readonly beta: number;
  readonly gamma: number;
  /** Positive cell volume |det(A)| (Å³). */
  readonly volume: number;
}

export interface RenderSceneData {
  readonly atoms: readonly RenderAtomInstance[];
  readonly bondHalves: readonly RenderBondHalf[];
  readonly polyhedra: RenderPolyhedraData;
  readonly latticePlanes: RenderLatticePlanesData;
  readonly vectorField: RenderVectorFieldData;
  readonly unitCellEdges: readonly UnitCellEdge[];
  readonly unitCellAxes: readonly UnitCellAxisSegment[];
  readonly latticeParams: LatticeSummary;
  readonly center: Vec3;
  readonly boundingRadius: number;
}

export interface HitCandidate {
  readonly instanceKey: string;
  readonly atomIndex: number;
  /** Stable physical `AtomSite.id` (optional in M3 Phase 1; required in Phase 2 renderer). */
  readonly atomId?: string;
  readonly element: string;
  readonly rawLabel: string;
  readonly frac: Vec3;
  readonly imageShift: Vec3;
  readonly cameraDistance: number;
  /** True when the picked sphere is an external boundary-completed ligand or molecule atom. */
  readonly isBoundaryCompleted?: boolean;
}

export interface DistanceMeasurement {
  /** Euclidean distance in Å. */
  readonly distance: number;
  /** Vector b.cart - a.cart in Å. */
  readonly deltaCart: Vec3;
  /** Midpoint (a.cart + b.cart) / 2 in Å. */
  readonly midpoint: Vec3;
}

export interface AngleMeasurement {
  /** Interior angle ∠a-vertex-c in degrees [0, 180], or 0 when degenerate. */
  readonly angleDeg: number;
  /** Distance |a - vertex| in Å. */
  readonly d12: number;
  /** Distance |c - vertex| in Å. */
  readonly d23: number;
  /** True when either leg length is < 1e-12 Å. */
  readonly degenerate: boolean;
}

export type MeasurementMode = 'distance' | 'angle';

export interface MeasurementRecord {
  readonly id: string;
  readonly kind: MeasurementMode;
  readonly instanceKeys: readonly string[];
}

export interface ResolvedDistanceMeasurement {
  readonly id: string;
  readonly kind: 'distance';
  readonly atoms: readonly [RenderAtomInstance, RenderAtomInstance];
  readonly distance: DistanceMeasurement;
}

export interface ResolvedAngleMeasurement {
  readonly id: string;
  readonly kind: 'angle';
  readonly atoms: readonly [RenderAtomInstance, RenderAtomInstance, RenderAtomInstance];
  readonly angle: AngleMeasurement;
  readonly arcPoints: readonly Vec3[];
  readonly labelAnchor: Vec3;
}

export type ResolvedMeasurement = ResolvedDistanceMeasurement | ResolvedAngleMeasurement;

export interface MeasurementLabelDescriptor {
  readonly id: string;
  readonly measurementId?: string;
  readonly kind: 'distance' | 'angle' | 'point';
  readonly text: string;
  readonly worldPosition: Vec3;
  readonly screenOffsetY: number;
}

export interface CameraPose {
  readonly position: Vec3;
  readonly target: Vec3;
  readonly up: Vec3;
}

export interface SampleStructure {
  readonly id: string;
  readonly name: string;
  readonly formula: string;
  readonly description: string;
  readonly poscar: string;
}
