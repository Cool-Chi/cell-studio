import { memo, useMemo, type ReactNode } from 'react';
import {
  Atom,
  Circle,
  CircleDot,
  Contrast,
  Eye,
  Layers,
  Minus,
  Pentagon,
  Sparkles,
} from 'lucide-react';
import { normalizeElementSymbol, type StructureState } from '../core';
import { usePersistedSectionState } from '../hooks';
import type { BondSpecPatch } from '../hooks/useViewportSettings';
import { useI18n } from '../i18n';
import {
  getElementColor,
  isValidHexColor,
  type ColorPaletteId,
  type DisplayStyle,
  type ShadingStyle,
  type VectorFieldData,
  type ViewerSettings,
} from '../viewer';
import { BondRulesSection } from './BondRulesSection';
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
  readonly onUpdateBondSpec: (id: string, patch: BondSpecPatch) => void;
  readonly onAddBondSpec: (elementA: string, elementB: string, overrides?: BondSpecPatch) => void;
  readonly onRemoveBondSpec: (id: string) => void;
  readonly onResetBondSpecsAuto: () => void;
  readonly onChangeVectorField: (next: VectorFieldData | null) => void;
  readonly onSetApplyElementColorGlobally: (enabled: boolean) => void;
  readonly onSetElementColor: (symbol: string, hex: string, applyGlobally?: boolean) => void;
  readonly onResetElementColor: (symbol: string, applyGlobally?: boolean) => void;
  readonly onResetAllElementColors: (applyGlobally?: boolean) => void;
  readonly onShowAtoms?: (ids: readonly string[]) => void;
  readonly onShowAllAtoms?: () => void;
}

type DisplaySectionKey =
  | 'rendering'
  | 'elementColors'
  | 'geometry'
  | 'bondRules'
  | 'polyhedra'
  | 'latticePlanes'
  | 'vectorField';

const DISPLAY_SECTION_KEYS: readonly DisplaySectionKey[] = [
  'rendering',
  'elementColors',
  'geometry',
  'bondRules',
  'polyhedra',
  'latticePlanes',
  'vectorField',
];

const DEFAULT_EXPANDED_SECTIONS: Record<DisplaySectionKey, boolean> = {
  rendering: false,
  elementColors: false,
  geometry: true,
  bondRules: true,
  polyhedra: false,
  latticePlanes: false,
  vectorField: false,
};

const CHOICE_BTN_BASE =
  'flex min-h-9 items-center justify-center gap-1.5 rounded-md border px-2.5 py-1.5 text-center text-[length:var(--text-sm)] leading-[1.35] transition-[background-color,border-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]';

