import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { Mat3, StructureState } from '../core';
import { estimateSupercellSize } from '../editor';
import { useI18n } from '../i18n';
import {
  Button,
  ModalShell,
  SegmentedControl,
  Switch,
  type SegmentedControlOption,
} from './ui';

export interface SupercellModalProps {
  readonly open?: boolean;
  readonly structure: StructureState;
  readonly onConfirm: (matrix: Mat3, disableBonds: boolean) => void;
  readonly onOpenUnfoldingKpoints?: (matrix: Mat3) => void;
  readonly onClose: () => void;
}

type SupercellMode = 'simple' | 'matrix';
type MatrixPresetId = 'sqrt2' | '222' | 'identity';

const SIMPLE_PRESETS: readonly { readonly label: string; readonly dims: [number, number, number] }[] =
  [
    { label: '2×2×1', dims: [2, 2, 1] },
    { label: '2×2×2', dims: [2, 2, 2] },
    { label: '3×3×1', dims: [3, 3, 1] },
    { label: '3×3×3', dims: [3, 3, 3] },
  ];

const MATRIX_PRESETS: readonly {
  readonly id: MatrixPresetId;
  readonly label?: string;
  readonly matrix: Mat3;
}[] = [
  {
    id: 'sqrt2',
    label: '√2×√2×1',
    matrix: [
      [1, 1, 0],
      [-1, 1, 0],
      [0, 0, 1],
    ],
  },
  {
    id: '222',
    label: '2×2×2',
    matrix: [
      [2, 0, 0],
      [0, 2, 0],
      [0, 0, 2],
    ],
  },
  {
    id: 'identity',
    matrix: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
  },
];

const INPUT_CLASS =
  'h-9 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 text-[length:var(--text-body)] leading-[1.5] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]';

