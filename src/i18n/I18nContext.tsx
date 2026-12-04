import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { en } from './en';
import { zhTW } from './zh-TW';
import type { I18nContextValue, Locale, TranslateFn, TranslationKey, TranslationParams } from './types';

export const LOCALE_STORAGE_KEY = 'cellstudio.locale';

const DICTIONARIES: Record<Locale, Record<TranslationKey, string>> = {
  en,
  'zh-TW': zhTW,
};

export function isSupportedLocale(value: unknown): value is Locale {
  return value === 'en' || value === 'zh-TW';
}

export function detectInitialLocale(
  storedLocale?: string | null,
  browserLanguage?: string | null,
): Locale {
  if (isSupportedLocale(storedLocale)) {
    return storedLocale;
  }
  const lang = (browserLanguage ?? '').trim().toLowerCase();
  if (lang.startsWith('zh')) {
    return 'zh-TW';
  }
  return 'en';
}

function readStoredLocale(): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(LOCALE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage read errors in restricted contexts
  }
  return null;
}

function readBrowserLanguage(): string | null {
  try {
    if (typeof navigator !== 'undefined') {
      return navigator.language;
    }
  } catch {
    // Ignore navigator errors
  }
  return null;
}

export function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
    if (Object.prototype.hasOwnProperty.call(params, key)) {
      const value = params[key];
      return value !== undefined && value !== null ? String(value) : '';
    }
    return match;
  });
}

export function translate(
  locale: Locale,
  key: TranslationKey,
  params?: TranslationParams,
): string {
  const dict = DICTIONARIES[locale] ?? DICTIONARIES.en;
  const template = dict[key] ?? DICTIONARIES.en[key];
  return interpolate(template, params);
}

const I18nContext = createContext<I18nContextValue | null>(null);

export interface I18nProviderProps {
  readonly children: ReactNode;
  readonly initialLocale?: Locale;
}

export function I18nProvider({ children, initialLocale }: I18nProviderProps) {
  const [locale, setLocaleState] = useState<Locale>(() =>
    initialLocale ?? detectInitialLocale(readStoredLocale(), readBrowserLanguage()),
  );

  useEffect(() => {
    try {
      if (typeof document !== 'undefined') {
        document.documentElement.lang = locale;
      }
    } catch {
      // Ignore DOM errors
    }
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
      }
    } catch {
      // Ignore storage write errors
    }
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
  }, []);

  const toggleLocale = useCallback(() => {
    setLocaleState((prev) => (prev === 'en' ? 'zh-TW' : 'en'));
  }, []);

  const t = useCallback<TranslateFn>(
    (key, params) => translate(locale, key, params),
    [locale],
  );

  const value = useMemo<I18nContextValue>(
    () => ({ locale, setLocale, toggleLocale, t }),
    [locale, setLocale, toggleLocale, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used within an I18nProvider');
  }
  return ctx;
}
