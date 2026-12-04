import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { FileText, FolderOpen, Upload } from 'lucide-react';
import { SAMPLE_STRUCTURES, type SampleStructure } from '../viewer';
import { Button, ModalShell, SectionHeader } from './ui';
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
    if (open) {
      setLocalError(null);
      setDragOver(false);
    }
  }, [open]);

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
    <ModalShell
      open={open}
      onClose={onClose}
      title="Load crystal structure or project"
      size="lg"
      closeLabel="Close import dialog"
      secondaryActions={
        <Button variant="secondary" size="md" onClick={onClose}>
          Close
        </Button>
      }
      primaryAction={
        <Button
          variant="primary"
          size="md"
          disabled={!pastedText.trim()}
          onClick={handlePasteSubmit}
        >
          Parse and load
        </Button>
      }
      bodyClassName="space-y-5"
    >
      {/* Error feedback */}
      {(localError || parseError) && (
        <div
          role="alert"
          className="rounded-lg border border-[var(--color-danger)]/40 bg-[var(--color-danger-subtle)] px-3.5 py-2.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-danger)]"
        >
          <span className="font-semibold">
            {parseError?.lineNumber !== undefined
              ? `Parse error (line ${parseError.lineNumber}): `
              : 'Import error: '}
          </span>
          <span>{localError ?? parseError?.message}</span>
        </div>
      )}

      {/* File Picker (no accept restriction!) & Drag/Drop */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        className={`flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed px-4 py-5 text-center transition-[border-color,background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] ${
          dragOver
            ? 'border-[var(--color-accent)] bg-[var(--color-accent-subtle)]'
            : 'border-[var(--color-border-strong)] bg-[var(--color-surface-subtle)]'
        }`}
      >
        <Upload className="h-5 w-5 text-[var(--color-text-muted)]" aria-hidden="true" />
        <div className="space-y-1">
          <p className="text-[length:var(--text-body)] font-medium leading-[1.5] text-[var(--color-text)]">
            Drop POSCAR, CONTCAR, CIF, XYZ, or .cellstudio.json here
          </p>
          <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
            Auto-detects extensionless VASP files, CIF 1.1, Extended or plain XYZ, and project archives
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
        <Button
          variant="secondary"
          size="sm"
          onClick={() => fileInputRef.current?.click()}
        >
          <FolderOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Browse local file</span>
        </Button>
      </div>

      {/* Non-Periodic XYZ Bounding-Box Vacuum Option */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[var(--color-surface-subtle)] px-3.5 py-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          <label
            htmlFor="xyz-vacuum-padding-input"
            className="block text-[length:var(--text-body)] font-medium leading-[1.5] text-[var(--color-text)]"
          >
            Non-periodic XYZ vacuum padding (Å)
          </label>
          <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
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
          className="h-8 w-24 shrink-0 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 text-right text-[length:var(--text-body)] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
        />
      </div>

      {/* Built-in Demonstration Structures */}
      <section className="space-y-2.5">
        <SectionHeader title="Built-in demonstration structures" />
        <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
          {SAMPLE_STRUCTURES.map((sample) => {
            const isActive = activeSampleId === sample.id;
            return (
              <button
                key={sample.id}
                type="button"
                onClick={() => handleSampleClick(sample)}
                className={`flex w-full flex-col items-start gap-0.5 px-3 py-2.5 text-left transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)] ${
                  isActive
                    ? 'bg-[var(--color-accent-subtle)]'
                    : 'bg-transparent hover:bg-[var(--color-surface-hover)]'
                }`}
              >
                <div className="flex w-full items-baseline justify-between gap-3">
                  <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
                      {sample.name}
                    </span>
                    <span className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-accent)]">
                      {sample.formula}
                    </span>
                  </div>
                  {isActive && (
                    <span className="shrink-0 text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-accent)]">
                      Active
                    </span>
                  )}
                </div>
                <span className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                  {sample.description}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Raw Text Paste */}
      <section className="space-y-2.5">
        <SectionHeader title="Paste raw structure or project text" />
        <label
          htmlFor="poscar-paste-input"
          className="flex items-center gap-1.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
        >
          <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Supports POSCAR, CONTCAR, CIF 1.1, XYZ / Extended XYZ, or .cellstudio.json</span>
        </label>
        <textarea
          id="poscar-paste-input"
          rows={6}
          value={pastedText}
          onChange={(e) => setPastedText(e.target.value)}
          placeholder="Paste VASP POSCAR/CONTCAR, CIF 1.1 (data_...), XYZ / Extended XYZ, or .cellstudio.json content..."
          className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3 font-mono text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
        />
      </section>
    </ModalShell>
  );
}