export const ControlPanel = memo(function ControlPanel({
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
  onUpdateBondSpec,
  onAddBondSpec,
  onRemoveBondSpec,
  onResetBondSpecsAuto,
  onChangeVectorField,
  onSetApplyElementColorGlobally,
  onSetElementColor,
  onResetElementColor,
  onResetAllElementColors,
  onShowAtoms,
  onShowAllAtoms,
}: ControlPanelProps) {
  const { t } = useI18n();
  const {
    overrides: sectionOverrides,
    setSection,
    toggleSection: togglePersistedSection,
  } = usePersistedSectionState('display', DISPLAY_SECTION_KEYS);

  const isSectionExpanded = (key: DisplaySectionKey): boolean =>
    sectionOverrides[key] ?? DEFAULT_EXPANDED_SECTIONS[key];

  const toggleSection = (key: DisplaySectionKey) => {
    togglePersistedSection(key, DEFAULT_EXPANDED_SECTIONS[key]);
  };

  const shadingOptions = useMemo<
    readonly { readonly value: ShadingStyle; readonly label: string; readonly icon: ReactNode }[]
  >(
    () => [
      {
        value: 'standard',
        label: t('display.shadingStandard'),
        icon: <Circle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
      {
        value: 'glossy',
        label: t('display.shadingGlossy'),
        icon: <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
      {
        value: 'matte',
        label: t('display.shadingMatte'),
        icon: <Contrast className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
      {
        value: 'toon',
        label: t('display.shadingToon'),
        icon: <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
    ],
    [t],
  );

  const styleOptions = useMemo<
    readonly { readonly value: DisplayStyle; readonly label: string; readonly icon: ReactNode }[]
  >(
    () => [
      {
        value: 'ball-and-stick',
        label: t('display.styleBallStick'),
        icon: <Atom className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
      {
        value: 'space-filling',
        label: t('display.styleSpaceFill'),
        icon: <CircleDot className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
      {
        value: 'stick',
        label: t('display.styleStick'),
        icon: <Minus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
      {
        value: 'polyhedral',
        label: t('display.stylePolyhedral'),
        icon: <Pentagon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
    ],
    [t],
  );

  const activeShadingStyle: ShadingStyle = settings.shadingStyle ?? 'standard';
  const activeColorPalette: ColorPaletteId = settings.colorPalette ?? 'cpk';
  const tabElementColors = settings.elementColorOverrides ?? {};

  const bondSpecs = settings.bondSpecs ?? [];
  const enabledBondRuleCount = bondSpecs.filter((spec) => spec.enabled).length;
  const bondRulesSummary =
    bondSpecs.length > 0 ? `${enabledBondRuleCount} / ${bondSpecs.length}` : undefined;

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

  const activeShadingLabel =
    shadingOptions.find((opt) => opt.value === activeShadingStyle)?.label ??
    t('display.shadingStandard');
  const activeEffectsCount =
    (settings.silhouetteOutline ? 1 : 0) + (settings.depthCueing ? 1 : 0);
  const renderingSummary =
    activeEffectsCount > 0
      ? `${activeShadingLabel} · +${activeEffectsCount}`
      : activeShadingLabel;

  const elementColorsSummary = useMemo(() => {
    const paletteLabel =
      activeColorPalette === 'vesta'
        ? t('elementColor.paletteVesta')
        : activeColorPalette === 'muted'
          ? t('elementColor.paletteMuted')
          : t('elementColor.paletteCpk');
    const seen = new Set<string>();
    let overrideCount = 0;
    for (const atom of structure.atoms) {
      const trimmed = atom.element.trim();
      if (!trimmed) continue;
      const norm = normalizeElementSymbol(trimmed);
      const canonical = norm.isKnown ? norm.element : trimmed;
      if (seen.has(canonical)) continue;
      seen.add(canonical);
      const tabHex = tabElementColors[canonical] ?? tabElementColors[trimmed];
      const globalHex = globalElementColors[canonical] ?? globalElementColors[trimmed];
      if (
        (tabHex !== undefined && isValidHexColor(tabHex)) ||
        (globalHex !== undefined && isValidHexColor(globalHex))
      ) {
        overrideCount += 1;
      }
    }
    return overrideCount > 0 ? `${paletteLabel} · +${overrideCount}` : paletteLabel;
  }, [activeColorPalette, globalElementColors, structure.atoms, t, tabElementColors]);

  const activeStyleLabel =
    styleOptions.find((opt) => opt.value === settings.style)?.label ??
    t('display.styleBallStick');
  const geometrySummary = atomScaleDisabled
    ? activeStyleLabel
    : `${activeStyleLabel} · ${settings.atomRadiusScale.toFixed(2)}×`;

  const hiddenAtomEntries = useMemo(() => {
    const hiddenIds = settings.hiddenAtomIds;
    if (!hiddenIds || hiddenIds.length === 0) return [];
    const hiddenSet = new Set(hiddenIds);
    const list: { readonly id: string; readonly index: number; readonly element: string }[] = [];
    for (let i = 0; i < structure.atoms.length; i += 1) {
      const atom = structure.atoms[i]!;
      if (hiddenSet.has(atom.id)) {
        list.push({ id: atom.id, index: i, element: atom.element });
      }
    }
    return list;
  }, [settings.hiddenAtomIds, structure.atoms]);

  return (
    <div className="text-[length:var(--text-body)]">
      {/* 1. Rendering style & visual effects (default collapsed) */}
      <CollapsibleSection
        testId="display-section-rendering"
        title={t('display.sectionRendering')}
        summary={renderingSummary}
        expanded={isSectionExpanded('rendering')}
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
                  {opt.icon}
                  <span className="truncate">{opt.label}</span>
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

      {/* 2. Element colors (default collapsed) */}
      <CollapsibleSection
        testId="display-section-element-colors"
        title={t('display.sectionElementColors')}
        summary={elementColorsSummary}
        expanded={isSectionExpanded('elementColors')}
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
        summary={geometrySummary}
        expanded={isSectionExpanded('geometry')}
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
                  {opt.icon}
                  <span className="truncate">{opt.label}</span>
                </button>
              );
            })}
          </div>

          {showPolyhedralEmptyHint && (
            <div className="space-y-1 pt-0.5 text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)]">
              <p>{t('display.polyhedralEmptyHint')}</p>
              <button
                type="button"
                onClick={() => setSection('polyhedra', true)}
                className="inline-flex items-center gap-1.5 font-medium text-[var(--color-accent)] underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
              >
                <Pentagon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('display.polyhedralExpandAction')}</span>
              </button>
            </div>
          )}
        </div>

        {/* Geometry scales */}
        <div className="space-y-3 pt-1">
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

        {/* Hidden Atoms Visibility Control (kept inside Display & Scales to preserve 7-section layout) */}
        <div data-testid="control-panel-hidden-atoms" className="space-y-2 pt-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)] tabular-nums">
              {hiddenAtomEntries.length > 0
                ? t('visibility.hiddenCountTitle', { count: hiddenAtomEntries.length })
                : t('visibility.hiddenNoneTitle')}
            </span>
            {hiddenAtomEntries.length > 0 && onShowAllAtoms && (
              <Button
                variant="ghost"
                size="sm"
                onClick={onShowAllAtoms}
                data-testid="control-panel-show-all-btn"
                className="min-h-7! px-2! text-[var(--color-accent)]"
              >
                <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('visibility.showAll')}</span>
              </Button>
            )}
          </div>
          {hiddenAtomEntries.length > 0 ? (
            <ul className="max-h-36 divide-y divide-[var(--color-border)]/60 overflow-y-auto border-y border-[var(--color-border)]">
              {hiddenAtomEntries.map((item) => (
                <li
                  key={item.id}
                  data-testid={`control-panel-hidden-item-${item.id}`}
                  className="flex items-center justify-between gap-2 py-1.5 text-[length:var(--text-sm)] leading-[1.4] tabular-nums"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                      style={{ backgroundColor: resolveElementColor(item.element) }}
                      aria-hidden="true"
                    />
                    <span className="font-medium text-[var(--color-text)]">{item.element}</span>
                    <span className="text-[var(--color-text-muted)]">#{item.index + 1}</span>
                  </span>
                  {onShowAtoms && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => onShowAtoms([item.id])}
                      aria-label={t('visibility.showOneAria', {
                        element: item.element,
                        index: item.index + 1,
                      })}
                      data-testid={`control-panel-show-atom-${item.id}`}
                      className="min-h-7! shrink-0 px-2! text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                    >
                      <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{t('visibility.showOne')}</span>
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)]">
              {t('visibility.hiddenEmptyHint')}
            </p>
          )}
        </div>
      </CollapsibleSection>

      {/* 4. Bond rules (default expanded) */}
      <CollapsibleSection
        testId="display-section-bond-rules"
        title={t('display.sectionBondRules')}
        summary={bondRulesSummary}
        expanded={isSectionExpanded('bondRules')}
        onToggle={() => toggleSection('bondRules')}
      >
        <BondRulesSection
          structure={structure}
          settings={settings}
          resolveElementColor={resolveElementColor}
          onUpdateSettings={onUpdateSettings}
          onUpdateBondSpec={onUpdateBondSpec}
          onAddBondSpec={onAddBondSpec}
          onRemoveBondSpec={onRemoveBondSpec}
          onResetBondSpecsAuto={onResetBondSpecsAuto}
        />
      </CollapsibleSection>

      {/* 5. Coordination polyhedra (default collapsed) */}
      <CollapsibleSection
        testId="display-section-polyhedra"
        title={t('display.sectionPolyhedra')}
        summary={polyhedraSummary}
        expanded={isSectionExpanded('polyhedra')}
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
        expanded={isSectionExpanded('latticePlanes')}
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
        expanded={isSectionExpanded('vectorField')}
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
});
