# NGOPI — PLATFORM-WIDE I18N TEST REPORT

**Test Date:** 2026-12-06

---

## 1. Automated Test Results

| Suite | Command | Result | Coverage |
|---|---|---|---|
| Frontend TypeScript Check | `npx --prefix frontend tsc -p frontend/tsconfig.json --noEmit` | **PASS (0 errors)** | Typed `enLocale` parity + all updated routes/components |
| Backend TypeScript Check (modified files) | `cd backend; npx tsc --noEmit` | **PASS (0 errors on modified files)** | `pushNotification.service.ts`, `checkinReminder.service.ts` |
| Frontend i18n Completeness | `cd backend; npx tsx ../frontend/tests/i18n.completeness.test.ts` | **PASS** (`ALL_FRONTEND_I18N_COMPLETENESS_TESTS_PASS`) | ID/EN key parity, non-empty leaves, explicit `[MISSING:...]` marker, interpolation, locale resolution priority, number/currency/date/auth-error formatting |
| Backend Recipient Locale & Push | `cd backend; npx tsx tests/i18n_locale.test.ts` | **PASS** (`ALL_BACKEND_I18N_LOCALE_TESTS_PASS`) | Recipient `UserSettings.preferred_language` (`en` vs `id`) for Expo Push & Notification Inbox |
| Push & Call Lifecycle Regression | `cd backend; npx tsx tests/push_call_lifecycle.test.ts` | **PASS (14/14)** (`ALL_CALL_LIFECYCLE_AND_PUSH_SAFETY_TESTS_PASS`) | Notification channels, privacy fallback, deduplication, call states |
| CentralPointsService Regression | `cd backend; npx tsx tests/central_points.test.ts` | **PASS (11/11)** (`ALL_CENTRAL_POINTS_SERVICE_TESTS_PASS`) | Single PostgreSQL ledger integrity preserved |

---

## 2. Known Remaining Exceptions
- Unmigrated secondary screens/modals (such as `app/(main)/admin/*`, `app/(main)/guides/*`, `app/(main)/merchant/*`, `app/(main)/games/[id].tsx`, `app/(main)/chat/[id].tsx`, `app/(main)/call/[id].tsx`, and legacy modals) still contain inline hardcoded Indonesian strings that rely on the `LanguageProvider` DOM phrase translator on web until migrated individually to `tk('namespace.key')`.
- No native Android (`android/`) code changes were required; `syncAndroidLanguageCode` already bridges locale changes to native Android WebView.
