# NGOPI POINTS — SAFE MIGRATION PLAN

**Prasyarat:** Persetujuan eksplisit sebelum eksekusi pada production.

---

## Tahap 1 — Backup & Baseline Snapshot (Wajib)
1. Buat backup penuh PostgreSQL `ngopi-db` (`pg_dump | gzip`) dan verifikasi `gzip -t`.
2. Salin arsip read-only `/opt/ngopi/backend/uploads/warkop_points.json` dan `/opt/ngopi/backend/data/points.json` ke `/root/backups/ngopi-points-unification/`.
3. Catat baseline:
   - Total pengguna: `176`
   - Total saldo `ngopinomic_points_accounts`: `96.866`
   - Total saldo Leaderboard (`warkop_points.json`): `145.086`

## Tahap 2 — Dry-Run Reconciliation Script (Staging / Read-Only)
1. Jalankan `centralPointsService.computeReconciliationPlan()` terhadap snapshot data production.
2. Verifikasi output dry-run:
   - Total akun penerima delta: `40` akun.
   - Total delta kredit audit: `+48.220` poin.
   - Total saldo akhir terpadu: **`145.086`** (sama persis dengan total Leaderboard, selisih `0`).
   - Tidak ada akun yang mengalami penurunan saldo.

## Tahap 3 — Eksekusi Transaksi Rekonsiliasi Idempotent di PostgreSQL
Untuk setiap akun dengan `reconciliationDelta > 0`, jalankan `centralPointsService.applyReconciliationDelta(entry, prisma, '20261205')` di dalam `prisma.$transaction`:
- `idempotency_key`: `reconcile:opening:20261205:<userId>`
- `tx_type`: `'earn'`
- `activity_code`: `'opening_reconciliation'`
- `amount`: `reconciliationDelta`
- `balance_before` & `balance_after`: tercatat eksplisit
- `description`: `'Rekonsiliasi saldo historis Warkop ke Ngopi Points Ledger'`
- `metadata`: `{ warkopById, warkopByUsername, pgBefore, targetUnified, source: 'points_unification_reconciliation' }`

*Catatan:* `applyReconciliationDelta` dikecualikan dari `DAILY_POINTS_EARN_CAP` (500 poin) karena mencatat saldo historis sah yang sudah dimiliki pengguna (misalnya `+19.110` untuk `saliwang_cute` dan `+7.503` untuk `albantani`).

## Tahap 4 — Cutover Pembacaan & Penulisan (Sudah Diimplementasikan di Kode)
Seluruh jalur pembacaan & penulisan legacy telah dialihkan ke `CentralPointsService` / PostgreSQL:
- `PointsManager` (`backend/src/utils/pointsManager.ts`) menjadi compatibility adapter read-through/write-through ke PostgreSQL (nol penulisan ke `warkop_points.json`).
- `pointsEconomyService` (`backend/src/services/points.service.ts`) menonaktifkan penulisan `points.json` dan meneruskan seluruh `recordTransaction` ke `CentralPointsService` / PostgreSQL.
- `leaderboard.routes.ts` (`GET /api/leaderboard` & `GET /api/leaderboard/gapleh`) membaca langsung dari PostgreSQL `ngopinomic_points_accounts`.
- `ngopinomic.routes.ts` (`GET /api/ngopinomic/dashboard` & `POST /api/ngopinomic/points/claim`) membaca/menulis strictly ke PostgreSQL tanpa overwrite dari file JSON.
- Seluruh 19 file pemanggil (`gameSocket.ts`, `bambupedia.handler.ts`, `bmc.routes.ts`, `boomboom.routes.ts`, `chessPro.routes.ts`, `chessPro.service.ts`, `game.routes.ts`, `green.routes.ts`, `greenSubmission.service.ts`, `library.routes.ts`, `album.routes.ts`, `album.service.ts`, `merchant.service.ts`, `payment.controller.ts`, `pokemon.service.ts`, `compliance.service.ts`) kini terarah ke PostgreSQL melalui adapter & `CentralPointsService`.

Langkah eksekusi saat persetujuan production diberikan:
1. Backup penuh `ngopi-db` dan arsipkan `warkop_points.json` & `points.json` secara read-only (jangan dihapus).
2. Jalankan migrasi rekonsiliasi `+48.220` via `applyReconciliationDelta` (`145.086` total, `@albantani` = `103.226`).
3. Deploy kode backend terpadu ke VPS dan restart `ngopi-api` (`PointsManager.refreshAllBalancesFromDb()` otomatis memuat saldo PostgreSQL).
