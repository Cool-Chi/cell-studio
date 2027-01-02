import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import {
  Activity,
  AlertTriangle,
  Circle,
  Flame,
  FolderOpen,
  Info,
  Palette,
  Play,
  Plus,
  RotateCcw,
  Route,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  BRAVAIS_PATH_PRESETS,
  getBravaisPreset,
  inferTransformMatrix,
  validateTransformMatrix,
  type BravaisPresetId,
  type GammaHalfAxis,
  type MatrixInferenceResult,
  type UnfoldedBandData,
  type UnfoldingColorMode,
  type UnfoldingDiagnostics,
  type UnfoldingKPathVertex,
} from '../../../analysis/electronic';
import { parsePoscar, type Mat3, type Vec3 } from '../../../core';
import {
  classifyUnfoldingErrorMessage,
  type ElectronicLoadedFileItem,
  type ElectronicParseProgress,
  type ElectronicPlotSettings,
  type ElectronicTabUnfoldingConfig,
  type LoadNodeStructureResult,
  type RunBandUnfoldingInput,
  type UnfoldingKPathSpec,
  type UnfoldingStatus,
} from '../../../hooks';
import { useI18n } from '../../../i18n';
import { detectImportFormat, parseCif } from '../../../io';
import type {
  ProjectIndex,
  ProjectTreeNode,
  ResolvedElectronicBundle,
} from '../../../project';
import {
  Button,
  CollapsibleSection,
  SegmentedControl,
  SliderField,
  type SegmentedControlOption,
} from '../../ui';

export interface ElectronicUnfoldingSectionProps {
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly activeBundle: ResolvedElectronicBundle | null;
  readonly loadedFiles: readonly ElectronicLoadedFileItem[];
  readonly projectIndex: ProjectIndex | null;
  readonly activeStructureLattice?: Mat3 | null;
  readonly hasProjectedBand: boolean;
  readonly unfoldedBand: UnfoldedBandData | null;
  readonly unfoldingStatus: UnfoldingStatus;
  readonly unfoldingError: string | null;
  readonly unfoldingConfig: ElectronicTabUnfoldingConfig | null;
  readonly unfoldingDiagnostics?: UnfoldingDiagnostics | null;
  readonly progress: ElectronicParseProgress;
  readonly plotSettings: ElectronicPlotSettings;
  readonly activeUnfoldMinWeight: number;
  readonly activeUnfoldPointScale: number;
  readonly loadNodeStructure?: (
    nodeId: string,
    overrideFilePath?: string,
  ) => Promise<LoadNodeStructureResult>;
  readonly onAttachWavecar: (file: File) => void;
  readonly onSetUnfoldingConfig: (config: ElectronicTabUnfoldingConfig | null) => void;
  readonly onSetGammaHalfAxis?: (axis: 'auto' | GammaHalfAxis) => void;
  readonly onRunUnfolding: (input?: RunBandUnfoldingInput) => Promise<boolean>;
  readonly onCancelUnfolding: () => void;
  readonly onClearUnfolding: () => void;
  readonly onSchedulePlotSettingsPatch: (patch: Partial<ElectronicPlotSettings>) => void;
  readonly onUpdatePlotSettings: (patch: Partial<ElectronicPlotSettings>) => void;
  readonly onOpenUnfoldingKpoints?: (initialMatrix?: Mat3 | null) => void;
}

export interface UnfoldingDiagnosticsBannerModel {
  readonly kind: 'all-missing' | 'partial-missing' | 'info-only';
  readonly role: 'alert' | 'status';
  readonly matchedKpoints: number;
  readonly missingKpoints: number;
  readonly totalKpoints: number;
  readonly hasTimeReversal: boolean;
  readonly timeReversalCount: number;
  readonly hasFallbackHsqdtm: boolean;
  readonly scfOffsetDetail: {
    readonly offset: number;
    readonly total: number;
  } | null;
}

export function classifyUnfoldingDiagnosticsBanner(
  diagnostics: UnfoldingDiagnostics | null | undefined,
): UnfoldingDiagnosticsBannerModel | null {
  if (!diagnostics) return null;

  const scfWarn =
    diagnostics.warnings.find((w) => w.code === 'SCF_OFFSET_OUT_OF_RANGE') ?? null;
  const trWarn =
    diagnostics.warnings.find((w) => w.code === 'TIME_REVERSAL_KPOINT_MATCH') ?? null;
  const hasFallbackHsqdtm = diagnostics.warnings.some(
    (w) => w.code === 'FALLBACK_HSQDTM_USED',
  );
  const rawTrCount =
    diagnostics.timeReversalKpoints > 0
      ? diagnostics.timeReversalKpoints
      : typeof trWarn?.details?.timeReversalCount === 'number'
        ? trWarn.details.timeReversalCount
        : 0;
  const hasTimeReversal = rawTrCount > 0 || trWarn !== null;

  const scfOffsetDetail =
    scfWarn &&
    typeof scfWarn.details?.scfKpointOffset === 'number' &&
    typeof scfWarn.details?.totalSuperKpoints === 'number'
      ? {
          offset: scfWarn.details.scfKpointOffset,
          total: scfWarn.details.totalSuperKpoints,
        }
      : null;

  const matchedKpoints = Math.max(0, diagnostics.matchedKpoints);
  const missingKpoints = Math.max(0, diagnostics.missingKpoints);
  const totalKpoints = matchedKpoints + missingKpoints;

  if (missingKpoints > 0 && matchedKpoints === 0) {
    return {
      kind: 'all-missing',
      role: 'alert',
      matchedKpoints,
      missingKpoints,
      totalKpoints,
      hasTimeReversal,
      timeReversalCount: rawTrCount,
      hasFallbackHsqdtm,
      scfOffsetDetail,
    };
  }

  if (missingKpoints > 0 && matchedKpoints > 0) {
    return {
      kind: 'partial-missing',
      role: 'status',
      matchedKpoints,
      missingKpoints,
      totalKpoints,
      hasTimeReversal,
      timeReversalCount: rawTrCount,
      hasFallbackHsqdtm,
      scfOffsetDetail,
    };
  }

  if (hasTimeReversal || hasFallbackHsqdtm) {
    return {
      kind: 'info-only',
      role: 'status',
      matchedKpoints,
      missingKpoints: 0,
      totalKpoints,
      hasTimeReversal,
      timeReversalCount: rawTrCount,
      hasFallbackHsqdtm,
      scfOffsetDetail: null,
    };
  }

  return null;
}

