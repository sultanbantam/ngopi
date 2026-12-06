import type { SupportedLocale } from './index';

export function resolveInitialLocale(params?: {
  profileLang?: string | null;
  storedLang?: string | null;
  navigatorLang?: string | null;
}): SupportedLocale {
  // 1. Explicit authenticated user profile preference
  if (params?.profileLang === 'en' || params?.profileLang === 'id') {
    return params.profileLang;
  }
  // 2. Persisted local preference
  if (params?.storedLang === 'en' || params?.storedLang === 'id') {
    return params.storedLang;
  }
  // 3. First-time device/browser language
  const nav = String(params?.navigatorLang || '').toLowerCase();
  if (nav && !nav.startsWith('id') && !nav.startsWith('ms')) {
    return 'en';
  }
  // 4. Default Indonesian
  return 'id';
}
