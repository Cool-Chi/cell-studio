import { useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, Crosshair } from 'lucide-react';
import {
  cartToFrac,
  fracToCart,
  getElement,
  normalizeElementSymbol,
  type SelectiveDynamicsFlags,
  type StructureState,
  type Vec3,
} from '../core';
import { checkOverlap, computeSelectionCentroid, idsToIndices } from '../editor';
import { useI18n } from '../i18n';
import { getElementColor } from '../viewer';
import {
  Button,
  ModalShell,
  SectionHeader,
  SegmentedControl,
  Switch,
  type SegmentedControlOption,
} from './ui';

export interface AddAtomModalProps {
  readonly open?: boolean;
  readonly structure: StructureState;
  readonly selectedAtomIds: ReadonlySet<string>;
  readonly initialFrac?: Vec3 | null;
  readonly onConfirm: (params: {
    readonly element: string;
    readonly frac: Vec3;
    readonly selectiveDynamics?: SelectiveDynamicsFlags;
  }) => void;
  readonly onClose: () => void;
  readonly resolveElementColor?: (symbol: string) => string;
}

const INPUT_CLASS =
  'h-9 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 text-[length:var(--text-body)] leading-[1.5] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]';

function fmt(n: number, digits: number): string {
  const clean = Math.abs(n) < 1e-12 ? 0 : n;
  return clean.toFixed(digits);
}

