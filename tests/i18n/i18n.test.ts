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
import { enAnalysis } from '../../src/i18n/locales/en/analysis';
import { enCommon } from '../../src/i18n/locales/en/common';
import { enElectronic } from '../../src/i18n/locales/en/electronic';
import { enModals } from '../../src/i18n/locales/en/modals';
import { enProject } from '../../src/i18n/locales/en/project';
import { enRuntime } from '../../src/i18n/locales/en/runtime';
import { enViewer } from '../../src/i18n/locales/en/viewer';
import { zhTWAnalysis } from '../../src/i18n/locales/zh-TW/analysis';
import { zhTWCommon } from '../../src/i18n/locales/zh-TW/common';
import { zhTWElectronic } from '../../src/i18n/locales/zh-TW/electronic';
import { zhTWModals } from '../../src/i18n/locales/zh-TW/modals';
import { zhTWProject } from '../../src/i18n/locales/zh-TW/project';
import { zhTWRuntime } from '../../src/i18n/locales/zh-TW/runtime';
import { zhTWViewer } from '../../src/i18n/locales/zh-TW/viewer';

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

  it('partitions all translation keys across 7 symmetric domain modules with zero duplicates', () => {
    const domainPairs: Array<[string, Record<string, string>, Record<string, string>]> = [
      ['common', enCommon, zhTWCommon],
      ['viewer', enViewer, zhTWViewer],
      ['analysis', enAnalysis, zhTWAnalysis],
      ['electronic', enElectronic, zhTWElectronic],
      ['project', enProject, zhTWProject],
      ['modals', enModals, zhTWModals],
      ['runtime', enRuntime, zhTWRuntime],
    ];

    const seenEn = new Set<string>();
    const seenZh = new Set<string>();

    for (const [domainName, enDomain, zhDomain] of domainPairs) {
      const domainEnKeys = Object.keys(enDomain).sort();
      const domainZhKeys = Object.keys(zhDomain).sort();
      expect(domainZhKeys, `Domain "${domainName}" keys must mirror en`).toEqual(domainEnKeys);

      for (const key of domainEnKeys) {
        expect(seenEn.has(key), `Duplicate en key across domains: ${key}`).toBe(false);
        seenEn.add(key);
      }
      for (const key of domainZhKeys) {
        expect(seenZh.has(key), `Duplicate zh-TW key across domains: ${key}`).toBe(false);
        seenZh.add(key);
      }
    }

    expect(seenEn.size).toBe(enKeys.length);
    expect(seenZh.size).toBe(zhKeys.length);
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
    expect(translate('en', 'toolbar.boxSelect')).toBe('Box select');
    expect(translate('zh-TW', 'toolbar.boxSelect')).toBe('框選模式');
    expect(translate('en', 'selection.hide')).toBe('Hide');
    expect(translate('zh-TW', 'selection.hide')).toBe('隱藏');
    expect(translate('en', 'highlights.addAtoms', { count: 3 })).toBe('Highlight atoms (3)');
    expect(translate('zh-TW', 'highlights.addAtoms', { count: 3 })).toBe('標註原子 (3)');
    expect(translate('en', 'snapshotModal.includeHighlights')).toBe('Include custom highlights');
    expect(translate('zh-TW', 'snapshotModal.includeHighlights')).toBe('包含自訂高亮標註');
    expect(translate('en', 'camera.measureDistanceShort')).toBe('Length');
    expect(translate('zh-TW', 'camera.measureDistanceShort')).toBe('鍵長');
    expect(translate('en', 'camera.measureAngleShort')).toBe('Angle');
    expect(translate('zh-TW', 'camera.measureAngleShort')).toBe('鍵角');
    expect(translate('en', 'importModal.projectDemosTitle')).toBe(
      'Built-in VASP project templates',
    );
    expect(translate('zh-TW', 'importModal.projectDemosTitle')).toBe('內建 VASP 專案範本');
    expect(translate('en', 'importModal.projectDemoLoading')).toBe('Loading...');
    expect(translate('zh-TW', 'importModal.projectDemoLoading')).toBe('載入中...');
    expect(translate('en', 'importModal.projectDemoActive')).toBe('Active');
    expect(translate('zh-TW', 'importModal.projectDemoActive')).toBe('目前使用');
    expect(translate('en', 'importModal.projectDemo.cspbbr3.name')).toContain('CsPbBr3');
    expect(translate('zh-TW', 'importModal.projectDemo.cspbbr3.name')).toContain('CsPbBr3');
    expect(translate('en', 'importModal.projectDemo.cspbbr3.desc')).toContain('LORBIT=11');
    expect(translate('zh-TW', 'importModal.projectDemo.cspbbr3.desc')).toContain('LORBIT=11');
    expect(translate('en', 'importModal.errLoadProjectDemo')).toContain('Failed to load');
    expect(translate('zh-TW', 'importModal.errLoadProjectDemo')).toContain('無法載入');
  });
});
