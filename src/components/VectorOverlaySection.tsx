import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { AlertTriangle, Check, Copy, Trash2, Upload } from 'lucide-react';
import { parsePoscar, type StructureState, type Vec3 } from '../core';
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
}

type VectorInputTab = 'magmom' | 'table' | 'diff';

interface DiffSummary {
  readonly filename: string;
  readonly maxDisplacement: number;
  readonly rmsDisplacement: number;
  readonly latticeChanged: boolean;
}

const SOURCE_TAB_OPTIONS: readonly SegmentedControlOption<VectorInputTab>[] = [
  { value: 'magmom', label: 'MAGMOM' },
  { value: 'table', label: 'Table' },
  { value: 'diff', label: 'Relaxation diff' },
];

const ORIGIN_MODE_OPTIONS: readonly SegmentedControlOption<VectorOriginMode>[] = [
  { value: 'atom', label: 'Atom' },
  { value: 'centered', label: 'Centered' },
];

const COLOR_MODE_OPTIONS: readonly SegmentedControlOption<VectorColorMode>[] = [
  { value: 'uniform', label: 'Uniform' },
  { value: 'magnitude', label: 'Magnitude' },
  { value: 'sign-z', label: '±Z sign' },
];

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
}: VectorOverlaySectionProps) {
  const overlay: VectorOverlaySettings = settings.vectorOverlay ?? DEFAULT_VECTOR_OVERLAY_SETTINGS;

  const [inputTab, setInputTab] = useState<VectorInputTab>('magmom');
  const [nonCollinear, setNonCollinear] = useState(false);
  const [magmomText, setMagmomText] = useState('');
  const [customAssignZ, setCustomAssignZ] = useState('3.0');
  const [tableText, setTableText] = useState('');
  const [tableLabel, setTableLabel] = useState('Custom vectors');
  const [tableUnit, setTableUnit] = useState('a.u.');
  const [diffSummary, setDiffSummary] = useState<DiffSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedMagmom, setCopiedMagmom] = useState(false);

  const diffFileInputRef = useRef<HTMLInputElement | null>(null);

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
      setError(err instanceof Error ? err.message : 'Failed to parse MAGMOM string.');
    }
  };

  const handleQuickAssignSelected = (mz: number) => {
    if (selectedAtomIds.size === 0 || !Number.isFinite(mz)) return;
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
    let ok = false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(content);
        ok = true;
      } catch {
        // Fallback below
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
      setCopiedMagmom(true);
      window.setTimeout(() => setCopiedMagmom(false), 1800);
    }
  };

  const handleApplyTable = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const parsed = parseVectorTable(tableText, structure.atoms, {
        label: tableLabel.trim() || 'Custom vectors',
        unit: tableUnit.trim() || 'a.u.',
      });
      setDiffSummary(null);
      onChangeVectorField(parsed);
      updateOverlay({ enabled: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse vector table.');
    }
  };

  const handleDiffFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    try {
      const text = await file.text();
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

      const diff = computeRelaxationDiff(structure, target);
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
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to parse comparison structure for relaxation diff.',
      );
    }
  };

  const handleClearField = () => {
    setError(null);
    setDiffSummary(null);
    onChangeVectorField(null);
    updateOverlay({ enabled: false });
  };

  return (
    <section className="space-y-3">
      <SectionHeader
        title="3D vector overlay"
        action={
          <span className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
            {vectorField ? `${renderedVectorCount} shown` : 'None'}
          </span>
        }
      />

      {/* Main visibility toggle */}
      <Switch
        size="sm"
        label="Show vectors"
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
            aria-label="Clear vector field"
            className="min-h-7! px-2! text-[var(--color-danger)] hover:bg-[var(--color-danger-subtle)] hover:text-[var(--color-danger)]"
          >
            <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Clear</span>
          </Button>
        </div>
      )}

      {/* Source segmented selector */}
      <SegmentedControl
        options={SOURCE_TAB_OPTIONS}
        value={inputTab}
        onChange={(nextTab) => {
          setInputTab(nextTab);
          setError(null);
        }}
        ariaLabel="Vector field input source"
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
                label="Non-collinear (3N)"
                checked={nonCollinear}
                onChange={setNonCollinear}
              />
            </div>
            <span className="shrink-0 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
              {nonCollinear
                ? `${structure.atoms.length * 3} vals`
                : `${structure.atoms.length} vals`}
            </span>
          </div>

          <form onSubmit={handleApplyMagmom} className="space-y-2">
            <textarea
              rows={2}
              value={magmomText}
              onChange={(e) => setMagmomText(e.target.value)}
              placeholder={
                nonCollinear
                  ? 'e.g. 0 0 5  0 0 -5  ...'
                  : `e.g. ${structure.atoms.length}*0 or 2*5.0 2*-5.0`
              }
              aria-label="VASP MAGMOM string"
              className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 py-2 font-mono text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
            />
            <div className="flex items-center gap-2">
              <Button type="submit" variant="primary" size="sm" className="flex-1">
                Apply MAGMOM
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={!vectorField}
                onClick={() => void handleCopyMagmom()}
                title="Copy compressed INCAR MAGMOM string"
              >
                {copiedMagmom ? (
                  <>
                    <Check
                      className="h-3.5 w-3.5 shrink-0 text-[var(--color-success)]"
                      aria-hidden="true"
                    />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>INCAR</span>
                  </>
                )}
              </Button>
            </div>
          </form>

          {/* Quick assign to selected atoms */}
          <div className="space-y-2 rounded-lg bg-[var(--color-surface-subtle)] p-2.5">
            <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
              Quick assign ±z ({selectedAtomIds.size} selected)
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
                step={0.5}
                value={customAssignZ}
                onChange={(e) => setCustomAssignZ(e.target.value)}
                aria-label="Custom magnetic moment z component"
                className="h-7 w-16 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-1.5 text-right text-[length:var(--text-sm)] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
              />
              <Button
                variant="secondary"
                size="sm"
                disabled={selectedAtomIds.size === 0 || !Number.isFinite(Number(customAssignZ))}
                onClick={() => handleQuickAssignSelected(Number(customAssignZ))}
                className="min-h-7! px-2.5!"
              >
                Set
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
              placeholder="Label (e.g. Forces)"
              aria-label="Vector field label"
              className="h-8 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 text-[length:var(--text-sm)] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
            />
            <input
              type="text"
              value={tableUnit}
              onChange={(e) => setTableUnit(e.target.value)}
              placeholder="Unit (e.g. eV/Å)"
              aria-label="Vector field unit"
              className="h-8 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 text-[length:var(--text-sm)] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
            />
          </div>
          <textarea
            rows={4}
            value={tableText}
            onChange={(e) => setTableText(e.target.value)}
            placeholder={`vx vy vz (${structure.atoms.length} rows, # comments allowed)`}
            aria-label="Cartesian vector table"
            className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 py-2 font-mono text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
          />
          <Button type="submit" variant="primary" size="sm" fullWidth>
            Apply vector table
          </Button>
        </form>
      )}

      {/* Relaxation Diff sub-tab */}
      {inputTab === 'diff' && (
        <div className="space-y-2.5">
          <p className="text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text-muted)]">
            Load a relaxed CONTCAR / POSCAR / CIF / XYZ with the same {structure.atoms.length} atoms
            to visualize MIC displacements.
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
            <span>Compare with CONTCAR / file...</span>
          </Button>

          {diffSummary && (
            <div className="space-y-2 rounded-lg bg-[var(--color-surface-subtle)] p-3 text-[length:var(--text-sm)] leading-[1.4] tabular-nums">
              <div className="truncate text-[var(--color-text-muted)]">
                vs. {diffSummary.filename}
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[var(--color-text-muted)]">Max |Δr|</span>
                <span className="font-semibold text-[var(--color-text)]">
                  {diffSummary.maxDisplacement.toFixed(4)} Å
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[var(--color-text-muted)]">RMS |Δr|</span>
                <span className="font-semibold text-[var(--color-text)]">
                  {diffSummary.rmsDisplacement.toFixed(4)} Å
                </span>
              </div>
              {diffSummary.latticeChanged && (
                <div className="flex items-start gap-2 rounded-md bg-[var(--color-warning-subtle)] px-2.5 py-2 text-[var(--color-warning)]">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    Lattice vectors changed (&gt; 10⁻³ Å); fractional displacements are projected in
                    the current cell basis.
                  </span>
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
            label="Arrow scale"
            min={0.1}
            max={20}
            step={0.1}
            value={Math.max(0.1, Math.min(20, overlay.scale))}
            formatValue={(v) => `${v.toFixed(1)}×`}
            onChange={(val) => updateOverlay({ scale: val })}
          />

          <label className="flex items-center justify-between gap-2">
            <span className="text-[length:var(--text-body)] font-medium text-[var(--color-text)]">
              Min magnitude
            </span>
            <input
              type="number"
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
              Arrow origin
            </span>
            <SegmentedControl
              options={ORIGIN_MODE_OPTIONS}
              value={overlay.originMode}
              onChange={(originMode) => updateOverlay({ originMode })}
              ariaLabel="Arrow origin mode"
              size="sm"
              fullWidth
            />
          </div>

          {/* Color mode */}
          <div className="space-y-2">
            <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
              Color mode
            </span>
            <SegmentedControl
              options={COLOR_MODE_OPTIONS}
              value={overlay.colorMode}
              onChange={(colorMode) => updateOverlay({ colorMode })}
              ariaLabel="Vector color mode"
              size="sm"
              fullWidth
              className="[&>button]:px-2!"
            />

            {overlay.colorMode === 'uniform' && (
              <label className="flex items-center justify-between pt-0.5">
                <span className="text-[length:var(--text-sm)] text-[var(--color-text-muted)]">
                  Arrow color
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
                    +Z up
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
                    -Z down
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
    </section>
  );
}
