import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  BRAVAIS_PATH_PRESETS,
  detectBravaisPresetFromLattice,
  generateUnfoldingKpoints,
  getBravaisPreset,
  inferTransformMatrix,
  validateTransformMatrix,
  type BravaisPresetId,
  type GeneratedUnfoldingKpointsResult,
  type MatrixInferenceResult,
  type UnfoldingKPathVertex,
  type UnfoldingKpointsMode,
} from '../analysis/electronic';
import { latticeParameters, type Mat3, type StructureState, type Vec3 } from '../core';
import {
  formatChemicalFormula,
  useCopyFeedback,
  type LoadNodeStructureResult,
  type ReadNodeFileTextResult,
} from '../hooks';
import { useI18n } from '../i18n';
import { downloadTextFile } from '../platform';
import type { ProjectIndex, ProjectTreeNode } from '../project';
import type { SymmetryAnalysisResult } from '../symmetry';
import {
  Button,
  ModalShell,
  SegmentedControl,
  Switch,
  type SegmentedControlOption,
} from './ui';

export interface UnfoldingKpointsModalProps {
  readonly open?: boolean;
  readonly initialMatrix?: Mat3 | null;
  readonly activeStructure: StructureState;
  readonly activeSourceLabel?: string | null;
  readonly symmetryAnalysis?: SymmetryAnalysisResult | null;
  readonly projectIndex: ProjectIndex | null;
  readonly loadNodeStructure: (
    nodeId: string,
    overrideFilePath?: string,
  ) => Promise<LoadNodeStructureResult>;
  readonly readNodeFileText: (
    nodeId: string,
    overrideFilePath?: string,
  ) => Promise<ReadNodeFileTextResult>;
  readonly onClose: () => void;
}

export interface ProjectCalcNodeOption {
  readonly id: string;
  readonly label: string;
  readonly node: ProjectTreeNode;
  readonly hasStructure: boolean;
  readonly ibzkptPath: string | null;
}

interface VertexDraft {
  readonly id: string;
  readonly label: string;
  readonly x: string;
  readonly y: string;
  readonly z: string;
  readonly breakBefore: boolean;
}

type MatrixInputMode = 'diagonal' | 'full';
type PrimitiveSourceMode = 'active' | 'project';
type PbeWeightChoice = '1.0' | '0.0';

const DEFAULT_MAT3: Mat3 = [
  [2, 0, 0],
  [0, 2, 0],
  [0, 0, 2],
];

const INPUT_CLASS =
  'h-9 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 text-[length:var(--text-body)] leading-[1.4] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]';

const SMALL_INPUT_CLASS =
  'h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 font-mono text-[length:var(--text-sm)] leading-[1.3] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]';

function formatDraftNumber(n: number): string {
  if (!Number.isFinite(n) || Math.abs(n) < 1e-12) return '0';
  if (Math.abs(n - Math.round(n)) < 1e-9) return String(Math.round(n));
  return Number(n.toFixed(6)).toString();
}

function isDiagonalMat3(m: Mat3): boolean {
  return (
    m[0][1] === 0 &&
    m[0][2] === 0 &&
    m[1][0] === 0 &&
    m[1][2] === 0 &&
    m[2][0] === 0 &&
    m[2][1] === 0
  );
}

function mat3ToFullDraft(m: Mat3): [string, string, string][] {
  return [
    [String(Math.round(m[0][0])), String(Math.round(m[0][1])), String(Math.round(m[0][2]))],
    [String(Math.round(m[1][0])), String(Math.round(m[1][1])), String(Math.round(m[1][2]))],
    [String(Math.round(m[2][0])), String(Math.round(m[2][1])), String(Math.round(m[2][2]))],
  ];
}

function verticesToDraft(
  vertices: readonly UnfoldingKPathVertex[],
  seqStart = 0,
): VertexDraft[] {
  return vertices.map((v, idx) => ({
    id: `v-${seqStart + idx}`,
    label: v.label,
    x: formatDraftNumber(v.frac[0]),
    y: formatDraftNumber(v.frac[1]),
    z: formatDraftNumber(v.frac[2]),
    breakBefore: Boolean(v.breakBefore),
  }));
}

/**
 * Pure helper mapping M4 `SymmetryAnalysisResult` (crystalSystem + Hermann-Mauguin centering)
 * to a primitive Bravais high-symmetry k-path preset without importing `@spglib/moyo-wasm`.
 */
