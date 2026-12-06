import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import axios from 'axios';
import * as SecureStore from './storage';
import { API_URL, getValidAccessToken } from './session';
import { syncAndroidLanguageCode } from '../components/cekkes/nativeAndroidBridge';
import { translateKey, type TranslationKey } from '../../locales';
import { resolveInitialLocale } from '../../locales/resolveLocale';
export { resolveInitialLocale };
import {
  formatLocaleCurrency,
  formatLocaleDate,
  formatLocaleNumber,
  formatLocaleRelativeTime,
  formatLocaleTime,
} from './formatters';

export type AppLanguage = 'id' | 'en';
export const LANG_KEY = 'ngopi_lang';
const LEGACY_LANG_KEY = 'ngopi_app_language';

interface LanguageContextValue {
  lang: AppLanguage;
  setLang: (next: AppLanguage) => void;
  toggleLang: () => void;
  syncWithProfile: () => Promise<void>;
  tk: (key: TranslationKey | string, params?: Record<string, string | number>) => string;
  t: (
    idOrKey: string,
    enOrParams?: string | Record<string, string | number>
  ) => string;
  formatNumber: (value: number) => string;
  formatCurrency: (value: number, currency?: 'IDR' | 'USD') => string;
  formatDate: (dateInput: string | number | Date | null | undefined, options?: Intl.DateTimeFormatOptions) => string;
  formatTime: (dateInput: string | number | Date | null | undefined) => string;
  formatRelativeTime: (dateInput: string | number | Date | null | undefined) => string;
}

const LanguageContext = createContext<LanguageContextValue>({
  lang: 'id',
  setLang: () => {},
  toggleLang: () => {},
  syncWithProfile: async () => {},
  tk: (key, params) => translateKey('id', key, params),
  t: (idOrKey, enOrParams) =>
    typeof enOrParams === 'string' ? idOrKey : translateKey('id', idOrKey, enOrParams),
  formatNumber: (v) => formatLocaleNumber(v, 'id'),
  formatCurrency: (v, c) => formatLocaleCurrency(v, 'id', c),
  formatDate: (d, o) => formatLocaleDate(d, 'id', o),
  formatTime: (d) => formatLocaleTime(d, 'id'),
  formatRelativeTime: (d) => formatLocaleRelativeTime(d, 'id'),
});

// Legacy phrase fallback for any unmigrated web DOM nodes
const ID_TO_EN_PHRASES: Array<[string, string]> = [
  ['Warung Kopi', 'Coffee Lounge'],
  ['MUSIK WARKOP', 'LOUNGE MUSIC'],
  ['Identitas Ngopi', 'Ngopi Identity'],
  ['Ombak Pantai', 'Ocean Waves'],
  ['Kafe Ramai', 'Busy Cafe'],
  ['Hutan Senja', 'Twilight Forest'],
  ['Jangkrik Malam', 'Night Crickets'],
  ['Api Unggun', 'Campfire'],
  ['Album Mixtape', 'Mixtape Album'],
  ['Check-in Cafe (+50)', 'Cafe Check-in (+50)'],
  ['Minta Tebakan', 'Ask Riddle'],
  ['Sapa Warung', 'Greet Lounge'],
  ['Ketik pesan di Warung Kopi...', 'Type a message in Coffee Lounge...'],
  ['Menghubungkan', 'Connecting'],
  ['Anggota', 'Members'],
  ['anggota', 'members'],
  ['Kemitraan Cafe (MoU)', 'Cafe Partnership (MoU)'],
  ['Kemitraan Cafe', 'Cafe Partnership'],
  ['Merchant Dashboard (Bisnis)', 'Merchant Dashboard (Business)'],
  ['ceKKes (Cek Kesehatan Mandiri)', 'ceKKes (Self Health Check)'],
  ['Alih Bahasa', 'Live Translator'],
  ['Pusat Bantuan', 'Help Center'],
  ['Papan Peringkat', 'Leaderboard'],
  ['Pengaturan Akun', 'Account Settings'],
  ['Profil Saya', 'My Profile'],
  ['Privasi', 'Privacy'],
  ['Syarat & Ketentuan', 'Terms & Conditions'],
  ['Mode Malam', 'Night Mode'],
  ['Keluar', 'Sign Out'],
  ['Kembali', 'Back'],
  ['Tutup', 'Close'],
  ['Batal', 'Cancel'],
  ['Simpan', 'Save'],
  ['Kirim', 'Send'],
  ['Hapus', 'Delete'],
  ['Balas', 'Reply'],
  ['Belum dibaca', 'Unread'],
  ['Favorit', 'Favorites'],
  ['Semua', 'All'],
  ['+ Buat Warkop Baru', '+ Create New Warkop'],
  ['Buat Warkop Baru', 'Create New Warkop'],
  ['Masuk ke Aplikasi', 'Sign In to App'],
  ['Daftar', 'Register'],
  ['Masuk', 'Sign In'],
  ['1. Identitas Ngopi', '1. Ngopi Identity'],
  ['2. Nomor & Email Ngopi', '2. Ngopi Number & Email'],
  ['3. Poin Ngopi', '3. Ngopi Points'],
  ['Check-in Harian', 'Daily Check-in'],
  ['4. Komisi Saya', '4. My Commission'],
  ['Siap Dicairkan', 'Ready to Withdraw'],
  ['Menunggu Penyelesaian', 'Pending Settlement'],
  ['5. Manfaat BMC', '5. BMC Utility'],
  ['6. Undang Teman & Kode Profil', '6. Invite Friends & Profile Code'],
  ['Salin Tautan Undang Teman', 'Copy Invite Link'],
  ['Ngopi Pustaka', 'Ngopi Library'],
  ['Perpustakaan Komunitas & Studio Penulis', 'Community Library & Writer Studio'],
  ['Perpustakaan', 'Library'],
  ['Studio Penulis', 'Writer Studio'],
  ['Mulai Menulis', 'Start Writing'],
  ['Terbitkan ke Perpustakaan', 'Publish to Library'],
  ['Kirim Tip', 'Send Tip'],
  ['Poin Ngopi', 'Ngopi Points'],
  ['Poin', 'Pts'],
];