export function AddAtomModal({
  open = true,
  structure,
  selectedAtomIds,
  initialFrac = null,
  onConfirm,
  onClose,
  resolveElementColor = getElementColor,
}: AddAtomModalProps) {
  const { t } = useI18n();
  const [elementInput, setElementInput] = useState('H');
  const [coordMode, setCoordMode] = useState<'Direct' | 'Cartesian'>('Direct');
  const [coords, setCoords] = useState<[string, string, string]>(() => {
    const f = initialFrac ?? [0.5, 0.5, 0.5];
    return [fmt(f[0], 6), fmt(f[1], 6), fmt(f[2], 6)];
  });
  const [enableSd, setEnableSd] = useState<boolean>(structure.hasSelectiveDynamics);
  const [sdFlags, setSdFlags] = useState<SelectiveDynamicsFlags>({ x: true, y: true, z: true });

  const coordModeOptions = useMemo<readonly SegmentedControlOption<'Direct' | 'Cartesian'>[]>(
    () => [
      { value: 'Direct', label: t('atomEdit.coordDirect') },
      { value: 'Cartesian', label: t('addAtomModal.coordCart') },
    ],
    [t],
  );

  const selectedIndices = useMemo(
    () => idsToIndices(structure, selectedAtomIds),
    [structure, selectedAtomIds],
  );

  const elemCheck = useMemo(() => {
    const trimmed = elementInput.trim();
    if (!trimmed) return null;
    const norm = normalizeElementSymbol(trimmed);
    const info = norm.isKnown ? getElement(norm.element) : undefined;
    return { trimmed, norm, info };
  }, [elementInput]);

  const parsedCoord = useMemo(() => {
    const a = Number(coords[0]);
    const b = Number(coords[1]);
    const c = Number(coords[2]);
    if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c)) {
      return null;
    }
    const vec: Vec3 = [a, b, c];
    try {
      const frac = coordMode === 'Cartesian' ? cartToFrac(vec, structure.lattice) : vec;
      const overlap = checkOverlap(structure, frac, 0.8);
      return { frac, overlap };
    } catch {
      return null;
    }
  }, [coords, coordMode, structure]);

  const handleModeSwitch = (nextMode: 'Direct' | 'Cartesian') => {
    if (nextMode === coordMode) return;
    if (parsedCoord) {
      const converted =
        nextMode === 'Cartesian'
          ? fracToCart(parsedCoord.frac, structure.lattice)
          : parsedCoord.frac;
      const digits = nextMode === 'Cartesian' ? 4 : 6;
      setCoords([fmt(converted[0], digits), fmt(converted[1], digits), fmt(converted[2], digits)]);
    }
    setCoordMode(nextMode);
  };

  const handleFillCentroid = () => {
    const centroid = computeSelectionCentroid(structure, selectedIndices);
    if (!centroid) return;
    const target = coordMode === 'Cartesian' ? centroid.cart : centroid.frac;
    const digits = coordMode === 'Cartesian' ? 4 : 6;
    setCoords([fmt(target[0], digits), fmt(target[1], digits), fmt(target[2], digits)]);
  };

  const canSubmit = elemCheck !== null && elemCheck.norm.isKnown && parsedCoord !== null;

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!canSubmit || !elemCheck || !parsedCoord) return;
    onConfirm({
      element: elemCheck.trimmed,
      frac: parsedCoord.frac,
      ...(enableSd ? { selectiveDynamics: sdFlags } : {}),
    });
    onClose();
  };

  const overlapTarget =
    parsedCoord?.overlap.nearestIndex !== null && parsedCoord?.overlap.nearestIndex !== undefined
      ? `${structure.atoms[parsedCoord.overlap.nearestIndex]!.element} #${
          parsedCoord.overlap.nearestIndex + 1
        }`
      : t('atomEdit.neighborFallback');

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      onSubmit={handleSubmit}
      title={initialFrac ? t('addAtomModal.titleInterstitial') : t('addAtomModal.titleAdd')}
      size="sm"
      isTextInput
      closeLabel={t('addAtomModal.closeLabel')}
      secondaryActions={
        <Button variant="secondary" size="md" onClick={onClose}>
          {t('common.cancel')}
        </Button>
      }
      primaryAction={
        <Button type="submit" variant="primary" size="md" disabled={!canSubmit}>
          {t('addAtomModal.submit')}
        </Button>
      }
      bodyClassName="space-y-4"
    >
      {/* Element input */}
      <div className="space-y-1.5">
        <label
          htmlFor="add-atom-element"
          className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]"
        >
          {t('addAtomModal.elementLabel')}
        </label>
        <input
          id="add-atom-element"
          type="text"
          autoFocus
          value={elementInput}
          onChange={(e) => setElementInput(e.target.value)}
          placeholder={t('addAtomModal.elementPlaceholder')}
          className={INPUT_CLASS}
        />
        {elemCheck && (
          <div className="flex items-center gap-2 text-[length:var(--text-sm)] leading-[1.4] tabular-nums">
            {elemCheck.norm.isKnown ? (
              <>
                <span
                  className="h-3 w-3 shrink-0 rounded-full border border-[var(--color-border-strong)]"
                  style={{ backgroundColor: resolveElementColor(elemCheck.norm.element) }}
                  aria-hidden="true"
                />
                <span className="text-[var(--color-text-muted)]">
                  {elemCheck.norm.element}
                  {elemCheck.info
                    ? ` · Z=${elemCheck.info.z}, r=${elemCheck.info.covalentRadius.toFixed(2)} Å`
                    : ''}
                </span>
              </>
            ) : (
              <span className="font-medium text-[var(--color-danger)]">
                {t('atomEdit.unknownElement', { symbol: elemCheck.trimmed })}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Coordinates */}
      <section className="space-y-2.5">
        <SectionHeader
          title={t('atomEdit.position')}
          action={
            selectedIndices.length > 0 ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={handleFillCentroid}
                className="min-h-7! px-2.5!"
              >
                <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('addAtomModal.fillCentroid')}</span>
              </Button>
            ) : undefined
          }
        />

        <SegmentedControl
          options={coordModeOptions}
          value={coordMode}
          onChange={handleModeSwitch}
          ariaLabel={t('atomEdit.coordModeAria')}
          size="sm"
          fullWidth
        />

        <div className="grid grid-cols-3 gap-2">
          {(['x', 'y', 'z'] as const).map((axisLabel, i) => (
            <label key={axisLabel} className="space-y-1">
              <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                {coordMode === 'Direct' ? ['a', 'b', 'c'][i] : `${axisLabel} (Å)`}
              </span>
              <input
                type="number"
                inputMode="decimal"
                step="any"
                aria-label={t('addAtomModal.coordAxisAria', {
                  axis: coordMode === 'Direct' ? ['a', 'b', 'c'][i]! : axisLabel,
                })}
                value={coords[i]}
                onChange={(e) => {
                  const next: [string, string, string] = [...coords];
                  next[i] = e.target.value;
                  setCoords(next);
                }}
                className={INPUT_CLASS}
              />
            </label>
          ))}
        </div>

        {parsedCoord?.overlap.hasOverlap && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-lg border border-[var(--color-warning)]/50 bg-[var(--color-warning-subtle)] px-3 py-2.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)]"
          >
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-warning)]"
              aria-hidden="true"
            />
            <span>
              {t('addAtomModal.overlapPrefix')}
              <strong className="font-semibold tabular-nums">
                {parsedCoord.overlap.minFound.toFixed(2)} Å
              </strong>
              {t('addAtomModal.overlapSuffix', { target: overlapTarget })}
            </span>
          </div>
        )}
      </section>

      {/* Selective Dynamics */}
      <section className="space-y-2.5">
        <SectionHeader title={t('atomEdit.selectiveDynamics')} />
        <Switch
          size="sm"
          label={t('addAtomModal.enableSd')}
          checked={enableSd}
          onChange={setEnableSd}
        />

        {enableSd && (
          <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
            {(['x', 'y', 'z'] as const).map((axis) => (
              <div key={axis} className="py-1.5">
                <Switch
                  size="sm"
                  label={t(
                    sdFlags[axis] ? 'addAtomModal.sdAxisRelaxed' : 'addAtomModal.sdAxisFixed',
                    { axis: axis.toUpperCase() },
                  )}
                  checked={sdFlags[axis]}
                  onChange={(checked) => setSdFlags((prev) => ({ ...prev, [axis]: checked }))}
                />
              </div>
            ))}
          </div>
        )}
      </section>
    </ModalShell>
  );
}
