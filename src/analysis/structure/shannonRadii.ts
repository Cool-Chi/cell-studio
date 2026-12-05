import type { PerovskiteSiteRole, ShannonRadiusPreset } from './types';

export interface ShannonElementEntry {
  readonly element: string;
  readonly defaultSite: Exclude<PerovskiteSiteRole, 'none'>;
  readonly defaultPresetId: string;
  readonly presets: readonly ShannonRadiusPreset[];
}

export const HALIDE_ANIONS: ReadonlySet<string> = new Set(['Cl', 'Br', 'I']);
export const OXIDE_FLUORIDE_ANIONS: ReadonlySet<string> = new Set(['O', 'F']);

const SHANNON_ENTRIES: readonly ShannonElementEntry[] = [
  // Core halide perovskite A-site (CN=12)
  {
    element: 'Cs',
    defaultSite: 'A',
    defaultPresetId: 'Cs+',
    presets: [{ id: 'Cs+', label: 'Cs+ (CN=12)', oxidationState: '+1', cn: 12, radius: 1.88 }],
  },
  {
    element: 'Rb',
    defaultSite: 'A',
    defaultPresetId: 'Rb+',
    presets: [{ id: 'Rb+', label: 'Rb+ (CN=12)', oxidationState: '+1', cn: 12, radius: 1.72 }],
  },
  {
    element: 'K',
    defaultSite: 'A',
    defaultPresetId: 'K+',
    presets: [{ id: 'K+', label: 'K+ (CN=12)', oxidationState: '+1', cn: 12, radius: 1.64 }],
  },
  {
    element: 'Na',
    defaultSite: 'A',
    defaultPresetId: 'Na+',
    presets: [{ id: 'Na+', label: 'Na+ (CN=12)', oxidationState: '+1', cn: 12, radius: 1.39 }],
  },

  // Extended perovskite A-site (CN=12)
  {
    element: 'Ba',
    defaultSite: 'A',
    defaultPresetId: 'Ba2+',
    presets: [{ id: 'Ba2+', label: 'Ba2+ (CN=12)', oxidationState: '+2', cn: 12, radius: 1.61 }],
  },
  {
    element: 'Sr',
    defaultSite: 'A',
    defaultPresetId: 'Sr2+',
    presets: [{ id: 'Sr2+', label: 'Sr2+ (CN=12)', oxidationState: '+2', cn: 12, radius: 1.44 }],
  },
  {
    element: 'Ca',
    defaultSite: 'A',
    defaultPresetId: 'Ca2+',
    presets: [{ id: 'Ca2+', label: 'Ca2+ (CN=12)', oxidationState: '+2', cn: 12, radius: 1.34 }],
  },

  // Core halide perovskite B-site (CN=6)
  {
    element: 'Pb',
    defaultSite: 'B',
    defaultPresetId: 'Pb2+',
    presets: [{ id: 'Pb2+', label: 'Pb2+ (CN=6)', oxidationState: '+2', cn: 6, radius: 1.19 }],
  },
  {
    element: 'Sn',
    defaultSite: 'B',
    defaultPresetId: 'Sn2+',
    presets: [
      {
        id: 'Sn2+',
        label: 'Sn2+ (1.10 A, default)',
        oxidationState: '+2',
        cn: 6,
        radius: 1.10,
        note: 'Standard halide Sn2+ radius',
      },
      {
        id: 'Sn2+_travis',
        label: 'Sn2+ (1.15 A, Travis 2016)',
        oxidationState: '+2',
        cn: 6,
        radius: 1.15,
        note: 'Travis et al. 2016 revised Sn2+',
      },
      {
        id: 'Sn2+_118',
        label: 'Sn2+ (1.18 A)',
        oxidationState: '+2',
        cn: 6,
        radius: 1.18,
        note: 'Alternative literature Sn2+',
      },
      {
        id: 'Sn4+',
        label: 'Sn4+ (0.69 A, oxide/fluoride)',
        oxidationState: '+4',
        cn: 6,
        radius: 0.69,
        note: 'Shannon 1976 Sn4+ CN=6',
      },
    ],
  },
  {
    element: 'Ge',
    defaultSite: 'B',
    defaultPresetId: 'Ge2+',
    presets: [{ id: 'Ge2+', label: 'Ge2+ (CN=6)', oxidationState: '+2', cn: 6, radius: 0.73 }],
  },
  {
    element: 'Mn',
    defaultSite: 'B',
    defaultPresetId: 'Mn2+_HS',
    presets: [
      {
        id: 'Mn2+_HS',
        label: 'Mn2+ HS (0.83 A, ISPIN=2)',
        oxidationState: '+2',
        spinState: 'HS',
        cn: 6,
        radius: 0.83,
        note: 'High-spin default for ISPIN=2',
      },
      {
        id: 'Mn2+_LS',
        label: 'Mn2+ LS (0.67 A, ISPIN=1)',
        oxidationState: '+2',
        spinState: 'LS',
        cn: 6,
        radius: 0.67,
        note: 'Low-spin for ISPIN=1',
      },
    ],
  },

  // Extended perovskite B-site (CN=6)
  {
    element: 'Ti',
    defaultSite: 'B',
    defaultPresetId: 'Ti4+',
    presets: [{ id: 'Ti4+', label: 'Ti4+ (CN=6)', oxidationState: '+4', cn: 6, radius: 0.605 }],
  },
  {
    element: 'Zr',
    defaultSite: 'B',
    defaultPresetId: 'Zr4+',
    presets: [{ id: 'Zr4+', label: 'Zr4+ (CN=6)', oxidationState: '+4', cn: 6, radius: 0.72 }],
  },
  {
    element: 'Mg',
    defaultSite: 'B',
    defaultPresetId: 'Mg2+',
    presets: [{ id: 'Mg2+', label: 'Mg2+ (CN=6)', oxidationState: '+2', cn: 6, radius: 0.72 }],
  },
  {
    element: 'Zn',
    defaultSite: 'B',
    defaultPresetId: 'Zn2+',
    presets: [{ id: 'Zn2+', label: 'Zn2+ (CN=6)', oxidationState: '+2', cn: 6, radius: 0.74 }],
  },
  {
    element: 'Cd',
    defaultSite: 'B',
    defaultPresetId: 'Cd2+',
    presets: [{ id: 'Cd2+', label: 'Cd2+ (CN=6)', oxidationState: '+2', cn: 6, radius: 0.95 }],
  },
  {
    element: 'Bi',
    defaultSite: 'B',
    defaultPresetId: 'Bi3+',
    presets: [{ id: 'Bi3+', label: 'Bi3+ (CN=6)', oxidationState: '+3', cn: 6, radius: 1.03 }],
  },
  {
    element: 'Sb',
    defaultSite: 'B',
    defaultPresetId: 'Sb3+',
    presets: [{ id: 'Sb3+', label: 'Sb3+ (CN=6)', oxidationState: '+3', cn: 6, radius: 0.76 }],
  },
  {
    element: 'In',
    defaultSite: 'B',
    defaultPresetId: 'In3+',
    presets: [{ id: 'In3+', label: 'In3+ (CN=6)', oxidationState: '+3', cn: 6, radius: 0.80 }],
  },
  {
    element: 'Ag',
    defaultSite: 'B',
    defaultPresetId: 'Ag+',
    presets: [{ id: 'Ag+', label: 'Ag+ (CN=6)', oxidationState: '+1', cn: 6, radius: 1.15 }],
  },

  // Core halide perovskite X-site (CN=6)
  {
    element: 'Cl',
    defaultSite: 'X',
    defaultPresetId: 'Cl-',
    presets: [{ id: 'Cl-', label: 'Cl- (CN=6)', oxidationState: '-1', cn: 6, radius: 1.81 }],
  },
  {
    element: 'Br',
    defaultSite: 'X',
    defaultPresetId: 'Br-',
    presets: [{ id: 'Br-', label: 'Br- (CN=6)', oxidationState: '-1', cn: 6, radius: 1.96 }],
  },
  {
    element: 'I',
    defaultSite: 'X',
    defaultPresetId: 'I-',
    presets: [{ id: 'I-', label: 'I- (CN=6)', oxidationState: '-1', cn: 6, radius: 2.20 }],
  },

  // Extended perovskite X-site (CN=6)
  {
    element: 'F',
    defaultSite: 'X',
    defaultPresetId: 'F-',
    presets: [{ id: 'F-', label: 'F- (CN=6)', oxidationState: '-1', cn: 6, radius: 1.33 }],
  },
  {
    element: 'O',
    defaultSite: 'X',
    defaultPresetId: 'O2-',
    presets: [{ id: 'O2-', label: 'O2- (CN=6)', oxidationState: '-2', cn: 6, radius: 1.40 }],
  },
];