export function inferPresetIdFromSymmetry(
  symmetryAnalysis: SymmetryAnalysisResult | null | undefined,
  fallbackLattice?: Mat3 | null,
): BravaisPresetId {
  if (symmetryAnalysis) {
    const centering = symmetryAnalysis.internationalSymbol.trim().charAt(0).toUpperCase();
    switch (symmetryAnalysis.crystalSystem) {
      case 'Cubic':
        if (centering === 'F') return 'cubic-f';
        if (centering === 'I') return 'cubic-i';
        return 'cubic-p';
      case 'Tetragonal':
        return 'tetragonal-p';
      case 'Orthorhombic':
        return 'orthorhombic-p';
      case 'Hexagonal':
        return 'hexagonal';
      case 'Trigonal':
        return centering === 'R' ? 'trigonal-r' : 'hexagonal';
      case 'Monoclinic':
      case 'Triclinic':
        return fallbackLattice
          ? detectBravaisPresetFromLattice(fallbackLattice).presetId
          : 'orthorhombic-p';
    }
  }
  if (fallbackLattice) {
    return detectBravaisPresetFromLattice(fallbackLattice).presetId;
  }
  return 'cubic-p';
}

export function collectProjectCalcNodes(
  index: ProjectIndex | null,
): ProjectCalcNodeOption[] {
  if (!index) return [];
  const results: ProjectCalcNodeOption[] = [];
  const visit = (nodes: readonly ProjectTreeNode[]) => {
    for (const node of nodes) {
      if (node.isCalculation && node.calculation) {
        const ibz = node.calculation.files.find(
          (f) => f.name.trim().toUpperCase() === 'IBZKPT',
        );
        results.push({
          id: node.id,
          label: node.relativePath === '.' ? index.name : node.relativePath,
          node,
          hasStructure: node.calculation.structureFiles.length > 0,
          ibzkptPath: ibz?.relativePath ?? null,
        });
      }
      if (node.children.length > 0) {
        visit(node.children);
      }
    }
  };
  visit(index.rootNodes);
  return results;
}

