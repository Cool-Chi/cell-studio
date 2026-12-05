import { useMemo } from 'react';
import { RotateCcw } from 'lucide-react';
import { normalizeElementSymbol, type StructureState } from '../core';
import { useI18n } from '../i18n';
import { isValidHexColor, type ColorPaletteId } from '../viewer';
import { Button, SegmentedControl, Switch, type SegmentedControlOption } from './ui';

export interface ElementColorSectionProps {
  readonly structure: StructureState;
  readonly colorPalette: ColorPaletteId;
  readonly globalElementColors: Readonly<Record<string, string>>;
  readonly tabElementColors: Readonly<Record<string, string>>;
  readonly applyGlobally: boolean;
  readonly resolveElementColor: (symbol: string) => string;
  readonly onSetColorPalette: (palette: ColorPaletteId) => void;
  readonly onSetApplyGlobally: (enabled: boolean) => void;
  readonly onSetElementColor: (symbol: string, hex: string, applyGlobally?: boolean) => void;
  readonly onResetElementColor: (symbol: string, applyGlobally?: boolean) => void;
  readonly onResetAllElementColors: (applyGlobally?: boolean) => void;
}

function hasValidOverride(
  map: Readonly<Record<string, string>>,
  canonicalKey: string,
  rawSymbol: string,
): boolean {
  const byCanonical = map[canonicalKey];
  if (byCanonical !== undefined && isValidHexColor(byCanonical)) return true;
  if (rawSymbol !== canonicalKey) {
    const byRaw = map[rawSymbol];
    if (byRaw !== undefined && isValidHexColor(byRaw)) return true;
  }
  return false;
}

/**
 * Element color palette switcher (CPK / VESTA / Muted), global-vs-tab scope switch,
 * and per-element interactive swatch picker for all elements present in the active structure.
 */
export function ElementColorSection({
  structure,
  colorPalette,
  globalElementColors,
  tabElementColors,
  applyGlobally,
  resolveElementColor,
  onSetColorPalette,
  onSetApplyGlobally,
  onSetElementColor,
  onResetElementColor,
  onResetAllElementColors,
}: ElementColorSectionProps) {
  const { t } = useI18n();

  const paletteOptions = useMemo<readonly SegmentedControlOption<ColorPaletteId>[]>(
    () => [
      { value: 'cpk', label: t('elementColor.paletteCpk') },
      { value: 'vesta', label: t('elementColor.paletteVesta') },
      { value: 'muted', label: t('elementColor.paletteMuted') },
    ],
    [t],
  );

  // List unique elements actually present in the current structure, preserving species order
  const uniqueElements = useMemo(() => {
    const seen = new Set<string>();
    const list: { readonly symbol: string; readonly canonicalKey: string }[] = [];
    for (const atom of structure.atoms) {
      const trimmed = atom.element.trim();
      if (!trimmed) continue;
      const norm = normalizeElementSymbol(trimmed);
      const canonicalKey = norm.isKnown ? norm.element : trimmed;
      if (!seen.has(canonicalKey)) {
        seen.add(canonicalKey);
        list.push({ symbol: canonicalKey, canonicalKey });
      }
    }
    return list;
  }, [structure.atoms]);

  const hasAnyGlobalOverrides = useMemo(
    () => Object.values(globalElementColors).some((hex) => isValidHexColor(hex)),
    [globalElementColors],
  );
  const hasAnyTabOverrides = useMemo(
    () => Object.values(tabElementColors).some((hex) => isValidHexColor(hex)),
    [tabElementColors],
  );
  const canResetAll = applyGlobally
    ? hasAnyGlobalOverrides || hasAnyTabOverrides
    : hasAnyTabOverrides;

  return (
    <div className="space-y-3.5 text-[length:var(--text-body)]">
      {/* Base palette segmented control */}
      <div className="space-y-2">
        <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
          {t('elementColor.paletteTitle')}
        </span>
        <SegmentedControl
          options={paletteOptions}
          value={colorPalette}
          onChange={onSetColorPalette}
          ariaLabel={t('elementColor.paletteAria')}
          size="sm"
          fullWidth
        />
      </div>

      {/* Global vs per-tab scope switch */}
      <div className="space-y-1">
        <Switch
          size="sm"
          label={t('elementColor.applyGlobalLabel')}
          checked={applyGlobally}
          onChange={onSetApplyGlobally}
        />
        <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
          {t('elementColor.applyGlobalHint')}
        </p>
      </div>

      {/* Active structure element swatches */}
      <div className="space-y-2">
        <span className="block text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
          {t('elementColor.elementsTitle')}
        </span>

        {uniqueElements.length === 0 ? (
          <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
            {t('elementColor.empty')}
          </p>
        ) : (
          <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
            {uniqueElements.map(({ symbol, canonicalKey }) => {
              const effectiveHex = resolveElementColor(symbol).toUpperCase();
              const isTabOverridden = hasValidOverride(tabElementColors, canonicalKey, symbol);
              const isGlobalOverridden = hasValidOverride(
                globalElementColors,
                canonicalKey,
                symbol,
              );
              const sourceLabel = isTabOverridden
                ? t('elementColor.sourceTab')
                : isGlobalOverridden
                  ? t('elementColor.sourceGlobal')
                  : null;
              const canResetRow = applyGlobally
                ? isTabOverridden || isGlobalOverridden
                : isTabOverridden;

              return (
                <div
                  key={canonicalKey}
                  className="flex items-center justify-between gap-2 py-1.5"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <label className="relative flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-md transition-[background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-within:ring-2 focus-within:ring-[var(--color-accent)]">
                      <span
                        className="h-6 w-6 rounded-md border border-[var(--color-border-strong)]"
                        style={{ backgroundColor: effectiveHex }}
                        aria-hidden="true"
                      />
                      <input
                        type="color"
                        value={effectiveHex.toLowerCase()}
                        aria-label={t('elementColor.pickColorAria', { element: symbol })}
                        onChange={(e) => {
                          onSetElementColor(symbol, e.target.value, applyGlobally);
                        }}
                        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                      />
                    </label>

                    <div className="flex min-w-0 items-baseline gap-2">
                      <span className="w-7 shrink-0 text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
                        {symbol}
                      </span>
                      <span className="truncate font-mono text-[length:var(--text-sm)] leading-[1.4] tabular-nums text-[var(--color-text-muted)]">
                        {effectiveHex}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {sourceLabel && (
                      <span
                        className={`text-[length:var(--text-sm)] font-medium leading-[1.4] ${
                          isTabOverridden
                            ? 'text-[var(--color-accent)]'
                            : 'text-[var(--color-text-muted)]'
                        }`}
                      >
                        {sourceLabel}
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={!canResetRow}
                      onClick={() => onResetElementColor(symbol, applyGlobally)}
                      aria-label={t('elementColor.resetElementAria', { element: symbol })}
                      title={t('elementColor.resetElementAria', { element: symbol })}
                      className="flex h-9 w-9 items-center justify-center rounded-md text-[var(--color-text-muted)] transition-[background-color,color,opacity] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] disabled:pointer-events-none disabled:opacity-30"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Reset all custom colors button (scope follows applyGlobally switch) */}
      <Button
        variant="secondary"
        size="sm"
        disabled={!canResetAll}
        onClick={() => onResetAllElementColors(applyGlobally)}
        className="w-full"
      >
        <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>
          {applyGlobally
            ? t('elementColor.resetAllGlobal')
            : t('elementColor.resetAllTab')}
        </span>
      </Button>
    </div>
  );
}
