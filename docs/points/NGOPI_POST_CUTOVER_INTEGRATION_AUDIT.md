# NGOPI — POST-CUTOVER ECOSYSTEM INTEGRATION AUDIT

**Audit Date:** 2026-12-05  
**Production Commit:** `63fbae3`  
**Audit Scope:** Read-only code & integration audit (no code modified, no production data changed)  
**Single Source of Truth:** PostgreSQL (`ngopinomic_points_accounts`, `ngopinomic_points_transactions`) via `CentralPointsService`

---

## Integration Audit Matrix

| Feature | Balance Source | Earn | Spend/Transfer | Ledger | Idempotency | Status | Evidence |
|---|---|---|---|---|---|---|---|
| **1. CentralPointsService & Adapters** | PostgreSQL (`pointsAccount`) | `CentralPointsService.awardPoints` | `CentralPointsService.redeemPoints` | `pointsTransaction` (`$transaction`) | `idempotency_key` (`P2002` safe) | **PASS** | `backend/src/services/centralPoints.service.ts`, `backend/src/utils/pointsManager.ts`, `backend/src/services/points.service.ts` |
| **2. Ngopinomic** | PostgreSQL (`pointsAccount`) | `earnPoints` (`ngopinomicEconomy`) | `redeemPoints` (`ngopinomicMarketplace`) | `pointsTransaction` | `idempotency_key` enforced | **PASS** | `backend/src/routes/ngopinomic.routes.ts`, `backend/src/services/ngopinomic/ngopinomicEconomy.service.ts`, `frontend/app/(main)/ngopinomic.tsx` |
| **3. Daily Check-in & Reminder** | PostgreSQL (`pointsAccount`) | `claimDailyCheckinAtomic` | N/A | `pointsTransaction` + `daily_checkins` | `checkin:<userId>:<date>` + UI ref lock | **PASS** | `backend/src/services/ngopinomic/dailyCheckin.service.ts`, `backend/src/routes/ngopinomic.routes.ts#L306-L345`, `backend/src/services/checkinReminder.service.ts` |
| **4. Warkop & Leaderboard** | PostgreSQL (`centralPointsService.getLeaderboard`, `prisma.pointsAccount`) | `PointsManager.addPoints` (`bambupedia.handler.ts`) | Via `/api/bmc/points/*` | `pointsTransaction` | Async adapter (`Date.now()` key on Bambupedia) | **PARTIAL** | `backend/src/routes/leaderboard.routes.ts`, `backend/src/sockets/bambupedia.handler.ts#L432-L440`, `frontend/app/(main)/warkop.tsx` |
| **5. Ngopi Green** | PostgreSQL + `Math.max(..., legacyPts)` fallback | `earnPoints` (`approveSubmission`) | `redeemPoints` (`apply-admin`) | `pointsTransaction` (reversal missing required fields) | `submission.points_tx_id` / `green_reverse_<id>` | **PARTIAL** | `backend/src/routes/green.routes.ts#L102-L105,#L539-L569`, `backend/src/services/green/greenSubmission.service.ts#L231-L262` |
| **6. Ngopi Pustaka** | `pointsEconomyService` memory cache | `addDirectPoints` (async DB) | `addDirectPoints` (non-atomic tip debit/credit) | Async `recordTransaction` | `Date.now()` ref, no `$transaction` on tip | **PARTIAL** | `backend/src/routes/library.routes.ts#L254-L264,#L300-L326`, `frontend/app/(main)/pustaka.tsx` |
| **7. Gapleh & Chess** | `PointsManager` cache (`games/points`, `chessPro`) | `PointsManager.addPoints` / `setPoints` + `recordTransaction` | N/A | Async `recordTransaction` | In-memory `referralClaims` Set; `Date.now()` keys | **PARTIAL** | `backend/src/games/sockets/gameSocket.ts#L66-L79`, `backend/src/routes/game.routes.ts#L194`, `backend/src/services/chessPro.service.ts#L604-L635` |
| **8. BoomBoom** | PostgreSQL (`pointsAccount`) + `Math.max` fallback | `earnPoints` inside `$transaction` | N/A | `pointsTransaction` | Deterministic trip `idempotencyKey` | **PASS** | `backend/src/routes/boomboom.routes.ts#L77-L105,#L367-L389` |
| **9a. Merchant QR Check-in** | `PointsManager` cache | **DOUBLE AWARD:** `PointsManager.addPoints` **AND** `addDirectPoints` | N/A | Double `pointsTransaction` rows | Two separate generated keys | **FAIL** | `backend/src/services/merchant.service.ts#L656-L662,#L704-L710` |
| **9b. Affiliate & Identity Commissions** | PostgreSQL (`pointsAccount`) | `earnPoints` (`ngopinomicEconomy`) | `redeemPoints` | `pointsTransaction` | `idempotency_key` enforced | **PASS** | `backend/src/services/ngopinomic/ngopinomicEconomy.service.ts`, `backend/src/services/ngopinomic/ngopinomicMarketplace.service.ts` |
| **10. Other Features (BMC Points, Pi Payment, Album, Pokemon, Compliance)** | `pointsEconomyService` / `PointsManager` cache | `addDirectPoints` / `PointsManager.addPoints` | `addDirectPoints` (non-atomic P2P transfer / BMC convert) | Async `recordTransaction` | In-memory daily counters; no `$transaction` on transfer | **PARTIAL** | `backend/src/routes/bmc.routes.ts#L26-L265`, `backend/src/controllers/payment.controller.ts#L135-L200`, `backend/src/services/album.service.ts#L2186-L2205,#L2395-L2402`, `backend/src/services/pokemon.service.ts#L118`, `backend/src/services/compliance.service.ts#L164-L165` |

