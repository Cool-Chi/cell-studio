import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { FileText, FolderOpen, Upload } from 'lucide-react';
import { useI18n } from '../i18n';
import type { ImportTarget } from '../hooks';
import { SAMPLE_STRUCTURES, type SampleStructure } from '../viewer';
import {
  Button,
  ModalShell,
  SectionHeader,
  SegmentedControl,
  type SegmentedControlOption,
} from './ui';
import type { ParseErrorState } from './WarningBanner';

export interface ImportModalProps {
  readonly open: boolean;
  readonly activeSampleId: string | null;
  readonly parseError: ParseErrorState | null;
  readonly xyzVacuumPadding: number;
  readonly importTarget: ImportTarget;
  readonly canAddTab: boolean;
  readonly maxTabs: number;
  readonly onChangeImportTarget: (target: ImportTarget) => void;
  readonly onChangeXyzVacuumPadding: (value: number) => void;
  readonly onClose: () => void;
  readonly onLoadText: (
    content: string,
    sourceLabel: string,
    target: ImportTarget,
  ) => boolean;
  readonly onSelectSample: (sampleId: string, target: ImportTarget) => boolean;
}

type LocalImportErrorKey = 'importModal.errReadFile' | 'importModal.errEmptyPaste';

export function ImportModal({
  open,
  activeSampleId,
  parseError,
  xyzVacuumPadding,
  importTarget,
  canAddTab,
  maxTabs,
  onChangeImportTarget,
  onChangeXyzVacuumPadding,
  onClose,
  onLoadText,
  onSelectSample,
}: ImportModalProps) {
  const { t } = useI18n();
  const [pastedText, setPastedText] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [localErrorKey, setLocalErrorKey] = useState<LocalImportErrorKey | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const effectiveTarget: ImportTarget =
    importTarget === 'new-tab' && !canAddTab ? 'replace' : importTarget;

  const targetOptions: readonly SegmentedControlOption<ImportTarget>[] = [
    {
      value: 'new-tab',
      label: t('importModal.targetNewTab'),
      disabled: !canAddTab,
      title: canAddTab
        ? t('importModal.targetNewTabTitle')
        : t('importModal.targetLimitHint', { max: maxTabs }),
    },
    {
      value: 'replace',
      label: t('importModal.targetReplace'),
      title: t('importModal.targetReplaceTitle'),
    },
  ];

  useEffect(() => {
    if (open) {
      setLocalErrorKey(null);
      setDragOver(false);
    }
  }, [open]);

  const localError = localErrorKey ? t(localErrorKey) : null;

  const getSampleCopy = (sample: SampleStructure) => {
    if (sample.id === 'cspbbr3') {
      return {
        name: t('importModal.sample.cspbbr3.name'),
        description: t('importModal.sample.cspbbr3.desc'),
      };
    }
    if (sample.id === 'mg-hcp') {
      return {
        name: t('importModal.sample.mghcp.name'),
        description: t('importModal.sample.mghcp.desc'),
      };
    }
    if (sample.id === 'catio3-triclinic') {
      return {
        name: t('importModal.sample.catio3.name'),
        description: t('importModal.sample.catio3.desc'),
      };
    }
    return { name: sample.name, description: sample.description };
  };

  const readFileAndLoad = async (file: File) => {
    setLocalErrorKey(null);
    try {
      const content = await file.text();
      const ok = onLoadText(content, file.name || 'POSCAR', effectiveTarget);
      if (ok) {
        setPastedText('');
        onClose();
      }
    } catch {
      setLocalErrorKey('importModal.errReadFile');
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
    setLocalErrorKey(null);
    if (!pastedText.trim()) {
      setLocalErrorKey('importModal.errEmptyPaste');
      return;
    }
    const ok = onLoadText(pastedText, 'Pasted Input', effectiveTarget);
    if (ok) {
      setPastedText('');
      onClose();
    }
  };

  const handleSampleClick = (sample: SampleStructure) => {
    setLocalErrorKey(null);
    const ok = onSelectSample(sample.id, effectiveTarget);
    if (ok) {
      onClose();
    }
  };

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title={t('importModal.title')}
      size="lg"
      isTextInput
      closeLabel={t('importModal.closeLabel')}
      secondaryActions={
        <Button variant="secondary" size="md" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
      primaryAction={
        <Button
          variant="primary"
          size="md"
          disabled={!pastedText.trim()}
          onClick={handlePasteSubmit}
        >
          {t('importModal.parseAndLoad')}
        </Button>
      }
      bodyClassName="space-y-5"
    >
      {/* Open Target Selector: New tab vs Replace current */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            id="import-target-label"
            className="text-[length:var(--text-body)] font-medium leading-[1.5] text-[var(--color-text)]"
          >
            {t('importModal.targetLabel')}
          </span>
          <SegmentedControl
            options={targetOptions}
            value={effectiveTarget}
            onChange={onChangeImportTarget}
            ariaLabelledBy="import-target-label"
            size="sm"
          />
        </div>
        {!canAddTab && (
          <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-warning)]">
            {t('importModal.targetLimitHint', { max: maxTabs })}
          </p>
        )}
      </div>

      {/* Error feedback */}
      {(localError || parseError) && (
        <div
          role="alert"
          className="rounded-lg border border-[var(--color-danger)]/40 bg-[var(--color-danger-subtle)] px-3.5 py-2.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-danger)]"
        >
          <span className="font-semibold">
            {!localError && parseError?.lineNumber !== undefined
              ? t('importModal.parseErrorWithLine', { line: parseError.lineNumber })
              : t('importModal.importErrorPrefix')}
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
            {t('importModal.dropTitle')}
          </p>
          <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
            {t('importModal.dropDesc')}
          </p>
        </div>
        {/* Intentionally NO `accept` attribute so extensionless POSCAR/CONTCAR files can be picked */}
        <input
          ref={fileInputRef}
          type="file"
          aria-label={t('importModal.fileInputAria')}
          onChange={handleFileChange}
          className="sr-only"
        />
        <Button
          variant="secondary"
          size="sm"
          onClick={() => fileInputRef.current?.click()}
        >
          <FolderOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{t('importModal.browseFile')}</span>
        </Button>
      </div>

      {/* Non-Periodic XYZ Bounding-Box Vacuum Option */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[var(--color-surface-subtle)] px-3.5 py-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          <label
            htmlFor="xyz-vacuum-padding-input"
            className="block text-[length:var(--text-body)] font-medium leading-[1.5] text-[var(--color-text)]"
          >
            {t('importModal.xyzVacuumLabel')}
          </label>
          <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
            {t('importModal.xyzVacuumDesc')}
          </p>
        </div>
        <input
          id="xyz-vacuum-padding-input"
          type="number"
          inputMode="decimal"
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
        <SectionHeader title={t('importModal.samplesTitle')} />
        <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
          {SAMPLE_STRUCTURES.map((sample) => {
            const isActive = activeSampleId === sample.id;
            const copy = getSampleCopy(sample);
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
                      {copy.name}
                    </span>
                    <span className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-accent)]">
                      {sample.formula}
                    </span>
                  </div>
                  {isActive && (
                    <span className="shrink-0 text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-accent)]">
                      {t('importModal.sampleActive')}
                    </span>
                  )}
                </div>
                <span className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                  {copy.description}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Raw Text Paste */}
      <section className="space-y-2.5">
        <SectionHeader title={t('importModal.pasteTitle')} />
        <label
          htmlFor="poscar-paste-input"
          className="flex items-center gap-1.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
        >
          <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{t('importModal.pasteLabel')}</span>
        </label>
        <textarea
          id="poscar-paste-input"
          rows={6}
          value={pastedText}
          onChange={(e) => setPastedText(e.target.value)}
          placeholder={t('importModal.pastePlaceholder')}
          className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3 font-mono text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
        />
      </section>
    </ModalShell>
  );
}