interface VertexDraft {
  readonly id: string;
  readonly label: string;
  readonly x: string;
  readonly y: string;
  readonly z: string;
  readonly breakBefore: boolean;
}

interface StructureNodeOption {
  readonly id: string;
  readonly label: string;
}

type BandDisplayModeChoice = 'folded' | 'unfolded';

const IDENTITY_MAT3: Mat3 = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

const CONTROL_INPUT_CLASS =
  'h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 font-mono text-[length:var(--text-sm)] leading-[1.3] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]';

const SELECT_CLASS =
  'h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 text-[length:var(--text-sm)] leading-[1.3] text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]';

export function resolveUnfoldingSectionDefaultExpanded(
  sectionOverride: boolean | undefined,
  hasWavecar: boolean,
): boolean {
  return sectionOverride ?? hasWavecar;
}

export function resolveWavecarSourceStatus(
  activeBundle: ResolvedElectronicBundle | null,
  loadedFiles: readonly ElectronicLoadedFileItem[],
  unfoldingConfig: ElectronicTabUnfoldingConfig | null,
): {
  readonly hasWavecar: boolean;
  readonly name: string | null;
  readonly sizeBytes: number | null;
} {
  const loadedWavecar = loadedFiles.find((f) => f.role === 'wavecar') ?? null;
  if (loadedWavecar) {
    return {
      hasWavecar: true,
      name: loadedWavecar.name,
      sizeBytes: loadedWavecar.sizeKnown === false ? null : loadedWavecar.size,
    };
  }
  const bundleWavecar = activeBundle?.wavecar ?? null;
  if (bundleWavecar) {
    return {
      hasWavecar: true,
      name: bundleWavecar.entry.name,
      sizeBytes:
        bundleWavecar.entry.sizeKnown === false ? null : bundleWavecar.entry.size,
    };
  }
  if (unfoldingConfig?.wavecarPath) {
    const parts = unfoldingConfig.wavecarPath.split('/');
    return {
      hasWavecar: true,
      name: parts[parts.length - 1] || unfoldingConfig.wavecarPath,
      sizeBytes: null,
    };
  }
  return {
    hasWavecar: false,
    name: null,
    sizeBytes: null,
  };
}

function formatDraftNumber(n: number): string {
  if (!Number.isFinite(n) || Math.abs(n) < 1e-12) return '0';
  if (Math.abs(n - Math.round(n)) < 1e-9) return String(Math.round(n));
  return Number(n.toFixed(6)).toString();
}

function mat3ToDraft(m: Mat3): [string, string, string][] {
  return [
    [String(Math.round(m[0][0])), String(Math.round(m[0][1])), String(Math.round(m[0][2]))],
    [String(Math.round(m[1][0])), String(Math.round(m[1][1])), String(Math.round(m[1][2]))],
    [String(Math.round(m[2][0])), String(Math.round(m[2][1])), String(Math.round(m[2][2]))],
  ];
}

function verticesToDraft(
  vertices: readonly UnfoldingKPathVertex[],
  seqStart: number,
): VertexDraft[] {
  return vertices.map((v, idx) => ({
    id: `uv-${seqStart + idx}`,
    label: v.label,
    x: formatDraftNumber(v.frac[0]),
    y: formatDraftNumber(v.frac[1]),
    z: formatDraftNumber(v.frac[2]),
    breakBefore: Boolean(v.breakBefore),
  }));
}

function collectStructureProjectNodes(
  index: ProjectIndex | null,
): StructureNodeOption[] {
  if (!index) return [];
  const list: StructureNodeOption[] = [];
  const visit = (nodes: readonly ProjectTreeNode[]) => {
    for (const node of nodes) {
      if (
        node.isCalculation &&
        node.calculation &&
        node.calculation.structureFiles.length > 0
      ) {
        list.push({
          id: node.id,
          label: node.relativePath === '.' ? index.name : node.relativePath,
        });
      }
      if (node.children.length > 0) {
        visit(node.children);
      }
    }
  };
  visit(index.rootNodes);
  return list;
}

