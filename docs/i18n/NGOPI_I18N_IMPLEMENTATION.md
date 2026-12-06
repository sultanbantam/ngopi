# NGOPI — PLATFORM-WIDE I18N IMPLEMENTATION SUMMARY

**Date:** 2026-12-06  
**Locales:** `id` (Bahasa Indonesia, default) & `en` (English)

---

## 1. Centralized Locale Architecture (`frontend/locales/` & `frontend/src/utils/i18n.tsx`)
- **Namespaced Dictionaries:**
  - `frontend/locales/id/index.ts` (`idLocale`)
  - `frontend/locales/en/index.ts` (`enLocale`, structurally typed via `DeepStringify<LocaleDictionary>` so missing keys fail TypeScript compilation)
  - `frontend/locales/index.ts` (`translateKey`, `validateTranslationParity`, `TranslationKey`)
  - `frontend/locales/resolveLocale.ts` (`resolveInitialLocale` pure resolver)
- **Namespaces Covered:** `glossary`, `common`, `navigation`, `auth`, `chat`, `calls`, `warkop`, `ngopinomic`, `pustaka`, `green`, `boomboom`, `games`, `merchant`, `cekkes`, `admin`, `guides`, `errors`.
- **Locale Resolution Priority:**
  1. Authenticated user profile (`GET /api/settings` -> `UserSettings.preferred_language`)
  2. Persisted local preference (`localStorage` / `SecureStore` `ngopi_lang`)
  3. First-time device/browser language (`navigator.language`)
  4. Default `'id'`
- **Profile & Android WebView Sync:** `LanguageProvider` syncs `preferred_language` via `GET/POST /api/settings`, updates `document.documentElement.lang`, and invokes `syncAndroidLanguageCode(next)` for the native Android WebView bridge.

---

## 2. Locale-Aware Formatting & Error Handling
- `frontend/src/utils/formatters.ts`: `formatLocaleNumber`, `formatLocaleCurrency`, `formatLocaleDate`, `formatLocaleTime`, `formatLocaleRelativeTime` (`id-ID` vs `en-US`).
- `frontend/src/utils/dateFormat.ts`: `formatMessageTime` & `formatChatListTime` localized (`Kemarin`/`Yesterday`, `Mei`/`May`, `Agu`/`Aug`, `Okt`/`Oct`, `Des`/`Dec`).
- `frontend/src/utils/auth-errors.ts`: `explainAuthError(error, action, lang)` reads `errors.*` from centralized dictionaries.

---

## 3. Migrated Screens, Modals & Backend Push Localization
- **Frontend:** `app/_layout.tsx` (`ErrorBoundary`), `app/(auth)/login.tsx`, `app/(auth)/register.tsx`, `app/(main)/ngopinomic.tsx`, `app/(main)/pustaka.tsx`, `src/components/OfflineBanner.tsx`, `src/components/LeaderboardModal.tsx`, `src/components/PointsHubModal.tsx`.
- **Backend:**
  - `backend/src/services/pushNotification.service.ts`: Added `getRecipientLocale(userId)` reading `UserSettings.preferred_language`, `titleEn`/`bodyEn` support, and `localizeSystemPhrase` for English recipients across both Expo Push dispatch and Notification Inbox persistence.
  - `backend/src/services/checkinReminder.service.ts`: Added `titleEn` and `bodyEn` for daily check-in reminders.

---

## 4. Glossary (Consistent Product Terminology)
| Concept | Indonesian (`id`) | English (`en`) |
|---|---|---|
| Ngopi Points | Poin Ngopi | Ngopi Points |
| Ngopinomic | Ngopinomic | Ngopinomic |
| Warkop | Warung Kopi | Coffee Lounge |
| Ngopi Green | Ngopi Green | Ngopi Green |
| Ngopi Pustaka | Ngopi Pustaka | Ngopi Library |
| Merchant | Merchant | Merchant |
| Affiliate | Afiliasi | Affiliate |
| BMC | BMC | BMC |
