import { useMemo, useState, type FormEvent } from 'react';
import { Plus, Sparkles, Trash2 } from 'lucide-react';
import type { StructureState } from '../core';
import {
  autoDetectPolyhedronRules,
  getCovalentRadiusOrDefault,
  getElementColor,
  makePairKey,
  type PolyhedronRule,
  type ViewerSettings,
} from '../viewer';

export interface PolyhedraSectionProps {
  readonly structure: StructureState;
  readonly settings: ViewerSettings;
  readonly onUpdateSettings: (patch: Partial<ViewerSettings>) => void;
}

function defaultMaxDistance(
  center: string,
  ligand: string,
  settings: Pick<ViewerSettings, 'bondTolerance' | 'customCutoffs'>,
): number {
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
}: PolyhedraSectionProps) {
  const showPolyhedra = settings.showPolyhedra ?? false;
  const polyhedronOpacity = settings.polyhedronOpacity ?? 0.42;
  const showPolyhedronEdges = settings.showPolyhedronEdges ?? true;
  const completeBoundaryPolyhedra = settings.completeBoundaryPolyhedra ?? true;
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
  const [detectHint, setDetectHint] = useState<string | null>(null);

  const openAddForm = () => {
    const first = uniqueElements[0] ?? 'Fe';
    const second = uniqueElements[1] ?? first;
    setNewCenter(first);
    setNewLigand(second);
    setNewMaxDist(String(defaultMaxDistance(first, second, settings)));
    setNewMinCN('4');
    setNewColor(getElementColor(first));
    setDetectHint(null);
    setAddOpen(true);
  };

  const handleToggleShow = (checked: boolean) => {
    setDetectHint(null);
    if (checked && rules.length === 0) {
      const detected = autoDetectPolyhedronRules(structure, {
        bondTolerance: settings.bondTolerance,
        customCutoffs: settings.customCutoffs,
      });
      if (detected.length === 0) {
        setDetectHint('No automatic centers (CN ≥ 4) found. Use + Add Rule to define one.');
      }
      onUpdateSettings({ showPolyhedra: true, polyhedronRules: detected });
      return;
    }
    onUpdateSettings({ showPolyhedra: checked });
  };

  const handleAutoDetect = () => {
    const detected = autoDetectPolyhedronRules(structure, {
      bondTolerance: settings.bondTolerance,
      customCutoffs: settings.customCutoffs,
    });
    if (detected.length === 0) {
      setDetectHint('No automatic metal/metalloid centers (CN ≥ 4) detected.');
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
    <section className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-slate-700 dark:text-slate-300">
          Coordination Polyhedra
        </h3>
        <span className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
          {rules.filter((r) => r.enabled).length} active
        </span>
      </div>

      {/* Main Visibility Toggle */}
      <label className="flex cursor-pointer items-center justify-between gap-3 py-0.5">
        <span className="text-slate-700 dark:text-slate-300">Show Polyhedra</span>
        <input
          type="checkbox"
          checked={showPolyhedra}
          onChange={(e) => handleToggleShow(e.target.checked)}
          className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950"
        />
      </label>

      {/* Action Buttons: Auto-Detect & + Add Rule */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={handleAutoDetect}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
        >
          <Sparkles className="h-3 w-3 text-sky-500" aria-hidden="true" />
          Auto-Detect Rules
        </button>
        <button
          type="button"
          disabled={uniqueElements.length === 0}
          onClick={() => (addOpen ? setAddOpen(false) : openAddForm())}
          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          <Plus className="h-3 w-3" aria-hidden="true" />
          Add Rule
        </button>
      </div>

      {detectHint && (
        <p className="rounded-md border border-amber-300/70 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800 dark:border-amber-800/80 dark:bg-amber-950/50 dark:text-amber-300">
          {detectHint}
        </p>
      )}

      {/* Collapsible Add Rule Form */}
      {addOpen && uniqueElements.length > 0 && (
        <form
          onSubmit={handleAddRuleSubmit}
          className="space-y-2.5 rounded-lg border border-sky-200 bg-sky-50/50 p-2.5 dark:border-sky-900/70 dark:bg-sky-950/30"
        >
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="block text-[10px] font-medium text-slate-600 dark:text-slate-400">
                Center
              </span>
              <select
                value={newCenter}
                onChange={(e) => {
                  const nextCenter = e.target.value;
                  setNewCenter(nextCenter);
                  setNewColor(getElementColor(nextCenter));
                  setNewMaxDist(String(defaultMaxDistance(nextCenter, newLigand, settings)));
                }}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                {uniqueElements.map((el) => (
                  <option key={el} value={el}>
                    {el}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-[10px] font-medium text-slate-600 dark:text-slate-400">
                Ligand
              </span>
              <select
                value={newLigand}
                onChange={(e) => {
                  const nextLig = e.target.value;
                  setNewLigand(nextLig);
                  setNewMaxDist(String(defaultMaxDistance(newCenter, nextLig, settings)));
                }}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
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
              <span className="block text-[10px] font-medium text-slate-600 dark:text-slate-400">
                Cutoff (Å)
              </span>
              <input
                type="number"
                min={0.5}
                max={10}
                step={0.05}
                value={newMaxDist}
                onChange={(e) => setNewMaxDist(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-1.5 py-1 font-mono text-xs tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[10px] font-medium text-slate-600 dark:text-slate-400">
                Min CN
              </span>
              <input
                type="number"
                min={4}
                max={24}
                step={1}
                value={newMinCN}
                onChange={(e) => setNewMinCN(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-1.5 py-1 font-mono text-xs tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[10px] font-medium text-slate-600 dark:text-slate-400">
                Color
              </span>
              <input
                type="color"
                value={newColor}
                onChange={(e) => setNewColor(e.target.value)}
                className="h-[26px] w-full cursor-pointer rounded border border-slate-300 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
          </div>

          <div className="flex items-center justify-end gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              className="rounded px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-500"
            >
              Add Rule
            </button>
          </div>
        </form>
      )}

      {/* Rules List */}
      {rules.length > 0 && (
        <div className="space-y-1.5">
          {rules.map((rule) => {
            const swatchColor = rule.colorHex ?? getElementColor(rule.centerElement);
            return (
              <div
                key={rule.id}
                className="space-y-1.5 rounded-md border border-slate-200/80 bg-slate-50/70 p-2 dark:border-slate-800 dark:bg-slate-950/60"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <input
                      type="checkbox"
                      aria-label={`Enable ${rule.centerElement} to ${rule.ligandElement} polyhedron`}
                      checked={rule.enabled}
                      onChange={(e) => handleRulePatch(rule.id, { enabled: e.target.checked })}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-900"
                    />
                    <input
                      type="color"
                      aria-label={`Polyhedron color for ${rule.centerElement}-${rule.ligandElement}`}
                      value={swatchColor}
                      onChange={(e) => handleRulePatch(rule.id, { colorHex: e.target.value })}
                      className="h-4 w-4 shrink-0 cursor-pointer rounded border border-black/20 bg-transparent p-0"
                    />
                    <span className="truncate font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">
                      {rule.centerElement} → {rule.ligandElement}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleDeleteRule(rule.id)}
                    aria-label={`Remove ${rule.centerElement} to ${rule.ligandElement} rule`}
                    className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/60 dark:hover:text-rose-400"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 pl-5">
                  <label className="flex items-center justify-between gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>Max d</span>
                    <input
                      type="number"
                      min={0.5}
                      max={10}
                      step={0.05}
                      aria-label={`Max bond distance for ${rule.centerElement}-${rule.ligandElement}`}
                      value={Number(rule.maxDistance.toFixed(2))}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v > 0) {
                          handleRulePatch(rule.id, { maxDistance: v });
                        }
                      }}
                      className="w-16 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-right font-mono text-[11px] tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>Min CN</span>
                    <input
                      type="number"
                      min={4}
                      max={24}
                      step={1}
                      aria-label={`Minimum coordination number for ${rule.centerElement}-${rule.ligandElement}`}
                      value={rule.minCoordination}
                      onChange={(e) => {
                        const v = Math.round(Number(e.target.value));
                        if (Number.isFinite(v) && v >= 4 && v <= 24) {
                          handleRulePatch(rule.id, { minCoordination: v });
                        }
                      }}
                      className="w-14 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-right font-mono text-[11px] tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Opacity, Edges & Boundary Completion */}
      {(showPolyhedra || rules.length > 0) && (
        <div className="space-y-2.5 pt-1">
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label
                htmlFor="polyhedron-opacity-slider"
                className="text-slate-700 dark:text-slate-300"
              >
                Face Opacity
              </label>
              <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {Math.round(polyhedronOpacity * 100)}%
              </span>
            </div>
            <input
              id="polyhedron-opacity-slider"
              type="range"
              min={0.1}
              max={0.9}
              step={0.02}
              value={polyhedronOpacity}
              onChange={(e) =>
                onUpdateSettings({ polyhedronOpacity: Number(e.target.value) })
              }
              className="w-full accent-sky-500"
            />
          </div>

          <label className="flex cursor-pointer items-center justify-between gap-3 py-0.5">
            <span className="text-slate-700 dark:text-slate-300">Show Edges</span>
            <input
              type="checkbox"
              checked={showPolyhedronEdges}
              onChange={(e) =>
                onUpdateSettings({ showPolyhedronEdges: e.target.checked })
              }
              className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-3 py-0.5">
            <span
              className="text-slate-700 dark:text-slate-300"
              title="Complete partial coordination shells across periodic cell boundaries"
            >
              Complete Boundary Polyhedra
            </span>
            <input
              type="checkbox"
              checked={completeBoundaryPolyhedra}
              onChange={(e) =>
                onUpdateSettings({ completeBoundaryPolyhedra: e.target.checked })
              }
              className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950"
            />
          </label>
        </div>
      )}
    </section>
  );
}
