# NGOPI POINTS — UNIFIED ARCHITECTURE

**Target:** Single Source of Truth berbasis PostgreSQL untuk seluruh Ngopi Points.

---

## 1. Prinsip Ekonomi & Pemisahan Instrumen

1. **Ngopi Points (Satu Instrumen Terpadu):** Poin loyalitas & aktivitas dalam aplikasi (check-in harian, referral, kemenangan game, aktivitas Warkop, Ngopi Green, Ngopi Pustaka, dan penukaran hadiah/identitas) adalah **satu instrumen poin** (`ngopinomic_points_accounts` + `ngopinomic_points_transactions`).
2. **BMC Token (Terpisah):** Token BaMbooChain (`BMC`) tetap terpisah pada `ngopinomic_bmc_transactions` dan on-chain gateway; tidak pernah dicampur ke saldo Ngopi Points.
3. **Append-Only Ledger:** Setiap perubahan saldo wajib melalui transaksi atomik (`prisma.$transaction`) dengan `idempotency_key` unik dan tidak pernah mengubah/menghapus histori transaksi lama.
4. **Satu Sumber Pembacaan Leaderboard:** `GET /api/leaderboard` membaca langsung dari `ngopinomic_points_accounts` (`ORDER BY balance DESC`), bukan dari `warkop_points.json` atau `points.json`.

---

## 2. Central Points Service (`backend/src/services/centralPoints.service.ts`)

Seluruh modul backend diarahkan ke `centralPointsService`:

| Operasi | Method | Kategori Didukung |
| :--- | :--- | :--- |
| Cek Saldo | `getBalance(userId)` | Semua |
| Pemberian Poin | `awardPoints({ userId, amount, category, activityCode, idempotencyKey, description })` | `daily_checkin`, `referral`, `game`, `warkop`, `community`, `green`, `pustaka`, `ngopinomic`, `reconciliation` |
| Penukaran Poin | `redeemPoints({ userId, amount, category, activityCode, idempotencyKey, description })` | `redemption` (menolak saldo negatif) |
| Histori Transaksi | `getTransactionHistory(userId, limit)` | Semua |
| Leaderboard | `getLeaderboard(limit)` | Baca langsung dari `ngopinomic_points_accounts` |
| Check-in Harian | `claimDailyCheckin(userId)` / `getDailyCheckinStatus(userId)` | `daily_checkin` (`Asia/Jakarta`) |

---

## 3. Compatibility Layer Selama Transisi

Agar frontend terpasang dan Android AAB yang sudah beredar tidak rusak selama masa transisi:
- `PointsManager` dan `pointsEconomyService` tetap mempertahankan API publik yang sama (`getPoints`, `setPoints`, `addPoints`), namun secara bertahap menjadi **read-through / write-through adapter** ke `centralPointsService` sebelum file JSON dipensiunkan (read-only archive).
- Endpoint `/api/leaderboard`, `/api/ngopinomic/dashboard`, `/api/ngopinomic/points/claim`, `/api/green/*`, `/api/library/*`, dan game socket tetap mempertahankan kontrak JSON yang sama.
