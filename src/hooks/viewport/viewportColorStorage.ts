import { normalizeElementSymbol } from '../../core';
import {
  getStorageItem,
  removeStorageItem,
  setStorageItem,
  type PlatformStorage,
} from '../../platform';
import {
  VALID_COLOR_PALETTES,
  normalizeElementOverrides,
  type ColorPaletteId,
} from '../../viewer';
import {
  APPLY_ELEMENT_COLOR_GLOBALLY_STORAGE_KEY,
  GLOBAL_COLOR_PALETTE_STORAGE_KEY,
  GLOBAL_ELEMENT_COLORS_STORAGE_KEY,
  type ElementColorMutationResult,
  type StorageLike,
} from './viewportSettingsTypes';

const PLATFORM_STORAGE_ADAPTER: PlatformStorage = {
  getItem: (key) => getStorageItem(key),
  setItem: (key, value) => setStorageItem(key, value),
  removeItem: (key) => removeStorageItem(key),
};

export function loadGlobalElementColors(
  storage: StorageLike | null = PLATFORM_STORAGE_ADAPTER,
): Record<string, string> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(GLOBAL_ELEMENT_COLORS_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return normalizeElementOverrides(parsed);
  } catch {
    return {};
  }
}

export function saveGlobalElementColors(
  overrides: Readonly<Record<string, string>>,
  storage: StorageLike | null = PLATFORM_STORAGE_ADAPTER,
): void {
  if (!storage) return;
  try {
    const normalized = normalizeElementOverrides(overrides);
    storage.setItem(GLOBAL_ELEMENT_COLORS_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage quota or private-browsing write errors
  }
}

export function loadApplyElementColorGlobally(
  storage: StorageLike | null = PLATFORM_STORAGE_ADAPTER,
): boolean {
  if (!storage) return true;
  try {
    const raw = storage.getItem(APPLY_ELEMENT_COLOR_GLOBALLY_STORAGE_KEY);
    if (raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function saveApplyElementColorGlobally(
  enabled: boolean,
  storage: StorageLike | null = PLATFORM_STORAGE_ADAPTER,
): void {
  if (!storage) return;
  try {
    storage.setItem(APPLY_ELEMENT_COLOR_GLOBALLY_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota or private-browsing write errors
  }
}

export function loadGlobalColorPalette(
  storage: StorageLike | null = PLATFORM_STORAGE_ADAPTER,
): ColorPaletteId {
  if (!storage) return 'cpk';
  try {
    const raw = storage.getItem(GLOBAL_COLOR_PALETTE_STORAGE_KEY);
    if (raw && VALID_COLOR_PALETTES.has(raw as ColorPaletteId)) {
      return raw as ColorPaletteId;
    }
    return 'cpk';
  } catch {
    return 'cpk';
  }
}

export function saveGlobalColorPalette(
  palette: ColorPaletteId,
  storage: StorageLike | null = PLATFORM_STORAGE_ADAPTER,
): void {
  if (!storage) return;
  try {
    if (!VALID_COLOR_PALETTES.has(palette)) return;
    storage.setItem(GLOBAL_COLOR_PALETTE_STORAGE_KEY, palette);
  } catch {
    // Ignore storage quota or private-browsing write errors
  }
}

function canonicalOverrideSymbol(symbol: string): string {
  const trimmed = symbol.trim();
  if (trimmed.length === 0) return '';
  const norm = normalizeElementSymbol(trimmed);
  return norm.isKnown ? norm.element : trimmed;
}

export function applyElementColorOverride(params: {
  readonly symbol: string;
  readonly hex: string;
  readonly applyGlobally: boolean;
  readonly globalElementColors: Readonly<Record<string, string>>;
  readonly tabElementColors: Readonly<Record<string, string>>;
}): ElementColorMutationResult {
  const sanitized = normalizeElementOverrides({ [params.symbol]: params.hex });
  const entries = Object.entries(sanitized);
  if (entries.length === 0) {
    return {
      globalElementColors: { ...params.globalElementColors },
      tabElementColors: { ...params.tabElementColors },
      changed: false,
    };
  }

  const [canonicalKey, validHex] = entries[0]!;
  const trimmedRaw = params.symbol.trim();
  const nextGlobal: Record<string, string> = { ...params.globalElementColors };
  const nextTab: Record<string, string> = { ...params.tabElementColors };

  if (params.applyGlobally) {
    nextGlobal[canonicalKey] = validHex;
    delete nextTab[canonicalKey];
    if (trimmedRaw !== canonicalKey) {
      delete nextTab[trimmedRaw];
    }
  } else {
    nextTab[canonicalKey] = validHex;
  }

  return {
    globalElementColors: nextGlobal,
    tabElementColors: nextTab,
    changed: true,
  };
}

export function applyResetElementColor(params: {
  readonly symbol: string;
  readonly applyGlobally: boolean;
  readonly globalElementColors: Readonly<Record<string, string>>;
  readonly tabElementColors: Readonly<Record<string, string>>;
}): ElementColorMutationResult {
  const canonicalKey = canonicalOverrideSymbol(params.symbol);
  const trimmedRaw = params.symbol.trim();
  const nextGlobal: Record<string, string> = { ...params.globalElementColors };
  const nextTab: Record<string, string> = { ...params.tabElementColors };

  if (canonicalKey.length === 0) {
    return { globalElementColors: nextGlobal, tabElementColors: nextTab, changed: false };
  }

  let changed = false;
  if (Object.prototype.hasOwnProperty.call(nextTab, canonicalKey)) {
    delete nextTab[canonicalKey];
    changed = true;
  }
  if (trimmedRaw !== canonicalKey && Object.prototype.hasOwnProperty.call(nextTab, trimmedRaw)) {
    delete nextTab[trimmedRaw];
    changed = true;
  }

  if (params.applyGlobally) {
    if (Object.prototype.hasOwnProperty.call(nextGlobal, canonicalKey)) {
      delete nextGlobal[canonicalKey];
      changed = true;
    }
    if (
      trimmedRaw !== canonicalKey &&
      Object.prototype.hasOwnProperty.call(nextGlobal, trimmedRaw)
    ) {
      delete nextGlobal[trimmedRaw];
      changed = true;
    }
  }

  return { globalElementColors: nextGlobal, tabElementColors: nextTab, changed };
}

export function applyResetAllElementColors(params: {
  readonly applyGlobally: boolean;
  readonly globalElementColors: Readonly<Record<string, string>>;
  readonly tabElementColors: Readonly<Record<string, string>>;
}): ElementColorMutationResult {
  const hadGlobal = Object.keys(params.globalElementColors).length > 0;
  const hadTab = Object.keys(params.tabElementColors).length > 0;
  if (params.applyGlobally) {
    return {
      globalElementColors: {},
      tabElementColors: {},
      changed: hadGlobal || hadTab,
    };
  }
  return {
    globalElementColors: { ...params.globalElementColors },
    tabElementColors: {},
    changed: hadTab,
  };
}
