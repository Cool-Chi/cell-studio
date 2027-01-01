import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
} from 'lucide-react';
import { writePoscar, type ExportResult, type StructureState } from '../core';
import {
  serializeProjectArchive,
  writeCif,
  writeXyz,
  type CameraSnapshotState,
  type ProjectArchiveV1,
} from '../io';
import type { VectorFieldData, ViewerSettings } from '../viewer';
import { useCopyFeedback } from '../hooks/useCopyFeedback';
import { useI18n } from '../i18n';
import { downloadTextFile } from '../platform';
import {
  Button,
  ModalShell,
  SectionHeader,
  SegmentedControl,
  Switch,
  type SegmentedControlOption,
} from './ui';

export type ExportFormatTab = 'poscar' | 'cif' | 'xyz' | 'project';

export interface ExportModalProps {
  readonly open?: boolean;
  readonly structure: StructureState;
  readonly baseStructure: StructureState;
  readonly viewerSettings: ViewerSettings;
  readonly vectorField: VectorFieldData | null;
  readonly symprec: number;
  readonly sourceLabel: string;
  readonly getCameraState: () => CameraSnapshotState | null;
  readonly onExportSuccess: () => void;
  readonly onClose: () => void;
}

const PREVIEW_COLLAPSED_LINES = 40;

function deriveFileStem(sourceLabel: string, fallbackComment: string): string {
  const candidate = (sourceLabel || fallbackComment || 'structure').trim();
  const stripped = candidate
    .replace(/\.cellstudio\.json$/i, '')
    .replace(/\.(vasp|poscar|contcar|cif|extxyz|xyz|json)$/i, '');
  const safe = stripped
    .replace(/[^A-Za-z0-9_.-]+/g, '_')
    .replace(/^[_.-]+|[_.-]+$/g, '');
  return safe.length > 0 ? safe : 'structure';
}

function sanitizeCifBlockName(raw: string): string {
  const safe = raw.trim().replace(/[^A-Za-z0-9_.-]/g, '_').replace(/^_+/, '');
  return safe.length > 0 ? safe : 'cellstudio_structure';
}

export type ActiveExportSerializationRequest =
  | {
      readonly format: 'poscar';
      readonly structure: StructureState;
      readonly comment: string;
      readonly coordMode: 'Direct' | 'Cartesian';
      readonly mergeSpecies: boolean;
      readonly speciesLabel: 'rawLabel' | 'element';
      readonly precision: number;
      readonly includeSelectiveDynamics: boolean;
      readonly fallbackError: string;
    }
  | {
      readonly format: 'cif';
      readonly structure: StructureState;
      readonly blockName: string;
      readonly precision: number;
      readonly fallbackError: string;
    }
  | {
      readonly format: 'xyz';
      readonly structure: StructureState;
      readonly extended: boolean;
      readonly precision: number;
      readonly comment: string;
      readonly fallbackError: string;
    }
  | {
      readonly format: 'project';
      readonly savedAt: string;
      readonly sourceLabel: string;
      readonly baseStructure: StructureState;
      readonly structure: StructureState;
      readonly viewerSettings: ViewerSettings;
      readonly vectorField: VectorFieldData | null;
      readonly cameraSnapshot: CameraSnapshotState | null;
      readonly symprec: number;
      readonly fallbackError: string;
    };

export type ActiveExportSerializationResult =
  | {
      readonly ok: true;
      readonly format: 'poscar';
      readonly content: string;
      readonly poscarResult: ExportResult;
    }
  | {
      readonly ok: true;
      readonly format: 'cif' | 'xyz' | 'project';
      readonly content: string;
    }
  | {
      readonly ok: false;
      readonly format: ExportFormatTab;
      readonly error: string;
    };

export interface ExportSerializers {
  readonly writePoscar: typeof writePoscar;
  readonly writeCif: typeof writeCif;
  readonly writeXyz: typeof writeXyz;
  readonly serializeProjectArchive: typeof serializeProjectArchive;
}

/**
 * Pure on-demand serializer dispatcher: invokes only the serializer matching
 * `request.format`, avoiding synchronous 4-format serialization on large cells.
 */