export function SupercellModal({
  open = true,
  structure,
  onConfirm,
  onOpenUnfoldingKpoints,
  onClose,
}: SupercellModalProps) {
  const { t } = useI18n();
  const [mode, setMode] = useState<SupercellMode>('simple');
  const [simpleDims, setSimpleDims] = useState<[string, string, string]>(['2', '2', '2']);
  const [matrixDraft, setMatrixDraft] = useState<[string, string, string][]>([
    ['2', '0', '0'],
    ['0', '2', '0'],
    ['0', '0', '2'],
  ]);
  const [disableBondsForHeavy, setDisableBondsForHeavy] = useState(true);

  const modeOptions = useMemo<readonly SegmentedControlOption<SupercellMode>[]>(
    () => [
      { value: 'simple', label: t('supercellModal.modeSimple') },
      { value: 'matrix', label: t('supercellModal.modeMatrix') },
    ],
    [t],
  );

  const simplePresetOptions = useMemo<readonly SegmentedControlOption<string>[]>(
    () =>
      SIMPLE_PRESETS.map((p) => ({
        value: p.label,
        label: p.label,
        ariaLabel: t('supercellModal.simplePresetAria', { label: p.label }),
      })),
    [t],
  );

  const matrixPresetOptions = useMemo<readonly SegmentedControlOption<MatrixPresetId>[]>(
    () =>
      MATRIX_PRESETS.map((p) => {
        const displayLabel = p.label ?? t('supercellModal.identityPreset');
        return {
          value: p.id,
          label: displayLabel,
          ariaLabel: t('supercellModal.matrixPresetAria', { label: displayLabel }),
        };
      }),
    [t],
  );

  const parsedMatrix: Mat3 = useMemo(() => {
    if (mode === 'simple') {
      const na = Number(simpleDims[0]);
      const nb = Number(simpleDims[1]);
      const nc = Number(simpleDims[2]);
      return [
        [na, 0, 0],
        [0, nb, 0],
        [0, 0, nc],
      ];
    }
    return [
      [Number(matrixDraft[0]![0]), Number(matrixDraft[0]![1]), Number(matrixDraft[0]![2])],
      [Number(matrixDraft[1]![0]), Number(matrixDraft[1]![1]), Number(matrixDraft[1]![2])],
      [Number(matrixDraft[2]![0]), Number(matrixDraft[2]![1]), Number(matrixDraft[2]![2])],
    ];
  }, [mode, simpleDims, matrixDraft]);

  const estimate = useMemo(
    () => estimateSupercellSize(structure, parsedMatrix),
    [structure, parsedMatrix],
  );

  // When transitioning into heavy (> 2000), default disableBondsForHeavy to true while remaining user-overridable
  useEffect(() => {
    if (estimate.isHeavy) {
      setDisableBondsForHeavy(true);
    }
  }, [estimate.isHeavy]);

  const activeSimplePreset = useMemo(() => {
    const na = Number(simpleDims[0]);
    const nb = Number(simpleDims[1]);
    const nc = Number(simpleDims[2]);
    const match = SIMPLE_PRESETS.find(
      (p) => p.dims[0] === na && p.dims[1] === nb && p.dims[2] === nc,
    );
    return match?.label ?? '';
  }, [simpleDims]);

  const activeMatrixPreset = useMemo(() => {
    const match = MATRIX_PRESETS.find((p) =>
      p.matrix.every((row, r) =>
        row.every((val, c) => Number(matrixDraft[r]?.[c]) === val),
      ),
    );
    return match?.id ?? ('' as MatrixPresetId | '');
  }, [matrixDraft]);

  const applySimplePreset = (dims: [number, number, number]) => {
    setSimpleDims([String(dims[0]), String(dims[1]), String(dims[2])]);
    setMatrixDraft([
      [String(dims[0]), '0', '0'],
      ['0', String(dims[1]), '0'],
      ['0', '0', String(dims[2])],
    ]);
  };

  const applyMatrixPreset = (mat: Mat3) => {
    setMatrixDraft([
      [String(mat[0][0]), String(mat[0][1]), String(mat[0][2])],
      [String(mat[1][0]), String(mat[1][1]), String(mat[1][2])],
      [String(mat[2][0]), String(mat[2][1]), String(mat[2][2])],
    ]);
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!estimate.isValid) return;
    onConfirm(parsedMatrix, estimate.isHeavy && disableBondsForHeavy);
    onClose();
  };

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      onSubmit={handleSubmit}
      title={t('supercellModal.title')}
      size="md"
      isTextInput
      closeLabel={t('supercellModal.closeLabel')}
      subHeader={
        <SegmentedControl
          options={modeOptions}
          value={mode}
          onChange={setMode}
          ariaLabel={t('supercellModal.modeAria')}
          size="sm"
          fullWidth
        />
      }
      secondaryActions={
        <Button variant="secondary" size="md" onClick={onClose}>
          {t('common.cancel')}
        </Button>
      }
      primaryAction={
        <Button type="submit" variant="primary" size="md" disabled={!estimate.isValid}>
          {t('supercellModal.submit')}
        </Button>
      }
      bodyClassName="space-y-4"
    >
      {mode === 'simple' ? (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-3">
            {(['na', 'nb', 'nc'] as const).map((label, i) => (
              <label key={label} className="space-y-1">
                <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                  {label}
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  step={1}
                  value={simpleDims[i]}
                  onChange={(e) => {
                    const next: [string, string, string] = [...simpleDims];
                    next[i] = e.target.value;
                    setSimpleDims(next);
                  }}
                  className={INPUT_CLASS}
                />
              </label>
            ))}
          </div>
          <div className="space-y-1.5">
            <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
              {t('supercellModal.presets')}
            </span>
            <SegmentedControl
              options={simplePresetOptions}
              value={activeSimplePreset}
              onChange={(label) => {
                const found = SIMPLE_PRESETS.find((p) => p.label === label);
                if (found) applySimplePreset(found.dims);
              }}
              ariaLabel={t('supercellModal.simplePresetsAria')}
              size="sm"
              fullWidth
            />
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
            {t('supercellModal.matrixHint')}
          </p>
          <div className="grid grid-cols-3 gap-2">
            {[0, 1, 2].map((r) =>
              [0, 1, 2].map((c) => (
                <input
                  key={`${r}-${c}`}
                  type="number"
                  step={1}
                  aria-label={t('supercellModal.matrixCellAria', { row: r + 1, col: c + 1 })}
                  value={matrixDraft[r]![c]}
                  onChange={(e) => {
                    const next = matrixDraft.map((row) => [...row] as [string, string, string]);
                    next[r]![c] = e.target.value;
                    setMatrixDraft(next);
                  }}
                  className="h-9 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 text-center font-mono text-[length:var(--text-body)] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
                />
              )),
            )}
          </div>
          <div className="space-y-1.5">
            <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
              {t('supercellModal.presets')}
            </span>
            <SegmentedControl
              options={matrixPresetOptions}
              value={activeMatrixPreset as MatrixPresetId}
              onChange={(id) => {
                const found = MATRIX_PRESETS.find((p) => p.id === id);
                if (found) applyMatrixPreset(found.matrix);
              }}
              ariaLabel={t('supercellModal.matrixPresetsAria')}
              size="sm"
              fullWidth
            />
          </div>
        </div>
      )}

      {/* Live Preview */}
      <div className="space-y-2.5 rounded-lg bg-[var(--color-surface-subtle)] p-3.5 text-[length:var(--text-sm)] leading-[1.4] tabular-nums">
        {!estimate.isValid || !estimate.newLatticeParams ? (
          <p className="font-medium text-[var(--color-danger)]">
            {t('supercellModal.invalidMatrix', {
              det: Number.isFinite(estimate.determinant) ? estimate.determinant : 'NaN',
            })}
          </p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[var(--color-text-muted)]">
                {t('supercellModal.volumeMultiplier')}
              </span>
              <span className="font-semibold text-[var(--color-text)]">
                det(P) = {estimate.determinant}×
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[var(--color-text-muted)]">
                {t('supercellModal.estimatedAtoms')}
              </span>
              <span
                className={`font-semibold ${
                  estimate.isHeavy ? 'text-[var(--color-warning)]' : 'text-[var(--color-accent)]'
                }`}
              >
                {t('supercellModal.atomsTransition', {
                  from: structure.atoms.length,
                  to: estimate.resultingAtoms,
                })}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-x-3 gap-y-1.5 border-t border-[var(--color-border)] pt-2.5 text-[var(--color-text)]">
              <div>
                <span className="text-[var(--color-text-muted)]">a </span>
                {estimate.newLatticeParams.a.toFixed(2)} Å
              </div>
              <div>
                <span className="text-[var(--color-text-muted)]">b </span>
                {estimate.newLatticeParams.b.toFixed(2)} Å
              </div>
              <div>
                <span className="text-[var(--color-text-muted)]">c </span>
                {estimate.newLatticeParams.c.toFixed(2)} Å
              </div>
              <div>
                <span className="text-[var(--color-text-muted)]">α </span>
                {estimate.newLatticeParams.alpha.toFixed(1)}°
              </div>
              <div>
                <span className="text-[var(--color-text-muted)]">β </span>
                {estimate.newLatticeParams.beta.toFixed(1)}°
              </div>
              <div>
                <span className="text-[var(--color-text-muted)]">γ </span>
                {estimate.newLatticeParams.gamma.toFixed(1)}°
              </div>
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-[var(--color-border)] pt-2.5">
              <span className="text-[var(--color-text-muted)]">
                {t('supercellModal.newVolume')}
              </span>
              <span className="font-semibold text-[var(--color-text)]">
                {estimate.newLatticeParams.volume.toFixed(2)} Å³
              </span>
            </div>
            {onOpenUnfoldingKpoints && (
              <div className="flex justify-end border-t border-[var(--color-border)] pt-2.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-testid="supercell-unfolding-kpoints-btn"
                  onClick={() => {
                    onClose();
                    onOpenUnfoldingKpoints(parsedMatrix);
                  }}
                >
                  {t('supercellModal.unfoldingKpointsBtn')}
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Heavy Supercell Performance Guard (> 2000 atoms, user-toggleable) */}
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
              {t('supercellModal.heavyPrefix')}
              <strong className="font-semibold tabular-nums">{estimate.resultingAtoms}</strong>
              {t('supercellModal.heavySuffix')}
            </p>
          </div>
          <div className="border-t border-[var(--color-border)]/70 pt-2">
            <Switch
              size="sm"
              label={t('supercellModal.disableBonds')}
              checked={disableBondsForHeavy}
              onChange={setDisableBondsForHeavy}
            />
          </div>
        </div>
      )}
    </ModalShell>
  );
}
