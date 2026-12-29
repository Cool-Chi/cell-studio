import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  GitCompareArrows,
  Magnet,
  Table2,
  Trash2,
  Upload,
} from 'lucide-react';
import { parsePoscar, type StructureState, type Vec3 } from '../core';
import { useCopyFeedback } from '../hooks/useCopyFeedback';
import { useI18n } from '../i18n';
import { deserializeProjectArchive, detectImportFormat, parseCif, parseXyz } from '../io';
import {
  computeRelaxationDiff,
  DEFAULT_VECTOR_OVERLAY_SETTINGS,
  formatMagmomString,
  parseMagmomString,
  parseVectorTable,
  type VectorColorMode,
  type VectorFieldData,
  type VectorOriginMode,
  type VectorOverlaySettings,
  type ViewerSettings,
} from '../viewer';
import {
  Button,
  SectionHeader,
  SegmentedControl,
  SliderField,
  Switch,
  type SegmentedControlOption,
} from './ui';

export interface VectorOverlaySectionProps {
  readonly structure: StructureState;
  readonly settings: ViewerSettings;
  readonly selectedAtomIds: ReadonlySet<string>;
  readonly vectorField: VectorFieldData | null;
  readonly renderedVectorCount: number;
  readonly maxMagnitude: number;
  readonly xyzVacuumPadding: number;
  readonly onUpdateSettings: (patch: Partial<ViewerSettings>) => void;
  readonly onChangeVectorField: (next: VectorFieldData | null) => void;
  readonly hideHeader?: boolean;
}

type VectorInputTab = 'magmom' | 'table' | 'diff';

interface DiffSummary {
  readonly filename: string;
  readonly maxDisplacement: number;
  readonly rmsDisplacement: number;
  readonly latticeChanged: boolean;
}

