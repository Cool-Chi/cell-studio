import { useMemo, useState, type FormEvent } from 'react';
import { Link2, Plus, Sparkles, Trash2 } from 'lucide-react';
import type { StructureState } from '../core';
import { useI18n } from '../i18n';
import {
  autoDetectPolyhedronRules,
  getCovalentRadiusOrDefault,
  getElementColor,
  getSuggestedMaxLengthFromBondSpecs,
  makePairKey,
  type PolyhedronRule,
  type ViewerSettings,
} from '../viewer';
import { Button, SectionHeader, SliderField, Switch } from './ui';

export interface PolyhedraSectionProps {
  readonly structure: StructureState;
  readonly settings: ViewerSettings;
  readonly onUpdateSettings: (patch: Partial<ViewerSettings>) => void;
  readonly resolveElementColor?: (symbol: string) => string;
  readonly hideHeader?: boolean;
}

function defaultMaxDistance(
  center: string,
  ligand: string,
  settings: Pick<ViewerSettings, 'bondSpecs' | 'bondTolerance' | 'customCutoffs'>,
): number {
  const suggested = getSuggestedMaxLengthFromBondSpecs(settings.bondSpecs, center, ligand);
  if (suggested !== undefined && Number.isFinite(suggested) && suggested > 0) {
    return Number(suggested.toFixed(2));
  }
  const key = makePairKey(center, ligand);
  const override = settings.customCutoffs[key];
  if (override !== undefined && Number.isFinite(override) && override > 0) {
    return Number(override.toFixed(2));
  }
  const dist =
    (getCovalentRadiusOrDefault(center) + getCovalentRadiusOrDefault(ligand)) *
    settings.bondTolerance;
  return Number(dist.toFixed(2));
}

