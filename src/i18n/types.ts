import type { en } from './en';

export type Locale = 'en' | 'zh-TW';

export type TranslationKey = keyof typeof en;

export type TranslationParams = Readonly<Record<string, string | number>>;

export type TranslateFn = <K extends TranslationKey>(
  key: K,
  params?: TranslationParams,
) => string;

export interface I18nContextValue {
  readonly locale: Locale;
  readonly setLocale: (locale: Locale) => void;
  readonly toggleLocale: () => void;
  readonly t: TranslateFn;
}