export function VectorOverlaySection({
  structure,
  settings,
  selectedAtomIds,
  vectorField,
  renderedVectorCount,
  maxMagnitude,
  xyzVacuumPadding,
  onUpdateSettings,
  onChangeVectorField,
  hideHeader = false,
}: VectorOverlaySectionProps) {
  const { t } = useI18n();
  const overlay: VectorOverlaySettings = settings.vectorOverlay ?? DEFAULT_VECTOR_OVERLAY_SETTINGS;

  const sourceTabOptions: readonly SegmentedControlOption<VectorInputTab>[] = [
    {
      value: 'magmom',
      label: t('vectors.tabMagmom'),
      icon: <Magnet className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    },
    {
      value: 'table',
      label: t('vectors.tabTable'),
      icon: <Table2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    },
    {
      value: 'diff',
      label: t('vectors.tabDiff'),
      icon: <GitCompareArrows className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    },
  ];

  const originModeOptions: readonly SegmentedControlOption<VectorOriginMode>[] = [
    { value: 'atom', label: t('vectors.originAtom') },
    { value: 'centered', label: t('vectors.originCentered') },
  ];

  const colorModeOptions: readonly SegmentedControlOption<VectorColorMode>[] = [
    { value: 'uniform', label: t('vectors.colorUniform') },
    { value: 'magnitude', label: t('vectors.colorMagnitude') },
    { value: 'sign-z', label: t('vectors.colorSignZ') },
  ];

  const [inputTab, setInputTab] = useState<VectorInputTab>('magmom');
  const [nonCollinear, setNonCollinear] = useState(false);
  const [magmomText, setMagmomText] = useState('');
  const [customAssignZ, setCustomAssignZ] = useState('3.0');
  const [tableText, setTableText] = useState('');
  const [tableLabel, setTableLabel] = useState(() => t('vectors.defaultLabel'));
  const [tableUnit, setTableUnit] = useState('a.u.');
  const [diffSummary, setDiffSummary] = useState<DiffSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { copied: copiedMagmom, copy: copyMagmomText } = useCopyFeedback();

  const diffFileInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef<boolean>(true);
  const diffSeqRef = useRef<number>(0);
  const structureRef = useRef<StructureState>(structure);
  structureRef.current = structure;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      diffSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    diffSeqRef.current += 1;
  }, [structure]);

  const updateOverlay = (patch: Partial<VectorOverlaySettings>) => {
    onUpdateSettings({
      vectorOverlay: {
        ...overlay,
        ...patch,
      },
    });
  };

  const handleApplyMagmom = (e: FormEvent) => {
    e.preventDefault();
    diffSeqRef.current += 1;
    setError(null);
    try {
      const parsed = parseMagmomString(magmomText, structure.atoms, {
        nonCollinear,
        axis: 'z',
      });
      setDiffSummary(null);
      onChangeVectorField(parsed);
      updateOverlay({ enabled: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('vectors.errMagmom'));
    }
  };

  const handleQuickAssignSelected = (mz: number) => {
    if (selectedAtomIds.size === 0 || !Number.isFinite(mz)) return;
    diffSeqRef.current += 1;
    setError(null);
    const nextMap: Record<string, Vec3> = vectorField ? { ...vectorField.vectorsByAtomId } : {};
    for (const id of selectedAtomIds) {
      nextMap[id] = [0, 0, mz === 0 ? 0 : mz];
    }
    const nextField: VectorFieldData = {
      label: vectorField?.label ?? 'MAGMOM',
      unit: vectorField?.unit ?? 'μB',
      vectorsByAtomId: nextMap,
    };
    setDiffSummary(null);
    onChangeVectorField(nextField);
    setMagmomText(formatMagmomString(structure.atoms, nextField, nonCollinear));
    updateOverlay({ enabled: true });
  };

  const handleCopyMagmom = async () => {
    if (!vectorField) return;
    const content = formatMagmomString(structure.atoms, vectorField, nonCollinear);
    await copyMagmomText(content);
  };

  const handleApplyTable = (e: FormEvent) => {
    e.preventDefault();
    diffSeqRef.current += 1;
    setError(null);
    try {
      const parsed = parseVectorTable(tableText, structure.atoms, {
        label: tableLabel.trim() || t('vectors.defaultLabel'),
        unit: tableUnit.trim() || 'a.u.',
      });
      setDiffSummary(null);
      onChangeVectorField(parsed);
      updateOverlay({ enabled: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('vectors.errTable'));
    }
  };

  const handleDiffFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const seq = ++diffSeqRef.current;
    const reqStructure = structureRef.current;
    setError(null);
    try {
      const text = await file.text();
      if (
        !mountedRef.current ||
        diffSeqRef.current !== seq ||
        structureRef.current !== reqStructure
      ) {
        return;
      }

      const format = detectImportFormat(text, file.name);
      let target: StructureState;

      if (format === 'project') {
        const { archive } = deserializeProjectArchive(text);
        target = archive.structure.current;
      } else if (format === 'cif') {
        target = parseCif(text).structure;
      } else if (format === 'xyz') {
        target = parseXyz(text, { vacuumPadding: xyzVacuumPadding }).structure;
      } else {
        target = parsePoscar(text);
      }

      const diff = computeRelaxationDiff(reqStructure, target);
      if (
        !mountedRef.current ||
        diffSeqRef.current !== seq ||
        structureRef.current !== reqStructure
      ) {
        return;
      }

      setDiffSummary({
        filename: file.name,
        maxDisplacement: diff.maxDisplacement,
        rmsDisplacement: diff.rmsDisplacement,
        latticeChanged: diff.latticeChanged,
      });
      onChangeVectorField(diff.field);
      updateOverlay({
        enabled: true,
        originMode: 'atom',
        colorMode: 'magnitude',
      });
    } catch (err) {
      if (
        !mountedRef.current ||
        diffSeqRef.current !== seq ||
        structureRef.current !== reqStructure
      ) {
        return;
      }
      setError(
        err instanceof Error
          ? err.message
          : t('vectors.errDiff'),
      );
    }
  };

  const handleClearField = () => {
    diffSeqRef.current += 1;
    setError(null);
    setDiffSummary(null);
    onChangeVectorField(null);
    updateOverlay({ enabled: false });
  };

  return (
    <div className="space-y-3">
      {!hideHeader && (
        <SectionHeader
          title={t('vectors.title')}
          action={
            <span className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
              {vectorField
                ? t('vectors.shownCount', { count: renderedVectorCount })
                : t('vectors.none')}
            </span>
          }
        />
      )}

      {/* Main visibility toggle */}
      <Switch
        size="sm"
        label={t('vectors.showVectors')}
        checked={overlay.enabled}
        disabled={!vectorField}
        onChange={(checked) => updateOverlay({ enabled: checked })}
      />

      {/* Active field flat summary */}
      {vectorField && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-[var(--color-surface-subtle)] px-3 py-2">
          <div className="min-w-0">
            <div className="truncate text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
              {vectorField.label}
            </div>
            <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
              max |v| = {maxMagnitude.toFixed(3)} {vectorField.unit}
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleClearField}
            aria-label={t('vectors.clearAria')}
            className="min-h-7! px-2! text-[var(--color-danger)] hover:bg-[var(--color-danger-subtle)] hover:text-[var(--color-danger)]"
          >
            <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t('common.clear')}</span>
          </Button>
        </div>
      )}

      {/* Source segmented selector */}
      <SegmentedControl
        options={sourceTabOptions}
        value={inputTab}
        onChange={(nextTab) => {
          setInputTab(nextTab);
          setError(null);
        }}
        ariaLabel={t('vectors.sourceAria')}
        size="sm"
        className="flex w-full [&>button]:px-1.5! [&>button:nth-child(1)]:flex-1 [&>button:nth-child(2)]:flex-1 [&>button:nth-child(3)]:flex-[1.5]"
      />

      {/* MAGMOM sub-tab */}
      {inputTab === 'magmom' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <Switch
                size="sm"
                label={t('vectors.nonCollinear')}
                checked={nonCollinear}
                onChange={setNonCollinear}
              />
            </div>
            <span className="shrink-0 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
              {t('vectors.valsCount', {
                count: nonCollinear ? structure.atoms.length * 3 : structure.atoms.length,
              })}
            </span>
          </div>

          <form onSubmit={handleApplyMagmom} className="space-y-2">
            <textarea
              rows={2}
              value={magmomText}
              onChange={(e) => setMagmomText(e.target.value)}
              placeholder={
                nonCollinear
                  ? t('vectors.magmomPlaceholderNonCollinear')
                  : t('vectors.magmomPlaceholderCollinear', { count: structure.atoms.length })
              }
              aria-label={t('vectors.magmomAria')}
              className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 py-2 font-mono text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
            />
            <div className="flex items-center gap-2">
              <Button type="submit" variant="primary" size="sm" className="flex-1">
                <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('vectors.applyMagmom')}</span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={!vectorField}
                onClick={() => void handleCopyMagmom()}
                title={t('vectors.copyIncarTitle')}
              >
                {copiedMagmom ? (
                  <>
                    <Check
                      className="h-3.5 w-3.5 shrink-0 text-[var(--color-success)]"
                      aria-hidden="true"
                    />
                    <span>{t('common.copied')}</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{t('vectors.incarBtn')}</span>
                  </>
                )}
              </Button>
            </div>
          </form>

          {/* Quick assign to selected atoms */}
          <div className="space-y-2 rounded-lg bg-[var(--color-surface-subtle)] p-2.5">
            <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
              {t('vectors.quickAssignTitle', { count: selectedAtomIds.size })}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {[5, -5, 0].map((val) => (
                <Button
                  key={val}
                  variant="secondary"
                  size="sm"
                  disabled={selectedAtomIds.size === 0}
                  onClick={() => handleQuickAssignSelected(val)}
                  className="min-h-7! px-2.5! tabular-nums"
                >
                  {val > 0 ? `+${val}` : String(val)}
                </Button>
              ))}
              <input
                type="number"
                inputMode="decimal"
                step={0.5}
                value={customAssignZ}
                onChange={(e) => setCustomAssignZ(e.target.value)}
                aria-label={t('vectors.customZAria')}
                className="h-7 w-16 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-1.5 text-right text-[length:var(--text-sm)] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
              />
              <Button
                variant="secondary"
                size="sm"
                disabled={selectedAtomIds.size === 0 || !Number.isFinite(Number(customAssignZ))}
                onClick={() => handleQuickAssignSelected(Number(customAssignZ))}
                className="min-h-7! px-2.5!"
              >
                {t('vectors.set')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Vector Table sub-tab */}
      {inputTab === 'table' && (
        <form onSubmit={handleApplyTable} className="space-y-2.5">
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={tableLabel}
              onChange={(e) => setTableLabel(e.target.value)}
              placeholder={t('vectors.labelPlaceholder')}
              aria-label={t('vectors.labelAria')}
              className="h-8 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 text-[length:var(--text-sm)] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
            />
            <input
              type="text"
              value={tableUnit}
              onChange={(e) => setTableUnit(e.target.value)}
              placeholder={t('vectors.unitPlaceholder')}
              aria-label={t('vectors.unitAria')}
              className="h-8 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 text-[length:var(--text-sm)] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
            />
          </div>
          <textarea
            rows={4}
            value={tableText}
            onChange={(e) => setTableText(e.target.value)}
            placeholder={t('vectors.tablePlaceholder', { count: structure.atoms.length })}
            aria-label={t('vectors.tableAria')}
            className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 py-2 font-mono text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
          />
          <Button type="submit" variant="primary" size="sm" fullWidth>
            <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t('vectors.applyTable')}</span>
          </Button>
        </form>
      )}

      {/* Relaxation Diff sub-tab */}
      {inputTab === 'diff' && (
        <div className="space-y-2.5">
          <p className="text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text-muted)]">
            {t('vectors.diffHint', { count: structure.atoms.length })}
          </p>
          {/* Intentionally NO accept attribute so mobile OS file pickers allow extensionless CONTCAR/POSCAR */}
          <input
            ref={diffFileInputRef}
            type="file"
            onChange={(e) => void handleDiffFileSelected(e)}
            className="hidden"
          />
          <Button
            variant="secondary"
            size="sm"
            fullWidth
            onClick={() => diffFileInputRef.current?.click()}
          >
            <Upload className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent)]" aria-hidden="true" />
            <span>{t('vectors.compareBtn')}</span>
          </Button>

          {diffSummary && (
            <div className="space-y-2 rounded-lg bg-[var(--color-surface-subtle)] p-3 text-[length:var(--text-sm)] leading-[1.4] tabular-nums">
              <div className="truncate text-[var(--color-text-muted)]">
                {t('vectors.vsFile', { filename: diffSummary.filename })}
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[var(--color-text-muted)]">{t('vectors.maxDr')}</span>
                <span className="font-semibold text-[var(--color-text)]">
                  {diffSummary.maxDisplacement.toFixed(4)} Å
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[var(--color-text-muted)]">{t('vectors.rmsDr')}</span>
                <span className="font-semibold text-[var(--color-text)]">
                  {diffSummary.rmsDisplacement.toFixed(4)} Å
                </span>
              </div>
              {diffSummary.latticeChanged && (
                <div className="flex items-start gap-2 rounded-md bg-[var(--color-warning-subtle)] px-2.5 py-2 text-[var(--color-warning)]">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('vectors.latticeChanged')}</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-md bg-[var(--color-danger-subtle)] px-3 py-2 text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-danger)]"
        >
          {error}
        </div>
      )}

      {/* Visual style controls */}
      {vectorField && (
        <div className="space-y-3 border-t border-[var(--color-border)] pt-3">
          <SliderField
            id="vector-scale-slider"
            label={t('vectors.arrowScale')}
            min={0.1}
            max={20}
            step={0.1}
            value={Math.max(0.1, Math.min(20, overlay.scale))}
            formatValue={(v) => `${v.toFixed(1)}×`}
            onChange={(val) => updateOverlay({ scale: val })}
          />

          <label className="flex items-center justify-between gap-2">
            <span className="text-[length:var(--text-body)] font-medium text-[var(--color-text)]">
              {t('vectors.minMagnitude')}
            </span>
            <input
              type="number"
              inputMode="decimal"
              min={0}
              step={0.01}
              value={overlay.minMagnitude}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= 0) {
                  updateOverlay({ minMagnitude: v });
                }
              }}
              className="h-8 w-22 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 text-right text-[length:var(--text-sm)] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
            />
          </label>

          {/* Origin mode */}
          <div className="space-y-1.5">
            <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
              {t('vectors.arrowOrigin')}
            </span>
            <SegmentedControl
              options={originModeOptions}
              value={overlay.originMode}
              onChange={(originMode) => updateOverlay({ originMode })}
              ariaLabel={t('vectors.originAria')}
              size="sm"
              fullWidth
            />
          </div>

          {/* Color mode */}
          <div className="space-y-2">
            <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
              {t('vectors.colorMode')}
            </span>
            <SegmentedControl
              options={colorModeOptions}
              value={overlay.colorMode}
              onChange={(colorMode) => updateOverlay({ colorMode })}
              ariaLabel={t('vectors.colorModeAria')}
              size="sm"
              fullWidth
              className="[&>button]:px-2!"
            />

            {overlay.colorMode === 'uniform' && (
              <label className="flex items-center justify-between pt-0.5">
                <span className="text-[length:var(--text-sm)] text-[var(--color-text-muted)]">
                  {t('vectors.arrowColor')}
                </span>
                <input
                  type="color"
                  value={overlay.uniformColorHex}
                  onChange={(e) => updateOverlay({ uniformColorHex: e.target.value })}
                  className="h-7 w-12 cursor-pointer rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] p-0.5"
                />
              </label>
            )}

            {overlay.colorMode === 'sign-z' && (
              <div className="grid grid-cols-2 gap-3 pt-0.5">
                <label className="flex items-center justify-between gap-2">
                  <span className="text-[length:var(--text-sm)] text-[var(--color-text-muted)] tabular-nums">
                    {t('vectors.zUp')}
                  </span>
                  <input
                    type="color"
                    value={overlay.positiveColorHex}
                    onChange={(e) => updateOverlay({ positiveColorHex: e.target.value })}
                    className="h-7 w-10 cursor-pointer rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] p-0.5"
                  />
                </label>
                <label className="flex items-center justify-between gap-2">
                  <span className="text-[length:var(--text-sm)] text-[var(--color-text-muted)] tabular-nums">
                    {t('vectors.zDown')}
                  </span>
                  <input
                    type="color"
                    value={overlay.negativeColorHex}
                    onChange={(e) => updateOverlay({ negativeColorHex: e.target.value })}
                    className="h-7 w-10 cursor-pointer rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] p-0.5"
                  />
                </label>
              </div>
            )}

            {overlay.colorMode === 'magnitude' && (
              <div className="space-y-1 pt-0.5">
                <div
                  className="h-2 w-full rounded-full"
                  style={{
                    background: 'linear-gradient(90deg, #3B82F6 0%, #22C55E 50%, #EF4444 100%)',
                  }}
                />
                <div className="flex justify-between text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
                  <span>0</span>
                  <span>
                    {maxMagnitude.toFixed(2)} {vectorField.unit}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
