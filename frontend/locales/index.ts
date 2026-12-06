import { idLocale } from './id';
import { enLocale } from './en';

export type SupportedLocale = 'id' | 'en';

export const locales = {
  id: idLocale,
  en: enLocale,
} as const;

type NestedKeyOf<T> = {
  [K in keyof T & string]: T[K] extends string
    ? K
    : T[K] extends Record<string, any>
      ? `${K}.${NestedKeyOf<T[K]>}`
      : never;
}[keyof T & string];

export type TranslationKey = NestedKeyOf<typeof idLocale>;

export function lookupKey(locale: SupportedLocale, key: string): string | undefined {
  const dict: any = locales[locale];
  const parts = key.split('.');
  let cur: any = dict;
  for (const part of parts) {
    if (cur && typeof cur === 'object' && part in cur) {
      cur = cur[part];
    } else {
      return undefined;
    }
  }
  return typeof cur === 'string' ? cur : undefined;
}

export function translateKey(
  locale: SupportedLocale,
  key: string,
  params?: Record<string, string | number>
): string {
  const val = lookupKey(locale, key);
  if (val === undefined) {
    if (typeof console !== 'undefined' && process.env.NODE_ENV !== 'test') {
      console.warn(`[i18n] Missing translation key "${key}" for locale "${locale}"`);
    }
    return `[MISSING:${locale}:${key}]`;
  }
  if (!params) return val;
  return Object.entries(params).reduce(
    (acc, [k, v]) => acc.split(`{${k}}`).join(String(v)),
    val
  );
}

function collectKeys(obj: Record<string, any>, prefix = ''): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') {
      out.push(full);
    } else if (v && typeof v === 'object') {
      out.push(...collectKeys(v, full));
    }
  }
  return out;
}

export function validateTranslationParity(): {
  ok: boolean;
  missingInEn: string[];
  missingInId: string[];
} {
  const idKeys = new Set(collectKeys(idLocale));
  const enKeys = new Set(collectKeys(enLocale));
  const missingInEn = [...idKeys].filter((k) => !enKeys.has(k));
  const missingInId = [...enKeys].filter((k) => !idKeys.has(k));
  return {
    ok: missingInEn.length === 0 && missingInId.length === 0,
    missingInEn,
    missingInId,
  };
}
