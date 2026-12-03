import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import type { Mat3, StructureState } from '../core';
import { estimateSupercellSize } from '../editor';

export interface SupercellModalProps {
  readonly structure: StructureState;
  readonly onConfirm: (matrix: Mat3, disableBonds: boolean) => void;
  readonly onClose: () => void;
}

type SupercellMode = 'simple' | 'matrix';

const SIMPLE_PRESETS: readonly { readonly label: string; readonly dims: [number, number, number] }[] =
  [
    { label: '2×2×1', dims: [2, 2, 1] },
    { label: '2×2×2', dims: [2, 2, 2] },
    { label: '3×3×1', dims: [3, 3, 1] },
    { label: '3×3×3', dims: [3, 3, 3] },
  ];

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

export function SupercellModal({ structure, onConfirm, onClose }: SupercellModalProps) {
  const [mode, setMode] = useState<SupercellMode>('simple');
  const [simpleDims, setSimpleDims] = useState<[string, string, string]>(['2', '2', '2']);
  const [matrixDraft, setMatrixDraft] = useState<[string, string, string][]>([
    ['2', '0', '0'],
    ['0', '2', '0'],
    ['0', '0', '2'],
  ]);
  const [disableBondsForHeavy, setDisableBondsForHeavy] = useState(true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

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

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!estimate.isValid) return;
    onConfirm(parsedMatrix, estimate.isHeavy && disableBondsForHeavy);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="supercell-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h2 id="supercell-modal-title" className="text-base font-semibold tracking-tight">
            Build Supercell
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close supercell modal"
            className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="flex border-b border-slate-200 px-5 pt-2 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setMode('simple')}
            className={`border-b-2 px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
              mode === 'simple'
                ? 'border-sky-500 text-sky-700 dark:text-sky-400'
                : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            Simple (na × nb × nc)
          </button>
          <button
            type="button"
            onClick={() => setMode('matrix')}
            className={`border-b-2 px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
              mode === 'matrix'
                ? 'border-sky-500 text-sky-700 dark:text-sky-400'
                : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            3×3 Matrix (P)
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {mode === 'simple' ? (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-3">
                {(['na', 'nb', 'nc'] as const).map((label, i) => (
                  <label key={label} className="space-y-1">
                    <span className="block font-mono font-semibold text-slate-700 dark:text-slate-300">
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
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </label>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Presets:</span>
                {SIMPLE_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => applySimplePreset(preset.dims)}
                    className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs text-slate-700 hover:border-sky-400 hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-sky-500"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-slate-600 dark:text-slate-400">
                Row-vector convention: <span className="font-mono">A&prime; = P · A</span> with
                integer entries and <span className="font-mono">det(P) &gt; 0</span>.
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
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-center font-mono text-sm tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  )),
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Presets:</span>
                {MATRIX_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => applyMatrixPreset(preset.matrix)}
                    className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs text-slate-700 hover:border-sky-400 hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-sky-500"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Live Preview */}
          <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950/70">
            {!estimate.isValid || !estimate.newLatticeParams ? (
              <p className="font-medium text-rose-600 dark:text-rose-400">
                Invalid supercell matrix: all 9 entries must be integers with det(P) &gt; 0
                (current det = {Number.isFinite(estimate.determinant) ? estimate.determinant : 'NaN'}).
              </p>
            ) : (
              <>
                <div className="flex items-center justify-between font-mono tabular-nums">
                  <span className="font-sans text-slate-600 dark:text-slate-400">
                    Volume Multiplier
                  </span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    det(P) = {estimate.determinant}×
                  </span>
                </div>
                <div className="flex items-center justify-between font-mono tabular-nums">
                  <span className="font-sans text-slate-600 dark:text-slate-400">
                    Estimated Atoms
                  </span>
                  <span
                    className={`font-semibold ${
                      estimate.isHeavy
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-sky-700 dark:text-sky-400'
                    }`}
                  >
                    {structure.atoms.length} → {estimate.resultingAtoms} atoms
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 border-t border-slate-200 pt-2.5 font-mono text-[11px] tabular-nums dark:border-slate-800">
                  <div>
                    <span className="text-slate-500">a </span>
                    {estimate.newLatticeParams.a.toFixed(2)} Å
                  </div>
                  <div>
                    <span className="text-slate-500">b </span>
                    {estimate.newLatticeParams.b.toFixed(2)} Å
                  </div>
                  <div>
                    <span className="text-slate-500">c </span>
                    {estimate.newLatticeParams.c.toFixed(2)} Å
                  </div>
                  <div>
                    <span className="text-slate-500">α </span>
                    {estimate.newLatticeParams.alpha.toFixed(1)}°
                  </div>
                  <div>
                    <span className="text-slate-500">β </span>
                    {estimate.newLatticeParams.beta.toFixed(1)}°
                  </div>
                  <div>
                    <span className="text-slate-500">γ </span>
                    {estimate.newLatticeParams.gamma.toFixed(1)}°
                  </div>
                </div>
                <div className="flex items-center justify-between border-t border-slate-200/80 pt-2 font-mono text-[11px] tabular-nums dark:border-slate-800/80">
                  <span className="font-sans text-slate-500 dark:text-slate-400">New Volume</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {estimate.newLatticeParams.volume.toFixed(2)} Å³
                  </span>
                </div>
              </>
            )}
          </div>

          {/* Heavy Supercell Performance Guard (> 2000 atoms, user-toggleable) */}
          {estimate.isValid && estimate.isHeavy && (
            <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-800/80 dark:bg-amber-950/60 dark:text-amber-100">
              <div className="flex items-start gap-2">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                  aria-hidden="true"
                />
                <p className="leading-relaxed">
                  Large supercell detected (
                  <strong className="font-mono">{estimate.resultingAtoms}</strong> atoms). Bond
                  generation can be heavy on mobile GPUs; you can keep or uncheck the protection
                  below.
                </p>
              </div>
              <label className="flex cursor-pointer items-center gap-2 pl-6">
                <input
                  type="checkbox"
                  checked={disableBondsForHeavy}
                  onChange={(e) => setDisableBondsForHeavy(e.target.checked)}
                  className="h-4 w-4 rounded border-amber-400 text-sky-600 focus:ring-sky-500 dark:border-amber-700 dark:bg-slate-950"
                />
                <span className="font-medium">Disable bonds for large supercell</span>
              </label>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!estimate.isValid}
            className="rounded-md bg-sky-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Generate Supercell
          </button>
        </div>
      </form>
    </div>
  );
}
