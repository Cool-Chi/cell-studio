import { useMemo, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { StructureState } from '../core';
import { useI18n } from '../i18n';
import {
  getCovalentRadiusOrDefault,
  getElementColor,
  listElementPairs,
  type ColorPaletteId,
  type DisplayStyle,
  type ShadingStyle,
  type VectorFieldData,
  type ViewerSettings,
} from '../viewer';
import { ElementColorSection } from './ElementColorSection';
import { LatticePlaneSection } from './LatticePlaneSection';
import { PolyhedraSection } from './PolyhedraSection';
import { VectorOverlaySection } from './VectorOverlaySection';
import { Button, CollapsibleSection, SliderField, Switch } from './ui';

export interface ControlPanelProps {
  readonly structure: StructureState;
  readonly settings: ViewerSettings;
  readonly selectedAtomIds: ReadonlySet<string>;
  readonly vectorField: VectorFieldData | null;
  readonly renderedVectorCount: number;
  readonly maxVectorMagnitude: number;
  readonly xyzVacuumPadding: number;
  readonly globalElementColors: Readonly<Record<string, string>>;
  readonly applyElementColorGlobally: boolean;
  readonly resolveElementColor?: (symbol: string) => string;
  readonly onUpdateSettings: (patch: Partial<ViewerSettings>) => void;
  readonly onChangeVectorField: (next: VectorFieldData | null) => void;
  readonly onSetApplyElementColorGlobally: (enabled: boolean) => void;
  readonly onSetElementColor: (symbol: string, hex: string, applyGlobally?: boolean) => void;
  readonly onResetElementColor: (symbol: string, applyGlobally?: boolean) => void;
  readonly onResetAllElementColors: (applyGlobally?: boolean) => void;
}

type DisplaySectionKey =
  | 'rendering'
  | 'elementColors'
  | 'geometry'
  | 'polyhedra'
  | 'latticePlanes'
  | 'vectorField';

const DEFAULT_EXPANDED_SECTIONS: Record<DisplaySectionKey, boolean> = {
  rendering: true,
  elementColors: true,
  geometry: true,
  polyhedra: false,
  latticePlanes: false,
  vectorField: false,
};

const CHOICE_BTN_BASE =
  'flex min-h-9 items-center justify-center rounded-md border px-2.5 py-1.5 text-center text-[length:var(--text-sm)] leading-[1.35] transition-[background-color,border-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]';

export function ControlPanel({
  structure,
  settings,
  selectedAtomIds,
  vectorField,
  renderedVectorCount,
  maxVectorMagnitude,
  xyzVacuumPadding,
  globalElementColors,
  applyElementColorGlobally,
  resolveElementColor = getElementColor,
  onUpdateSettings,
  onChangeVectorField,
  onSetApplyElementColorGlobally,
  onSetElementColor,
  onResetElementColor,
  onResetAllElementColors,
}: ControlPanelProps) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState<Record<DisplaySectionKey, boolean>>(
    DEFAULT_EXPANDED_SECTIONS,
  );
  const [pairDrafts, setPairDrafts] = useState<Record<string, string>>({});

  const toggleSection = (key: DisplaySectionKey) => {
    setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const shadingOptions = useMemo<readonly { readonly value: ShadingStyle; readonly label: string }[]>(
    () => [
      { value: 'standard', label: t('display.shadingStandard') },
      { value: 'glossy', label: t('display.shadingGlossy') },
      { value: 'matte', label: t('display.shadingMatte') },
      { value: 'toon', label: t('display.shadingToon') },
    ],
    [t],
  );

  const styleOptions = useMemo<readonly { readonly value: DisplayStyle; readonly label: string }[]>(
    () => [
      { value: 'ball-and-stick', label: t('display.styleBallStick') },
      { value: 'space-filling', label: t('display.styleSpaceFill') },
      { value: 'stick', label: t('display.styleStick') },
      { value: 'polyhedral', label: t('display.stylePolyhedral') },
    ],
    [t],
  );

  const pairs = useMemo(() => listElementPairs(structure), [structure]);
  const hasCustomCutoffs = Object.keys(settings.customCutoffs).length > 0;
  const activeShadingStyle: ShadingStyle = settings.shadingStyle ?? 'standard';
  const activeColorPalette: ColorPaletteId = settings.colorPalette ?? 'cpk';
  const tabElementColors = settings.elementColorOverrides ?? {};

  const polyhedraRules = settings.polyhedronRules ?? [];
  const activePolyhedraCount = settings.showPolyhedra
    ? polyhedraRules.filter((rule) => rule.enabled).length
    : 0;
  const showPolyhedralEmptyHint =
    settings.style === 'polyhedral' && activePolyhedraCount === 0;

  const activePlaneCount = (settings.latticePlanes ?? []).filter((plane) => plane.enabled).length;

  const polyhedraSummary =
    activePolyhedraCount > 0
      ? t('common.activeCount', { count: activePolyhedraCount })
      : undefined;
  const latticePlaneSummary =
    activePlaneCount > 0 ? t('common.activeCount', { count: activePlaneCount }) : undefined;
  const vectorFieldSummary = vectorField
    ? settings.vectorOverlay?.enabled
      ? t('vectors.shownCount', { count: renderedVectorCount })
      : t('display.summaryHidden')
    : undefined;

  const atomScaleDisabled = settings.style === 'space-filling' || settings.style === 'stick';
  const atomScaleHint =
    settings.style === 'space-filling'
      ? t('display.atomScaleSpaceFillHint')
      : settings.style === 'stick'
        ? t('display.atomScaleStickHint')
        : undefined;

  const commitPairCutoff = (pairKey: string, raw: string) => {
    const trimmed = raw.trim();
    if (trimmed === '') {
      const next = { ...settings.customCutoffs };
      delete next[pairKey];
      onUpdateSettings({ customCutoffs: next });
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 12) return;
    onUpdateSettings({
      customCutoffs: {
        ...settings.customCutoffs,
        [pairKey]: Number(parsed.toFixed(3)),
      },
    });
  };

  const resetPairCutoff = (pairKey: string) => {
    const next = { ...settings.customCutoffs };
    delete next[pairKey];
    onUpdateSettings({ customCutoffs: next });
    setPairDrafts((prev) => {
      const copy = { ...prev };
      delete copy[pairKey];
      return copy;
    });
  };

  const resetAllCutoffs = () => {
    onUpdateSettings({ customCutoffs: {} });
    setPairDrafts({});
  };

  return (
    <div className="text-[length:var(--text-body)]">
      {/* 1. Rendering style & visual effects (default expanded) */}
      <CollapsibleSection
        testId="display-section-rendering"
        title={t('display.sectionRendering')}
        expanded={expanded.rendering}
        onToggle={() => toggleSection('rendering')}
      >
        <div className="space-y-2">
          <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
            {t('display.shadingTitle')}
          </span>
          <div
            role="radiogroup"
            aria-label={t('display.shadingAria')}
            className="grid grid-cols-2 gap-1.5"
          >
            {shadingOptions.map((opt) => {
              const selected = activeShadingStyle === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => onUpdateSettings({ shadingStyle: opt.value })}
                  className={`${CHOICE_BTN_BASE} ${
                    selected
                      ? 'border-[var(--color-accent)] bg-[var(--color-accent-subtle)] font-semibold text-[var(--color-text)]'
                      : 'border-[var(--color-border)] bg-[var(--color-surface-subtle)] font-medium text-[var(--color-text-muted)] hover:border-[var(--color-border-strong)] hover:text-[var(--color-text)]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
          <div className="py-2">
            <Switch
              size="sm"
              label={t('display.silhouetteOutline')}
              checked={settings.silhouetteOutline ?? false}
              onChange={(checked) => onUpdateSettings({ silhouetteOutline: checked })}
            />
          </div>
          <div className="py-2">
            <Switch
              size="sm"
              label={t('display.depthCueing')}
              checked={settings.depthCueing ?? false}
              onChange={(checked) => onUpdateSettings({ depthCueing: checked })}
            />
          </div>
        </div>
      </CollapsibleSection>

      {/* 2. Element colors (default expanded) */}
      <CollapsibleSection
        testId="display-section-element-colors"
        title={t('display.sectionElementColors')}
        expanded={expanded.elementColors}
        onToggle={() => toggleSection('elementColors')}
      >
        <ElementColorSection
          structure={structure}
          colorPalette={activeColorPalette}
          globalElementColors={globalElementColors}
          tabElementColors={tabElementColors}
          applyGlobally={applyElementColorGlobally}
          resolveElementColor={resolveElementColor}
          onSetColorPalette={(palette) => onUpdateSettings({ colorPalette: palette })}
          onSetApplyGlobally={onSetApplyElementColorGlobally}
          onSetElementColor={onSetElementColor}
          onResetElementColor={onResetElementColor}
          onResetAllElementColors={onResetAllElementColors}
        />
      </CollapsibleSection>

      {/* 3. Display style & ball-and-stick geometry scales (default expanded) */}
      <CollapsibleSection
        testId="display-section-geometry"
        title={t('display.sectionGeometry')}
        expanded={expanded.geometry}
        onToggle={() => toggleSection('geometry')}
      >
        {/* 4-option 2x2 Display Style */}
        <div className="space-y-2">
          <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
            {t('display.styleTitle')}
          </span>
          <div
            role="radiogroup"
            aria-label={t('display.styleAria')}
            className="grid grid-cols-2 gap-1.5"
          >
            {styleOptions.map((opt) => {
              const selected = settings.style === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => onUpdateSettings({ style: opt.value })}
                  className={`${CHOICE_BTN_BASE} ${
                    selected
                      ? 'border-[var(--color-accent)] bg-[var(--color-accent-subtle)] font-semibold text-[var(--color-text)]'
                      : 'border-[var(--color-border)] bg-[var(--color-surface-subtle)] font-medium text-[var(--color-text-muted)] hover:border-[var(--color-border-strong)] hover:text-[var(--color-text)]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {showPolyhedralEmptyHint && (
            <div className="space-y-1 pt-0.5 text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)]">
              <p>{t('display.polyhedralEmptyHint')}</p>
              <button
                type="button"
                onClick={() => setExpanded((prev) => ({ ...prev, polyhedra: true }))}
                className="font-medium text-[var(--color-accent)] underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
              >
                {t('display.polyhedralExpandAction')}
              </button>
            </div>
          )}
        </div>

        {/* Geometry scales */}
        <div className="space-y-3 pt-1">
          <SliderField
            id="bond-tolerance-slider"
            label={t('display.bondCutoffFactor')}
            formatValue={(v) => `${v.toFixed(2)}×`}
            min={0.6}
            max={1.6}
            step={0.01}
            value={settings.bondTolerance}
            onChange={(next) => onUpdateSettings({ bondTolerance: next })}
          />

          <SliderField
            id="atom-radius-slider"
            label={t('display.atomSphereScale')}
            formatValue={(v) => `${v.toFixed(2)}×`}
            min={0.2}
            max={0.95}
            step={0.01}
            value={settings.atomRadiusScale}
            disabled={atomScaleDisabled}
            disabledReason={atomScaleHint}
            onChange={(next) => onUpdateSettings({ atomRadiusScale: next })}
          />
        </div>

        {/* Cell & Periodicity Toggles */}
        <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
          <div className="py-2">
            <Switch
              size="sm"
              label={t('display.showUnitCell')}
              checked={settings.showUnitCell}
              onChange={(checked) => onUpdateSettings({ showUnitCell: checked })}
            />
          </div>
          <div className="py-2">
            <Switch
              size="sm"
              label={t('display.showBoundaryAtoms')}
              checked={settings.showBoundaryAtoms}
              onChange={(checked) => onUpdateSettings({ showBoundaryAtoms: checked })}
            />
          </div>
          <div className="py-2">
            <Switch
              size="sm"
              label={t('display.showBonds')}
              checked={settings.showBonds}
              onChange={(checked) => onUpdateSettings({ showBonds: checked })}
            />
          </div>
          <div className="py-2">
            <Switch
              size="sm"
              label={t('display.showSelectiveDynamics')}
              checked={settings.showSelectiveDynamics}
              onChange={(checked) => onUpdateSettings({ showSelectiveDynamics: checked })}
            />
          </div>
        </div>

        {/* Per-Element-Pair Custom Cutoffs */}
        <div className="space-y-2.5 pt-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
              {t('display.pairCutoffsTitle')}
            </span>
            {hasCustomCutoffs && (
              <Button
                variant="ghost"
                size="sm"
                onClick={resetAllCutoffs}
                className="min-h-7! px-2! text-[var(--color-text-muted)]"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t('display.resetAll')}</span>
              </Button>
            )}
          </div>

          {pairs.length === 0 ? (
            <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
              {t('display.noPairs')}
            </p>
          ) : (
            <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
              {pairs.map((pairKey) => {
                const [elA, elB] = pairKey.split('-') as [string, string];
                const defaultCutoff =
                  (getCovalentRadiusOrDefault(elA) + getCovalentRadiusOrDefault(elB)) *
                  settings.bondTolerance;
                const customVal = settings.customCutoffs[pairKey];
                const isOverridden = customVal !== undefined;
                const displayVal =
                  pairDrafts[pairKey] ?? (isOverridden ? customVal.toFixed(2) : '');

                return (
                  <div key={pairKey} className="flex items-center justify-between gap-2 py-2">
                    <div className="flex min-w-0 items-center gap-1.5 text-[length:var(--text-body)] font-medium">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                        style={{ backgroundColor: resolveElementColor(elA) }}
                        aria-hidden="true"
                      />
                      <span className="truncate text-[var(--color-text)]">{elA}</span>
                      <span className="text-[var(--color-text-muted)]">-</span>
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                        style={{ backgroundColor: resolveElementColor(elB) }}
                        aria-hidden="true"
                      />
                      <span className="truncate text-[var(--color-text)]">{elB}</span>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <input
                        type="number"
                        inputMode="decimal"
                        step="0.05"
                        min="0.1"
                        max="12"
                        aria-label={t('display.pairCutoffAria', { pair: pairKey })}
                        placeholder={defaultCutoff.toFixed(2)}
                        value={displayVal}
                        onChange={(e) => {
                          const v = e.target.value;
                          setPairDrafts((prev) => ({ ...prev, [pairKey]: v }));
                          commitPairCutoff(pairKey, v);
                        }}
                        onBlur={() => {
                          setPairDrafts((prev) => {
                            const copy = { ...prev };
                            delete copy[pairKey];
                            return copy;
                          });
                        }}
                        className={`h-8 w-20 rounded-md border px-2 text-right text-[length:var(--text-sm)] tabular-nums transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)] ${
                          isOverridden
                            ? 'border-[var(--color-accent)] bg-[var(--color-accent-subtle)] text-[var(--color-text)]'
                            : 'border-[var(--color-border)] bg-[var(--color-surface-subtle)] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)]'
                        }`}
                      />
                      {isOverridden && (
                        <button
                          type="button"
                          onClick={() => resetPairCutoff(pairKey)}
                          aria-label={t('display.resetPairAria', { pair: pairKey })}
                          title={t('display.resetPairAria', { pair: pairKey })}
                          className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--color-text-muted)] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]"
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </CollapsibleSection>

      {/* 4. Coordination polyhedra (default collapsed) */}
      <CollapsibleSection
        testId="display-section-polyhedra"
        title={t('display.sectionPolyhedra')}
        summary={polyhedraSummary}
        expanded={expanded.polyhedra}
        onToggle={() => toggleSection('polyhedra')}
      >
        <PolyhedraSection
          structure={structure}
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          resolveElementColor={resolveElementColor}
          hideHeader
        />
      </CollapsibleSection>

      {/* 5. Lattice planes (default collapsed) */}
      <CollapsibleSection
        testId="display-section-lattice-planes"
        title={t('display.sectionLatticePlanes')}
        summary={latticePlaneSummary}
        expanded={expanded.latticePlanes}
        onToggle={() => toggleSection('latticePlanes')}
      >
        <LatticePlaneSection
          structure={structure}
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          hideHeader
        />
      </CollapsibleSection>

      {/* 6. Vector field (default collapsed) */}
      <CollapsibleSection
        testId="display-section-vector-field"
        title={t('display.sectionVectorField')}
        summary={vectorFieldSummary}
        expanded={expanded.vectorField}
        onToggle={() => toggleSection('vectorField')}
      >
        <VectorOverlaySection
          structure={structure}
          settings={settings}
          selectedAtomIds={selectedAtomIds}
          vectorField={vectorField}
          renderedVectorCount={renderedVectorCount}
          maxMagnitude={maxVectorMagnitude}
          xyzVacuumPadding={xyzVacuumPadding}
          onUpdateSettings={onUpdateSettings}
          onChangeVectorField={onChangeVectorField}
          hideHeader
        />
      </CollapsibleSection>
    </div>
  );
}
