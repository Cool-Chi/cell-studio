import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { StructureState } from '../core';
import {
  buildSlab,
  detectSlabTerminations,
  estimateSlabPreview,
  type SlabBuildParams,
  type SlabBuildResult,
  type SlabFixBottomMode,
  type SlabTerminationCandidate,
} from '../editor';
import { useI18n } from '../i18n';
import {
  Button,
  ModalShell,
  SectionHeader,
  SegmentedControl,
  Switch,
  type SegmentedControlOption,
} from './ui';

export interface SlabBuilderModalProps {
  readonly open?: boolean;
  readonly structure: StructureState;
  readonly onConfirm: (
    result: SlabBuildResult,
    params: SlabBuildParams,
    disableBonds: boolean,
  ) => void;
  readonly onClose: () => void;
}

const SLAB_HKL_PRESETS: readonly {
  readonly label: string;
  readonly hkl: readonly [number, number, number];
}[] = [
  { label: '(001)', hkl: [0, 0, 1] },
  { label: '(100)', hkl: [1, 0, 0] },
  { label: '(110)', hkl: [1, 1, 0] },
  { label: '(111)', hkl: [1, 1, 1] },
];

const INPUT_CLASS =
  'h-9 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 text-[length:var(--text-body)] leading-[1.5] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]';