export function UnfoldingKpointsModal({
  open = true,
  initialMatrix = null,
  activeStructure,
  symmetryAnalysis = null,
  projectIndex,
  loadNodeStructure,
  readNodeFileText,
  onClose,
}: UnfoldingKpointsModalProps) {
  const { t } = useI18n();
  const { isCopied, copy } = useCopyFeedback();
  const vertexSeqRef = useRef<number>(100);
  const ibzkptFileInputRef = useRef<HTMLInputElement | null>(null);

  const projectNodes = useMemo(
    () => collectProjectCalcNodes(projectIndex),
    [projectIndex],
  );
  const structureNodes = useMemo(
    () => projectNodes.filter((n) => n.hasStructure),
    [projectNodes],
  );
  const ibzkptNodes = useMemo(
    () => projectNodes.filter((n) => n.ibzkptPath !== null),
    [projectNodes],
  );

  const [primSourceMode, setPrimSourceMode] = useState<PrimitiveSourceMode>('active');
  const [selectedPrimNodeId, setSelectedPrimNodeId] = useState<string>('');
  const [projectPrimStructure, setProjectPrimStructure] = useState<StructureState | null>(null);

  const seedMatrix = initialMatrix ?? DEFAULT_MAT3;
  const [matrixMode, setMatrixMode] = useState<MatrixInputMode>(() =>
    isDiagonalMat3(seedMatrix) ? 'diagonal' : 'full',
  );
  const [diagDraft, setDiagDraft] = useState<[string, string, string]>(() => [
    String(Math.round(seedMatrix[0][0])),
    String(Math.round(seedMatrix[1][1])),
    String(Math.round(seedMatrix[2][2])),
  ]);
  const [fullMatrixDraft, setFullMatrixDraft] = useState<[string, string, string][]>(() =>
    mat3ToFullDraft(seedMatrix),
  );
  const [inferenceInfo, setInferenceInfo] = useState<MatrixInferenceResult | null>(null);
  const [inferenceError, setInferenceError] = useState<string | null>(null);

  const initialPresetId = useMemo(
    () => inferPresetIdFromSymmetry(symmetryAnalysis, activeStructure.lattice),
    [symmetryAnalysis, activeStructure.lattice],
  );
  const [presetId, setPresetId] = useState<BravaisPresetId | 'custom'>(initialPresetId);
  const [nsegDraft, setNsegDraft] = useState<string>('20');
  const [verticesDraft, setVerticesDraft] = useState<VertexDraft[]>(() =>
    verticesToDraft(getBravaisPreset(initialPresetId).vertices, 0),
  );

  const [calcMode, setCalcMode] = useState<UnfoldingKpointsMode>('pbe');
  const [pbeWeightChoice, setPbeWeightChoice] = useState<PbeWeightChoice>('1.0');
  const [deduplicate, setDeduplicate] = useState<boolean>(true);
  const [ibzkptText, setIbzkptText] = useState<string>('');

  // Re-sync initialMatrix when modal re-opens with a matrix from SupercellModal
  useEffect(() => {
    if (!open || !initialMatrix) return;
    setFullMatrixDraft(mat3ToFullDraft(initialMatrix));
    if (isDiagonalMat3(initialMatrix)) {
      setMatrixMode('diagonal');
      setDiagDraft([
        String(Math.round(initialMatrix[0][0])),
        String(Math.round(initialMatrix[1][1])),
        String(Math.round(initialMatrix[2][2])),
      ]);
    } else {
      setMatrixMode('full');
    }
    setInferenceInfo(null);
    setInferenceError(null);
  }, [open, initialMatrix]);

  const activeFormula = useMemo(
    () => formatChemicalFormula(activeStructure) || 'Structure',
    [activeStructure],
  );

  const primitiveStructure =
    primSourceMode === 'project' && projectPrimStructure
      ? projectPrimStructure
      : activeStructure;

  const primitiveLattice = primitiveStructure.lattice;
  const primitiveParams = useMemo(
    () => latticeParameters(primitiveLattice),
    [primitiveLattice],
  );

  const symmetrySuggestedPresetId = useMemo<BravaisPresetId>(
    () =>
      inferPresetIdFromSymmetry(
        primSourceMode === 'active' ? symmetryAnalysis : null,
        primitiveLattice,
      ),
    [primSourceMode, symmetryAnalysis, primitiveLattice],
  );

  const symmetrySuggestionLabel = useMemo(() => {
    const preset = getBravaisPreset(symmetrySuggestedPresetId);
    if (primSourceMode === 'active' && symmetryAnalysis) {
      return `${symmetryAnalysis.internationalSymbol} (${preset.symbol})`;
    }
    return preset.name;
  }, [primSourceMode, symmetryAnalysis, symmetrySuggestedPresetId]);

  const parsedMatrix: Mat3 = useMemo(() => {
    if (matrixMode === 'diagonal') {
      return [
        [Number(diagDraft[0]), 0, 0],
        [0, Number(diagDraft[1]), 0],
        [0, 0, Number(diagDraft[2])],
      ];
    }
    return [
      [
        Number(fullMatrixDraft[0]?.[0]),
        Number(fullMatrixDraft[0]?.[1]),
        Number(fullMatrixDraft[0]?.[2]),
      ],
      [
        Number(fullMatrixDraft[1]?.[0]),
        Number(fullMatrixDraft[1]?.[1]),
        Number(fullMatrixDraft[1]?.[2]),
      ],
      [
        Number(fullMatrixDraft[2]?.[0]),
        Number(fullMatrixDraft[2]?.[1]),
        Number(fullMatrixDraft[2]?.[2]),
      ],
    ];
  }, [matrixMode, diagDraft, fullMatrixDraft]);

  const matrixCheck = useMemo(() => {
    try {
      const valid = validateTransformMatrix(parsedMatrix);
      return { valid: true as const, determinant: Math.abs(valid.determinant) };
    } catch {
      return { valid: false as const, determinant: 0 };
    }
  }, [parsedMatrix]);

  const applyInferredMatrix = useCallback((superLattice: Mat3) => {
    try {
      const res = inferTransformMatrix(superLattice, primitiveLattice);
      setInferenceInfo(res);
      setInferenceError(null);
      setFullMatrixDraft(mat3ToFullDraft(res.integerMatrix));
      if (isDiagonalMat3(res.integerMatrix)) {
        setMatrixMode('diagonal');
        setDiagDraft([
          String(res.integerMatrix[0][0]),
          String(res.integerMatrix[1][1]),
          String(res.integerMatrix[2][2]),
        ]);
      } else {
        setMatrixMode('full');
      }
    } catch {
      setInferenceInfo(null);
      setInferenceError(t('unfoldingKpointsModal.inferError'));
    }
  }, [primitiveLattice, t]);

  const handleSelectPrimitiveNode = useCallback(
    async (nodeId: string) => {
      setSelectedPrimNodeId(nodeId);
      setInferenceInfo(null);
      setInferenceError(null);
      if (!nodeId) {
        setProjectPrimStructure(null);
        return;
      }
      const res = await loadNodeStructure(nodeId);
      if (res.ok) {
        setProjectPrimStructure(res.structure);
      }
    },
    [loadNodeStructure],
  );

  const handleInferFromProjectNode = useCallback(
    async (nodeId: string) => {
      if (!nodeId) return;
      const res = await loadNodeStructure(nodeId);
      if (!res.ok) {
        setInferenceError(t('unfoldingKpointsModal.inferError'));
        return;
      }
      applyInferredMatrix(res.structure.lattice);
    },
    [applyInferredMatrix, loadNodeStructure, t],
  );

  const handleApplyPreset = useCallback((nextId: BravaisPresetId) => {
    const preset = getBravaisPreset(nextId);
    setPresetId(nextId);
    setNsegDraft(String(preset.recommendedPointsPerSegment));
    vertexSeqRef.current += preset.vertices.length + 1;
    setVerticesDraft(verticesToDraft(preset.vertices, vertexSeqRef.current));
  }, []);

  const handleAddVertex = useCallback(() => {
    vertexSeqRef.current += 1;
    setPresetId('custom');
    setVerticesDraft((prev) => [
      ...prev,
      {
        id: `v-${vertexSeqRef.current}`,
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
    setVerticesDraft((prev) => (prev.length > 2 ? prev.filter((v) => v.id !== id) : prev));
  }, []);

  const handleUpdateVertex = useCallback(
    (id: string, patch: Partial<Omit<VertexDraft, 'id'>>) => {
      setPresetId('custom');
      setVerticesDraft((prev) =>
        prev.map((v) => (v.id === id ? { ...v, ...patch } : v)),
      );
    },
    [],
  );

  const handleLoadIbzkptFile = useCallback(async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    setIbzkptText(text);
  }, []);

  const handleLoadProjectIbzkpt = useCallback(
    async (nodeId: string) => {
      if (!nodeId) return;
      const nodeOption = ibzkptNodes.find((n) => n.id === nodeId);
      if (!nodeOption?.ibzkptPath) return;
      const res = await readNodeFileText(nodeOption.id, nodeOption.ibzkptPath);
      if (res.ok) {
        setIbzkptText(res.text);
      }
    },
    [ibzkptNodes, readNodeFileText],
  );

  const parsedVertices = useMemo<UnfoldingKPathVertex[] | null>(() => {
    if (verticesDraft.length < 2) return null;
    const list: UnfoldingKPathVertex[] = [];
    for (let i = 0; i < verticesDraft.length; i++) {
      const v = verticesDraft[i]!;
      const fx = Number(v.x);
      const fy = Number(v.y);
      const fz = Number(v.z);
      if (!Number.isFinite(fx) || !Number.isFinite(fy) || !Number.isFinite(fz)) {
        return null;
      }
      const frac: Vec3 = [fx, fy, fz];
      list.push({
        label: v.label.trim() || `K${i + 1}`,
        frac,
        ...(i > 0 && v.breakBefore ? { breakBefore: true } : {}),
      });
    }
    return list;
  }, [verticesDraft]);

  const generationState = useMemo<
    | { readonly ok: true; readonly result: GeneratedUnfoldingKpointsResult }
    | { readonly ok: false; readonly error: string }
  >(() => {
    const nseg = Number(nsegDraft);
    if (!parsedVertices || !Number.isSafeInteger(nseg) || nseg < 1) {
      return { ok: false, error: t('unfoldingKpointsModal.errGenerate') };
    }
    try {
      const result = generateUnfoldingKpoints({
        transformMatrix: parsedMatrix,
        vertices: parsedVertices,
        pointsPerSegment: nseg,
        mode: calcMode,
        pbeWeight: pbeWeightChoice === '1.0' ? 1.0 : 0.0,
        ibzkptText: calcMode === 'hybrid' && ibzkptText.trim() ? ibzkptText : null,
        deduplicate,
        primitiveLattice,
      });
      return { ok: true, result };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : t('unfoldingKpointsModal.errGenerate'),
      };
    }
  }, [
    parsedVertices,
    nsegDraft,
    parsedMatrix,
    calcMode,
    pbeWeightChoice,
    ibzkptText,
    deduplicate,
    primitiveLattice,
    t,
  ]);

  const previewLines = useMemo(() => {
    if (!generationState.ok) return [];
    return generationState.result.content.trimEnd().split('\n');
  }, [generationState]);

  const handleCopy = useCallback(() => {
    if (!generationState.ok) return;
    void copy(generationState.result.content, 'kpoints');
  }, [copy, generationState]);

  const handleDownload = useCallback(
    (e?: FormEvent) => {
      e?.preventDefault();
      if (!generationState.ok) return;
      downloadTextFile(
        generationState.result.content,
        'KPOINTS',
        'application/octet-stream',
      );
    },
    [generationState],
  );

  const primSourceOptions = useMemo<readonly SegmentedControlOption<PrimitiveSourceMode>[]>(
    () => [
      {
        value: 'active',
        label: t('unfoldingKpointsModal.primSourceActive', { formula: activeFormula }),
      },
      {
        value: 'project',
        label: t('unfoldingKpointsModal.primSourceProject'),
        disabled: structureNodes.length === 0,
      },
    ],
    [t, activeFormula, structureNodes.length],
  );

  const matrixModeOptions = useMemo<readonly SegmentedControlOption<MatrixInputMode>[]>(
    () => [
      { value: 'diagonal', label: t('unfoldingKpointsModal.matrixModeDiagonal') },
      { value: 'full', label: t('unfoldingKpointsModal.matrixModeFull') },
    ],
    [t],
  );

  const calcModeOptions = useMemo<readonly SegmentedControlOption<UnfoldingKpointsMode>[]>(
    () => [
      { value: 'pbe', label: t('unfoldingKpointsModal.calcModePbe') },
      { value: 'hybrid', label: t('unfoldingKpointsModal.calcModeHybrid') },
    ],
    [t],
  );

  const pbeWeightOptions = useMemo<readonly SegmentedControlOption<PbeWeightChoice>[]>(
    () => [
      { value: '1.0', label: t('unfoldingKpointsModal.pbeWeightOne') },
      { value: '0.0', label: t('unfoldingKpointsModal.pbeWeightZero') },
    ],
    [t],
  );

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      onSubmit={handleDownload}
      title={t('unfoldingKpointsModal.title')}
      subtitle={t('unfoldingKpointsModal.subtitle')}
      closeLabel={t('unfoldingKpointsModal.closeLabel')}
      size="lg"
      isTextInput
      secondaryActions={
        <Button type="button" variant="secondary" size="md" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
      primaryAction={
        <Button
          type="submit"
          variant="primary"
          size="md"
          disabled={!generationState.ok}
          data-testid="unfolding-kpoints-download-btn"
        >
          <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t('unfoldingKpointsModal.downloadBtn')}</span>
        </Button>
      }
      bodyClassName="space-y-4"
    >
      {/* 1. Primitive cell reference */}
      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[length:var(--text-sm)] font-semibold text-[var(--color-text)]">
            {t('unfoldingKpointsModal.primSourceTitle')}
          </h3>
          <span className="font-mono text-[length:var(--text-sm)] text-[var(--color-text-muted)] tabular-nums">
            {t('unfoldingKpointsModal.primActiveHint', {
              a: primitiveParams.a.toFixed(3),
              b: primitiveParams.b.toFixed(3),
              c: primitiveParams.c.toFixed(3),
            })}
          </span>
        </div>

        <SegmentedControl
          options={primSourceOptions}
          value={primSourceMode}
          onChange={setPrimSourceMode}
          ariaLabel={t('unfoldingKpointsModal.primSourceAria')}
          size="sm"
          fullWidth
        />

        {primSourceMode === 'project' && structureNodes.length > 0 && (
          <select
            value={selectedPrimNodeId}
            aria-label={t('unfoldingKpointsModal.primProjectNodeAria')}
            onChange={(e) => {
              void handleSelectPrimitiveNode(e.target.value);
            }}
            className={INPUT_CLASS}
          >
            <option value="">{t('unfoldingKpointsModal.primProjectPlaceholder')}</option>
            {structureNodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.label}
              </option>
            ))}
          </select>
        )}
      </section>

      {/* 2. Supercell matrix M */}
      <section className="space-y-2.5 border-t border-[var(--color-border)] pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[length:var(--text-sm)] font-semibold text-[var(--color-text)]">
            {t('unfoldingKpointsModal.matrixTitle')}
          </h3>
          <span className="font-mono text-[length:var(--text-sm)] font-medium text-[var(--color-accent)] tabular-nums">
            {t('unfoldingKpointsModal.matrixDetSummary', {
              det: matrixCheck.valid ? matrixCheck.determinant : 0,
            })}
          </span>
        </div>

        <SegmentedControl
          options={matrixModeOptions}
          value={matrixMode}
          onChange={setMatrixMode}
          ariaLabel={t('unfoldingKpointsModal.matrixModeAria')}
          size="sm"
          fullWidth
        />

        {matrixMode === 'diagonal' ? (
          <div className="grid grid-cols-3 gap-2.5">
            {(['na', 'nb', 'nc'] as const).map((label, idx) => (
              <label key={label} className="space-y-1">
                <span className="block text-[length:var(--text-sm)] font-medium text-[var(--color-text-muted)]">
                  {label}
                </span>
                <input
                  type="number"
                  step={1}
                  value={diagDraft[idx]}
                  onChange={(e) => {
                    const next: [string, string, string] = [...diagDraft];
                    next[idx] = e.target.value;
                    setDiagDraft(next);
                    setFullMatrixDraft([
                      [next[0], '0', '0'],
                      ['0', next[1], '0'],
                      ['0', '0', next[2]],
                    ]);
                    setInferenceInfo(null);
                  }}
                  className={INPUT_CLASS}
                />
              </label>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            {[0, 1, 2].map((r) =>
              [0, 1, 2].map((c) => (
                <input
                  key={`${r}-${c}`}
                  type="number"
                  step={1}
                  aria-label={t('unfoldingKpointsModal.matrixCellAria', {
                    row: r + 1,
                    col: c + 1,
                  })}
                  value={fullMatrixDraft[r]?.[c] ?? '0'}
                  onChange={(e) => {
                    const next = fullMatrixDraft.map(
                      (row) => [...row] as [string, string, string],
                    );
                    next[r]![c] = e.target.value;
                    setFullMatrixDraft(next);
                    setInferenceInfo(null);
                  }}
                  className={`${INPUT_CLASS} text-center font-mono`}
                />
              )),
            )}
          </div>
        )}

        {/* Infer M from supercell */}
        {(structureNodes.length > 0 ||
          (primSourceMode === 'project' && projectPrimStructure !== null)) && (
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <span className="text-[length:var(--text-sm)] text-[var(--color-text-muted)]">
              {t('unfoldingKpointsModal.inferTitle')}:
            </span>
            {primSourceMode === 'project' && projectPrimStructure && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => applyInferredMatrix(activeStructure.lattice)}
              >
                {t('unfoldingKpointsModal.inferFromActive')}
              </Button>
            )}
            {structureNodes.length > 0 && (
              <select
                defaultValue=""
                aria-label={t('unfoldingKpointsModal.inferProjectAria')}
                onChange={(e) => {
                  void handleInferFromProjectNode(e.target.value);
                  e.target.value = '';
                }}
                className="h-8 min-w-[200px] flex-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 text-[length:var(--text-sm)] text-[var(--color-text)] focus:border-[var(--color-accent)] focus:outline-none"
              >
                <option value="">{t('unfoldingKpointsModal.inferProjectPlaceholder')}</option>
                {structureNodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.label}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        {inferenceInfo && !inferenceInfo.isNearInteger && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-md border border-[var(--color-warning)]/50 bg-[var(--color-warning-subtle)] p-2.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)]"
          >
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-warning)]"
              aria-hidden="true"
            />
            <span>
              {t('unfoldingKpointsModal.inferResidualWarning', {
                residual: inferenceInfo.maxResidual.toFixed(4),
              })}
            </span>
          </div>
        )}

        {inferenceError && (
          <p className="text-[length:var(--text-sm)] font-medium text-[var(--color-danger)]">
            {inferenceError}
          </p>
        )}
      </section>

      {/* 3. Primitive k-path preset and vertices */}
      <section className="space-y-2.5 border-t border-[var(--color-border)] pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[length:var(--text-sm)] font-semibold text-[var(--color-text)]">
            {t('unfoldingKpointsModal.kpathTitle')}
          </h3>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => handleApplyPreset(symmetrySuggestedPresetId)}
            className="min-h-7! px-2!"
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent)]" aria-hidden="true" />
            <span>
              {t('unfoldingKpointsModal.applySymmetryBtn', {
                symbol: symmetrySuggestionLabel,
              })}
            </span>
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
          <select
            value={presetId}
            aria-label={t('unfoldingKpointsModal.presetAria')}
            onChange={(e) => {
              const val = e.target.value as BravaisPresetId | 'custom';
              if (val !== 'custom') {
                handleApplyPreset(val);
              }
            }}
            className={INPUT_CLASS}
          >
            {BRAVAIS_PATH_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.symbol})
              </option>
            ))}
            {presetId === 'custom' && (
              <option value="custom">{t('unfoldingKpointsModal.presetCustom')}</option>
            )}
          </select>

          <label className="flex items-center justify-between gap-2 sm:justify-start">
            <span className="shrink-0 whitespace-nowrap text-[length:var(--text-sm)] text-[var(--color-text-muted)]">
              {t('unfoldingKpointsModal.nsegLabel')}
            </span>
            <input
              type="number"
              min={1}
              max={200}
              step={1}
              aria-label={t('unfoldingKpointsModal.nsegAria')}
              value={nsegDraft}
              onChange={(e) => setNsegDraft(e.target.value)}
              className="h-9 w-[72px] shrink-0 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 text-center font-mono text-[length:var(--text-body)] leading-[1.4] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
            />
          </label>
        </div>

        <div className="max-h-48 overflow-y-auto border-y border-[var(--color-border)] divide-y divide-[var(--color-border)]">
          {verticesDraft.map((v, idx) => (
            <div
              key={v.id}
              className="grid grid-cols-[56px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto_auto] items-center gap-1.5 py-1.5"
            >
              <input
                type="text"
                value={v.label}
                aria-label={t('unfoldingKpointsModal.vertexLabelAria', { index: idx + 1 })}
                onChange={(e) => handleUpdateVertex(v.id, { label: e.target.value })}
                className={`${SMALL_INPUT_CLASS} text-center font-semibold`}
              />
              <input
                type="number"
                step="any"
                value={v.x}
                aria-label={t('unfoldingKpointsModal.vertexCoordAria', {
                  index: idx + 1,
                  axis: 'kx',
                })}
                onChange={(e) => handleUpdateVertex(v.id, { x: e.target.value })}
                className={SMALL_INPUT_CLASS}
              />
              <input
                type="number"
                step="any"
                value={v.y}
                aria-label={t('unfoldingKpointsModal.vertexCoordAria', {
                  index: idx + 1,
                  axis: 'ky',
                })}
                onChange={(e) => handleUpdateVertex(v.id, { y: e.target.value })}
                className={SMALL_INPUT_CLASS}
              />
              <input
                type="number"
                step="any"
                value={v.z}
                aria-label={t('unfoldingKpointsModal.vertexCoordAria', {
                  index: idx + 1,
                  axis: 'kz',
                })}
                onChange={(e) => handleUpdateVertex(v.id, { z: e.target.value })}
                className={SMALL_INPUT_CLASS}
              />
              <label className="flex items-center gap-1 px-1 text-[length:var(--text-sm)] text-[var(--color-text-muted)]">
                <input
                  type="checkbox"
                  checked={v.breakBefore}
                  disabled={idx === 0}
                  onChange={(e) =>
                    handleUpdateVertex(v.id, { breakBefore: e.target.checked })
                  }
                  className="h-3.5 w-3.5 accent-[var(--color-accent)]"
                />
                <span>{t('unfoldingKpointsModal.vertexBreakLabel')}</span>
              </label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={verticesDraft.length <= 2}
                aria-label={t('unfoldingKpointsModal.vertexRemoveAria', { index: idx + 1 })}
                onClick={() => handleRemoveVertex(v.id)}
                className="min-h-7! px-1.5! text-[var(--color-text-muted)] hover:text-[var(--color-danger)]"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handleAddVertex}
          >
            <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t('unfoldingKpointsModal.addVertexBtn')}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() =>
              handleApplyPreset(
                presetId === 'custom' ? symmetrySuggestedPresetId : presetId,
              )
            }
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t('unfoldingKpointsModal.resetPathBtn')}</span>
          </Button>
        </div>
      </section>

      {/* 4. Calculation mode (PBE vs Hybrid HSE06) */}
      <section className="space-y-2.5 border-t border-[var(--color-border)] pt-3">
        <h3 className="text-[length:var(--text-sm)] font-semibold text-[var(--color-text)]">
          {t('unfoldingKpointsModal.calcModeTitle')}
        </h3>

        <SegmentedControl
          options={calcModeOptions}
          value={calcMode}
          onChange={setCalcMode}
          ariaLabel={t('unfoldingKpointsModal.calcModeAria')}
          size="sm"
          fullWidth
        />

        {calcMode === 'pbe' ? (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[length:var(--text-sm)] text-[var(--color-text-muted)]">
                {t('unfoldingKpointsModal.pbeWeightLabel')}
              </span>
              <SegmentedControl
                options={pbeWeightOptions}
                value={pbeWeightChoice}
                onChange={setPbeWeightChoice}
                ariaLabel={t('unfoldingKpointsModal.pbeWeightAria')}
                size="sm"
              />
            </div>
            <Switch
              checked={deduplicate}
              onChange={setDeduplicate}
              label={t('unfoldingKpointsModal.deduplicateLabel')}
              size="sm"
            />
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)]">
              {t('unfoldingKpointsModal.hybridHint')}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={ibzkptFileInputRef}
                type="file"
                aria-label={t('unfoldingKpointsModal.hybridImportAria')}
                onChange={(e) => {
                  void handleLoadIbzkptFile(e);
                }}
                className="sr-only"
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => ibzkptFileInputRef.current?.click()}
              >
                <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('unfoldingKpointsModal.hybridImportBtn')}</span>
              </Button>
              {ibzkptNodes.length > 0 && (
                <select
                  defaultValue=""
                  aria-label={t('unfoldingKpointsModal.hybridProjectAria')}
                  onChange={(e) => {
                    void handleLoadProjectIbzkpt(e.target.value);
                    e.target.value = '';
                  }}
                  className="h-8 min-w-[200px] flex-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 text-[length:var(--text-sm)] text-[var(--color-text)] focus:border-[var(--color-accent)] focus:outline-none"
                >
                  <option value="">
                    {t('unfoldingKpointsModal.hybridProjectPlaceholder')}
                  </option>
                  {ibzkptNodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.label}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <label className="block space-y-1">
              <span className="block text-[length:var(--text-sm)] text-[var(--color-text-muted)]">
                {t('unfoldingKpointsModal.hybridPasteLabel')}
              </span>
              <textarea
                rows={4}
                value={ibzkptText}
                onChange={(e) => setIbzkptText(e.target.value)}
                placeholder={t('unfoldingKpointsModal.hybridPastePlaceholder')}
                className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-2.5 font-mono text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
              />
            </label>
          </div>
        )}
      </section>

      {/* 5. Stats & KPOINTS Preview */}
      <section className="space-y-2 border-t border-[var(--color-border)] pt-3">
        {generationState.ok ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-[length:var(--text-sm)]">
                <span className="font-semibold text-[var(--color-text)]">
                  {t('unfoldingKpointsModal.previewTitle', {
                    lines: previewLines.length,
                  })}
                </span>
                <span className="font-mono text-[var(--color-accent)] tabular-nums">
                  {t('unfoldingKpointsModal.statsSummary', {
                    prim: generationState.result.nPrimKpoints,
                    super: generationState.result.nUniqueSuperKpoints,
                  })}
                </span>
                {generationState.result.nScfKpoints > 0 && (
                  <span className="font-mono text-[var(--color-text-muted)] tabular-nums">
                    {t('unfoldingKpointsModal.statsHybridSummary', {
                      scf: generationState.result.nScfKpoints,
                      total: generationState.result.totalKpoints,
                    })}
                  </span>
                )}
              </div>

              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleCopy}
                aria-label={
                  isCopied('kpoints')
                    ? t('exportModal.copiedAria')
                    : t('exportModal.copyAria')
                }
              >
                {isCopied('kpoints') ? (
                  <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {isCopied('kpoints')
                    ? t('fileViewer.copied')
                    : t('exportModal.copyShort')}
                </span>
              </Button>
            </div>

            <pre
              data-testid="unfolding-kpoints-preview"
              className="max-h-48 overflow-auto rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-2.5 font-mono text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] tabular-nums"
            >
              {generationState.result.content}
            </pre>
          </>
        ) : (
          <p className="text-[length:var(--text-sm)] font-medium text-[var(--color-danger)]">
            {generationState.error}
          </p>
        )}
      </section>
    </ModalShell>
  );
}