const originalTextMap = new WeakMap<Text, string>();
const originalPlaceholderMap = new WeakMap<Element, string>();

function translateStringIdToEn(raw: string): string {
  if (!raw || !raw.trim()) return raw;
  let out = raw;
  for (const [idPhrase, enPhrase] of ID_TO_EN_PHRASES) {
    if (idPhrase === 'Poin') {
      out = out.replace(/\bPoin\b/g, enPhrase);
    } else if (out.includes(idPhrase)) {
      out = out.split(idPhrase).join(enPhrase);
    }
  }
  return out;
}

function applyDomTranslation(lang: AppLanguage) {
  if (Platform.OS !== 'web' || typeof document === 'undefined' || !document.body) return;
  document.documentElement.lang = lang;

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      const tag = parent.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEXTAREA') {
        return NodeFilter.FILTER_REJECT;
      }
      if (parent.closest('[data-no-i18n="true"]')) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const textNodes: Text[] = [];
  let n: Node | null;
  while ((n = walker.nextNode())) {
    textNodes.push(n as Text);
  }

  for (const tNode of textNodes) {
    const cur = tNode.nodeValue || '';
    if (!cur.trim()) continue;
    if (lang === 'en') {
      if (!originalTextMap.has(tNode)) {
        originalTextMap.set(tNode, cur);
      }
      const orig = originalTextMap.get(tNode) || cur;
      const next = translateStringIdToEn(orig);
      if (next !== cur) {
        tNode.nodeValue = next;
      }
    } else if (originalTextMap.has(tNode)) {
      const orig = originalTextMap.get(tNode)!;
      if (cur !== orig) {
        tNode.nodeValue = orig;
      }
    }
  }

  const inputs = document.querySelectorAll('input[placeholder], textarea[placeholder]');
  inputs.forEach((el) => {
    const curPh = el.getAttribute('placeholder') || '';
    if (!curPh) return;
    if (lang === 'en') {
      if (!originalPlaceholderMap.has(el)) {
        originalPlaceholderMap.set(el, curPh);
      }
      const origPh = originalPlaceholderMap.get(el) || curPh;
      const nextPh = translateStringIdToEn(origPh);
      if (nextPh !== curPh) {
        el.setAttribute('placeholder', nextPh);
      }
    } else if (originalPlaceholderMap.has(el)) {
      const origPh = originalPlaceholderMap.get(el)!;
      if (curPh !== origPh) {
        el.setAttribute('placeholder', origPh);
      }
    }
  });
}