export function serializeActiveExportFormat(
  request: ActiveExportSerializationRequest,
  serializers?: Partial<ExportSerializers>,
): ActiveExportSerializationResult {
  try {
    switch (request.format) {
      case 'poscar': {
        const runWritePoscar = serializers?.writePoscar ?? writePoscar;
        const poscarResult = runWritePoscar(
          { ...request.structure, comment: request.comment },
          {
            coordMode: request.coordMode,
            mergeSpecies: request.mergeSpecies,
            speciesLabel: request.speciesLabel,
            precision: request.precision,
            includeSelectiveDynamics: request.includeSelectiveDynamics,
          },
        );
        return {
          ok: true,
          format: 'poscar',
          content: poscarResult.content,
          poscarResult,
        };
      }
      case 'cif': {
        const runWriteCif = serializers?.writeCif ?? writeCif;
        const content = runWriteCif(request.structure, {
          dataBlockName: sanitizeCifBlockName(request.blockName),
          precision: request.precision,
        });
        return {
          ok: true,
          format: 'cif',
          content,
        };
      }
      case 'xyz': {
        const runWriteXyz = serializers?.writeXyz ?? writeXyz;
        const content = runWriteXyz(request.structure, {
          extended: request.extended,
          precision: request.precision,
          comment: request.comment,
        });
        return {
          ok: true,
          format: 'xyz',
          content,
        };
      }
      case 'project': {
        const runSerializeProjectArchive =
          serializers?.serializeProjectArchive ?? serializeProjectArchive;
        const archive: ProjectArchiveV1 = {
          schemaVersion: 1,
          appName: 'CellStudio',
          savedAt: request.savedAt,
          sourceLabel: request.sourceLabel,
          structure: {
            base: request.baseStructure,
            current: request.structure,
          },
          viewerSettings: request.viewerSettings,
          vectorField: request.vectorField ?? undefined,
          cameraState: request.cameraSnapshot,
          symmetry: {
            symprec: request.symprec,
          },
        };
        const content = runSerializeProjectArchive(archive);
        return {
          ok: true,
          format: 'project',
          content,
        };
      }
    }
  } catch (err) {
    return {
      ok: false,
      format: request.format,
      error: err instanceof Error ? err.message : request.fallbackError,
    };
  }
}

const FIELD_INPUT_CLASS =
  'h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] tabular-nums transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]';