export function PolyhedraSection({
  structure,
  settings,
  onUpdateSettings,
  resolveElementColor = getElementColor,
  hideHeader = false,
}: PolyhedraSectionProps) {
  const { t } = useI18n();
  const showPolyhedra = settings.showPolyhedra ?? false;
  const polyhedronOpacity = settings.polyhedronOpacity ?? 0.42;
  const showPolyhedronEdges = settings.showPolyhedronEdges ?? true;
  const rules = settings.polyhedronRules ?? [];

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

  const [addOpen, setAddOpen] = useState(false);
  const [newCenter, setNewCenter] = useState<string>('');
  const [newLigand, setNewLigand] = useState<string>('');
  const [newMaxDist, setNewMaxDist] = useState<string>('3.20');
  const [newMinCN, setNewMinCN] = useState<string>('4');
  const [newColor, setNewColor] = useState<string>('#38bdf8');
  const [detectHint, setDetectHint] = useState<'hintEmptyToggle' | 'hintEmptyDetect' | null>(null);

  const openAddForm = () => {
    const first = uniqueElements[0] ?? 'Fe';
    const second = uniqueElements[1] ?? first;
    setNewCenter(first);
    setNewLigand(second);
    setNewMaxDist(String(defaultMaxDistance(first, second, settings)));
    setNewMinCN('4');
    setNewColor(resolveElementColor(first));
    setDetectHint(null);
    setAddOpen(true);
  };

  const handleToggleShow = (checked: boolean) => {
    setDetectHint(null);
    if (checked && rules.length === 0) {
      const detected = autoDetectPolyhedronRules(structure, {
        bondSpecs: settings.bondSpecs,
        bondTolerance: settings.bondTolerance,
        customCutoffs: settings.customCutoffs,
      });
      if (detected.length === 0) {
        setDetectHint('hintEmptyToggle');
      }
      onUpdateSettings({ showPolyhedra: true, polyhedronRules: detected });
      return;
    }
    onUpdateSettings({ showPolyhedra: checked });
  };

  const handleAutoDetect = () => {
    const detected = autoDetectPolyhedronRules(structure, {
      bondSpecs: settings.bondSpecs,
      bondTolerance: settings.bondTolerance,
      customCutoffs: settings.customCutoffs,
    });
    if (detected.length === 0) {
      setDetectHint('hintEmptyDetect');
      onUpdateSettings({ polyhedronRules: [] });
      return;
    }
    setDetectHint(null);
    onUpdateSettings({
      showPolyhedra: true,
      polyhedronRules: detected,
    });
  };

  const handleRulePatch = (id: string, patch: Partial<PolyhedronRule>) => {
    const next = rules.map((r) => (r.id === id ? { ...r, ...patch } : r));
    onUpdateSettings({ polyhedronRules: next });
  };

  const handleDeleteRule = (id: string) => {
    const next = rules.filter((r) => r.id !== id);
    onUpdateSettings({ polyhedronRules: next });
  };

  const handleAddRuleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const center = newCenter.trim();
    const ligand = newLigand.trim();
    const maxDist = Number(newMaxDist);
    const minCN = Math.max(4, Math.min(24, Math.round(Number(newMinCN) || 4)));
    if (!center || !ligand || !Number.isFinite(maxDist) || maxDist <= 0) return;

    const existingIdx = rules.findIndex(
      (r) => r.centerElement === center && r.ligandElement === ligand,
    );
    const created: PolyhedronRule = {
      id: existingIdx >= 0 ? rules[existingIdx]!.id : `${center}-${ligand}-${Date.now()}`,
      centerElement: center,
      ligandElement: ligand,
      maxDistance: Number(maxDist.toFixed(3)),
      minCoordination: minCN,
      colorHex: newColor,
      enabled: true,
    };

    const next =
      existingIdx >= 0
        ? rules.map((r, i) => (i === existingIdx ? created : r))
        : [...rules, created];

    setDetectHint(null);
    setAddOpen(false);
    onUpdateSettings({
      showPolyhedra: true,
      polyhedronRules: next,
    });
  };

  return (
    <div className="space-y-3">
      {!hideHeader && (
        <SectionHeader
          title={t('polyhedra.title')}
          action={
            <span className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
              {t('common.activeCount', { count: rules.filter((r) => r.enabled).length })}
            </span>
          }
        />
      )}

      {/* Main Visibility Toggle */}
      <Switch
        size="sm"
        label={t('polyhedra.showToggle')}
        checked={showPolyhedra}
        onChange={handleToggleShow}
      />

      {/* Action Buttons: Auto-detect & Add rule */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={handleAutoDetect}
          className="min-w-0 flex-1 px-2.5!"
        >
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent)]" aria-hidden="true" />
          <span className="truncate">{t('polyhedra.autoDetect')}</span>
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={uniqueElements.length === 0}
          onClick={() => (addOpen ? setAddOpen(false) : openAddForm())}
          className="shrink-0 px-2.5!"
        >
          <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{t('polyhedra.addRule')}</span>
        </Button>
      </div>

      {detectHint && (
        <p className="rounded-md bg-[var(--color-warning-subtle)] px-3 py-2 text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-warning)]">
          {detectHint === 'hintEmptyToggle'
            ? t('polyhedra.hintEmptyToggle')
            : t('polyhedra.hintEmptyDetect')}
        </p>
      )}

      {/* Collapsible Flat Add Rule Form */}
      {addOpen && uniqueElements.length > 0 && (
        <form
          onSubmit={handleAddRuleSubmit}
          className="space-y-3 rounded-lg bg-[var(--color-surface-subtle)] p-3"
        >
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                {t('polyhedra.center')}
              </span>
              <select
                value={newCenter}
                onChange={(e) => {
                  const nextCenter = e.target.value;
                  setNewCenter(nextCenter);
                  setNewColor(resolveElementColor(nextCenter));
                  setNewMaxDist(String(defaultMaxDistance(nextCenter, newLigand, settings)));
                }}
                className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-[length:var(--text-sm)] font-medium text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
              >
                {uniqueElements.map((el) => (
                  <option key={el} value={el}>
                    {el}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                {t('polyhedra.ligand')}
              </span>
              <select
                value={newLigand}
                onChange={(e) => {
                  const nextLig = e.target.value;
                  setNewLigand(nextLig);
                  setNewMaxDist(String(defaultMaxDistance(newCenter, nextLig, settings)));
                }}
                className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-[length:var(--text-sm)] font-medium text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
              >
                {uniqueElements.map((el) => (
                  <option key={el} value={el}>
                    {el}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <label className="space-y-1">
              <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                {t('polyhedra.cutoff')}
              </span>
              <input
                type="number"
                inputMode="decimal"
                min={0.5}
                max={10}
                step={0.05}
                value={newMaxDist}
                onChange={(e) => setNewMaxDist(e.target.value)}
                className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-[length:var(--text-sm)] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                {t('polyhedra.minCn')}
              </span>
              <input
                type="number"
                inputMode="numeric"
                min={4}
                max={24}
                step={1}
                value={newMinCN}
                onChange={(e) => setNewMinCN(e.target.value)}
                className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-[length:var(--text-sm)] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                {t('polyhedra.color')}
              </span>
              <input
                type="color"
                value={newColor}
                onChange={(e) => setNewColor(e.target.value)}
                className="h-8 w-full cursor-pointer rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] p-0.5"
              />
            </label>
          </div>

          {(() => {
            const suggestedNew = getSuggestedMaxLengthFromBondSpecs(
              settings.bondSpecs,
              newCenter,
              newLigand,
            );
            const parsedDraft = Number(newMaxDist);
            const isSynced =
              suggestedNew !== undefined &&
              Number.isFinite(parsedDraft) &&
              Math.abs(parsedDraft - suggestedNew) < 0.005;

            return (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                {suggestedNew !== undefined ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={isSynced}
                    onClick={() => setNewMaxDist(suggestedNew.toFixed(2))}
                    className="min-h-7! px-2! text-[var(--color-text-muted)]"
                  >
                    <Link2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{t('polyhedra.syncBondCutoff')}</span>
                  </Button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setAddOpen(false)}
                    className="min-h-7! px-2.5!"
                  >
                    {t('common.cancel')}
                  </Button>
                  <Button type="submit" variant="primary" size="sm" className="min-h-7! px-3!">
                    {t('polyhedra.addRule')}
                  </Button>
                </div>
              </div>
            );
          })()}
        </form>
      )}

      {/* Hairline Rules List */}
      {rules.length > 0 && (
        <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
          {rules.map((rule) => {
            const swatchColor = rule.colorHex ?? resolveElementColor(rule.centerElement);
            const suggestedBondCutoff = getSuggestedMaxLengthFromBondSpecs(
              settings.bondSpecs,
              rule.centerElement,
              rule.ligandElement,
            );
            const isCutoffSynced =
              suggestedBondCutoff !== undefined &&
              Math.abs(rule.maxDistance - suggestedBondCutoff) < 0.005;

            return (
              <div key={rule.id} className="space-y-2 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <Switch
                      size="sm"
                      ariaLabel={t('polyhedra.toggleRuleAria', {
                        center: rule.centerElement,
                        ligand: rule.ligandElement,
                      })}
                      checked={rule.enabled}
                      onChange={(checked) => handleRulePatch(rule.id, { enabled: checked })}
                    />
                    <input
                      type="color"
                      aria-label={t('polyhedra.colorRuleAria', {
                        center: rule.centerElement,
                        ligand: rule.ligandElement,
                      })}
                      value={swatchColor}
                      onChange={(e) => handleRulePatch(rule.id, { colorHex: e.target.value })}
                      className="h-5 w-5 shrink-0 cursor-pointer rounded border border-[var(--color-border)] bg-transparent p-0"
                    />
                    <span className="truncate text-[length:var(--text-body)] font-semibold text-[var(--color-text)] tabular-nums">
                      {rule.centerElement} → {rule.ligandElement}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {suggestedBondCutoff !== undefined && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={isCutoffSynced}
                        onClick={() =>
                          handleRulePatch(rule.id, {
                            maxDistance: Number(suggestedBondCutoff.toFixed(2)),
                          })
                        }
                        aria-label={t('polyhedra.syncBondCutoffAria', {
                          center: rule.centerElement,
                          ligand: rule.ligandElement,
                          cutoff: suggestedBondCutoff.toFixed(2),
                        })}
                        title={t('polyhedra.syncBondCutoffAria', {
                          center: rule.centerElement,
                          ligand: rule.ligandElement,
                          cutoff: suggestedBondCutoff.toFixed(2),
                        })}
                        className="min-h-7! gap-1 px-2! text-[var(--color-text-muted)]"
                      >
                        <Link2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{t('polyhedra.syncBondCutoff')}</span>
                      </Button>
                    )}

                    <Button
                      variant="ghost"
                      size="sm"
                      iconOnly
                      onClick={() => handleDeleteRule(rule.id)}
                      aria-label={t('polyhedra.removeRuleAria', {
                        center: rule.centerElement,
                        ligand: rule.ligandElement,
                      })}
                      title={t('polyhedra.removeRuleAria', {
                        center: rule.centerElement,
                        ligand: rule.ligandElement,
                      })}
                      className="text-[var(--color-text-muted)] hover:bg-[var(--color-danger-subtle)] hover:text-[var(--color-danger)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="flex items-center justify-between gap-1.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                    <span>{t('polyhedra.maxDist')}</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      min={0.5}
                      max={10}
                      step={0.05}
                      aria-label={t('polyhedra.maxDistAria', {
                        center: rule.centerElement,
                        ligand: rule.ligandElement,
                      })}
                      value={Number(rule.maxDistance.toFixed(2))}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v > 0) {
                          handleRulePatch(rule.id, { maxDistance: v });
                        }
                      }}
                      className="h-7 w-18 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-1.5 text-right text-[length:var(--text-sm)] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-1.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                    <span>{t('polyhedra.minCn')}</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={4}
                      max={24}
                      step={1}
                      aria-label={t('polyhedra.minCnAria', {
                        center: rule.centerElement,
                        ligand: rule.ligandElement,
                      })}
                      value={rule.minCoordination}
                      onChange={(e) => {
                        const v = Math.round(Number(e.target.value));
                        if (Number.isFinite(v) && v >= 4 && v <= 24) {
                          handleRulePatch(rule.id, { minCoordination: v });
                        }
                      }}
                      className="h-7 w-16 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-1.5 text-right text-[length:var(--text-sm)] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
                    />
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Opacity, Edges & Boundary Sync Note */}
      {(showPolyhedra || rules.length > 0) && (
        <div className="space-y-3 pt-1">
          <SliderField
            id="polyhedron-opacity-slider"
            label={t('polyhedra.faceOpacity')}
            min={0.1}
            max={0.9}
            step={0.02}
            value={polyhedronOpacity}
            formatValue={(v) => `${Math.round(v * 100)}%`}
            onChange={(val) => onUpdateSettings({ polyhedronOpacity: val })}
          />

          <div className="space-y-2">
            <Switch
              size="sm"
              label={t('polyhedra.showEdges')}
              checked={showPolyhedronEdges}
              onChange={(checked) => onUpdateSettings({ showPolyhedronEdges: checked })}
            />
            <p className="text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)]">
              {t('polyhedra.boundarySyncNote')}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
