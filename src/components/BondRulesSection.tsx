import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Plus, Sparkles, Trash2 } from 'lucide-react';
import type { StructureState } from '../core';
import type { BondSpecPatch } from '../hooks/useViewportSettings';
import { useI18n } from '../i18n';
import {
  getElementColor,
  makePairKey,
  type BondSpec,
  type ViewerSettings,
} from '../viewer';
import { Button, Switch } from './ui';

export interface BondRulesSectionProps {
  readonly structure: StructureState;
  readonly settings: ViewerSettings;
  readonly resolveElementColor?: (symbol: string) => string;
  readonly onUpdateSettings: (patch: Partial<ViewerSettings>) => void;
  readonly onUpdateBondSpec: (id: string, patch: BondSpecPatch) => void;
  readonly onAddBondSpec: (elementA: string, elementB: string, overrides?: BondSpecPatch) => void;
  readonly onRemoveBondSpec: (id: string) => void;
  readonly onResetBondSpecsAuto: () => void;
}

const MAX_BOND_LENGTH_ANGSTROM = 10;
const MIN_BOND_GAP_ANGSTROM = 0.05;

function BondStyleGlyph({ dashed }: { readonly dashed: boolean }) {
  return (
    <svg
      width="16"
      height="6"
      viewBox="0 0 16 6"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      {dashed ? (
        <line
          x1="1"
          y1="3"
          x2="15"
          y2="3"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeDasharray="3 3"
        />
      ) : (
        <line
          x1="1"
          y1="3"
          x2="15"
          y2="3"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

interface BondRuleRowProps {
  readonly spec: BondSpec;
  readonly resolveElementColor: (symbol: string) => string;
  readonly onUpdateBondSpec: (id: string, patch: BondSpecPatch) => void;
  readonly onRemoveBondSpec: (id: string) => void;
}

function BondRuleRow({
  spec,
  resolveElementColor,
  onUpdateBondSpec,
  onRemoveBondSpec,
}: BondRuleRowProps) {
  const { t } = useI18n();
  const [minDraft, setMinDraft] = useState<string>(() => spec.minLength.toFixed(2));
  const [maxDraft, setMaxDraft] = useState<string>(() => spec.maxLength.toFixed(2));

  useEffect(() => {
    setMinDraft(spec.minLength.toFixed(2));
  }, [spec.minLength]);

  useEffect(() => {
    setMaxDraft(spec.maxLength.toFixed(2));
  }, [spec.maxLength]);

  const pairLabel = `${spec.elementA}-${spec.elementB}`;
  const isDashed = spec.style === 'dashed';

  const handleMinChange = (raw: string) => {
    setMinDraft(raw);
    const trimmed = raw.trim();
    if (trimmed === '') return;
    const parsed = Number(trimmed);
    if (
      Number.isFinite(parsed) &&
      parsed >= 0 &&
      parsed < spec.maxLength &&
      parsed <= MAX_BOND_LENGTH_ANGSTROM
    ) {
      onUpdateBondSpec(spec.id, { minLength: Number(parsed.toFixed(2)) });
    }
  };

  const commitMinBlur = () => {
    const trimmed = minDraft.trim();
    const formattedCurrent = spec.minLength.toFixed(2);
    if (trimmed === formattedCurrent) {
      return;
    }
    const parsed = Number(trimmed);
    if (trimmed === '' || !Number.isFinite(parsed)) {
      setMinDraft(formattedCurrent);
      return;
    }
    const upperBound = Math.max(0, Number((spec.maxLength - MIN_BOND_GAP_ANGSTROM).toFixed(2)));
    const clamped = Math.max(0, Math.min(upperBound, parsed));
    const rounded = Number(clamped.toFixed(2));
    if (Math.abs(rounded - spec.minLength) <= 1e-9) {
      setMinDraft(formattedCurrent);
      return;
    }
    if (rounded < spec.maxLength) {
      onUpdateBondSpec(spec.id, { minLength: rounded });
      setMinDraft(rounded.toFixed(2));
    } else {
      setMinDraft(formattedCurrent);
    }
  };

  const handleMaxChange = (raw: string) => {
    setMaxDraft(raw);
    const trimmed = raw.trim();
    if (trimmed === '') return;
    const parsed = Number(trimmed);
    if (
      Number.isFinite(parsed) &&
      parsed > spec.minLength &&
      parsed <= MAX_BOND_LENGTH_ANGSTROM
    ) {
      onUpdateBondSpec(spec.id, { maxLength: Number(parsed.toFixed(2)) });
    }
  };

  const commitMaxBlur = () => {
    const trimmed = maxDraft.trim();
    const formattedCurrent = spec.maxLength.toFixed(2);
    if (trimmed === formattedCurrent) {
      return;
    }
    const parsed = Number(trimmed);
    if (trimmed === '' || !Number.isFinite(parsed)) {
      setMaxDraft(formattedCurrent);
      return;
    }
    const lowerBound = Math.min(
      MAX_BOND_LENGTH_ANGSTROM,
      Number((spec.minLength + MIN_BOND_GAP_ANGSTROM).toFixed(2)),
    );
    const clamped = Math.max(lowerBound, Math.min(MAX_BOND_LENGTH_ANGSTROM, parsed));
    const rounded = Number(clamped.toFixed(2));
    if (Math.abs(rounded - spec.maxLength) <= 1e-9) {
      setMaxDraft(formattedCurrent);
      return;
    }
    if (rounded > spec.minLength) {
      onUpdateBondSpec(spec.id, { maxLength: rounded });
      setMaxDraft(rounded.toFixed(2));
    } else {
      setMaxDraft(formattedCurrent);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>, commit: () => void) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commit();
      event.currentTarget.blur();
    }
  };

  return (
    <div data-testid={`bond-rule-row-${spec.id}`} className="space-y-2 py-2.5">
      {/* Row 1: Enable switch, color dots + pair label, Solid/Dashed toggle, Delete */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Switch
            size="sm"
            ariaLabel={t('bondRules.toggleRuleAria', { pair: pairLabel })}
            checked={spec.enabled}
            onChange={(checked) => onUpdateBondSpec(spec.id, { enabled: checked })}
          />
          <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
            <span
              className="h-2.5 w-2.5 rounded-full border border-black/20"
              style={{ backgroundColor: resolveElementColor(spec.elementA) }}
            />
            <span
              className="h-2.5 w-2.5 rounded-full border border-black/20"
              style={{ backgroundColor: resolveElementColor(spec.elementB) }}
            />
          </span>
          <span
            className={`truncate text-[length:var(--text-body)] font-semibold leading-[1.4] tabular-nums ${
              spec.enabled ? 'text-[var(--color-text)]' : 'text-[var(--color-text-muted)]'
            }`}
          >
            {pairLabel}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant="secondary"
            size="sm"
            aria-pressed={isDashed}
            aria-label={t('bondRules.toggleStyleAria', {
              pair: pairLabel,
              style: isDashed ? t('bondRules.styleSolid') : t('bondRules.styleDashed'),
            })}
            title={isDashed ? t('bondRules.styleDashed') : t('bondRules.styleSolid')}
            onClick={() =>
              onUpdateBondSpec(spec.id, { style: isDashed ? 'solid' : 'dashed' })
            }
            className={`min-h-7! gap-1.5 px-2! text-[length:var(--text-sm)]! ${
              isDashed
                ? 'border-[var(--color-accent)]! bg-[var(--color-accent-subtle)]! text-[var(--color-text)]!'
                : ''
            }`}
          >
            <BondStyleGlyph dashed={isDashed} />
            <span>{isDashed ? t('bondRules.styleDashed') : t('bondRules.styleSolid')}</span>
          </Button>

          <Button
            variant="ghost"
            size="sm"
            iconOnly
            onClick={() => onRemoveBondSpec(spec.id)}
            aria-label={t('bondRules.removeRuleAria', { pair: pairLabel })}
            title={t('bondRules.removeRuleAria', { pair: pairLabel })}
            className="text-[var(--color-text-muted)] hover:bg-[var(--color-danger-subtle)] hover:text-[var(--color-danger)]"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Row 2: Min / Max bond length inputs in Angstroms */}
      <div className="grid grid-cols-2 gap-2">
        <label className="flex items-center justify-between gap-1.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
          <span className="shrink-0">{t('bondRules.minLabel')}</span>
          <input
            type="number"
            inputMode="decimal"
            min={0}
            max={9.95}
            step={0.05}
            aria-label={t('bondRules.minAria', { pair: pairLabel })}
            value={minDraft}
            onChange={(e) => handleMinChange(e.target.value)}
            onBlur={commitMinBlur}
            onKeyDown={(e) => handleKeyDown(e, commitMinBlur)}
            className="h-8 w-20 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 text-right text-[length:var(--text-sm)] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
          />
        </label>

        <label className="flex items-center justify-between gap-1.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
          <span className="shrink-0">{t('bondRules.maxLabel')}</span>
          <input
            type="number"
            inputMode="decimal"
            min={0.05}
            max={10}
            step={0.05}
            aria-label={t('bondRules.maxAria', { pair: pairLabel })}
            value={maxDraft}
            onChange={(e) => handleMaxChange(e.target.value)}
            onBlur={commitMaxBlur}
            onKeyDown={(e) => handleKeyDown(e, commitMaxBlur)}
            className="h-8 w-20 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 text-right text-[length:var(--text-sm)] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
          />
        </label>
      </div>
    </div>
  );
}

export function BondRulesSection({
  structure,
  settings,
  resolveElementColor = getElementColor,
  onUpdateSettings,
  onUpdateBondSpec,
  onAddBondSpec,
  onRemoveBondSpec,
  onResetBondSpecsAuto,
}: BondRulesSectionProps) {
  const { t } = useI18n();
  const bondSpecs = settings.bondSpecs ?? [];
  const completeBoundaryLigands = settings.completeBoundaryLigands ?? true;

  const uniqueElements = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const atom of structure.atoms) {
      if (!seen.has(atom.element)) {
        seen.add(atom.element);
        list.push(atom.element);
      }
    }
    return list;
  }, [structure.atoms]);

  const [newElementA, setNewElementA] = useState<string>(() => uniqueElements[0] ?? '');
  const [newElementB, setNewElementB] = useState<string>(
    () => uniqueElements[1] ?? uniqueElements[0] ?? '',
  );
  const [addHint, setAddHint] = useState<string | null>(null);

  useEffect(() => {
    if (uniqueElements.length === 0) {
      setNewElementA('');
      setNewElementB('');
      setAddHint(null);
      return;
    }
    setNewElementA((prev) => (uniqueElements.includes(prev) ? prev : uniqueElements[0]!));
    setNewElementB((prev) =>
      uniqueElements.includes(prev) ? prev : (uniqueElements[1] ?? uniqueElements[0]!),
    );
    setAddHint(null);
  }, [uniqueElements]);

  const handleAutoDetect = () => {
    setAddHint(null);
    onResetBondSpecsAuto();
  };

  const handleAddPairSubmit = (event: FormEvent) => {
    event.preventDefault();
    const elA = newElementA.trim();
    const elB = newElementB.trim();
    if (!elA || !elB) return;

    const canonicalId = makePairKey(elA, elB);
    const existing = bondSpecs.find(
      (spec) => spec.id === canonicalId || makePairKey(spec.elementA, spec.elementB) === canonicalId,
    );

    if (existing) {
      const existingLabel = `${existing.elementA}-${existing.elementB}`;
      if (!existing.enabled) {
        onUpdateBondSpec(existing.id, { enabled: true });
        setAddHint(t('bondRules.hintEnabledExisting', { pair: existingLabel }));
      } else {
        setAddHint(t('bondRules.hintAlreadyExists', { pair: existingLabel }));
      }
      return;
    }

    setAddHint(null);
    onAddBondSpec(elA, elB);
  };

  return (
    <div className="space-y-3">
      {/* Top Controls: Complete Boundary Ligands + Auto-detect */}
      <div className="space-y-2.5">
        <Switch
          size="sm"
          label={t('bondRules.completeBoundary')}
          title={t('bondRules.completeBoundaryTitle')}
          checked={completeBoundaryLigands}
          onChange={(checked) => onUpdateSettings({ completeBoundaryLigands: checked })}
        />

        <Button
          variant="secondary"
          size="sm"
          onClick={handleAutoDetect}
          className="w-full px-2.5!"
        >
          <Sparkles
            className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent)]"
            aria-hidden="true"
          />
          <span>{t('bondRules.autoDetect')}</span>
        </Button>

        {!settings.showBonds && (
          <p className="text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)]">
            {t('bondRules.bondsHiddenHint')}
          </p>
        )}
      </div>

      {/* Hairline-Divided Element-Pair Rules List */}
      {bondSpecs.length === 0 ? (
        <p className="border-y border-[var(--color-border)] py-2.5 text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)]">
          {t('bondRules.emptyList')}
        </p>
      ) : (
        <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
          {bondSpecs.map((spec) => (
            <BondRuleRow
              key={spec.id}
              spec={spec}
              resolveElementColor={resolveElementColor}
              onUpdateBondSpec={onUpdateBondSpec}
              onRemoveBondSpec={onRemoveBondSpec}
            />
          ))}
        </div>
      )}

      {/* Compact Add Element Pair Row */}
      {uniqueElements.length > 0 && (
        <div className="space-y-1.5">
          <form onSubmit={handleAddPairSubmit} className="flex items-center gap-1.5">
            <select
              aria-label={t('bondRules.elementAAria')}
              value={newElementA}
              onChange={(e) => {
                setNewElementA(e.target.value);
                setAddHint(null);
              }}
              className="h-8 min-w-0 flex-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 text-[length:var(--text-sm)] font-medium text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
            >
              {uniqueElements.map((el) => (
                <option key={el} value={el}>
                  {el}
                </option>
              ))}
            </select>

            <span
              className="shrink-0 text-[length:var(--text-sm)] text-[var(--color-text-muted)]"
              aria-hidden="true"
            >
              -
            </span>

            <select
              aria-label={t('bondRules.elementBAria')}
              value={newElementB}
              onChange={(e) => {
                setNewElementB(e.target.value);
                setAddHint(null);
              }}
              className="h-8 min-w-0 flex-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 text-[length:var(--text-sm)] font-medium text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
            >
              {uniqueElements.map((el) => (
                <option key={el} value={el}>
                  {el}
                </option>
              ))}
            </select>

            <Button
              type="submit"
              variant="secondary"
              size="sm"
              className="min-h-8! shrink-0 px-2.5!"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('bondRules.addPair')}</span>
            </Button>
          </form>

          {addHint && (
            <p
              role="status"
              className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
            >
              {addHint}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
