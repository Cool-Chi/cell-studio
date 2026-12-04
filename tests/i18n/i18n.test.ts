import { describe, expect, it } from 'vitest';
import {
  detectInitialLocale,
  en,
  interpolate,
  isSupportedLocale,
  translate,
  zhTW,
  type TranslationKey,
} from '../../src/i18n';

function extractPlaceholders(text: string): string[] {
  const matches = text.match(/\{([a-zA-Z0-9_]+)\}/g) ?? [];
  return Array.from(new Set(matches)).sort();
}

describe('i18n dictionaries', () => {
  const enKeys = Object.keys(en).sort();
  const zhKeys = Object.keys(zhTW).sort();

  it('has identical translation key sets between en and zh-TW', () => {
    expect(zhKeys).toEqual(enKeys);
  });

  it('contains non-empty strings for every translation key in both locales', () => {
    for (const key of enKeys as TranslationKey[]) {
      expect(typeof en[key]).toBe('string');
      expect(en[key].trim().length, `en["${key}"] must not be empty`).toBeGreaterThan(0);
      expect(typeof zhTW[key]).toBe('string');
      expect(zhTW[key].trim().length, `zhTW["${key}"] must not be empty`).toBeGreaterThan(0);
    }
  });

  it('aligns interpolation placeholders identically across en and zh-TW', () => {
    for (const key of enKeys as TranslationKey[]) {
      const enPlaceholders = extractPlaceholders(en[key]);
      const zhPlaceholders = extractPlaceholders(zhTW[key]);
      expect(
        zhPlaceholders,
        `Placeholder mismatch for key "${key}": en=${enPlaceholders.join(',')} vs zhTW=${zhPlaceholders.join(',')}`,
      ).toEqual(enPlaceholders);
    }
  });

  it('contains zero prohibited em-dash or spaced en-dash characters', () => {
    for (const key of enKeys as TranslationKey[]) {
      expect(en[key]).not.toContain('—');
      expect(en[key]).not.toContain(' – ');
      expect(zhTW[key]).not.toContain('—');
      expect(zhTW[key]).not.toContain(' – ');
    }
  });
});

describe('i18n helpers', () => {
  it('interpolates multiple, repeated, and zero numeric parameters cleanly', () => {
    expect(interpolate('{count} selected', { count: 0 })).toBe('0 selected');
    expect(
      interpolate('Align along +{axis} (click again for -{axis})', { axis: 'c*' }),
    ).toBe('Align along +c* (click again for -c*)');
    expect(interpolate('offset [{min}, {max}]', { min: -1, max: 2 })).toBe('offset [-1, 2]');
    expect(interpolate('{prefix}: ', { prefix: 'POSCAR parse error' })).toBe('POSCAR parse error: ');
    expect(interpolate('No params needed')).toBe('No params needed');
    expect(interpolate('Keep {missing} token', { other: 1 })).toBe('Keep {missing} token');
  });

  it('validates supported locales and detects initial locale from storage or browser language', () => {
    expect(isSupportedLocale('en')).toBe(true);
    expect(isSupportedLocale('zh-TW')).toBe(true);
    expect(isSupportedLocale('zh-CN')).toBe(false);
    expect(isSupportedLocale(null)).toBe(false);

    // Explicit valid stored locale takes precedence over browser language
    expect(detectInitialLocale('en', 'zh-TW')).toBe('en');
    expect(detectInitialLocale('zh-TW', 'en-US')).toBe('zh-TW');

    // Invalid or empty stored value falls back to browserLanguage detection
    expect(detectInitialLocale('fr', 'zh-Hant-TW')).toBe('zh-TW');
    expect(detectInitialLocale(null, 'zh-TW')).toBe('zh-TW');
    expect(detectInitialLocale(null, 'zh-CN')).toBe('zh-TW');
    expect(detectInitialLocale('', 'en-US')).toBe('en');
    expect(detectInitialLocale(undefined, 'ja-JP')).toBe('en');
    expect(detectInitialLocale(null, null)).toBe('en');
  });

  it('translates localized keys with parameters for both locales', () => {
    expect(translate('en', 'selection.count', { count: 4 })).toBe('4 selected');
    expect(translate('zh-TW', 'selection.count', { count: 4 })).toBe('已選 4 顆');
    expect(translate('zh-TW', 'crystalSystem.Cubic')).toBe('立方晶系');
    expect(translate('en', 'crystalSystem.Cubic')).toBe('Cubic');
  });
});
