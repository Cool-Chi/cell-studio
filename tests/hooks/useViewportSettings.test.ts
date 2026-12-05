import { describe, expect, it } from 'vitest';
import {
  APPLY_ELEMENT_COLOR_GLOBALLY_STORAGE_KEY,
  GLOBAL_ELEMENT_COLORS_STORAGE_KEY,
  applyElementColorOverride,
  applyResetAllElementColors,
  applyResetElementColor,
  loadApplyElementColorGlobally,
  loadGlobalElementColors,
  saveApplyElementColorGlobally,
  saveGlobalElementColors,
  type StorageLike,
} from '../../src/hooks/useViewportSettings';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
  readonly data: Map<string, string>;
} {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem(key: string): string | null {
      return data.has(key) ? data.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      data.set(key, value);
    },
    removeItem(key: string): void {
      data.delete(key);
    },
  };
}

describe('useViewportSettings global element color storage and mutations', () => {
  it('defaults global toggle to true and recovers safely from missing or corrupt localStorage JSON', () => {
    const emptyStorage = createMemoryStorage();
    expect(loadGlobalElementColors(emptyStorage)).toEqual({});
    expect(loadApplyElementColorGlobally(emptyStorage)).toBe(true);

    const corruptStorage = createMemoryStorage({
      [GLOBAL_ELEMENT_COLORS_STORAGE_KEY]: '{not valid json',
      [APPLY_ELEMENT_COLOR_GLOBALLY_STORAGE_KEY]: 'unexpected',
    });
    expect(loadGlobalElementColors(corruptStorage)).toEqual({});
    expect(loadApplyElementColorGlobally(corruptStorage)).toBe(true);

    // Persists valid overrides and sanitizes corrupt entries on load
    saveGlobalElementColors({ Pb_d: ' #12ab34 ', Br: 'bad-hex' }, emptyStorage);
    expect(loadGlobalElementColors(emptyStorage)).toEqual({ Pb: '#12AB34' });

    saveApplyElementColorGlobally(false, emptyStorage);
    expect(loadApplyElementColorGlobally(emptyStorage)).toBe(false);
    saveApplyElementColorGlobally(true, emptyStorage);
    expect(loadApplyElementColorGlobally(emptyStorage)).toBe(true);
  });

  it('writes to global map and clears stale per-tab override when global switch is enabled', () => {
    const result = applyElementColorOverride({
      symbol: 'Br',
      hex: '#aa3311',
      applyGlobally: true,
      globalElementColors: { Pb: '#334455' },
      tabElementColors: { Br: '#000000', Cs: '#112233' },
    });

    expect(result.changed).toBe(true);
    expect(result.globalElementColors).toEqual({ Pb: '#334455', Br: '#AA3311' });
    // Stale per-tab override for Br is cleared so global takes immediate effect
    expect(result.tabElementColors).toEqual({ Cs: '#112233' });
  });

  it('writes only to current tab overrides when global switch is disabled and rejects invalid hex', () => {
    const tabOnly = applyElementColorOverride({
      symbol: 'Pb_d',
      hex: '#226688',
      applyGlobally: false,
      globalElementColors: { Pb: '#334455' },
      tabElementColors: {},
    });
    expect(tabOnly.changed).toBe(true);
    expect(tabOnly.globalElementColors).toEqual({ Pb: '#334455' });
    expect(tabOnly.tabElementColors).toEqual({ Pb: '#226688' });

    const invalid = applyElementColorOverride({
      symbol: 'Pb',
      hex: '#xyz',
      applyGlobally: true,
      globalElementColors: { Pb: '#334455' },
      tabElementColors: { Cs: '#112233' },
    });
    expect(invalid.changed).toBe(false);
    expect(invalid.globalElementColors).toEqual({ Pb: '#334455' });
    expect(invalid.tabElementColors).toEqual({ Cs: '#112233' });
  });

  it('supports single-element and reset-all semantics for global vs per-tab scopes', () => {
    const resetTabOnly = applyResetElementColor({
      symbol: 'Br',
      applyGlobally: false,
      globalElementColors: { Br: '#AA3311', Pb: '#334455' },
      tabElementColors: { Br: '#000000', Cs: '#112233' },
    });
    expect(resetTabOnly.changed).toBe(true);
    expect(resetTabOnly.globalElementColors).toEqual({ Br: '#AA3311', Pb: '#334455' });
    expect(resetTabOnly.tabElementColors).toEqual({ Cs: '#112233' });

    const resetGlobal = applyResetElementColor({
      symbol: 'Br',
      applyGlobally: true,
      globalElementColors: { Br: '#AA3311', Pb: '#334455' },
      tabElementColors: { Br: '#000000', Cs: '#112233' },
    });
    expect(resetGlobal.changed).toBe(true);
    expect(resetGlobal.globalElementColors).toEqual({ Pb: '#334455' });
    expect(resetGlobal.tabElementColors).toEqual({ Cs: '#112233' });

    const resetAllTab = applyResetAllElementColors({
      applyGlobally: false,
      globalElementColors: { Pb: '#334455' },
      tabElementColors: { Cs: '#112233' },
    });
    expect(resetAllTab.changed).toBe(true);
    expect(resetAllTab.globalElementColors).toEqual({ Pb: '#334455' });
    expect(resetAllTab.tabElementColors).toEqual({});

    const resetAllGlobal = applyResetAllElementColors({
      applyGlobally: true,
      globalElementColors: { Pb: '#334455' },
      tabElementColors: { Cs: '#112233' },
    });
    expect(resetAllGlobal.changed).toBe(true);
    expect(resetAllGlobal.globalElementColors).toEqual({});
    expect(resetAllGlobal.tabElementColors).toEqual({});
  });
});
