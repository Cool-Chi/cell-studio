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

export interface ExportModalProps {
  readonly structure: StructureState;
  readonly onExportSuccess: () => void;
  readonly onClose: () => void;
}

const PREVIEW_COLLAPSED_LINES = 40;

export function ExportModal({ structure, onExportSuccess, onClose }: ExportModalProps) {
  const [filename, setFilename] = useState('POSCAR');
  const [comment, setComment] = useState(structure.comment || 'CellStudio Structure');
  const [coordMode, setCoordMode] = useState<'Direct' | 'Cartesian'>('Direct');
  const [mergeSpecies, setMergeSpecies] = useState(true);
  const [speciesLabel, setSpeciesLabel] = useState<'rawLabel' | 'element'>('rawLabel');
  const [precision, setPrecision] = useState<number>(12);
  const [includeSelectiveDynamics, setIncludeSelectiveDynamics] = useState<boolean>(
    structure.hasSelectiveDynamics,
  );
  const [expandedPreview, setExpandedPreview] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const exportOutput = useMemo(() => {
    try {
      const result = writePoscar(
        { ...structure, comment },
        {
          coordMode,
          mergeSpecies,
          speciesLabel,
          precision,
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
    comment,
    coordMode,
    mergeSpecies,
    speciesLabel,
    precision,
    includeSelectiveDynamics,
  ]);

  const previewInfo = useMemo(() => {
    if (!exportOutput.ok) return { text: '', totalLines: 0, isLong: false };
    const lines = exportOutput.result.content.split('\n');
    // Remove trailing empty line caused by final LF for line count display
    const totalLines = lines.length > 0 && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;
    const isLong = totalLines > PREVIEW_COLLAPSED_LINES;
    const text =
      isLong && !expandedPreview
        ? `${lines.slice(0, PREVIEW_COLLAPSED_LINES).join('\n')}\n... (${totalLines - PREVIEW_COLLAPSED_LINES} more lines)`
        : exportOutput.result.content;
    return { text, totalLines, isLong };
  }, [exportOutput, expandedPreview]);

  const handleCopy = async () => {
    if (!exportOutput.ok) return;
    const content = exportOutput.result.content;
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
    if (!exportOutput.ok) return;
    const safeName = filename.trim() || 'POSCAR';
    // Explicitly use application/octet-stream so browsers never append .txt to extensionless POSCAR
    const blob = new Blob([exportOutput.result.content], {
      type: 'application/octet-stream',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = safeName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    onExportSuccess();
  };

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
              Export VASP POSCAR
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Unix LF · No BOM · Scale factor normalized to 1.0
            </p>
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

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {/* Top POTCAR Verification Banner */}
          {exportOutput.ok ? (
            <div
              role="status"
              className={`space-y-2 rounded-lg border p-3.5 ${
                exportOutput.result.speciesOrderChanged
                  ? 'border-amber-400 bg-amber-50 text-amber-950 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-100'
                  : 'border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-100'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-semibold">
                  {exportOutput.result.speciesOrderChanged ? (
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
                  {exportOutput.result.speciesOrderChanged ? 'Order Changed' : 'Matches Source'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 rounded bg-white/80 px-2.5 py-1.5 font-mono text-xs tabular-nums dark:bg-slate-950/60">
                <div>
                  <span className="text-[10px] font-sans uppercase text-slate-500 dark:text-slate-400">
                    Species Order
                  </span>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    {exportOutput.result.speciesOrder.join('  ')}
                  </div>
                </div>
                <div>
                  <span className="text-[10px] font-sans uppercase text-slate-500 dark:text-slate-400">
                    Counts
                  </span>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    {exportOutput.result.speciesCounts.join('  ')}
                  </div>
                </div>
              </div>

              {exportOutput.result.speciesOrderChanged && (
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
              {exportOutput.error}
            </div>
          )}

          {/* Export Options Grid */}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="block font-semibold text-slate-700 dark:text-slate-300">
                Filename
              </span>
              <input
                type="text"
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </label>

            <label className="space-y-1">
              <span className="block font-semibold text-slate-700 dark:text-slate-300">
                Comment (Line 1)
              </span>
              <input
                type="text"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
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
                  value={precision}
                  onChange={(e) => setPrecision(Number(e.target.value))}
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

          {/* Read-only POSCAR Preview */}
          {exportOutput.ok && (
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
            disabled={!exportOutput.ok}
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
            disabled={!exportOutput.ok}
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