export function ExportModal({
  open = true,
  structure,
  baseStructure,
  viewerSettings,
  vectorField,
  symprec,
  sourceLabel,
  getCameraState,
  onExportSuccess,
  onClose,
}: ExportModalProps) {
  const { t } = useI18n();

  const formatOptions = useMemo<readonly SegmentedControlOption<ExportFormatTab>[]>(
    () => [
      { value: 'poscar', label: t('exportModal.tabPoscar'), ariaLabel: t('exportModal.tabPoscarAria') },
      { value: 'cif', label: t('exportModal.tabCif'), ariaLabel: t('exportModal.tabCifAria') },
      { value: 'xyz', label: t('exportModal.tabXyz'), ariaLabel: t('exportModal.tabXyzAria') },
      {
        value: 'project',
        label: t('exportModal.tabProject'),
        ariaLabel: t('exportModal.tabProjectAria'),
      },
    ],
    [t],
  );

  const coordModeOptions = useMemo<readonly SegmentedControlOption<'Direct' | 'Cartesian'>[]>(
    () => [
      { value: 'Direct', label: t('exportModal.coordDirect') },
      { value: 'Cartesian', label: t('exportModal.coordCartesian') },
    ],
    [t],
  );

  const stem = useMemo(
    () => deriveFileStem(sourceLabel, structure.comment),
    [sourceLabel, structure.comment],
  );

  const [activeTab, setActiveTab] = useState<ExportFormatTab>('poscar');

  // POSCAR options
  const [poscarFilename, setPoscarFilename] = useState('POSCAR');
  const [poscarComment, setPoscarComment] = useState(structure.comment || 'CellStudio Structure');
  const [coordMode, setCoordMode] = useState<'Direct' | 'Cartesian'>('Direct');
  const [mergeSpecies, setMergeSpecies] = useState(true);
  const [speciesLabel, setSpeciesLabel] = useState<'rawLabel' | 'element'>('rawLabel');
  const [poscarPrecision, setPoscarPrecision] = useState<number>(12);
  const [includeSelectiveDynamics, setIncludeSelectiveDynamics] = useState<boolean>(
    structure.hasSelectiveDynamics,
  );

  // CIF (P1) options
  const [cifFilename, setCifFilename] = useState(() => `${stem}.cif`);
  const [cifBlockName, setCifBlockName] = useState('cellstudio_structure');
  const [cifPrecision, setCifPrecision] = useState<number>(8);

  // XYZ options
  const [xyzFilename, setXyzFilename] = useState(() => `${stem}.xyz`);
  const [xyzExtended, setXyzExtended] = useState<boolean>(true);
  const [xyzComment, setXyzComment] = useState(structure.comment || 'CellStudio Structure');
  const [xyzPrecision, setXyzPrecision] = useState<number>(8);

  // Project (.cellstudio.json) options & frozen camera snapshot at modal open
  const [projectFilename, setProjectFilename] = useState(() => `${stem}.cellstudio.json`);
  const [cameraSnapshot] = useState<CameraSnapshotState | null>(() => getCameraState());
  const [savedAt] = useState<string>(() => new Date().toISOString());

  const [expandedPreview, setExpandedPreview] = useState(false);
  const { copied, copy: copyExportContent, reset: resetCopied } = useCopyFeedback();

  useEffect(() => {
    setExpandedPreview(false);
    resetCopied();
  }, [activeTab, resetCopied]);

  const isPoscarActive = activeTab === 'poscar';
  const isCifActive = activeTab === 'cif';
  const isXyzActive = activeTab === 'xyz';
  const isProjectActive = activeTab === 'project';

  // On-demand POSCAR serialization (only executes when POSCAR tab is active)
  const poscarOutput = useMemo(() => {
    if (!isPoscarActive) return null;
    return serializeActiveExportFormat({
      format: 'poscar',
      structure,
      comment: poscarComment,
      coordMode,
      mergeSpecies,
      speciesLabel,
      precision: poscarPrecision,
      includeSelectiveDynamics,
      fallbackError: t('exportModal.errPoscar'),
    });
  }, [
    isPoscarActive,
    structure,
    poscarComment,
    coordMode,
    mergeSpecies,
    speciesLabel,
    poscarPrecision,
    includeSelectiveDynamics,
    t,
  ]);

  // On-demand CIF serialization (only executes when CIF tab is active)
  const cifOutput = useMemo(() => {
    if (!isCifActive) return null;
    return serializeActiveExportFormat({
      format: 'cif',
      structure,
      blockName: cifBlockName,
      precision: cifPrecision,
      fallbackError: t('exportModal.errCif'),
    });
  }, [isCifActive, structure, cifBlockName, cifPrecision, t]);

  // On-demand XYZ serialization (only executes when XYZ tab is active)
  const xyzOutput = useMemo(() => {
    if (!isXyzActive) return null;
    return serializeActiveExportFormat({
      format: 'xyz',
      structure,
      extended: xyzExtended,
      precision: xyzPrecision,
      comment: xyzComment,
      fallbackError: t('exportModal.errXyz'),
    });
  }, [isXyzActive, structure, xyzExtended, xyzPrecision, xyzComment, t]);

  // On-demand Project Archive V1 serialization (only executes when Project tab is active)
  const projectOutput = useMemo(() => {
    if (!isProjectActive) return null;
    return serializeActiveExportFormat({
      format: 'project',
      savedAt,
      sourceLabel,
      baseStructure,
      structure,
      viewerSettings,
      vectorField,
      cameraSnapshot,
      symprec,
      fallbackError: t('exportModal.errProject'),
    });
  }, [
    isProjectActive,
    savedAt,
    sourceLabel,
    baseStructure,
    structure,
    viewerSettings,
    vectorField,
    cameraSnapshot,
    symprec,
    t,
  ]);

  const activeOutput =
    activeTab === 'poscar'
      ? poscarOutput
      : activeTab === 'cif'
        ? cifOutput
        : activeTab === 'xyz'
          ? xyzOutput
          : projectOutput;

  const activeFilename =
    activeTab === 'poscar'
      ? poscarFilename.trim() || 'POSCAR'
      : activeTab === 'cif'
        ? cifFilename.trim() || `${stem}.cif`
        : activeTab === 'xyz'
          ? xyzFilename.trim() || `${stem}.xyz`
          : projectFilename.trim() || `${stem}.cellstudio.json`;

  const previewInfo = useMemo(() => {
    if (!activeOutput?.ok) return { text: '', totalLines: 0, isLong: false };
    const lines = activeOutput.content.split('\n');
    const totalLines =
      lines.length > 0 && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;
    const isLong = totalLines > PREVIEW_COLLAPSED_LINES;
    const text =
      isLong && !expandedPreview
        ? `${lines.slice(0, PREVIEW_COLLAPSED_LINES).join('\n')}\n${t('exportModal.moreLines', {
            count: totalLines - PREVIEW_COLLAPSED_LINES,
          })}`
        : activeOutput.content;
    return { text, totalLines, isLong };
  }, [activeOutput, expandedPreview, t]);

  const handleCopy = async () => {
    if (!activeOutput?.ok) return;
    const ok = await copyExportContent(activeOutput.content);
    if (ok) {
      onExportSuccess();
    }
  };

  const handleDownload = () => {
    if (!activeOutput?.ok) return;
    downloadTextFile(activeOutput.content, activeFilename);
    onExportSuccess();
  };

  const headerSubtitle =
    activeTab === 'poscar'
      ? t('exportModal.subtitlePoscar')
      : activeTab === 'cif'
        ? t('exportModal.subtitleCif')
        : activeTab === 'xyz'
          ? t('exportModal.subtitleXyz')
          : t('exportModal.subtitleProject');

  const bondSpecTotalCount = viewerSettings.bondSpecs?.length ?? 0;
  const bondSpecEnabledCount =
    viewerSettings.bondSpecs?.filter((spec) => spec.enabled).length ?? 0;
  const boundaryCompleteLabel =
    (viewerSettings.completeBoundaryLigands ?? true)
      ? t('exportModal.boundaryCompleteOn')
      : t('exportModal.boundaryCompleteOff');
  const polyRuleCount = viewerSettings.polyhedronRules?.length ?? 0;
  const planeRuleCount = viewerSettings.latticePlanes?.length ?? 0;
  const vectorEntryCount = vectorField ? Object.keys(vectorField.vectorsByAtomId).length : 0;

  const localizedViewerStyle =
    viewerSettings.style === 'polyhedral'
      ? t('display.stylePolyhedral')
      : viewerSettings.style === 'space-filling'
        ? t('display.styleSpaceFill')
        : viewerSettings.style === 'stick'
          ? t('display.styleStick')
          : t('display.styleBallStick');

  const localizedCameraPose = cameraSnapshot
    ? cameraSnapshot.projection === 'orthographic'
      ? t('camera.ortho')
      : t('camera.persp')
    : t('exportModal.cameraAutoReset');

  const planeSummaryText =
    planeRuleCount === 1
      ? t('exportModal.planesSingle', { count: planeRuleCount })
      : t('exportModal.planesPlural', { count: planeRuleCount });

  const vectorSummaryText = vectorField
    ? t('exportModal.vectorsPresent', { label: vectorField.label, count: vectorEntryCount })
    : t('exportModal.vectorsNone');

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title={t('exportModal.title')}
      subtitle={headerSubtitle}
      size="wide"
      closeLabel={t('exportModal.closeLabel')}
      subHeader={
        <SegmentedControl
          options={formatOptions}
          value={activeTab}
          onChange={setActiveTab}
          ariaLabel={t('exportModal.formatAria')}
          size="sm"
          fullWidth
        />
      }
      secondaryActions={
        <>
          <Button variant="ghost" size="md" onClick={onClose} className="px-3! sm:px-4!">
            {t('common.close')}
          </Button>
          <Button
            variant="secondary"
            size="md"
            disabled={!activeOutput?.ok}
            aria-label={copied ? t('exportModal.copiedAria') : t('exportModal.copyAria')}
            onClick={() => void handleCopy()}
            className="px-3! sm:px-4!"
          >
            {copied ? (
              <>
                <Check
                  className="h-4 w-4 shrink-0 text-[var(--color-success)]"
                  aria-hidden="true"
                />
                <span>{t('common.copied')}</span>
              </>
            ) : (
              <>
                <Copy className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="sm:hidden">{t('exportModal.copyShort')}</span>
                <span className="hidden sm:inline">{t('exportModal.copyFull')}</span>
              </>
            )}
          </Button>
        </>
      }
      primaryAction={
        <Button
          variant="primary"
          size="md"
          disabled={!activeOutput?.ok}
          onClick={handleDownload}
          className="px-3! sm:px-4!"
        >
          <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t('exportModal.downloadFile')}</span>
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)] lg:items-stretch">
        {/* Left Column: Format-Specific Settings */}
        <div className="flex min-w-0 flex-col gap-3">
          {/* POSCAR Tab Controls */}
          {activeTab === 'poscar' && (
            <>
              {poscarOutput && poscarOutput.ok && poscarOutput.format === 'poscar' ? (
                <div
                  role="status"
                  className={`space-y-1.5 rounded-lg border px-3 py-2 ${
                    poscarOutput.poscarResult.speciesOrderChanged
                      ? 'border-[var(--color-warning)]/50 bg-[var(--color-warning-subtle)] text-[var(--color-text)]'
                      : 'border-[var(--color-success)]/45 bg-[var(--color-success-subtle)] text-[var(--color-text)]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[length:var(--text-sm)] font-semibold leading-[1.4]">
                      {poscarOutput.poscarResult.speciesOrderChanged ? (
                        <AlertTriangle
                          className="h-4 w-4 shrink-0 text-[var(--color-warning)]"
                          aria-hidden="true"
                        />
                      ) : (
                        <CheckCircle2
                          className="h-4 w-4 shrink-0 text-[var(--color-success)]"
                          aria-hidden="true"
                        />
                      )}
                      <span>{t('exportModal.potcarTitle')}</span>
                    </span>
                    <span
                      className={`text-[length:var(--text-sm)] font-semibold leading-[1.4] ${
                        poscarOutput.poscarResult.speciesOrderChanged
                          ? 'text-[var(--color-warning)]'
                          : 'text-[var(--color-success)]'
                      }`}
                    >
                      {poscarOutput.poscarResult.speciesOrderChanged
                        ? t('exportModal.potcarChanged')
                        : t('exportModal.potcarMatches')}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-t border-[var(--color-border)]/70 pt-1.5 text-[length:var(--text-sm)] leading-[1.4] tabular-nums">
                    <div className="min-w-0">
                      <span className="text-[var(--color-text-muted)]">
                        {t('exportModal.speciesOrder')}:{' '}
                      </span>
                      <span className="font-semibold text-[var(--color-text)]">
                        {poscarOutput.poscarResult.speciesOrder.join(' ')}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <span className="text-[var(--color-text-muted)]">
                        {t('exportModal.speciesCounts')}:{' '}
                      </span>
                      <span className="font-semibold text-[var(--color-text)]">
                        {poscarOutput.poscarResult.speciesCounts.join(' ')}
                      </span>
                    </div>
                  </div>

                  {poscarOutput.poscarResult.speciesOrderChanged && (
                    <p className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)]">
                      {t('exportModal.potcarWarning')}
                    </p>
                  )}
                </div>
              ) : poscarOutput && !poscarOutput.ok ? (
                <div
                  role="alert"
                  className="rounded-lg border border-[var(--color-danger)]/40 bg-[var(--color-danger-subtle)] px-3 py-2 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-danger)]"
                >
                  {poscarOutput.error}
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                    {t('exportModal.filename')}
                  </span>
                  <input
                    type="text"
                    value={poscarFilename}
                    onChange={(e) => setPoscarFilename(e.target.value)}
                    className={FIELD_INPUT_CLASS}
                  />
                </label>

                <label className="space-y-1">
                  <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                    {t('exportModal.commentLine1')}
                  </span>
                  <input
                    type="text"
                    value={poscarComment}
                    onChange={(e) => setPoscarComment(e.target.value)}
                    className={FIELD_INPUT_CLASS}
                  />
                </label>

                <div className="space-y-1">
                  <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                    {t('exportModal.coordMode')}
                  </span>
                  <SegmentedControl
                    options={coordModeOptions}
                    value={coordMode}
                    onChange={setCoordMode}
                    ariaLabel={t('exportModal.poscarCoordAria')}
                    size="sm"
                    fullWidth
                    className="[&>button]:px-1.5!"
                  />
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <label className="space-y-1">
                    <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                      {t('exportModal.speciesLabel')}
                    </span>
                    <select
                      value={speciesLabel}
                      onChange={(e) => setSpeciesLabel(e.target.value as 'rawLabel' | 'element')}
                      className={FIELD_INPUT_CLASS}
                    >
                      <option value="rawLabel">{t('exportModal.labelRaw')}</option>
                      <option value="element">{t('exportModal.labelElement')}</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                      {t('exportModal.precision')}
                    </span>
                    <select
                      value={poscarPrecision}
                      onChange={(e) => setPoscarPrecision(Number(e.target.value))}
                      className={FIELD_INPUT_CLASS}
                    >
                      <option value={10}>{t('exportModal.digitsCount', { count: 10 })}</option>
                      <option value={12}>{t('exportModal.digitsCount', { count: 12 })}</option>
                      <option value={16}>{t('exportModal.digitsCount', { count: 16 })}</option>
                    </select>
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-x-3 gap-y-1.5 border-y border-[var(--color-border)] py-2 sm:grid-cols-2">
                <Switch
                  size="sm"
                  label={t('exportModal.mergeSpecies')}
                  checked={mergeSpecies}
                  onChange={setMergeSpecies}
                  className="gap-2!"
                />
                <Switch
                  size="sm"
                  label={t('exportModal.includeSd')}
                  checked={includeSelectiveDynamics}
                  onChange={setIncludeSelectiveDynamics}
                  className="gap-2!"
                />
              </div>
            </>
          )}

          {/* CIF (P1) Tab Controls */}
          {activeTab === 'cif' && (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="space-y-1 sm:col-span-2">
                <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                  {t('exportModal.filename')}
                </span>
                <input
                  type="text"
                  value={cifFilename}
                  onChange={(e) => setCifFilename(e.target.value)}
                  className={FIELD_INPUT_CLASS}
                />
              </label>

              <label className="space-y-1">
                <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                  {t('exportModal.cifBlockName')}
                </span>
                <input
                  type="text"
                  value={cifBlockName}
                  onChange={(e) => setCifBlockName(e.target.value)}
                  placeholder="cellstudio_structure"
                  className={FIELD_INPUT_CLASS}
                />
              </label>

              <label className="space-y-1">
                <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                  {t('exportModal.precision')}
                </span>
                <select
                  value={cifPrecision}
                  onChange={(e) => setCifPrecision(Number(e.target.value))}
                  className={FIELD_INPUT_CLASS}
                >
                  <option value={6}>{t('exportModal.digitsCount', { count: 6 })}</option>
                  <option value={8}>{t('exportModal.digitsCount', { count: 8 })}</option>
                  <option value={10}>{t('exportModal.digitsCount', { count: 10 })}</option>
                  <option value={12}>{t('exportModal.digitsCount', { count: 12 })}</option>
                </select>
              </label>
            </div>
          )}

          {/* XYZ Tab Controls */}
          {activeTab === 'xyz' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="space-y-1 sm:col-span-2">
                  <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                    {t('exportModal.filename')}
                  </span>
                  <input
                    type="text"
                    value={xyzFilename}
                    onChange={(e) => setXyzFilename(e.target.value)}
                    className={FIELD_INPUT_CLASS}
                  />
                </label>

                <label className="space-y-1">
                  <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                    {t('exportModal.comment')}
                  </span>
                  <input
                    type="text"
                    value={xyzComment}
                    onChange={(e) => setXyzComment(e.target.value)}
                    className={FIELD_INPUT_CLASS}
                  />
                </label>

                <label className="space-y-1">
                  <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                    {t('exportModal.precision')}
                  </span>
                  <select
                    value={xyzPrecision}
                    onChange={(e) => setXyzPrecision(Number(e.target.value))}
                    className={FIELD_INPUT_CLASS}
                  >
                    <option value={6}>{t('exportModal.digitsCount', { count: 6 })}</option>
                    <option value={8}>{t('exportModal.digitsCount', { count: 8 })}</option>
                    <option value={10}>{t('exportModal.digitsCount', { count: 10 })}</option>
                    <option value={12}>{t('exportModal.digitsCount', { count: 12 })}</option>
                  </select>
                </label>
              </div>

              <div className="border-y border-[var(--color-border)] py-2">
                <Switch
                  size="sm"
                  label={t('exportModal.xyzExtended')}
                  checked={xyzExtended}
                  onChange={setXyzExtended}
                />
              </div>
            </div>
          )}

          {/* Project (.cellstudio.json) Tab Controls & Compact 2x3 Hairline Summary */}
          {activeTab === 'project' && (
            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                  {t('exportModal.archiveFilename')}
                </span>
                <input
                  type="text"
                  value={projectFilename}
                  onChange={(e) => setProjectFilename(e.target.value)}
                  className={FIELD_INPUT_CLASS}
                />
              </label>

              <div className="space-y-1.5">
                <SectionHeader
                  divider={false}
                  title={t('exportModal.snapshotTitle')}
                  action={
                    <span className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
                      {t('exportModal.schemaVersion')}
                    </span>
                  }
                />
                <dl className="grid grid-cols-1 gap-x-3 gap-y-2 border-y border-[var(--color-border)] py-2.5 sm:grid-cols-2">
                  <div className="min-w-0 space-y-0.5">
                    <dt className="text-[length:var(--text-sm)] leading-[1.35] text-[var(--color-text-muted)]">
                      {t('exportModal.projStructures')}
                    </dt>
                    <dd className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)] tabular-nums">
                      {t('exportModal.projStructuresValue', {
                        baseCount: baseStructure.atoms.length,
                        currentCount: structure.atoms.length,
                      })}
                    </dd>
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <dt className="text-[length:var(--text-sm)] leading-[1.35] text-[var(--color-text-muted)]">
                      {t('exportModal.projViewerRules')}
                    </dt>
                    <dd className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)] tabular-nums">
                      {polyRuleCount === 1
                        ? t('exportModal.polyRulesSingle', {
                            style: localizedViewerStyle,
                            count: polyRuleCount,
                          })
                        : t('exportModal.polyRulesPlural', {
                            style: localizedViewerStyle,
                            count: polyRuleCount,
                          })}
                    </dd>
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <dt className="text-[length:var(--text-sm)] leading-[1.35] text-[var(--color-text-muted)]">
                      {t('exportModal.projBondRules')}
                    </dt>
                    <dd className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)] tabular-nums">
                      {t('exportModal.bondRulesSummary', {
                        enabled: bondSpecEnabledCount,
                        total: bondSpecTotalCount,
                        boundary: boundaryCompleteLabel,
                      })}
                    </dd>
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <dt className="text-[length:var(--text-sm)] leading-[1.35] text-[var(--color-text-muted)]">
                      {t('exportModal.projCameraSymmetry')}
                    </dt>
                    <dd className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)] tabular-nums">
                      {t('exportModal.projCameraValue', {
                        pose: localizedCameraPose,
                        symprec: symprec.toExponential(0),
                      })}
                    </dd>
                  </div>
                  <div className="min-w-0 space-y-0.5 sm:col-span-2">
                    <dt className="text-[length:var(--text-sm)] leading-[1.35] text-[var(--color-text-muted)]">
                      {t('exportModal.projPlanesVectors')}
                    </dt>
                    <dd className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)] tabular-nums">
                      {planeSummaryText} · {vectorSummaryText}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          )}

          {/* Active Format Error (non-POSCAR tabs) */}
          {activeTab !== 'poscar' && activeOutput && !activeOutput.ok && (
            <div
              role="alert"
              className="rounded-lg border border-[var(--color-danger)]/40 bg-[var(--color-danger-subtle)] px-3 py-2 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-danger)]"
            >
              {activeOutput.error}
            </div>
          )}
        </div>

        {/* Right Column: Read-only Live Output Preview (sole --font-mono block) */}
        <section className="flex min-h-0 flex-col gap-2">
          {activeOutput?.ok ? (
            <>
              <SectionHeader
                divider={false}
                title={t('exportModal.previewTitle', { count: previewInfo.totalLines })}
                action={
                  previewInfo.isLong ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setExpandedPreview((prev) => !prev)}
                      className="min-h-7! px-2!"
                    >
                      {expandedPreview ? (
                        <>
                          <ChevronUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>{t('exportModal.collapsePreview')}</span>
                        </>
                      ) : (
                        <>
                          <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>{t('exportModal.expandPreview', { count: previewInfo.totalLines })}</span>
                        </>
                      )}
                    </Button>
                  ) : undefined
                }
              />
              <pre className="min-h-[200px] flex-1 max-h-[min(46dvh,440px)] overflow-auto rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3 font-mono text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text)]">
                {previewInfo.text}
              </pre>
            </>
          ) : null}
        </section>
      </div>
    </ModalShell>
  );
}