function readInitialLang(): AppLanguage {
  try {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const stored = window.localStorage
        ? window.localStorage.getItem(LANG_KEY) || window.localStorage.getItem(LEGACY_LANG_KEY)
        : null;
      const navLang =
        window.navigator?.language ||
        (Array.isArray(window.navigator?.languages) ? window.navigator.languages[0] : '') ||
        '';
      return resolveInitialLocale({ storedLang: stored, navigatorLang: navLang });
    }
  } catch {
    // ignore
  }
  return 'id';
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<AppLanguage>(readInitialLang);
  const explicitLocalChangeRef = useRef(false);

  const persistLocal = useCallback((next: AppLanguage) => {
    try {
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        if (window.localStorage) window.localStorage.setItem(LANG_KEY, next);
        if (typeof document !== 'undefined') document.documentElement.lang = next;
      }
    } catch {
      // ignore
    }
    SecureStore.setItemAsync(LANG_KEY, next).catch(() => {});
    syncAndroidLanguageCode(next).catch(() => {});
  }, []);

  const syncWithProfile = useCallback(async () => {
    try {
      const token = await getValidAccessToken();
      if (!token) return;
      const res = await axios.get(`${API_URL}/settings`, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 6000,
      });
      const pref = res?.data?.preferred_language;
      if ((pref === 'id' || pref === 'en') && !explicitLocalChangeRef.current) {
        setLangState(pref);
        persistLocal(pref);
      }
    } catch {
      // Non-blocking profile sync
    }
  }, [persistLocal]);

  useEffect(() => {
    SecureStore.getItemAsync(LANG_KEY)
      .then((v) => {
        if ((v === 'en' || v === 'id') && !explicitLocalChangeRef.current) {
          setLangState(v);
        }
      })
      .catch(() => {});
    syncWithProfile().catch(() => {});
  }, [syncWithProfile]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined' || !document.body) return;

    let rafId: number | null = null;
    const run = () => {
      rafId = null;
      applyDomTranslation(lang);
    };
    run();

    const observer = new MutationObserver(() => {
      if (lang !== 'en') return;
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(run);
    });
    observer.observe(document.body, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [lang]);

  const setLang = useCallback(
    (next: AppLanguage) => {
      explicitLocalChangeRef.current = true;
      setLangState(next);
      persistLocal(next);

      // Persist to authenticated user profile when logged in
      getValidAccessToken()
        .then((token) => {
          if (!token) return;
          return axios.post(
            `${API_URL}/settings`,
            { preferred_language: next },
            { headers: { Authorization: `Bearer ${token}` }, timeout: 6000 }
          );
        })
        .catch(() => {});
    },
    [persistLocal]
  );

  const toggleLang = useCallback(() => {
    setLangState((prev) => {
      const next: AppLanguage = prev === 'id' ? 'en' : 'id';
      explicitLocalChangeRef.current = true;
      persistLocal(next);
      getValidAccessToken()
        .then((token) => {
          if (!token) return;
          return axios.post(
            `${API_URL}/settings`,
            { preferred_language: next },
            { headers: { Authorization: `Bearer ${token}` }, timeout: 6000 }
          );
        })
        .catch(() => {});
      return next;
    });
  }, [persistLocal]);

  const tk = useCallback(
    (key: TranslationKey | string, params?: Record<string, string | number>) =>
      translateKey(lang, key, params),
    [lang]
  );

  const t = useCallback(
    (idOrKey: string, enOrParams?: string | Record<string, string | number>) => {
      if (typeof enOrParams === 'string') {
        return lang === 'en' ? enOrParams : idOrKey;
      }
      return translateKey(lang, idOrKey, enOrParams);
    },
    [lang]
  );

  const formatNumber = useCallback((value: number) => formatLocaleNumber(value, lang), [lang]);
  const formatCurrency = useCallback(
    (value: number, currency: 'IDR' | 'USD' = 'IDR') => formatLocaleCurrency(value, lang, currency),
    [lang]
  );
  const formatDate = useCallback(
    (dateInput: string | number | Date | null | undefined, options?: Intl.DateTimeFormatOptions) =>
      formatLocaleDate(dateInput, lang, options),
    [lang]
  );
  const formatTime = useCallback(
    (dateInput: string | number | Date | null | undefined) => formatLocaleTime(dateInput, lang),
    [lang]
  );
  const formatRelativeTime = useCallback(
    (dateInput: string | number | Date | null | undefined) =>
      formatLocaleRelativeTime(dateInput, lang),
    [lang]
  );

  return (
    <LanguageContext.Provider
      value={{
        lang,
        setLang,
        toggleLang,
        syncWithProfile,
        tk,
        t,
        formatNumber,
        formatCurrency,
        formatDate,
        formatTime,
        formatRelativeTime,
      }}
    >
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  return useContext(LanguageContext);
}