export const SHANNON_RADII_TABLE: Readonly<Record<string, ShannonElementEntry>> = Object.freeze(
  Object.fromEntries(SHANNON_ENTRIES.map((entry) => [entry.element, entry])),
);

export function getShannonEntry(element: string): ShannonElementEntry | undefined {
  return SHANNON_RADII_TABLE[element];
}

export function getDefaultPerovskiteSite(element: string): PerovskiteSiteRole {
  return SHANNON_RADII_TABLE[element]?.defaultSite ?? 'none';
}

export function getShannonPresets(element: string): readonly ShannonRadiusPreset[] {
  return SHANNON_RADII_TABLE[element]?.presets ?? [];
}

/**
 * Resolve the effective Shannon ionic radius for an element given:
 * 1. Explicit numeric override (highest priority)
 * 2. Explicit preset ID override
 * 3. Context-aware default (for Sn: Sn2+ 1.10 A for halides, Sn4+ 0.69 A for oxides/fluorides)
 * 4. Built-in default preset
 */
export function resolveShannonRadiusForElement(
  element: string,
  xSiteElements: readonly string[],
  presetOverrides?: Readonly<Record<string, string>>,
  radiusOverrides?: Readonly<Record<string, number>>,
): {
  readonly radius: number | null;
  readonly presetId: string | null;
  readonly oxidationState: string | null;
  readonly source: 'default' | 'auto-anion' | 'preset' | 'override' | 'missing';
  readonly availablePresets: readonly ShannonRadiusPreset[];
} {
  const entry = SHANNON_RADII_TABLE[element];
  const availablePresets = entry?.presets ?? [];

  const manualRadius = radiusOverrides?.[element];
  if (manualRadius !== undefined && Number.isFinite(manualRadius) && manualRadius > 0) {
    return {
      radius: manualRadius,
      presetId: null,
      oxidationState: null,
      source: 'override',
      availablePresets,
    };
  }

  const presetIdOverride = presetOverrides?.[element];
  if (presetIdOverride !== undefined && entry) {
    const matched = entry.presets.find((p) => p.id === presetIdOverride);
    if (matched) {
      return {
        radius: matched.radius,
        presetId: matched.id,
        oxidationState: matched.oxidationState,
        source: 'preset',
        availablePresets,
      };
    }
  }

  if (!entry) {
    return {
      radius: null,
      presetId: null,
      oxidationState: null,
      source: 'missing',
      availablePresets: [],
    };
  }

  // Confirmed Q1 rule: auto-select Sn2+ (1.10 A) for halides and Sn4+ (0.69 A) for oxides/fluorides.
  if (element === 'Sn') {
    const hasHalide = xSiteElements.some((el) => HALIDE_ANIONS.has(el));
    const hasOxideOrFluoride = xSiteElements.some((el) => OXIDE_FLUORIDE_ANIONS.has(el));
    if (!hasHalide && hasOxideOrFluoride) {
      const sn4 = entry.presets.find((p) => p.id === 'Sn4+');
      if (sn4) {
        return {
          radius: sn4.radius,
          presetId: sn4.id,
          oxidationState: sn4.oxidationState,
          source: 'auto-anion',
          availablePresets,
        };
      }
    }
    const sn2 = entry.presets.find((p) => p.id === 'Sn2+');
    if (sn2) {
      return {
        radius: sn2.radius,
        presetId: sn2.id,
        oxidationState: sn2.oxidationState,
        source: hasHalide ? 'auto-anion' : 'default',
        availablePresets,
      };
    }
  }

  const defaultPreset = entry.presets.find((p) => p.id === entry.defaultPresetId) ?? entry.presets[0];
  if (!defaultPreset) {
    return {
      radius: null,
      presetId: null,
      oxidationState: null,
      source: 'missing',
      availablePresets,
    };
  }

  return {
    radius: defaultPreset.radius,
    presetId: defaultPreset.id,
    oxidationState: defaultPreset.oxidationState,
    source: 'default',
    availablePresets,
  };
}