export function SlabBuilderModal({
  open = true,
  structure,
  onConfirm,
  onClose,
}: SlabBuilderModalProps) {
  const { t } = useI18n();
  const [hDraft, setHDraft] = useState('0');
  const [kDraft, setKDraft] = useState('0');
  const [lDraft, setLDraft] = useState('1');
  const [layersDraft, setLayersDraft] = useState('3');
  const [vacuumDraft, setVacuumDraft] = useState('15.0');
  const [orthogonalizeC, setOrthogonalizeC] = useState(true);
  const [centerSlab, setCenterSlab] = useState(true);
  const [terminationShiftDraft, setTerminationShiftDraft] = useState('0');
  const [fixBottomMode, setFixBottomMode] = useState<SlabFixBottomMode>('none');
  const [fixBottomValueDraft, setFixBottomValueDraft] = useState('0.5');
  const [disableBondsForHeavy, setDisableBondsForHeavy] = useState(true);
  const [submitErrorState, setSubmitErrorState] = useState<{
    readonly message: string | null;
  } | null>(null);

  const slabHklOptions = useMemo<readonly SegmentedControlOption<string>[]>(
    () =>
      SLAB_HKL_PRESETS.map((p) => ({
        value: p.label,
        label: p.label,
        ariaLabel: t('slabModal.hklPresetAria', { label: p.label }),
      })),
    [t],
  );

  const fixBottomOptions = useMemo<readonly SegmentedControlOption<SlabFixBottomMode>[]>(
    () => [
      { value: 'none', label: t('slabModal.fixNone') },
      { value: 'layers-fraction', label: t('slabModal.fixFraction') },
      { value: 'thickness-angstrom', label: t('slabModal.fixThickness') },
    ],
    [t],
  );

  const parsedHkl: readonly [number, number, number] = useMemo(
    () => [Number(hDraft), Number(kDraft), Number(lDraft)],
    [hDraft, kDraft, lDraft],
  );

  const activePresetLabel = useMemo(() => {
    const match = SLAB_HKL_PRESETS.find(
      (p) =>
        p.hkl[0] === parsedHkl[0] && p.hkl[1] === parsedHkl[1] && p.hkl[2] === parsedHkl[2],
    );
    return match?.label ?? '';
  }, [parsedHkl]);

  const parsedLayers = Number(layersDraft);
  const parsedVacuum = Number(vacuumDraft);
  const parsedShift = Number(terminationShiftDraft);
  const parsedFixVal = Number(fixBottomValueDraft);

  const estimate = useMemo(
    () => estimateSlabPreview(structure, parsedHkl, parsedLayers, orthogonalizeC),
    [structure, parsedHkl, parsedLayers, orthogonalizeC],
  );

  useEffect(() => {
    if (estimate.isHeavy) {
      setDisableBondsForHeavy(true);
    }
  }, [estimate.isHeavy]);

  const terminations: readonly SlabTerminationCandidate[] = useMemo(() => {
    if (!estimate.isValid) return [];
    try {
      return detectSlabTerminations(structure, parsedHkl, orthogonalizeC);
    } catch {
      return [];
    }
  }, [structure, parsedHkl, orthogonalizeC, estimate.isValid]);

  const buildParams: SlabBuildParams | null = useMemo(() => {
    if (!estimate.isValid) return null;
    if (!Number.isFinite(parsedVacuum) || parsedVacuum < 0) return null;
    if (!Number.isFinite(parsedShift)) return null;
    if (fixBottomMode !== 'none' && (!Number.isFinite(parsedFixVal) || parsedFixVal < 0)) {
      return null;
    }
    if (fixBottomMode === 'layers-fraction' && parsedFixVal > 1) {
      return null;
    }

    return {
      hkl: parsedHkl,
      layers: parsedLayers,
      vacuumAngstrom: parsedVacuum,
      terminationShift: parsedShift,
      orthogonalizeC,
      centerSlab,
      fixBottomMode,
      fixBottomValue: fixBottomMode === 'none' ? 0 : parsedFixVal,
    };
  }, [
    estimate.isValid,
    parsedHkl,
    parsedLayers,
    parsedVacuum,
    parsedShift,
    orthogonalizeC,
    centerSlab,
    fixBottomMode,
    parsedFixVal,
  ]);

  // Compute exact slab metrics live when slab is lightweight (<= 2000 atoms)
  const exactPreview = useMemo<{
    readonly result?: SlabBuildResult;
    readonly error?: string;
  }>(() => {
    if (!buildParams || estimate.isHeavy) return {};
    try {
      return { result: buildSlab(structure, buildParams) };
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : t('slabModal.errPreview'),
      };
    }
  }, [structure, buildParams, estimate.isHeavy, t]);

  const applyPreset = (hkl: readonly [number, number, number]) => {
    setHDraft(String(hkl[0]));
    setKDraft(String(hkl[1]));
    setLDraft(String(hkl[2]));
    setTerminationShiftDraft('0');
    setSubmitErrorState(null);
  };

  const handleModeChange = (nextMode: SlabFixBottomMode) => {
    setFixBottomMode(nextMode);
    if (nextMode === 'layers-fraction') {
      setFixBottomValueDraft('0.5');
    } else if (nextMode === 'thickness-angstrom') {
      setFixBottomValueDraft('3.0');
    }
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!buildParams) return;
    setSubmitErrorState(null);
    try {
      const result = exactPreview.result ?? buildSlab(structure, buildParams);
      onConfirm(result, buildParams, estimate.isHeavy && disableBondsForHeavy);
      onClose();
    } catch (err) {
      setSubmitErrorState({
        message: err instanceof Error ? err.message : null,
      });
    }
  };

  const canSubmit = buildParams !== null && !exactPreview.error;
  const submitError = submitErrorState
    ? (submitErrorState.message ?? t('slabModal.errSubmit'))
    : null;

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      onSubmit={handleSubmit}
      title={t('slabModal.title')}
      size="md"
      isTextInput
      closeLabel={t('slabModal.closeLabel')}
      secondaryActions={
        <Button variant="secondary" size="md" onClick={onClose}>
          {t('common.cancel')}
        </Button>
      }
      primaryAction={
        <Button type="submit" variant="primary" size="md" disabled={!canSubmit}>
          {t('slabModal.submit')}
        </Button>
      }
      bodyClassName="space-y-4"
    >
      {/* Miller indices (h, k, l) + presets */}
      <section className="space-y-2.5">
        <SectionHeader divider={false} title={t('slabModal.orientationTitle')} />
        <SegmentedControl
          options={slabHklOptions}
          value={activePresetLabel}
          onChange={(label) => {
            const found = SLAB_HKL_PRESETS.find((p) => p.label === label);
            if (found) applyPreset(found.hkl);
          }}
          ariaLabel={t('slabModal.presetsAria')}
          size="sm"
          fullWidth
        />
        <div className="grid grid-cols-3 gap-3">
          {(
            [
              ['h', hDraft, setHDraft],
              ['k', kDraft, setKDraft],
              ['l', lDraft, setLDraft],
            ] as const
          ).map(([label, val, setter]) => (
            <label key={label} className="space-y-1">
              <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                {label}
              </span>
              <input
                type="number"
                step={1}
                aria-label={t('slabModal.hklInputAria', { axis: label })}
                value={val}
                onChange={(e) => {
                  setter(e.target.value);
                  setSubmitErrorState(null);
                }}
                className={`${INPUT_CLASS} text-center`}
              />
            </label>
          ))}
        </div>
      </section>

      {/* Layers & Vacuum */}
      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1">
          <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
            {t('slabModal.repeatingLayers')}
          </span>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            value={layersDraft}
            onChange={(e) => setLayersDraft(e.target.value)}
            className={INPUT_CLASS}
          />
        </label>
        <label className="space-y-1">
          <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
            {t('slabModal.vacuumThickness')}
          </span>
          <input
            type="number"
            inputMode="decimal"
            min={0}
            step={0.5}
            value={vacuumDraft}
            onChange={(e) => setVacuumDraft(e.target.value)}
            className={INPUT_CLASS}
          />
        </label>
      </div>

      {/* Geometry options */}
      <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
        <div className="py-2">
          <Switch
            size="sm"
            label={t('slabModal.orthogonalizeC')}
            checked={orthogonalizeC}
            onChange={setOrthogonalizeC}
          />
        </div>
        <div className="py-2">
          <Switch
            size="sm"
            label={t('slabModal.centerSlab')}
            checked={centerSlab}
            onChange={setCenterSlab}
          />
        </div>
      </div>

      {/* Termination candidates + manual shift */}
      <section className="space-y-2.5">
        <SectionHeader
          divider={false}
          title={t('slabModal.terminationTitle')}
          action={
            <label className="flex items-center gap-2 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
              <span>{t('slabModal.shift')}</span>
              <input
                type="number"
                inputMode="decimal"
                min={0}
                max={1}
                step={0.01}
                aria-label={t('slabModal.shiftAria')}
                value={terminationShiftDraft}
                onChange={(e) => setTerminationShiftDraft(e.target.value)}
                className="h-8 w-22 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 text-right text-[length:var(--text-sm)] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
              />
            </label>
          }
        />

        {terminations.length > 0 && (
          <div className="max-h-36 divide-y divide-[var(--color-border)] overflow-y-auto border-t border-[var(--color-border)]">
            {terminations.map((cand) => {
              const selected = Math.abs(parsedShift - cand.shift) < 1e-3;
              return (
                <button
                  key={cand.index}
                  type="button"
                  onClick={() => setTerminationShiftDraft(cand.shift.toFixed(4))}
                  className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)] ${
                    selected
                      ? 'bg-[var(--color-accent-subtle)]'
                      : 'bg-transparent hover:bg-[var(--color-surface-hover)]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <span className="truncate text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
                        {cand.topLayerElements.join('-')}
                      </span>
                      <span className="shrink-0 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
                        #{cand.index + 1}
                      </span>
                    </div>
                    <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
                      {t('slabModal.terminationGap', {
                        gap: cand.gapAngstrom.toFixed(2),
                        shift: cand.shift.toFixed(3),
                      })}
                    </div>
                  </div>
                  {selected && (
                    <span className="shrink-0 text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-accent)]">
                      {t('slabModal.selected')}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Selective Dynamics Bottom Fixing */}
      <section className="space-y-2.5">
        <SectionHeader title={t('slabModal.sdTitle')} />
        <SegmentedControl
          options={fixBottomOptions}
          value={fixBottomMode}
          onChange={handleModeChange}
          ariaLabel={t('slabModal.fixModeAria')}
          size="sm"
          fullWidth
          className="[&>button]:px-2! [&>button:nth-child(1)]:flex-[0.85] [&>button:nth-child(2)]:flex-[0.95] [&>button:nth-child(3)]:flex-[1.2]"
        />

        {fixBottomMode !== 'none' && (
          <label className="flex items-center justify-between gap-3 rounded-lg bg-[var(--color-surface-subtle)] px-3.5 py-2.5">
            <span className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
              {fixBottomMode === 'layers-fraction'
                ? t('slabModal.fixedFractionLabel')
                : t('slabModal.fixedThicknessLabel')}
            </span>
            <input
              type="number"
              inputMode="decimal"
              min={0}
              max={fixBottomMode === 'layers-fraction' ? 1 : undefined}
              step={fixBottomMode === 'layers-fraction' ? 0.05 : 0.5}
              aria-label={t('slabModal.fixValueAria')}
              value={fixBottomValueDraft}
              onChange={(e) => setFixBottomValueDraft(e.target.value)}
              className="h-8 w-28 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 text-right text-[length:var(--text-body)] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
            />
          </label>
        )}
      </section>

      {/* Live Preview Summary */}
      <div className="space-y-2.5 rounded-lg bg-[var(--color-surface-subtle)] p-3.5 text-[length:var(--text-sm)] leading-[1.4] tabular-nums">
        {!estimate.isValid ? (
          <p className="font-medium text-[var(--color-danger)]">
            {estimate.error ?? t('slabModal.errInvalidParams')}
          </p>
        ) : exactPreview.error ? (
          <p className="font-medium text-[var(--color-danger)]">{exactPreview.error}</p>
        ) : !buildParams ? (
          <p className="font-medium text-[var(--color-danger)]">
            {t('slabModal.errInvalidDraft')}
          </p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[var(--color-text-muted)]">
                {t('slabModal.resultingAtoms')}
              </span>
              <span
                className={`font-semibold ${
                  estimate.isHeavy ? 'text-[var(--color-warning)]' : 'text-[var(--color-accent)]'
                }`}
              >
                {t('supercellModal.atomsTransition', {
                  from: structure.atoms.length,
                  to: exactPreview.result
                    ? exactPreview.result.structure.atoms.length
                    : estimate.estimatedAtoms,
                })}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-[var(--color-border)] pt-2.5 text-[var(--color-text)]">
              <div className="flex justify-between gap-2">
                <span className="text-[var(--color-text-muted)]">d(hkl)</span>
                <span>{estimate.dSpacing.toFixed(3)} Å</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--color-text-muted)]">{t('slabModal.area')}</span>
                <span>{estimate.surfaceAreaAngstrom2.toFixed(2)} Å²</span>
              </div>
              {exactPreview.result && (
                <>
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--color-text-muted)]">
                      {t('slabModal.slabThickness')}
                    </span>
                    <span>{exactPreview.result.slabThicknessAngstrom.toFixed(2)} Å</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--color-text-muted)]">
                      {t('slabModal.totalC')}
                    </span>
                    <span>{exactPreview.result.totalHeightAngstrom.toFixed(2)} Å</span>
                  </div>
                  {fixBottomMode !== 'none' && (
                    <div className="col-span-2 flex justify-between gap-2 border-t border-[var(--color-border)] pt-2">
                      <span className="text-[var(--color-text-muted)]">
                        {t('slabModal.fixedBottomAtoms')}
                      </span>
                      <span className="font-semibold text-[var(--color-warning)]">
                        {exactPreview.result.fixedAtomCount} /{' '}
                        {exactPreview.result.structure.atoms.length} (F F F)
                      </span>
                    </div>
                  )}
                </>
              )}
            </div>
          </>
        )}
      </div>

      {/* Heavy Slab Warning (> 2000 atoms) */}
      {estimate.isValid && estimate.isHeavy && (
        <div
          role="status"
          className="space-y-2.5 rounded-lg border border-[var(--color-warning)]/50 bg-[var(--color-warning-subtle)] p-3.5 text-[var(--color-text)]"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-warning)]"
              aria-hidden="true"
            />
            <p className="text-[length:var(--text-sm)] leading-[1.45]">
              {t('slabModal.heavyPrefix')}
              <strong className="font-semibold tabular-nums">{estimate.estimatedAtoms}</strong>
              {t('slabModal.heavySuffix')}
            </p>
          </div>
          <div className="border-t border-[var(--color-border)]/70 pt-2">
            <Switch
              size="sm"
              label={t('slabModal.disableBonds')}
              checked={disableBondsForHeavy}
              onChange={setDisableBondsForHeavy}
            />
          </div>
        </div>
      )}

      {submitError && (
        <div
          role="alert"
          className="rounded-lg border border-[var(--color-danger)]/40 bg-[var(--color-danger-subtle)] px-3.5 py-2.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-danger)]"
        >
          {submitError}
        </div>
      )}
    </ModalShell>
  );
}