---

## Detailed Findings for Every `FAIL` and `PARTIAL` Feature

### 1. **FAIL — Merchant QR Check-in (`backend/src/services/merchant.service.ts`)**
- **Exact Location:** `MerchantService.checkinAtMerchant` (`backend/src/services/merchant.service.ts`, lines **656–662** and **704–710**).
- **Defect:** The function calls `PointsManager.addPoints(username, pointsToAward)` **and immediately calls** `pointsEconomyService.addDirectPoints(userId, pointsToAward, ...)` for the same check-in event. Because both compatibility adapters now persist to PostgreSQL via `centralPointsService.awardPoints` with different generated idempotency keys, every merchant QR check-in **credits 2x points** in `ngopinomic_points_accounts`.

### 2. **PARTIAL — Ngopi Green (`backend/src/routes/green.routes.ts`, `backend/src/services/green/greenSubmission.service.ts`)**
- **Exact Locations:**
  - `greenSubmission.service.ts`, `approveOrReverseGreenSubmission` (lines **250–261**, `decision === 'reversed'`): Calls `tx.pointsTransaction.create(...)` directly without setting `account_id` or `reference_code` (required fields in Prisma `PointsTransaction` schema), which can fail at runtime during submission reversal.
  - `green.routes.ts` (lines **102–105**, **493–495**, **539–559**): Still computes `Math.max(pointsAcc?.balance ?? 0, legacyPts)` and contains a legacy `sync-before-admin-apply-${userId}-${Date.now()}` `earnPoints` fallback.

### 3. **PARTIAL — Ngopi Pustaka (`backend/src/routes/library.routes.ts`)**
- **Exact Location:** `POST /api/library/works/:id/tip` (lines **300–326**) and chapter/work publish reward (lines **254–264**).
- **Missing Implementation:**
  - Reads reader balance from in-memory `pointsEconomyService.getOrCreateUserPoints(authUser.id)` instead of `await centralPointsService.getBalance(authUser.id)`.
  - Executes two separate non-awaited `addDirectPoints` calls (`-amount` and `+amount`) outside a single Prisma `$transaction`, with a timestamp-based `TIP-${Date.now()}` reference instead of a client-supplied `idempotencyKey`.

### 4. **PARTIAL — Gapleh & Chess (`backend/src/services/chessPro.service.ts`, `backend/src/routes/game.routes.ts`, `backend/src/games/sockets/gameSocket.ts`)**
- **Exact Locations:**
  - `chessPro.service.ts`, `recordMatchResult` (lines **604–635**): Updates in-memory cache via `PointsManager.setPoints` (which does not write to PostgreSQL) and relies on non-awaited `pointsEconomyService.recordTransaction(...)`.
  - `game.routes.ts`, `POST /api/games/gapleh/share/claim-referral` (line **194**): Uses `PointsService.getInstance().earnReferralReward` (backed by an in-memory `referralClaims` Set that resets on PM2 restart) instead of PostgreSQL-backed `registerReferral` / `centralPointsService.awardPoints`.