export const ElectronicUnfoldingSection = memo(function ElectronicUnfoldingSection({
  expanded,
  onToggle,
  activeBundle,
  loadedFiles,
  projectIndex,
  activeStructureLattice = null,
  hasProjectedBand,
  unfoldedBand,
  unfoldingStatus,
  unfoldingError,
  unfoldingConfig,
  unfoldingDiagnostics = null,
  progress,
  plotSettings,
  activeUnfoldMinWeight,
  activeUnfoldPointScale,
  loadNodeStructure,
  onAttachWavecar,
  onSetUnfoldingConfig,
  onSetGammaHalfAxis,
  onRunUnfolding,
  onCancelUnfolding,
  onClearUnfolding,
  onSchedulePlotSettingsPatch,
  onUpdatePlotSettings,
  onOpenUnfoldingKpoints,
}: ElectronicUnfoldingSectionProps) {
  const { t } = useI18n();
  const wavecarInputRef = useRef<HTMLInputElement | null>(null);
  const localPoscarInputRef = useRef<HTMLInputElement | null>(null);
  const vertexSeqRef = useRef<number>(100);

  const defaultPreset = getBravaisPreset('cubic-p');

  const [matrixDraft, setMatrixDraft] = useState<[string, string, string][]>(() =>
    mat3ToDraft(unfoldingConfig?.matrix ?? IDENTITY_MAT3),
  );
  const [presetId, setPresetId] = useState<BravaisPresetId | 'custom'>(() =>
    unfoldingConfig?.kpathSpec ? 'custom' : defaultPreset.id,
  );
  const [nsegDraft, setNsegDraft] = useState<string>(() =>
    String(
      unfoldingConfig?.kpathSpec?.pointsPerSegment ??
        defaultPreset.recommendedPointsPerSegment,
    ),
  );
  const [verticesDraft, setVerticesDraft] = useState<VertexDraft[]>(() =>
    verticesToDraft(
      unfoldingConfig?.kpathSpec?.vertices ?? defaultPreset.vertices,
      0,
    ),
  );
  const [inferenceInfo, setInferenceInfo] = useState<MatrixInferenceResult | null>(null);
  const [inferenceError, setInferenceError] = useState<string | null>(null);
  const [seededFromMetadata, setSeededFromMetadata] = useState<boolean>(false);
  const [gammaAxisDraft, setGammaAxisDraft] = useState<'auto' | GammaHalfAxis>(
    () => unfoldingConfig?.kpathSpec?.gammaHalfAxis ?? 'auto',
  );
  const [pendingGammaRecompute, setPendingGammaRecompute] = useState<boolean>(false);

  // Sync draft when active tab/config changes externally (e.g. tab switch or # CellStudio-Unfold seed).
  // Intentionally excludes gammaHalfAxis so switching vasp_gam axis never clobbers unsaved drafts
  // or falsely marks the form as seeded from KPOINTS metadata.
  const configSyncKey = useMemo(() => {
    if (!unfoldingConfig) return 'none';
    return JSON.stringify({
      m: unfoldingConfig.matrix,
      v: unfoldingConfig.kpathSpec?.vertices ?? null,
      n: unfoldingConfig.kpathSpec?.pointsPerSegment ?? null,
      w: unfoldingConfig.wavecarPath,
    });
  }, [unfoldingConfig]);

  const lastSyncedKeyRef = useRef<string>(configSyncKey);
  useEffect(() => {
    if (configSyncKey === lastSyncedKeyRef.current) return;
    lastSyncedKeyRef.current = configSyncKey;
    if (!unfoldingConfig) return;
    setMatrixDraft(mat3ToDraft(unfoldingConfig.matrix));
    if (unfoldingConfig.kpathSpec && unfoldingConfig.kpathSpec.vertices.length >= 2) {
      vertexSeqRef.current += unfoldingConfig.kpathSpec.vertices.length + 1;
      setPresetId('custom');
      setNsegDraft(String(unfoldingConfig.kpathSpec.pointsPerSegment));
      setVerticesDraft(
        verticesToDraft(unfoldingConfig.kpathSpec.vertices, vertexSeqRef.current),
      );
      setSeededFromMetadata(true);
    }
  }, [configSyncKey, unfoldingConfig]);

  useEffect(() => {
    setGammaAxisDraft(unfoldingConfig?.kpathSpec?.gammaHalfAxis ?? 'auto');
  }, [unfoldingConfig?.kpathSpec?.gammaHalfAxis, unfoldingConfig?.wavecarPath]);

  useEffect(() => {
    setPendingGammaRecompute(false);
  }, [unfoldingDiagnostics, unfoldingStatus, unfoldedBand]);

  const wavecarInfo = useMemo(
    () => resolveWavecarSourceStatus(activeBundle, loadedFiles, unfoldingConfig),
    [activeBundle, loadedFiles, unfoldingConfig],
  );

  const structureProjectNodes = useMemo(
    () => collectStructureProjectNodes(projectIndex),
    [projectIndex],
  );

  const parsedMatrix: Mat3 = useMemo(
    () => [
      [
        Number(matrixDraft[0]?.[0]),
        Number(matrixDraft[0]?.[1]),
        Number(matrixDraft[0]?.[2]),
      ],
      [
        Number(matrixDraft[1]?.[0]),
        Number(matrixDraft[1]?.[1]),
        Number(matrixDraft[1]?.[2]),
      ],
      [
        Number(matrixDraft[2]?.[0]),
        Number(matrixDraft[2]?.[1]),
        Number(matrixDraft[2]?.[2]),
      ],
    ],
    [matrixDraft],
  );

  const matrixCheck = useMemo(() => {
    try {
      const valid = validateTransformMatrix(parsedMatrix);
      return { valid: true as const, det: Math.abs(valid.determinant), matrix: valid.matrix };
    } catch {
      return { valid: false as const, det: 0, matrix: null };
    }
  }, [parsedMatrix]);

  const parsedVertices = useMemo<UnfoldingKPathVertex[] | null>(() => {
    if (verticesDraft.length < 2) return null;
    const result: UnfoldingKPathVertex[] = [];
    for (let i = 0; i < verticesDraft.length; i++) {
      const v = verticesDraft[i]!;
      const fx = Number(v.x);
      const fy = Number(v.y);
      const fz = Number(v.z);
      if (!Number.isFinite(fx) || !Number.isFinite(fy) || !Number.isFinite(fz)) {
        return null;
      }
      const frac: Vec3 = [fx, fy, fz];
      result.push({
        label: v.label.trim() || `K${i + 1}`,
        frac,
        ...(i > 0 && v.breakBefore ? { breakBefore: true } : {}),
      });
    }
    return result;
  }, [verticesDraft]);

  const parsedNseg = useMemo(() => {
    const n = Number(nsegDraft);
    return Number.isSafeInteger(n) && n >= 1 ? n : null;
  }, [nsegDraft]);

  const currentKpathSpec = useMemo<UnfoldingKPathSpec | null>(() => {
    if (!parsedVertices || parsedNseg === null) return null;
    return {
      vertices: parsedVertices,
      pointsPerSegment: parsedNseg,
      ...(unfoldingConfig?.kpathSpec?.energyWindowRel !== undefined
        ? { energyWindowRel: unfoldingConfig.kpathSpec.energyWindowRel }
        : {}),
      ...(unfoldingConfig?.kpathSpec?.gammaHalfAxis !== undefined ||
      gammaAxisDraft !== 'auto'
        ? { gammaHalfAxis: gammaAxisDraft }
        : {}),
      ...(unfoldingConfig?.kpathSpec?.scfKpointOffset !== undefined
        ? { scfKpointOffset: unfoldingConfig.kpathSpec.scfKpointOffset }
        : {}),
    };
  }, [gammaAxisDraft, parsedVertices, parsedNseg, unfoldingConfig?.kpathSpec]);

  const commitConfigDraft = useCallback(
    (nextMatrix: Mat3, nextKpathSpec: UnfoldingKPathSpec | null) => {
      const nextConfig: ElectronicTabUnfoldingConfig = {
        enabled: unfoldingConfig?.enabled ?? false,
        matrix: nextMatrix,
        kpathSpec: nextKpathSpec,
        wavecarPath:
          unfoldingConfig?.wavecarPath ??
          activeBundle?.wavecar?.entry.relativePath ??
          loadedFiles.find((f) => f.role === 'wavecar')?.path ??
          null,
        unfoldedCacheKey: unfoldingConfig?.unfoldedCacheKey ?? null,
      };
      lastSyncedKeyRef.current = JSON.stringify({
        m: nextConfig.matrix,
        v: nextConfig.kpathSpec?.vertices ?? null,
        n: nextConfig.kpathSpec?.pointsPerSegment ?? null,
        w: nextConfig.wavecarPath,
      });
      onSetUnfoldingConfig(nextConfig);
    },
    [
      activeBundle?.wavecar?.entry.relativePath,
      loadedFiles,
      onSetUnfoldingConfig,
      unfoldingConfig?.enabled,
      unfoldingConfig?.unfoldedCacheKey,
      unfoldingConfig?.wavecarPath,
    ],
  );

  const resolveSupercellLattice = useCallback(async (): Promise<Mat3 | null> => {
    const bundleStruct =
      activeBundle?.bandStructureFile ?? activeBundle?.dosStructureFile ?? null;
    if (bundleStruct && loadNodeStructure) {
      const res = await loadNodeStructure(
        bundleStruct.nodeId,
        bundleStruct.entry.relativePath,
      );
      if (res.ok) {
        return res.structure.lattice;
      }
    }
    return activeStructureLattice;
  }, [
    activeBundle?.bandStructureFile,
    activeBundle?.dosStructureFile,
    activeStructureLattice,
    loadNodeStructure,
  ]);

  const applyInferredFromPrimitiveLattice = useCallback(
    async (primLattice: Mat3) => {
      const superLattice = await resolveSupercellLattice();
      if (!superLattice) {
        setInferenceInfo(null);
        setInferenceError(t('electronic.unfoldingInferNeedSupercell'));
        return;
      }
      try {
        const res = inferTransformMatrix(superLattice, primLattice);
        setInferenceInfo(res);
        setInferenceError(null);
        setMatrixDraft(mat3ToDraft(res.integerMatrix));
        commitConfigDraft(res.integerMatrix, currentKpathSpec);
      } catch {
        setInferenceInfo(null);
        setInferenceError(t('electronic.unfoldingInferError'));
      }
    },
    [commitConfigDraft, currentKpathSpec, resolveSupercellLattice, t],
  );

  const handleInferFromProjectNode = useCallback(
    async (nodeId: string) => {
      if (!nodeId || !loadNodeStructure) return;
      const res = await loadNodeStructure(nodeId);
      if (!res.ok) {
        setInferenceInfo(null);
        setInferenceError(t('electronic.unfoldingInferError'));
        return;
      }
      await applyInferredFromPrimitiveLattice(res.structure.lattice);
    },
    [applyInferredFromPrimitiveLattice, loadNodeStructure, t],
  );

  const handleInferFromLocalPoscar = useCallback(
    async (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        const format = detectImportFormat(text, file.name);
        const struct = format === 'cif' ? parseCif(text).structure : parsePoscar(text);
        await applyInferredFromPrimitiveLattice(struct.lattice);
      } catch {
        setInferenceInfo(null);
        setInferenceError(t('electronic.unfoldingInferError'));
      }
    },
    [applyInferredFromPrimitiveLattice, t],
  );

  const handleWavecarFileChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) {
        onAttachWavecar(file);
      }
    },
    [onAttachWavecar],
  );

  const handleApplyPreset = useCallback(
    (nextId: BravaisPresetId) => {
      const preset = getBravaisPreset(nextId);
      setPresetId(nextId);
      setNsegDraft(String(preset.recommendedPointsPerSegment));
      vertexSeqRef.current += preset.vertices.length + 1;
      setVerticesDraft(verticesToDraft(preset.vertices, vertexSeqRef.current));
      setSeededFromMetadata(false);
    },
    [],
  );

  const handleAddVertex = useCallback(() => {
    vertexSeqRef.current += 1;
    setPresetId('custom');
    setSeededFromMetadata(false);
    setVerticesDraft((prev) => [
      ...prev,
      {
        id: `uv-${vertexSeqRef.current}`,
        label: 'K',
        x: '0',
        y: '0',
        z: '0',
        breakBefore: false,
      },
    ]);
  }, []);

  const handleRemoveVertex = useCallback((id: string) => {
    setPresetId('custom');
    setSeededFromMetadata(false);
    setVerticesDraft((prev) => (prev.length > 2 ? prev.filter((v) => v.id !== id) : prev));
  }, []);

  const handleUpdateVertex = useCallback(
    (id: string, patch: Partial<Omit<VertexDraft, 'id'>>) => {
      setPresetId('custom');
      setSeededFromMetadata(false);
      setVerticesDraft((prev) =>
        prev.map((v) => (v.id === id ? { ...v, ...patch } : v)),
      );
    },
    [],
  );

  const isGammaOnlyMode = unfoldingDiagnostics?.wavecarMode === 'gamma';

  const diagnosticsBanner = useMemo(
    () =>
      unfoldingStatus === 'ready'
        ? classifyUnfoldingDiagnosticsBanner(unfoldingDiagnostics)
        : null,
    [unfoldingDiagnostics, unfoldingStatus],
  );

  const handleGammaHalfAxisChange = useCallback(
    (e: ChangeEvent<HTMLSelectElement>) => {
      const raw = e.target.value;
      const nextAxis: 'auto' | GammaHalfAxis =
        raw === 'x' || raw === 'z' ? raw : 'auto';
      setGammaAxisDraft(nextAxis);
      onSetGammaHalfAxis?.(nextAxis);
      if (unfoldingStatus === 'ready') {
        setPendingGammaRecompute(true);
      }
    },
    [onSetGammaHalfAxis, unfoldingStatus],
  );

  const handleRun = useCallback(() => {
    if (!matrixCheck.valid || !currentKpathSpec) return;
    setPendingGammaRecompute(false);
    void onRunUnfolding({
      matrix: matrixCheck.matrix,
      kpathSpec: currentKpathSpec,
      ...(isGammaOnlyMode ? { gammaHalfAxis: gammaAxisDraft } : {}),
    });
  }, [currentKpathSpec, gammaAxisDraft, isGammaOnlyMode, matrixCheck, onRunUnfolding]);

  const errorGuidanceKind = useMemo(
    () =>
      unfoldingStatus === 'error'
        ? classifyUnfoldingErrorMessage(unfoldingError)
        : null,
    [unfoldingError, unfoldingStatus],
  );

  const displayModeOptions = useMemo<
    readonly SegmentedControlOption<BandDisplayModeChoice>[]
  >(
    () => [
      {
        value: 'folded',
        label: t('electronic.unfoldingModeFolded'),
        icon: <Activity className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
      {
        value: 'unfolded',
        label: t('electronic.unfoldingModeUnfolded'),
        icon: <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
    ],
    [t],
  );

  const colorModeOptions = useMemo<readonly SegmentedControlOption<UnfoldingColorMode>[]>(
    () => [
      {
        value: 'monochrome',
        label: t('electronic.unfoldingColorMono'),
        icon: <Circle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
      {
        value: 'weight-colormap',
        label: t('electronic.unfoldingColorHeatmap'),
        icon: <Flame className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
      {
        value: 'projected',
        label: t('electronic.unfoldingColorProjected'),
        icon: <Palette className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
        disabled: !hasProjectedBand,
      },
    ],
    [hasProjectedBand, t],
  );

  const segmentCount = Math.max(0, verticesDraft.length - 1);
  const canRun =
    wavecarInfo.hasWavecar &&
    matrixCheck.valid &&
    currentKpathSpec !== null &&
    unfoldingStatus !== 'computing';

  return (
    <CollapsibleSection
      title={t('electronic.unfoldingSection')}
      expanded={expanded}
      onToggle={onToggle}
      testId="electronic-unfolding-section"
    >
      <div className="space-y-3">
        {/* Hidden file inputs strictly omit accept= per ADR-002 */}
        <input
          ref={wavecarInputRef}
          type="file"
          aria-label={t('electronic.unfoldingWavecarInputAria')}
          onChange={handleWavecarFileChange}
          className="sr-only"
        />
        <input
          ref={localPoscarInputRef}
          type="file"
          aria-label={t('electronic.unfoldingInferLocalPoscarAria')}
          onChange={(e) => {
            void handleInferFromLocalPoscar(e);
          }}
          className="sr-only"
        />

        {/* 1. WAVECAR pairing status + quick KPOINTS generator */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 text-[length:var(--text-sm)]">
            <span className="font-medium text-[var(--color-text)]">
              {t('electronic.unfoldingWavecarSource')}
            </span>
            {wavecarInfo.sizeBytes !== null && wavecarInfo.sizeBytes > 0 && (
              <span className="font-mono text-[var(--color-text-muted)] tabular-nums">
                {t('electronic.unfoldingWavecarSize', {
                  size: (wavecarInfo.sizeBytes / (1024 * 1024)).toFixed(1),
                })}
              </span>
            )}
          </div>

          <p
            data-testid="unfolding-wavecar-status"
            className="truncate text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
            title={wavecarInfo.name ?? undefined}
          >
            {wavecarInfo.hasWavecar && wavecarInfo.name
              ? t('electronic.unfoldingWavecarPaired', { name: wavecarInfo.name })
              : t('electronic.unfoldingWavecarMissing')}
          </p>

          <div className="flex flex-wrap gap-1.5">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-testid="unfolding-attach-wavecar-btn"
              onClick={() => wavecarInputRef.current?.click()}
            >
              <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('electronic.unfoldingAttachWavecar')}</span>
            </Button>

            {onOpenUnfoldingKpoints && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-testid="unfolding-generate-kpoints-btn"
                onClick={() =>
                  onOpenUnfoldingKpoints(matrixCheck.valid ? matrixCheck.matrix : null)
                }
              >
                <Route className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('electronic.unfoldingGenerateKpoints')}</span>
              </Button>
            )}
          </div>

          {seededFromMetadata && (
            <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-accent)]">
              {t('electronic.unfoldingSeededFromKpoints')}
            </p>
          )}
        </div>

        {/* 2. Supercell matrix M + Infer from primitive POSCAR */}
        <div className="space-y-2 border-t border-[var(--color-border)] pt-2.5">
          <div className="flex items-center justify-between gap-2 text-[length:var(--text-sm)]">
            <span className="font-medium text-[var(--color-text)]">
              {t('electronic.unfoldingMatrixLabel')}
            </span>
            <span className="font-mono text-[var(--color-accent)] tabular-nums">
              {t('electronic.unfoldingMatrixDet', {
                det: matrixCheck.valid ? matrixCheck.det : 0,
              })}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {[0, 1, 2].map((r) =>
              [0, 1, 2].map((c) => (
                <input
                  key={`${r}-${c}`}
                  type="number"
                  step={1}
                  aria-label={t('electronic.unfoldingMatrixCellAria', {
                    row: r + 1,
                    col: c + 1,
                  })}
                  value={matrixDraft[r]?.[c] ?? '0'}
                  onChange={(e) => {
                    const next = matrixDraft.map(
                      (row) => [...row] as [string, string, string],
                    );
                    next[r]![c] = e.target.value;
                    setMatrixDraft(next);
                    setInferenceInfo(null);
                    setInferenceError(null);
                  }}
                  className={`${CONTROL_INPUT_CLASS} text-center`}
                />
              )),
            )}
          </div>

          <div className="space-y-1.5">
            <span className="block text-[length:var(--text-sm)] text-[var(--color-text-muted)]">
              {t('electronic.unfoldingInferFromPoscar')}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {structureProjectNodes.length > 0 && loadNodeStructure && (
                <select
                  defaultValue=""
                  aria-label={t('electronic.unfoldingInferProjectAria')}
                  onChange={(e) => {
                    void handleInferFromProjectNode(e.target.value);
                    e.target.value = '';
                  }}
                  className={`${SELECT_CLASS} min-w-[140px] flex-1`}
                >
                  <option value="">{t('electronic.unfoldingInferProjectPlaceholder')}</option>
                  {structureProjectNodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.label}
                    </option>
                  ))}
                </select>
              )}
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => localPoscarInputRef.current?.click()}
              >
                <FolderOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('electronic.unfoldingInferLocalPoscar')}</span>
              </Button>
            </div>
            {inferenceInfo && !inferenceInfo.isNearInteger && (
              <p className="flex items-start gap-1.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-warning)]">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {t('electronic.unfoldingInferResidualWarn', {
                    residual: inferenceInfo.maxResidual.toFixed(4),
                  })}
                </span>
              </p>
            )}
            {inferenceError && (
              <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-danger)]">
                {inferenceError}
              </p>
            )}
          </div>
        </div>

        {/* 3. Primitive k-path preset + nseg + vertices */}
        <div className="space-y-2 border-t border-[var(--color-border)] pt-2.5">
          <div className="space-y-2">
            <label className="block space-y-1">
              <span className="block text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
                {t('electronic.unfoldingPresetLabel')}
              </span>
              <select
                value={presetId}
                aria-label={t('electronic.unfoldingPresetAria')}
                onChange={(e) => {
                  const val = e.target.value as BravaisPresetId | 'custom';
                  if (val !== 'custom') {
                    handleApplyPreset(val);
                  }
                }}
                className={SELECT_CLASS}
              >
                {BRAVAIS_PATH_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.symbol})
                  </option>
                ))}
                {presetId === 'custom' && (
                  <option value="custom">{t('electronic.unfoldingPresetCustom')}</option>
                )}
              </select>
            </label>

            <label className="flex items-center justify-between gap-2">
              <span className="text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
                {t('electronic.unfoldingNsegLabel')}
              </span>
              <input
                type="number"
                min={1}
                max={200}
                step={1}
                aria-label={t('electronic.unfoldingNsegAria')}
                value={nsegDraft}
                onChange={(e) => setNsegDraft(e.target.value)}
                className={`${CONTROL_INPUT_CLASS} w-20! shrink-0 text-center`}
              />
            </label>
          </div>

          <div className="flex items-center justify-between gap-2 text-[length:var(--text-sm)] text-[var(--color-text-muted)]">
            <span>{t('electronic.unfoldingVerticesTitle', { count: segmentCount })}</span>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleAddVertex}
                className="min-h-7! px-1.5!"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('electronic.unfoldingAddVertex')}</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() =>
                  handleApplyPreset(presetId === 'custom' ? 'cubic-p' : presetId)
                }
                title={t('electronic.unfoldingResetKpath')}
                className="min-h-7! px-1.5!"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              </Button>
            </div>
          </div>

          <div className="max-h-36 overflow-y-auto border-y border-[var(--color-border)] divide-y divide-[var(--color-border)]">
            {verticesDraft.map((v, idx) => (
              <div
                key={v.id}
                className="grid grid-cols-[44px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-1 py-1"
              >
                <input
                  type="text"
                  value={v.label}
                  aria-label={t('electronic.unfoldingVertexLabelAria', {
                    index: idx + 1,
                  })}
                  onChange={(e) => handleUpdateVertex(v.id, { label: e.target.value })}
                  className={`${CONTROL_INPUT_CLASS} px-1 text-center font-semibold`}
                />
                <input
                  type="number"
                  step="any"
                  value={v.x}
                  aria-label={t('electronic.unfoldingVertexCoordAria', {
                    index: idx + 1,
                    axis: 'kx',
                  })}
                  onChange={(e) => handleUpdateVertex(v.id, { x: e.target.value })}
                  className={`${CONTROL_INPUT_CLASS} px-1`}
                />
                <input
                  type="number"
                  step="any"
                  value={v.y}
                  aria-label={t('electronic.unfoldingVertexCoordAria', {
                    index: idx + 1,
                    axis: 'ky',
                  })}
                  onChange={(e) => handleUpdateVertex(v.id, { y: e.target.value })}
                  className={`${CONTROL_INPUT_CLASS} px-1`}
                />
                <input
                  type="number"
                  step="any"
                  value={v.z}
                  aria-label={t('electronic.unfoldingVertexCoordAria', {
                    index: idx + 1,
                    axis: 'kz',
                  })}
                  onChange={(e) => handleUpdateVertex(v.id, { z: e.target.value })}
                  className={`${CONTROL_INPUT_CLASS} px-1`}
                />
                <div className="flex items-center gap-0.5">
                  <input
                    type="checkbox"
                    checked={v.breakBefore}
                    disabled={idx === 0}
                    title={t('electronic.unfoldingVertexBreakTitle')}
                    onChange={(e) =>
                      handleUpdateVertex(v.id, { breakBefore: e.target.checked })
                    }
                    className="h-3.5 w-3.5 accent-[var(--color-accent)]"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={verticesDraft.length <= 2}
                    aria-label={t('electronic.unfoldingRemoveVertexAria', {
                      label: v.label,
                    })}
                    onClick={() => handleRemoveVertex(v.id)}
                    className="min-h-7! px-1! text-[var(--color-text-muted)] hover:text-[var(--color-danger)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 4. Run / Cancel / Clear + Worker Progress + Error Guidance */}
        <div className="space-y-2 border-t border-[var(--color-border)] pt-2.5">
          {unfoldingStatus === 'computing' ? (
            <div className="space-y-2" data-testid="unfolding-progress-panel">
              <div className="flex items-center justify-between gap-2 text-[length:var(--text-sm)] text-[var(--color-text)] tabular-nums">
                <span className="truncate">
                  {t('electronic.unfoldingProgressLabel', {
                    done: progress.bytesRead,
                    total: progress.totalBytes ?? '...',
                  })}
                </span>
                {progress.percent !== null && (
                  <span className="font-mono">{progress.percent}%</span>
                )}
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-sm bg-[var(--color-border)]">
                {progress.percent !== null ? (
                  <div
                    className="h-full origin-left bg-[var(--color-accent)] transition-[transform] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)]"
                    style={{
                      transform: `scaleX(${Math.max(0.02, Math.min(1, progress.percent / 100))})`,
                    }}
                  />
                ) : (
                  <div className="progress-indeterminate-bar h-full bg-[var(--color-accent)]" />
                )}
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                data-testid="unfolding-cancel-btn"
                onClick={onCancelUnfolding}
                className="w-full"
              >
                <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('electronic.unfoldingCancelBtn')}</span>
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={!canRun}
                data-testid="unfolding-run-btn"
                onClick={handleRun}
                className="flex-1"
              >
                <Play className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {unfoldedBand !== null
                    ? t('electronic.unfoldingRecomputeBtn')
                    : t('electronic.unfoldingRunBtn')}
                </span>
              </Button>
              {unfoldedBand !== null && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-testid="unfolding-clear-btn"
                  onClick={onClearUnfolding}
                >
                  <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('electronic.unfoldingClearBtn')}</span>
                </Button>
              )}
            </div>
          )}

          {unfoldingStatus === 'error' && unfoldingError && (
            <div
              role="alert"
              data-testid="unfolding-error-banner"
              className="space-y-1 border-l-2 border-[var(--color-danger)] bg-[var(--color-danger-subtle)] px-2.5 py-2 text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text)]"
            >
              {errorGuidanceKind === 'zip-deflate' && (
                <p className="font-semibold text-[var(--color-danger)]">
                  {t('electronic.unfoldingZipDeflateTitle')}
                </p>
              )}
              {errorGuidanceKind === 'zip64' && (
                <p className="font-semibold text-[var(--color-danger)]">
                  {t('electronic.unfoldingZip64Title')}
                </p>
              )}
              <p>{unfoldingError}</p>
              {errorGuidanceKind === 'zip-deflate' && (
                <p className="text-[var(--color-text-muted)]">
                  {t('electronic.unfoldingZipDeflateHint')}
                </p>
              )}
              {errorGuidanceKind === 'zip64' && (
                <p className="text-[var(--color-text-muted)]">
                  {t('electronic.unfoldingZip64Hint')}
                </p>
              )}
              {errorGuidanceKind === 'permission' && (
                <p className="text-[var(--color-text-muted)]">
                  {t('electronic.unfoldingPermissionHint')}
                </p>
              )}
            </div>
          )}

          {diagnosticsBanner?.kind === 'all-missing' && (
            <div
              role="alert"
              data-testid="unfolding-diag-alert"
              className="flex items-start gap-2 border-l-2 border-[var(--color-danger)] bg-[var(--color-danger-subtle)] px-2.5 py-2 text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text)]"
            >
              <AlertTriangle
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-danger)]"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1 space-y-1 break-words">
                <p className="font-semibold text-[var(--color-danger)] tabular-nums">
                  {t('electronic.unfoldingDiagAllMissingTitle', {
                    missing: diagnosticsBanner.missingKpoints,
                    total: diagnosticsBanner.totalKpoints,
                  })}
                </p>
                <p>{t('electronic.unfoldingDiagAllMissingHint')}</p>
                {diagnosticsBanner.scfOffsetDetail && (
                  <p className="text-[var(--color-text-muted)] tabular-nums">
                    {t('electronic.unfoldingDiagScfOffsetDetail', {
                      offset: diagnosticsBanner.scfOffsetDetail.offset,
                      total: diagnosticsBanner.scfOffsetDetail.total,
                    })}
                  </p>
                )}
              </div>
            </div>
          )}

          {diagnosticsBanner?.kind === 'partial-missing' && (
            <div
              role="status"
              data-testid="unfolding-diag-warning"
              className="flex items-start gap-2 border-l-2 border-[var(--color-warning)] bg-[var(--color-warning-subtle)] px-2.5 py-2 text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text)]"
            >
              <AlertTriangle
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-warning)]"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1 space-y-1 break-words">
                <p className="font-semibold text-[var(--color-warning)] tabular-nums">
                  {t('electronic.unfoldingDiagPartialMissingTitle', {
                    matched: diagnosticsBanner.matchedKpoints,
                    total: diagnosticsBanner.totalKpoints,
                    missing: diagnosticsBanner.missingKpoints,
                  })}
                </p>
                <p>{t('electronic.unfoldingDiagPartialMissingHint')}</p>
                {diagnosticsBanner.scfOffsetDetail && (
                  <p className="text-[var(--color-text-muted)] tabular-nums">
                    {t('electronic.unfoldingDiagScfOffsetDetail', {
                      offset: diagnosticsBanner.scfOffsetDetail.offset,
                      total: diagnosticsBanner.scfOffsetDetail.total,
                    })}
                  </p>
                )}
              </div>
            </div>
          )}

          {diagnosticsBanner?.kind === 'info-only' && (
            <div
              role="status"
              data-testid="unfolding-diag-info"
              className="flex items-start gap-1.5 border-l-2 border-[var(--color-accent)] bg-[var(--color-surface-subtle)] px-2.5 py-1.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
            >
              <Info
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-accent)]"
                aria-hidden="true"
              />
              <p className="min-w-0 flex-1 break-words tabular-nums">
                {diagnosticsBanner.hasTimeReversal &&
                diagnosticsBanner.hasFallbackHsqdtm &&
                diagnosticsBanner.timeReversalCount > 0
                  ? t('electronic.unfoldingDiagCombinedInfoNote', {
                      count: diagnosticsBanner.timeReversalCount,
                    })
                  : diagnosticsBanner.hasTimeReversal &&
                      diagnosticsBanner.hasFallbackHsqdtm
                    ? `${t('electronic.unfoldingDiagTimeReversalFallbackNote')} ${t('electronic.unfoldingDiagFallbackHsqdtmNote')}`
                    : diagnosticsBanner.hasTimeReversal
                      ? diagnosticsBanner.timeReversalCount > 0
                        ? t('electronic.unfoldingDiagTimeReversalNote', {
                            count: diagnosticsBanner.timeReversalCount,
                          })
                        : t('electronic.unfoldingDiagTimeReversalFallbackNote')
                      : t('electronic.unfoldingDiagFallbackHsqdtmNote')}
              </p>
            </div>
          )}

          {isGammaOnlyMode && (
            <div
              data-testid="unfolding-gamma-axis-control"
              className="space-y-1.5 border-t border-[var(--color-border)] pt-2"
            >
              <label className="block space-y-1">
                <span className="block text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
                  {t('electronic.unfoldingGammaAxisLabel')}
                </span>
                <select
                  data-testid="unfolding-gamma-axis-select"
                  aria-label={t('electronic.unfoldingGammaAxisAria')}
                  value={gammaAxisDraft}
                  onChange={handleGammaHalfAxisChange}
                  className={SELECT_CLASS}
                >
                  <option value="auto">{t('electronic.unfoldingGammaAxisAuto')}</option>
                  <option value="x">{t('electronic.unfoldingGammaAxisX')}</option>
                  <option value="z">{t('electronic.unfoldingGammaAxisZ')}</option>
                </select>
              </label>
              {pendingGammaRecompute && unfoldingStatus === 'ready' && (
                <p
                  role="status"
                  data-testid="unfolding-gamma-recompute-hint"
                  className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-accent)] break-words"
                >
                  {t('electronic.unfoldingGammaRecomputeHint')}
                </p>
              )}
            </div>
          )}
        </div>

        {/* 5. Unfolded display & styling controls */}
        {unfoldedBand !== null && (
          <div className="space-y-3 border-t border-[var(--color-border)] pt-2.5">
            <div className="space-y-1.5">
              <span className="block text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
                {t('electronic.unfoldingDisplayModeLabel')}
              </span>
              <SegmentedControl
                options={displayModeOptions}
                value={plotSettings.showUnfolded ? 'unfolded' : 'folded'}
                onChange={(next) =>
                  onUpdatePlotSettings({ showUnfolded: next === 'unfolded' })
                }
                ariaLabel={t('electronic.unfoldingDisplayModeAria')}
                size="sm"
                fullWidth
              />
            </div>

            {plotSettings.showUnfolded && (
              <>
                <SliderField
                  label={t('electronic.unfoldingMinWeightLabel')}
                  value={activeUnfoldMinWeight}
                  min={0}
                  max={0.5}
                  step={0.01}
                  formatValue={(v) => v.toFixed(2)}
                  onChange={(v) =>
                    onSchedulePlotSettingsPatch({ unfoldMinWeight: v })
                  }
                />

                <SliderField
                  label={t('electronic.unfoldingPointScaleLabel')}
                  value={activeUnfoldPointScale}
                  min={0.4}
                  max={2.4}
                  step={0.1}
                  formatValue={(v) => `${v.toFixed(1)}x`}
                  onChange={(v) =>
                    onSchedulePlotSettingsPatch({ unfoldPointScale: v })
                  }
                />

                <div className="space-y-1.5">
                  <span className="block text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
                    {t('electronic.unfoldingColorModeLabel')}
                  </span>
                  <SegmentedControl
                    options={colorModeOptions}
                    value={plotSettings.unfoldColorMode}
                    onChange={(next) =>
                      onUpdatePlotSettings({ unfoldColorMode: next })
                    }
                    ariaLabel={t('electronic.unfoldingColorModeAria')}
                    size="sm"
                    fullWidth
                  />
                  {!hasProjectedBand && (
                    <p
                      data-testid="unfolding-projected-hint"
                      className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
                    >
                      {t('electronic.unfoldingProjectedUnavailableHint')}
                    </p>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </CollapsibleSection>
  );
});
