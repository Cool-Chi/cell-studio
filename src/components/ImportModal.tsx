import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { FileText, FolderOpen, Upload, X } from 'lucide-react';
import { SAMPLE_STRUCTURES, type SampleStructure } from '../viewer';
import type { ParseErrorState } from './WarningBanner';

export interface ImportModalProps {
  readonly open: boolean;
  readonly activeSampleId: string | null;
  readonly parseError: ParseErrorState | null;
  readonly xyzVacuumPadding: number;
  readonly onChangeXyzVacuumPadding: (value: number) => void;
  readonly onClose: () => void;
  readonly onLoadText: (content: string, sourceLabel: string) => boolean;
  readonly onSelectSample: (sampleId: string) => void;
}

export function ImportModal({
  open,
  activeSampleId,
  parseError,
  xyzVacuumPadding,
  onChangeXyzVacuumPadding,
  onClose,
  onLoadText,
  onSelectSample,
}: ImportModalProps) {
  const [pastedText, setPastedText] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setLocalError(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const readFileAndLoad = async (file: File) => {
    setLocalError(null);
    try {
      const content = await file.text();
      const ok = onLoadText(content, file.name || 'POSCAR');
      if (ok) {
        setPastedText('');
        onClose();
      }
    } catch {
      setLocalError('Failed to read the selected file.');
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      void readFileAndLoad(file);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void readFileAndLoad(file);
    }
  };

  const handlePasteSubmit = () => {
    setLocalError(null);
    if (!pastedText.trim()) {
      setLocalError('Paste POSCAR, CONTCAR, CIF, XYZ, or project JSON text before loading.');
      return;
    }
    const ok = onLoadText(pastedText, 'Pasted Input');
    if (ok) {
      setPastedText('');
      onClose();
    }
  };

  const handleSampleClick = (sample: SampleStructure) => {
    setLocalError(null);
    onSelectSample(sample.id);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h2 id="import-modal-title" className="text-base font-semibold tracking-tight">
            Load Crystal Structure or Project
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close import modal"
            className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Error feedback */}
          {(localError || parseError) && (
            <div
              role="alert"
              className="rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 dark:border-rose-800/80 dark:bg-rose-950/60 dark:text-rose-200"
            >
              <span className="font-semibold">
                {parseError?.lineNumber !== undefined
                  ? `Parse Error (Line ${parseError.lineNumber}): `
                  : 'Import Error: '}
              </span>
              <span>{localError ?? parseError?.message}</span>
            </div>
          )}

          {/* 1 & 2: File Picker (no accept restriction!) + Drag & Drop */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
            className={`flex flex-col items-center justify-center gap-2.5 rounded-lg border border-dashed px-4 py-5 text-center transition-colors ${
              dragOver
                ? 'border-sky-500 bg-sky-50/70 dark:border-sky-400 dark:bg-sky-950/30'
                : 'border-slate-300 bg-slate-50/80 dark:border-slate-700 dark:bg-slate-950/40'
            }`}
          >
            <Upload className="h-5 w-5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
            <div className="space-y-0.5">
              <p className="text-sm font-medium">
                Drop POSCAR, CONTCAR, CIF, XYZ, or .cellstudio.json here
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Auto-detects extensionless VASP files, CIF 1.1, Extended/Plain XYZ, and project archives
              </p>
            </div>
            {/* Intentionally NO `accept` attribute so extensionless POSCAR/CONTCAR files can be picked */}
            <input
              ref={fileInputRef}
              type="file"
              aria-label="Choose POSCAR, CONTCAR, CIF, XYZ, or project archive file"
              onChange={handleFileChange}
              className="sr-only"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
              Browse Local File
            </button>
          </div>

          {/* Non-Periodic XYZ Bounding-Box Vacuum Option */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950/40">
            <div className="space-y-0.5">
              <label
                htmlFor="xyz-vacuum-padding-input"
                className="font-semibold text-slate-700 dark:text-slate-200"
              >
                Non-Periodic XYZ Vacuum Padding (Å)
              </label>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Applied per side when generating an orthorhombic box for molecular XYZ files (min 10 Å)
              </p>
            </div>
            <input
              id="xyz-vacuum-padding-input"
              type="number"
              min={0}
              max={50}
              step={0.5}
              value={xyzVacuumPadding}
              onChange={(e) => {
                const parsed = Number(e.target.value);
                if (Number.isFinite(parsed) && parsed >= 0) {
                  onChangeXyzVacuumPadding(Math.min(50, parsed));
                }
              }}
              className="w-20 rounded-md border border-slate-300 bg-white px-2 py-1 text-right font-mono text-xs tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          {/* 3: Built-in Sample Structures */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-400">
              Built-in Demonstration Structures
            </h3>
            <div className="grid gap-2 sm:grid-cols-3">
              {SAMPLE_STRUCTURES.map((sample) => {
                const isActive = activeSampleId === sample.id;
                return (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => handleSampleClick(sample)}
                    className={`flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                      isActive
                        ? 'border-sky-500 bg-sky-50 dark:border-sky-500 dark:bg-sky-950/40'
                        : 'border-slate-200 bg-slate-50/70 hover:border-slate-300 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950/40 dark:hover:border-slate-700 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {sample.name}
                    </span>
                    <span className="text-[11px] font-mono text-sky-700 dark:text-sky-400">
                      {sample.formula}
                    </span>
                    <span className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                      {sample.description}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 4: Raw Text Paste */}
          <section className="space-y-2">
            <label
              htmlFor="poscar-paste-input"
              className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400"
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              Paste POSCAR / CONTCAR / CIF / XYZ / Project JSON
            </label>
            <textarea
              id="poscar-paste-input"
              rows={6}
              value={pastedText}
              onChange={(e) => setPastedText(e.target.value)}
              placeholder="Paste VASP POSCAR/CONTCAR, CIF 1.1 (data_...), XYZ / Extended XYZ, or .cellstudio.json content..."
              className="w-full rounded-lg border border-slate-300 bg-slate-50 p-3 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/30 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-600"
            />
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handlePasteSubmit}
                className="rounded-md bg-sky-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-sky-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 whitespace-nowrap"
              >
                Parse &amp; Load
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