### 5. **PARTIAL — Warkop & Leaderboard (`backend/src/sockets/bambupedia.handler.ts`, `frontend/app/(main)/warkop.tsx`)**
- **Leaderboard (`leaderboard.routes.ts`):** **PASS** (reads strictly from PostgreSQL).
- **Gaps:** `bambupedia.handler.ts` (lines **432–440**) uses synchronous `PointsManager.addPoints` (async DB persistence without awaiting), and `warkop.tsx` triggers `/api/bmc/points/*` for streak/transfer/convert.

### 6. **PARTIAL — Other Features (`bmc.routes.ts`, `payment.controller.ts`, `album.service.ts`, `pokemon.service.ts`, `compliance.service.ts`)**
- **`bmc.routes.ts` (`POST /points/transfer`, `/points/convert`, `/points/earn`, `/points/streak/claim`, `/premium/buy`, lines 26–265):**
  - P2P transfer (`POST /points/transfer`) reads balance from `pointsEconomyService` memory cache and executes two separate non-awaited `addDirectPoints` calls outside a single `$transaction`.
  - Daily limits and streak state in `pointsEconomyService` are held in-memory (reset on `pm2 restart`).
- **`payment.controller.ts` (lines 135–200):** Uses non-awaited `pointsEconomyService.addDirectPoints` for Pi points top-up and Pustaka tip settlement instead of `await centralPointsService.awardPoints`.
- **`album.service.ts` (lines 2186–2205, 2395–2402):** Uses `PointsManager.getPoints` + `PointsManager.setPoints` + non-awaited `pointsEconomyService.addDirectPoints`.
- **`compliance.service.ts` (lines 164–165):** Reads `pointsEconomyService.getOrCreateUserPoints` and `getTransactions` from memory instead of `centralPointsService.getBalance` and `getTransactionHistory`.

---

## Summary & Action Plan

1. **Overall Integration Status:** **PARTIAL (Core Ledger PASS; 1 Critical Double-Award Bug, 5 Legacy Caller Groups Using Async Adapters)**
   - Core PostgreSQL ledger, Ngopinomic, Daily Check-in, BoomBoom, Affiliate Commissions, and Leaderboard are **PASS** and serving accurate unified balances (`145,086` total, `albantani = 103,226`).
2. **Critical Issues:**
   - **P0:** `MerchantService.checkinAtMerchant` (`backend/src/services/merchant.service.ts#L656-L662,#L704-L710`) double-awards points (`PointsManager.addPoints` + `pointsEconomyService.addDirectPoints`).
   - **P1:** `approveOrReverseGreenSubmission` reversal path (`backend/src/services/green/greenSubmission.service.ts#L250-L261`) omits required `account_id` and `reference_code` on `pointsTransaction.create`.
3. **Recommended Fixes (Ordered by Priority):**
   1. **P0:** Remove the duplicate `pointsEconomyService.addDirectPoints` call from `MerchantService.checkinAtMerchant` and migrate it to `await centralPointsService.awardPoints(...)` with daily `idempotencyKey` (`merchant_checkin:${merchant.id}:${userId}:${jakartaDate}`).
   2. **P1:** Fix `greenSubmission.service.ts` reversal to include `account_id` and `reference_code` (or route through a central reversal method), and remove the `legacyPts` / `sync-before-admin-apply` fallback in `green.routes.ts`.
   3. **P1:** Convert `POST /api/bmc/points/transfer` and `POST /api/library/works/:id/tip` to atomic `prisma.$transaction` using `centralPointsService` (`redeemPoints` + `awardPoints`) with `await` and explicit idempotency keys.
   4. **P2:** Migrate `chessPro.service.ts`, `game.routes.ts` (`claim-referral`), `payment.controller.ts`, `album.service.ts`, `bambupedia.handler.ts`, and `compliance.service.ts` from `PointsManager`/`pointsEconomyService` compatibility adapters to direct `async/await` calls on `centralPointsService`.
4. **Tests Required Before Any Future Deployment:**
   - Merchant QR check-in single-award + same-day idempotency test.
   - Green submission reversal test verifying `account_id`, `reference_code`, and balance decrement.
   - Atomic P2P transfer (`bmc.routes.ts`) and Pustaka tip (`library.routes.ts`) rollback test when recipient credit fails.
   - Chess Pro match result & Gapleh referral persistence across service restart.
   - Existing `central_points.test.ts` (11/11), `daily_checkin.test.ts` (8/8), and `staging_points_migration_sim.ts`.
