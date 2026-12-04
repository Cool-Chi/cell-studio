import { RotateCcw } from 'lucide-react';
import type { StructureState } from '../core';
import { useI18n } from '../i18n';
import { getMouseEventOrigin, type ThemeTransitionOrigin } from '../motion';
import {
  getCovalentRadiusOrDefault,
  getElementColor,
  listElementPairs,
  type DisplayStyle,
  type ThemeMode,
  type VectorFieldData,
  type ViewerSettings,
} from '../viewer';
import { LatticePlaneSection } from './LatticePlaneSection';
import { PolyhedraSection } from './PolyhedraSection';
import { VectorOverlaySection } from './VectorOverlaySection';
import {
  Button,
  SectionHeader,
  SegmentedControl,
  SliderField,
  Switch,
  type SegmentedControlOption,
} from './ui';

export interface ControlPanelProps {
  readonly structure: StructureState;
  readonly settings: ViewerSettings;
  readonly selectedAtomIds: ReadonlySet<string>;
  readonly vectorField: VectorFieldData | null;
  readonly renderedVectorCount: number;
  readonly maxVectorMagnitude: number;
  readonly xyzVacuumPadding: number;
  readonly onUpdateSettings: (patch: Partial<ViewerSettings>) => void;
  readonly onChangeTheme?: (
    theme: ThemeMode,
    origin: ThemeTransitionOrigin | null,
  ) => void;
  readonly onChangeVectorField: (next: VectorFieldData | null) => void;
  readonly onSetCustomCutoff: (pairKey: string, value: number | undefined) => void;
  readonly onClearCustomCutoffs: () => void;
}

