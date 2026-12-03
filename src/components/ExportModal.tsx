import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  X,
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

export type ExportFormatTab = 'poscar' | 'cif' | 'xyz' | 'project';

export interface ExportModalProps {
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

const FORMAT_TABS: readonly { readonly id: ExportFormatTab; readonly label: string }[] = [
  { id: 'poscar', label: 'POSCAR' },
  { id: 'cif', label: 'CIF (P1)' },
  { id: 'xyz', label: 'XYZ' },
  { id: 'project', label: 'Project (.cellstudio.json)' },
];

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

export function ExportModal({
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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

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
        error: err instanceof Error ? err.message : 'Unable to serialize POSCAR.',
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
        error: err instanceof Error ? err.message : 'Unable to serialize CIF.',
      };
    }
  }, [structure, cifBlockName, cifPrecision]);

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
        error: err instanceof Error ? err.message : 'Unable to serialize XYZ.',
      };
    }
  }, [structure, xyzExtended, xyzPrecision, xyzComment]);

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
        error: err instanceof Error ? err.message : 'Unable to serialize project archive.',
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
  ]);

  const activeSerialization = useMemo(() => {
    if (activeTab === 'poscar') {
      return poscarOutput.ok
        ? { ok: true as const, content: poscarOutput.result.content, filename: poscarFilename.trim() || 'POSCAR' }
        : { ok: false as const, error: poscarOutput.error };
    }
    if (activeTab === 'cif') {
      return cifOutput.ok
        ? { ok: true as const, content: cifOutput.content, filename: cifFilename.trim() || `${stem}.cif` }
        : { ok: false as const, error: cifOutput.error };
    }
    if (activeTab === 'xyz') {
      return xyzOutput.ok
        ? { ok: true as const, content: xyzOutput.content, filename: xyzFilename.trim() || `${stem}.xyz` }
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
        ? `${lines.slice(0, PREVIEW_COLLAPSED_LINES).join('\n')}\n... (${totalLines - PREVIEW_COLLAPSED_LINES} more lines)`
        : activeSerialization.content;
    return { text, totalLines, isLong };
  }, [activeSerialization, expandedPreview]);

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
      window.setTimeout(() => setCopied(false), 1800);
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
      ? 'Unix LF · No BOM · Scale factor normalized to 1.0'
      : activeTab === 'cif'
        ? 'Standard CIF 1.1 (P1) · Unix LF · No BOM · Wrapped [0, 1)'
        : activeTab === 'xyz'
          ? 'Cartesian Å · Unix LF · Extended Lattice or Plain XYZ'
          : 'CellStudio Archive Schema v1 · Full Workspace & 3D Camera State';

  const customCutoffCount = Object.keys(viewerSettings.customCutoffs).length;
  const polyRuleCount = viewerSettings.polyhedronRules?.length ?? 0;
  const planeRuleCount = viewerSettings.latticePlanes?.length ?? 0;
  const vectorEntryCount = vectorField ? Object.keys(vectorField.vectorsByAtomId).length : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div>
            <h2 id="export-modal-title" className="text-base font-semibold tracking-tight">
              Export Structure &amp; Project
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">{headerSubtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export modal"
            className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Format Tabs */}
        <div
          role="tablist"
          aria-label="Export format"
          className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-slate-50/90 px-5 py-2 dark:border-slate-800 dark:bg-slate-950/60"
        >
          {FORMAT_TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                  isActive
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {/* POSCAR Tab Controls */}
          {activeTab === 'poscar' && (
            <>
              {poscarOutput.ok ? (
                <div
                  role="status"
                  className={`space-y-2 rounded-lg border p-3.5 ${
                    poscarOutput.result.speciesOrderChanged
                      ? 'border-amber-400 bg-amber-50 text-amber-950 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-100'
                      : 'border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-100'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-semibold">
                      {poscarOutput.result.speciesOrderChanged ? (
                        <AlertTriangle
                          className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                          aria-hidden="true"
                        />
                      ) : (
                        <CheckCircle2
                          className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                          aria-hidden="true"
                        />
                      )}
                      <span>POTCAR Species Order Check</span>
                    </span>
                    <span className="font-mono text-[11px]">
                      {poscarOutput.result.speciesOrderChanged ? 'Order Changed' : 'Matches Source'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 rounded bg-white/80 px-2.5 py-1.5 font-mono text-xs tabular-nums dark:bg-slate-950/60">
                    <div>
                      <span className="text-[10px] font-sans uppercase text-slate-500 dark:text-slate-400">
                        Species Order
                      </span>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {poscarOutput.result.speciesOrder.join('  ')}
                      </div>
                    </div>
                    <div>
                      <span className="text-[10px] font-sans uppercase text-slate-500 dark:text-slate-400">
                        Counts
                      </span>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {poscarOutput.result.speciesCounts.join('  ')}
                      </div>
                    </div>
                  </div>

                  {poscarOutput.result.speciesOrderChanged && (
                    <p className="text-[11px] font-medium leading-relaxed">
                      Species types or ordering changed from source file. Rebuild/verify your POTCAR
                      in the exact order shown above before running VASP.
                    </p>
                  )}
                </div>
              ) : (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-rose-900 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
                >
                  {poscarOutput.error}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="block font-semibold text-slate-700 dark:text-slate-300">
                    Filename
                  </span>
                  <input
                    type="text"
                    value={poscarFilename}
                    onChange={(e) => setPoscarFilename(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </label>

                <label className="space-y-1">
                  <span className="block font-semibold text-slate-700 dark:text-slate-300">
                    Comment (Line 1)
                  </span>
                  <input
                    type="text"
                    value={poscarComment}
                    onChange={(e) => setPoscarComment(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </label>

                <div className="space-y-1">
                  <span className="block font-semibold text-slate-700 dark:text-slate-300">
                    Coordinate Mode
                  </span>
                  <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-0.5 dark:bg-slate-950">
                    {(['Direct', 'Cartesian'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        aria-pressed={coordMode === m}
                        onClick={() => setCoordMode(m)}
                        className={`rounded py-1 text-xs font-medium transition-colors ${
                          coordMode === m
                            ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="block font-semibold text-slate-700 dark:text-slate-300">
                      Species Label
                    </span>
                    <select
                      value={speciesLabel}
                      onChange={(e) => setSpeciesLabel(e.target.value as 'rawLabel' | 'element')}
                      className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      <option value="rawLabel">rawLabel</option>
                      <option value="element">element</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="block font-semibold text-slate-700 dark:text-slate-300">
                      Precision
                    </span>
                    <select
                      value={poscarPrecision}
                      onChange={(e) => setPoscarPrecision(Number(e.target.value))}
                      className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      <option value={10}>10 digits</option>
                      <option value={12}>12 digits</option>
                      <option value={16}>16 digits</option>
                    </select>
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap gap-x-6 gap-y-2">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={mergeSpecies}
                    onChange={(e) => setMergeSpecies(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950"
                  />
                  <span className="text-slate-700 dark:text-slate-300">Merge identical species</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={includeSelectiveDynamics}
                    onChange={(e) => setIncludeSelectiveDynamics(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950"
                  />
                  <span className="text-slate-700 dark:text-slate-300">
                    Include Selective dynamics
                  </span>
                </label>
              </div>
            </>
          )}

          {/* CIF (P1) Tab Controls */}
          {activeTab === 'cif' && (
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="space-y-1">
                <span className="block font-semibold text-slate-700 dark:text-slate-300">
                  Filename
                </span>
                <input
                  type="text"
                  value={cifFilename}
                  onChange={(e) => setCifFilename(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </label>

              <label className="space-y-1">
                <span className="block font-semibold text-slate-700 dark:text-slate-300">
                  Data Block Name
                </span>
                <input
                  type="text"
                  value={cifBlockName}
                  onChange={(e) => setCifBlockName(e.target.value)}
                  placeholder="cellstudio_structure"
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </label>

              <label className="space-y-1">
                <span className="block font-semibold text-slate-700 dark:text-slate-300">
                  Precision
                </span>
                <select
                  value={cifPrecision}
                  onChange={(e) => setCifPrecision(Number(e.target.value))}
                  className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value={6}>6 digits</option>
                  <option value={8}>8 digits</option>
                  <option value={10}>10 digits</option>
                  <option value={12}>12 digits</option>
                </select>
              </label>
            </div>
          )}

          {/* XYZ Tab Controls */}
          {activeTab === 'xyz' && (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="space-y-1">
                  <span className="block font-semibold text-slate-700 dark:text-slate-300">
                    Filename
                  </span>
                  <input
                    type="text"
                    value={xyzFilename}
                    onChange={(e) => setXyzFilename(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </label>

                <label className="space-y-1">
                  <span className="block font-semibold text-slate-700 dark:text-slate-300">
                    Comment
                  </span>
                  <input
                    type="text"
                    value={xyzComment}
                    onChange={(e) => setXyzComment(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </label>

                <label className="space-y-1">
                  <span className="block font-semibold text-slate-700 dark:text-slate-300">
                    Precision
                  </span>
                  <select
                    value={xyzPrecision}
                    onChange={(e) => setXyzPrecision(Number(e.target.value))}
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value={6}>6 digits</option>
                    <option value={8}>8 digits</option>
                    <option value={10}>10 digits</option>
                    <option value={12}>12 digits</option>
                  </select>
                </label>
              </div>

              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={xyzExtended}
                  onChange={(e) => setXyzExtended(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950"
                />
                <span className="text-slate-700 dark:text-slate-300">
                  Extended XYZ (include Lattice &amp; Properties)
                </span>
              </label>
            </div>
          )}

          {/* Project (.cellstudio.json) Tab Controls & Summary Card */}
          {activeTab === 'project' && (
            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="block font-semibold text-slate-700 dark:text-slate-300">
                  Archive Filename
                </span>
                <input
                  type="text"
                  value={projectFilename}
                  onChange={(e) => setProjectFilename(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </label>

              <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/80 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800 dark:text-slate-100">
                    Included Workspace Snapshot
                  </span>
                  <span className="font-mono text-[11px] text-sky-700 dark:text-sky-400">
                    schemaVersion: 1
                  </span>
                </div>
                <dl className="grid gap-2 sm:grid-cols-2">
                  <div className="rounded border border-slate-200/80 bg-white px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900/80">
                    <dt className="text-[10px] uppercase text-slate-500 dark:text-slate-400">
                      Base &amp; Current Structure
                    </dt>
                    <dd className="font-mono text-xs font-medium tabular-nums text-slate-900 dark:text-slate-100">
                      {baseStructure.atoms.length} base · {structure.atoms.length} current atoms
                    </dd>
                  </div>
                  <div className="rounded border border-slate-200/80 bg-white px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900/80">
                    <dt className="text-[10px] uppercase text-slate-500 dark:text-slate-400">
                      Viewer &amp; Polyhedra Rules
                    </dt>
                    <dd className="font-mono text-xs font-medium tabular-nums text-slate-900 dark:text-slate-100">
                      {viewerSettings.style} · {polyRuleCount} polyhedra rule
                      {polyRuleCount === 1 ? '' : 's'}
                    </dd>
                  </div>
                  <div className="rounded border border-slate-200/80 bg-white px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900/80">
                    <dt className="text-[10px] uppercase text-slate-500 dark:text-slate-400">
                      Custom Bond Cutoffs
                    </dt>
                    <dd className="font-mono text-xs font-medium tabular-nums text-slate-900 dark:text-slate-100">
                      {customCutoffCount} override{customCutoffCount === 1 ? '' : 's'} · tol{' '}
                      {viewerSettings.bondTolerance.toFixed(2)}×
                    </dd>
                  </div>
                  <div className="rounded border border-slate-200/80 bg-white px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900/80">
                    <dt className="text-[10px] uppercase text-slate-500 dark:text-slate-400">
                      3D Camera Pose &amp; Symmetry
                    </dt>
                    <dd className="font-mono text-xs font-medium tabular-nums text-slate-900 dark:text-slate-100">
                      {cameraSnapshot ? `${cameraSnapshot.projection}` : 'auto-reset'} · symprec{' '}
                      {symprec.toExponential(0)} Å
                    </dd>
                  </div>
                  <div className="rounded border border-slate-200/80 bg-white px-2.5 py-2 sm:col-span-2 dark:border-slate-800 dark:bg-slate-900/80">
                    <dt className="text-[10px] uppercase text-slate-500 dark:text-slate-400">
                      Lattice Planes &amp; Vector Overlay
                    </dt>
                    <dd className="font-mono text-xs font-medium tabular-nums text-slate-900 dark:text-slate-100">
                      {planeRuleCount} plane{planeRuleCount === 1 ? '' : 's'} ·{' '}
                      {vectorField
                        ? `${vectorField.label} (${vectorEntryCount} vectors)`
                        : 'No vector field'}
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
              className="rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-rose-900 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
            >
              {activeSerialization.error}
            </div>
          )}

          {/* Read-only Live Output Preview */}
          {activeSerialization.ok && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  Preview ({previewInfo.totalLines} lines)
                </span>
                {previewInfo.isLong && (
                  <button
                    type="button"
                    onClick={() => setExpandedPreview((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-600 hover:text-sky-500 dark:text-sky-400"
                  >
                    {expandedPreview ? (
                      <>
                        <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                        Collapse preview
                      </>
                    ) : (
                      <>
                        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                        Expand all {previewInfo.totalLines} lines
                      </>
                    )}
                  </button>
                )}
              </div>
              <pre className="max-h-60 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
                {previewInfo.text}
              </pre>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            Close
          </button>
          <button
            type="button"
            disabled={!activeSerialization.ok}
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
                Copied!
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                Copy to Clipboard
              </>
            )}
          </button>
          <button
            type="button"
            disabled={!activeSerialization.ok}
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Download File
          </button>
        </div>
      </div>
    </div>
  );
}
