import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { Mat3, StructureState } from '../core';
import { estimateSupercellSize } from '../editor';
import {
  Button,
  ModalShell,
  SegmentedControl,
  Switch,
  type SegmentedControlOption,
} from './ui';

export interface SupercellModalProps {
  readonly structure: StructureState;
  readonly onConfirm: (matrix: Mat3, disableBonds: boolean) => void;
  readonly onClose: () => void;
}

type SupercellMode = 'simple' | 'matrix';

const MODE_OPTIONS: readonly SegmentedControlOption<SupercellMode>[] = [
  { value: 'simple', label: 'Simple (na × nb × nc)' },
  { value: 'matrix', label: '3×3 matrix (P)' },
];

const SIMPLE_PRESETS: readonly { readonly label: string; readonly dims: [number, number, number] }[] =
  [
    { label: '2×2×1', dims: [2, 2, 1] },
    { label: '2×2×2', dims: [2, 2, 2] },
    { label: '3×3×1', dims: [3, 3, 1] },
    { label: '3×3×3', dims: [3, 3, 3] },
  ];

const SIMPLE_PRESET_OPTIONS: readonly SegmentedControlOption<string>[] = SIMPLE_PRESETS.map(
  (p) => ({
    value: p.label,
    label: p.label,
    ariaLabel: `Supercell preset ${p.label}`,
  }),
);

const MATRIX_PRESETS: readonly { readonly label: string; readonly matrix: Mat3 }[] = [
  {
    label: '√2×√2×1',
    matrix: [
      [1, 1, 0],
      [-1, 1, 0],
      [0, 0, 1],
    ],
  },
  {
    label: '2×2×2',
    matrix: [
      [2, 0, 0],
      [0, 2, 0],
      [0, 0, 2],
    ],
  },
  {
    label: 'Identity',
    matrix: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
  },
];

const MATRIX_PRESET_OPTIONS: readonly SegmentedControlOption<string>[] = MATRIX_PRESETS.map(
  (p) => ({
    value: p.label,
    label: p.label,
    ariaLabel: `Matrix preset ${p.label}`,
  }),
);

const INPUT_CLASS =
  'h-9 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 text-[length:var(--text-body)] leading-[1.5] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]';

export function SupercellModal({ structure, onConfirm, onClose }: SupercellModalProps) {
  const [mode, setMode] = useState<SupercellMode>('simple');
  const [simpleDims, setSimpleDims] = useState<[string, string, string]>(['2', '2', '2']);
  const [matrixDraft, setMatrixDraft] = useState<[string, string, string][]>([
    ['2', '0', '0'],
    ['0', '2', '0'],
    ['0', '0', '2'],
  ]);
  const [disableBondsForHeavy, setDisableBondsForHeavy] = useState(true);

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
    return match?.label ?? '';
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
      onClose={onClose}
      onSubmit={handleSubmit}
      title="Build supercell"
      size="md"
      closeLabel="Close supercell dialog"
      subHeader={
        <SegmentedControl
          options={MODE_OPTIONS}
          value={mode}
          onChange={setMode}
          ariaLabel="Supercell definition mode"
          size="sm"
          fullWidth
        />
      }
      secondaryActions={
        <Button variant="secondary" size="md" onClick={onClose}>
          Cancel
        </Button>
      }
      primaryAction={
        <Button type="submit" variant="primary" size="md" disabled={!estimate.isValid}>
          Generate supercell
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
              Presets
            </span>
            <SegmentedControl
              options={SIMPLE_PRESET_OPTIONS}
              value={activeSimplePreset}
              onChange={(label) => {
                const found = SIMPLE_PRESETS.find((p) => p.label === label);
                if (found) applySimplePreset(found.dims);
              }}
              ariaLabel="Simple supercell presets"
              size="sm"
              fullWidth
            />
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
            Row-vector convention: A&prime; = P · A with integer entries and det(P) &gt; 0.
          </p>
          <div className="grid grid-cols-3 gap-2">
            {[0, 1, 2].map((r) =>
              [0, 1, 2].map((c) => (
                <input
                  key={`${r}-${c}`}
                  type="number"
                  step={1}
                  aria-label={`Matrix P row ${r + 1} col ${c + 1}`}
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
              Presets
            </span>
            <SegmentedControl
              options={MATRIX_PRESET_OPTIONS}
              value={activeMatrixPreset}
              onChange={(label) => {
                const found = MATRIX_PRESETS.find((p) => p.label === label);
                if (found) applyMatrixPreset(found.matrix);
              }}
              ariaLabel="Matrix supercell presets"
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
            Invalid supercell matrix: all 9 entries must be integers with det(P) &gt; 0 (current det
            = {Number.isFinite(estimate.determinant) ? estimate.determinant : 'NaN'}).
          </p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[var(--color-text-muted)]">Volume multiplier</span>
              <span className="font-semibold text-[var(--color-text)]">
                det(P) = {estimate.determinant}×
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[var(--color-text-muted)]">Estimated atoms</span>
              <span
                className={`font-semibold ${
                  estimate.isHeavy ? 'text-[var(--color-warning)]' : 'text-[var(--color-accent)]'
                }`}
              >
                {structure.atoms.length} → {estimate.resultingAtoms} atoms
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
              <span className="text-[var(--color-text-muted)]">New volume</span>
              <span className="font-semibold text-[var(--color-text)]">
                {estimate.newLatticeParams.volume.toFixed(2)} Å³
              </span>
            </div>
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
              Large supercell detected (
              <strong className="font-semibold tabular-nums">{estimate.resultingAtoms}</strong>{' '}
              atoms). Bond generation can be heavy on mobile GPUs; you can keep or toggle the
              protection below.
            </p>
          </div>
          <div className="border-t border-[var(--color-border)]/70 pt-2">
            <Switch
              size="sm"
              label="Disable bonds for large supercell"
              checked={disableBondsForHeavy}
              onChange={setDisableBondsForHeavy}
            />
          </div>
        </div>
      )}
    </ModalShell>
  );
}