export function ControlPanel({
  structure,
  settings,
  selectedAtomIds,
  vectorField,
  renderedVectorCount,
  maxVectorMagnitude,
  xyzVacuumPadding,
  onUpdateSettings,
  onChangeTheme,
  onChangeVectorField,
  onSetCustomCutoff,
  onClearCustomCutoffs,
}: ControlPanelProps) {
  const { t } = useI18n();
  const elementPairs = listElementPairs(structure);
  const customCount = Object.keys(settings.customCutoffs).length;

  const styleOptions: readonly SegmentedControlOption<DisplayStyle>[] = [
    { value: 'ball-and-stick', label: t('display.styleBallStick') },
    { value: 'space-filling', label: t('display.styleSpaceFill') },
    { value: 'stick', label: t('display.styleStick') },
  ];

  const themeOptions: readonly SegmentedControlOption<ThemeMode>[] = [
    { value: 'dark', label: t('display.themeDark') },
    { value: 'light', label: t('display.themeLight') },
  ];

  const atomScaleDisabledReason =
    settings.style === 'space-filling'
      ? t('display.atomScaleSpaceFillHint')
      : settings.style === 'stick'
        ? t('display.atomScaleStickHint')
        : undefined;

  return (
    <div className="space-y-5 text-[length:var(--text-body)]">
      {/* Display Style */}
      <section className="space-y-2.5">
        <SectionHeader title={t('display.styleTitle')} divider={false} />
        <SegmentedControl
          options={styleOptions}
          value={settings.style}
          onChange={(style) => onUpdateSettings({ style })}
          ariaLabel={t('display.styleAria')}
          size="sm"
          fullWidth
          className="[&>button]:px-2!"
        />
      </section>

      {/* Canvas Theme */}
      <section className="space-y-2.5">
        <SectionHeader title={t('display.themeTitle')} divider={false} />
        <SegmentedControl
          options={themeOptions}
          value={settings.theme}
          onChange={(theme, event) => {
            if (onChangeTheme) {
              onChangeTheme(theme, getMouseEventOrigin(event));
            } else {
              onUpdateSettings({ theme });
            }
          }}
          ariaLabel={t('display.themeAria')}
          size="sm"
          fullWidth
        />
      </section>

      {/* Cell & Periodicity */}
      <section className="space-y-2.5">
        <SectionHeader title={t('display.cellPeriodicityTitle')} />
        <div className="space-y-1.5">
          <Switch
            size="sm"
            label={t('display.showUnitCell')}
            checked={settings.showUnitCell}
            onChange={(checked) => onUpdateSettings({ showUnitCell: checked })}
          />
          <Switch
            size="sm"
            label={t('display.showBoundaryAtoms')}
            checked={settings.showBoundaryAtoms}
            onChange={(checked) => onUpdateSettings({ showBoundaryAtoms: checked })}
          />
          <Switch
            size="sm"
            label={t('display.showBonds')}
            checked={settings.showBonds}
            onChange={(checked) => onUpdateSettings({ showBonds: checked })}
          />
          <Switch
            size="sm"
            label={t('display.showSelectiveDynamics')}
            checked={settings.showSelectiveDynamics}
            onChange={(checked) => onUpdateSettings({ showSelectiveDynamics: checked })}
          />
        </div>
      </section>

      {/* Coordination Polyhedra */}
      <PolyhedraSection
        structure={structure}
        settings={settings}
        onUpdateSettings={onUpdateSettings}
      />

      {/* Miller-Index Lattice Planes */}
      <LatticePlaneSection
        structure={structure}
        settings={settings}
        onUpdateSettings={onUpdateSettings}
      />

      {/* 3D Atomic Vector Overlay */}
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
      />

      {/* Geometry Scales */}
      <section className="space-y-4">
        <SectionHeader title={t('display.geometryScalesTitle')} />

        <SliderField
          id="bond-tolerance-slider"
          label={t('display.bondCutoffFactor')}
          min={0.6}
          max={1.6}
          step={0.02}
          value={settings.bondTolerance}
          formatValue={(v) => `${v.toFixed(2)}×`}
          ticks={['0.60×', '1.10×', '1.60×']}
          onChange={(val) => onUpdateSettings({ bondTolerance: val })}
        />

        <SliderField
          id="atom-scale-slider"
          label={t('display.atomSphereScale')}
          min={0.2}
          max={0.8}
          step={0.01}
          disabled={settings.style !== 'ball-and-stick'}
          disabledReason={atomScaleDisabledReason}
          value={settings.atomRadiusScale}
          formatValue={(v) => `${v.toFixed(2)}×`}
          onChange={(val) => onUpdateSettings({ atomRadiusScale: val })}
        />
      </section>

      {/* Per-Element-Pair Custom Cutoffs */}
      <section className="space-y-3">
        <SectionHeader
          title={t('display.pairCutoffsTitle')}
          action={
            customCount > 0 ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={onClearCustomCutoffs}
                className="min-h-7! px-2! text-[var(--color-accent)] hover:text-[var(--color-accent-hover)]"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('display.resetAll')}</span>
              </Button>
            ) : undefined
          }
        />

        {elementPairs.length === 0 ? (
          <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
            {t('display.noPairs')}
          </p>
        ) : (
          <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
            {elementPairs.map((pairKey) => {
              const [elA, elB] = pairKey.split('-') as [string, string];
              const defaultCutoff =
                (getCovalentRadiusOrDefault(elA) + getCovalentRadiusOrDefault(elB)) *
                settings.bondTolerance;
              const hasOverride = Object.prototype.hasOwnProperty.call(
                settings.customCutoffs,
                pairKey,
              );
              const activeValue = hasOverride ? settings.customCutoffs[pairKey]! : defaultCutoff;

              return (
                <div
                  key={pairKey}
                  className="flex items-center justify-between gap-2 py-2"
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                      style={{ backgroundColor: getElementColor(elA) }}
                      aria-hidden="true"
                    />
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                      style={{ backgroundColor: getElementColor(elB) }}
                      aria-hidden="true"
                    />
                    <span className="truncate text-[length:var(--text-body)] font-medium text-[var(--color-text)] tabular-nums">
                      {pairKey}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      max={10}
                      step={0.05}
                      aria-label={t('display.pairCutoffAria', { pair: pairKey })}
                      value={Number(activeValue.toFixed(2))}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (raw === '') {
                          onSetCustomCutoff(pairKey, undefined);
                          return;
                        }
                        const num = Number(raw);
                        if (Number.isFinite(num) && num >= 0) {
                          onSetCustomCutoff(pairKey, num);
                        }
                      }}
                      className={`h-8 w-20 rounded-md border px-2 text-right text-[length:var(--text-sm)] font-medium tabular-nums transition-[border-color,background-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)] ${
                        hasOverride
                          ? 'border-[var(--color-accent)] bg-[var(--color-accent-subtle)] text-[var(--color-text)]'
                          : 'border-[var(--color-border)] bg-[var(--color-surface-subtle)] text-[var(--color-text)]'
                      }`}
                    />
                    {hasOverride && (
                      <Button
                        variant="ghost"
                        size="sm"
                        iconOnly
                        onClick={() => onSetCustomCutoff(pairKey, undefined)}
                        aria-label={t('display.resetPairAria', { pair: pairKey })}
                        title={t('display.resetPairAria', { pair: pairKey })}
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
