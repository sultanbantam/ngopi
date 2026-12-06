# NGOPI — PLATFORM-WIDE INTERNATIONALIZATION (I18N) AUDIT

**Audit Date:** 2026-12-06  
**Target:** `https://ngopi.top` (Expo Router Web + Android WebView) & `https://api.ngopi.top` (Express + PostgreSQL)  
**Supported Locales:** `id` (Bahasa Indonesia, default) and `en` (English)

---

## 1. Root-Cause Findings

1. **Brittle DOM MutationObserver Replacing Incomplete Phrase List (`frontend/src/utils/i18n.tsx`):**
   - The current `LanguageProvider` relies on `applyDomTranslation()` using a `MutationObserver` and a ~90-entry `ID_TO_EN_PHRASES` array to rewrite DOM text nodes on web.
   - Any string not matching those exact ~90 phrases (including interpolated numbers, dates, dynamic statuses, errors, tooltips, and native React Native views) remains in Indonesian when `en` is selected — causing mixed-language UIs across the entire app.
2. **Low Adoption of Centralized `useLanguage` Hook:**
   - Out of 70+ route and component files under `frontend/app/` and `frontend/src/components/`:
     - **Only 13 files** call `useLanguage`: `app/(auth)/login.tsx`, `app/(auth)/register.tsx`, `app/(main)/contacts.tsx`, `app/(main)/warkop.tsx`, `app/(main)/_layout.tsx`, `app/index.tsx`, `BoomBoomPage.tsx`, `CekkesPage.tsx`, `ThermalTherapyGuide.tsx`, `GreenPage.tsx`, `ConsentBannerModal.tsx`, `NgopiBrand.tsx`, `OnboardingModal.tsx`.
     - **57+ screens, modals, and utilities** have zero `useLanguage` integration, including:
       - `app/(main)/ngopinomic.tsx`, `app/(main)/pustaka.tsx`, `app/(main)/games/index.tsx`, `app/(main)/games/[id].tsx`, `app/(main)/chat/[id].tsx`, `app/(main)/call/[id].tsx`, `app/(main)/alihbahasa.tsx`, `app/(main)/bambupedia.tsx`, `app/(main)/help-center.tsx`, `app/(main)/partnership.tsx`, `app/(main)/health.tsx`, `app/(main)/cekkes.tsx`, `app/(main)/green.tsx`, `app/(main)/boomboom.tsx`, `app/(main)/admin/*`, `app/(main)/merchant/*`, `app/(main)/guides/*`, `app/(main)/warung/[id].tsx`, `app/[profile].tsx`, `app/privacy.tsx`, `app/terms.tsx`, `app/partnership.tsx`, `app/test-payment.tsx`.
       - Modals & shared components: `PointsHubModal.tsx`, `LeaderboardModal.tsx`, `MerchantDashboardModal.tsx`, `CafeCheckinModal.tsx`, `CafePartnerModal.tsx`, `ChessProArenaModal.tsx`, `CompilationAlbumModal.tsx`, `GaplehShareModal.tsx`, `GameEventModal.tsx`, `PokemonHubModal.tsx`, `NgopAIFloatingAgent.tsx`, `NgopiTelecomMailModal.tsx`, `BluetoothHTModal.tsx`, `HTWalkieTalkieModal.tsx`, `EmergencySOSModal.tsx`, `ModerationAlertModal.tsx`, `PrivacyModal.tsx`, `MeshPeerModal.tsx`, `JukeboxWidget.tsx`, `AmbientPlayer.tsx`, `GlobalAudioBar.tsx`, `EmptyState.tsx`, `ErrorBoundary.tsx`, `OfflineBanner.tsx`, `MFASetup.tsx`.
3. **No Profile-Level Locale Synchronization:**
   - PostgreSQL `UserSettings.preferred_language` (`@default("id")`) and `/api/settings` (`GET` & `POST`) already exist in `backend/src/controllers/settings.controller.ts`, **but `LanguageProvider` never fetches or saves `preferred_language` to `/api/settings`**, so language preference does not follow the authenticated user across devices or login/logout cycles.
4. **Locale-Unaware Formatting & Auth Errors:**
   - `frontend/src/utils/dateFormat.ts` hardcodes `'Kemarin, ...'` and Indonesian month names (`Mei`, `Agu`, `Okt`, `Des`).
   - `frontend/src/utils/auth-errors.ts` returns hardcoded Indonesian error messages regardless of active locale.
5. **Backend-Generated Push Notifications & System Messages:**
   - `backend/src/services/pushNotification.service.ts` dispatches hardcoded Indonesian titles/bodies without consulting the recipient's `UserSettings.preferred_language`.
   - Several backend routes (`ngopinomic.routes.ts`, `library.routes.ts`, `bmc.routes.ts`, `merchant.service.ts`, `checkinReminder.service.ts`) send hardcoded Indonesian push notifications and API messages.

---

## 2. Target Architecture (Phases 2–7)

1. **Modular Namespaced Dictionaries (`frontend/locales/id/*.ts` & `frontend/locales/en/*.ts`):**
   - Namespaces: `common`, `auth`, `navigation`, `chat`, `calls`, `warkop`, `ngopinomic`, `pustaka`, `green`, `boomboom`, `games`, `merchant`, `cekkes`, `admin`, `guides`, `errors`, `glossary`.
2. **Centralized `LanguageProvider` (`frontend/src/utils/i18n.tsx`):**
   - Supports both `t('namespace.key', params?)` (typed dictionary lookup with `{param}` interpolation and explicit missing-key detection) **and** backward-compatible `t(idText, enText)` during incremental migration — plus `formatDate`, `formatTime`, `formatNumber`, `formatCurrency`, `formatRelativeTime`.
   - Removes silent fallback to the wrong language; missing keys log a warning in dev and fail CI parity checks.
3. **Locale Resolution Priority:**
   1. Authenticated user profile (`GET /api/settings` -> `preferred_language`), synced on login and updated via `POST /api/settings` when user toggles language.
   2. Persisted local preference (`localStorage` / `SecureStore` `ngopi_lang`).
   3. Browser/device language for first-time unauthenticated users.
   4. Default `'id'`.
4. **Backend Recipient Locale & Push Notifications:**
   - Helper `getUserPreferredLanguage(userId)` + bilingual notification templates in `pushNotification.service.ts`, `checkinReminder.service.ts`, and key notification callers, plus `Accept-Language` / `UserSettings.preferred_language` support.
5. **Automated CI Completeness Tests (`frontend/tests/i18n.completeness.test.ts` & `backend/tests/i18n_locale.test.ts`):**
   - 100% key parity between `id` and `en`, zero undefined keys, formatting tests, persistence tests, and backend recipient-locale push tests.
