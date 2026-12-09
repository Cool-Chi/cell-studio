import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
} from 'lucide-react';
import { writePoscar, type StructureState } from '../core';
import {
  serializeProjectArchive,
  writeCif,
  writeXyz,
  type CameraSnapshotState,
  type ProjectArchiveV1,
} from '../io';
import type { VectorFieldData, ViewerSettings } from '../viewer';
import { useI18n } from '../i18n';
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

const FIELD_INPUT_CLASS =
  'h-9 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 text-[length:var(--text-body)] leading-[1.5] text-[var(--color-text)] tabular-nums transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]';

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
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    setExpandedPreview(false);
    setCopied(false);
  }, [activeTab]);

  // POSCAR serialization
  const poscarOutput = useMemo(() => {
    try {
      const result = writePoscar(
        { ...structure, comment: poscarComment },
        {
          coordMode,
          mergeSpecies,
          speciesLabel,
          precision: poscarPrecision,
          includeSelectiveDynamics,
        },
      );
      return { ok: true as const, result };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : t('exportModal.errPoscar'),
      };
    }
  }, [
    structure,
    poscarComment,
    coordMode,
    mergeSpecies,
    speciesLabel,
    poscarPrecision,
    includeSelectiveDynamics,
    t,
  ]);

  // CIF serialization
  const cifOutput = useMemo(() => {
    try {
      const content = writeCif(structure, {
        dataBlockName: sanitizeCifBlockName(cifBlockName),
        precision: cifPrecision,
      });
      return { ok: true as const, content };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : t('exportModal.errCif'),
      };
    }
  }, [structure, cifBlockName, cifPrecision, t]);

  // XYZ serialization
  const xyzOutput = useMemo(() => {
    try {
      const content = writeXyz(structure, {
        extended: xyzExtended,
        precision: xyzPrecision,
        comment: xyzComment,
      });
      return { ok: true as const, content };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : t('exportModal.errXyz'),
      };
    }
  }, [structure, xyzExtended, xyzPrecision, xyzComment, t]);

  // Project Archive V1 serialization
  const projectOutput = useMemo(() => {
    try {
      const archive: ProjectArchiveV1 = {
        schemaVersion: 1,
        appName: 'CellStudio',
        savedAt,
        sourceLabel,
        structure: {
          base: baseStructure,
          current: structure,
        },
        viewerSettings,
        vectorField: vectorField ?? undefined,
        cameraState: cameraSnapshot,
        symmetry: {
          symprec,
        },
      };
      const content = serializeProjectArchive(archive);
      return { ok: true as const, content };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : t('exportModal.errProject'),
      };
    }
  }, [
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

  const activeSerialization = useMemo(() => {
    if (activeTab === 'poscar') {
      return poscarOutput.ok
        ? {
            ok: true as const,
            content: poscarOutput.result.content,
            filename: poscarFilename.trim() || 'POSCAR',
          }
        : { ok: false as const, error: poscarOutput.error };
    }
    if (activeTab === 'cif') {
      return cifOutput.ok
        ? {
            ok: true as const,
            content: cifOutput.content,
            filename: cifFilename.trim() || `${stem}.cif`,
          }
        : { ok: false as const, error: cifOutput.error };
    }
    if (activeTab === 'xyz') {
      return xyzOutput.ok
        ? {
            ok: true as const,
            content: xyzOutput.content,
            filename: xyzFilename.trim() || `${stem}.xyz`,
          }
        : { ok: false as const, error: xyzOutput.error };
    }
    return projectOutput.ok
      ? {
          ok: true as const,
          content: projectOutput.content,
          filename: projectFilename.trim() || `${stem}.cellstudio.json`,
        }
      : { ok: false as const, error: projectOutput.error };
  }, [
    activeTab,
    poscarOutput,
    poscarFilename,
    cifOutput,
    cifFilename,
    xyzOutput,
    xyzFilename,
    projectOutput,
    projectFilename,
    stem,
  ]);

  const previewInfo = useMemo(() => {
    if (!activeSerialization.ok) return { text: '', totalLines: 0, isLong: false };
    const lines = activeSerialization.content.split('\n');
    const totalLines =
      lines.length > 0 && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;
    const isLong = totalLines > PREVIEW_COLLAPSED_LINES;
    const text =
      isLong && !expandedPreview
        ? `${lines.slice(0, PREVIEW_COLLAPSED_LINES).join('\n')}\n${t('exportModal.moreLines', {
            count: totalLines - PREVIEW_COLLAPSED_LINES,
          })}`
        : activeSerialization.content;
    return { text, totalLines, isLong };
  }, [activeSerialization, expandedPreview, t]);

  const handleCopy = async () => {
    if (!activeSerialization.ok) return;
    const content = activeSerialization.content;
    let ok = false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(content);
        ok = true;
      } catch {
        // Fall through to execCommand fallback (e.g. iframe Permissions-Policy)
      }
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = content;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopied(true);
      onExportSuccess();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1800);
    }
  };

  const handleDownload = () => {
    if (!activeSerialization.ok) return;
    const blob = new Blob([activeSerialization.content], {
      type: 'application/octet-stream',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = activeSerialization.filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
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
      size="lg"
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
            disabled={!activeSerialization.ok}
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
          disabled={!activeSerialization.ok}
          onClick={handleDownload}
          className="px-3! sm:px-4!"
        >
          <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t('exportModal.downloadFile')}</span>
        </Button>
      }
      bodyClassName="space-y-4"
    >
      {/* POSCAR Tab Controls */}
      {activeTab === 'poscar' && (
        <>
          {poscarOutput.ok ? (
            <div
              role="status"
              className={`space-y-2.5 rounded-lg border p-3.5 ${
                poscarOutput.result.speciesOrderChanged
                  ? 'border-[var(--color-warning)]/50 bg-[var(--color-warning-subtle)] text-[var(--color-text)]'
                  : 'border-[var(--color-success)]/45 bg-[var(--color-success-subtle)] text-[var(--color-text)]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[length:var(--text-body)] font-semibold leading-[1.4]">
                  {poscarOutput.result.speciesOrderChanged ? (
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
                    poscarOutput.result.speciesOrderChanged
                      ? 'text-[var(--color-warning)]'
                      : 'text-[var(--color-success)]'
                  }`}
                >
                  {poscarOutput.result.speciesOrderChanged
                    ? t('exportModal.potcarChanged')
                    : t('exportModal.potcarMatches')}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 border-t border-[var(--color-border)]/70 pt-2.5 text-[length:var(--text-sm)] leading-[1.4] tabular-nums">
                <div>
                  <span className="block text-[var(--color-text-muted)]">
                    {t('exportModal.speciesOrder')}
                  </span>
                  <div className="font-semibold text-[var(--color-text)]">
                    {poscarOutput.result.speciesOrder.join('  ')}
                  </div>
                </div>
                <div>
                  <span className="block text-[var(--color-text-muted)]">
                    {t('exportModal.speciesCounts')}
                  </span>
                  <div className="font-semibold text-[var(--color-text)]">
                    {poscarOutput.result.speciesCounts.join('  ')}
                  </div>
                </div>
              </div>

              {poscarOutput.result.speciesOrderChanged && (
                <p className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)]">
                  {t('exportModal.potcarWarning')}
                </p>
              )}
            </div>
          ) : (
            <div
              role="alert"
              className="rounded-lg border border-[var(--color-danger)]/40 bg-[var(--color-danger-subtle)] px-3.5 py-2.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-danger)]"
            >
              {poscarOutput.error}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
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
                size="md"
                fullWidth
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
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

          <div className="divide-y divide-[var(--color-border)] border-t border-[var(--color-border)]">
            <div className="py-2">
              <Switch
                size="sm"
                label={t('exportModal.mergeSpecies')}
                checked={mergeSpecies}
                onChange={setMergeSpecies}
              />
            </div>
            <div className="py-2">
              <Switch
                size="sm"
                label={t('exportModal.includeSd')}
                checked={includeSelectiveDynamics}
                onChange={setIncludeSelectiveDynamics}
              />
            </div>
          </div>
        </>
      )}

      {/* CIF (P1) Tab Controls */}
      {activeTab === 'cif' && (
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="space-y-1">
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
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1">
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

      {/* Project (.cellstudio.json) Tab Controls & Hairline Summary */}
      {activeTab === 'project' && (
        <div className="space-y-4">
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

          <div className="space-y-2.5">
            <SectionHeader
              divider={false}
              title={t('exportModal.snapshotTitle')}
              action={
                <span className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
                  {t('exportModal.schemaVersion')}
                </span>
              }
            />
            <dl className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2">
                <dt className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                  {t('exportModal.projStructures')}
                </dt>
                <dd className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)] tabular-nums">
                  {t('exportModal.projStructuresValue', {
                    baseCount: baseStructure.atoms.length,
                    currentCount: structure.atoms.length,
                  })}
                </dd>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2">
                <dt className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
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
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2">
                <dt className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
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
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2">
                <dt className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                  {t('exportModal.projCameraSymmetry')}
                </dt>
                <dd className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)] tabular-nums">
                  {t('exportModal.projCameraValue', {
                    pose: localizedCameraPose,
                    symprec: symprec.toExponential(0),
                  })}
                </dd>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2">
                <dt className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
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
      {activeTab !== 'poscar' && !activeSerialization.ok && (
        <div
          role="alert"
          className="rounded-lg border border-[var(--color-danger)]/40 bg-[var(--color-danger-subtle)] px-3.5 py-2.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-danger)]"
        >
          {activeSerialization.error}
        </div>
      )}

      {/* Read-only Live Output Preview (sole --font-mono block) */}
      {activeSerialization.ok && (
        <div className="space-y-2">
          <SectionHeader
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
          <pre className="max-h-60 overflow-auto rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3 font-mono text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text)]">
            {previewInfo.text}
          </pre>
        </div>
      )}
    </ModalShell>
  );
}
