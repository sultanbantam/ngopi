# NGOPI POINTS — PRODUCTION CUTOVER RUNBOOK

**Status:** PREFLIGHT COMPLETE — AWAITING EXPLICIT USER APPROVAL FOR EXECUTION  
**Target:** Single Source of Truth Ngopi Points di PostgreSQL (`ngopinomic_points_accounts` + `ngopinomic_points_transactions`)  
**Total Akun Target:** 176 akun (48 non-zero, 128 zero)  
**Target Total Saldo:** `145,086` poin (`albantani` = `103,226` poin)

---

## 1. Hasil Preflight Validasi Terakhir

| Pemeriksaan | Hasil | Catatan |
|---|---|---|
| Frontend TypeScript Check (`npx --prefix frontend tsc -p frontend/tsconfig.json --noEmit`) | **PASS (0 errors)** | Bersih tanpa error tipe. |
| Backend TypeScript Check (`cd backend; npx tsc --noEmit`) | **PASS pada seluruh file poin** | 0 error pada `pointsManager.ts`, `centralPoints.service.ts`, `leaderboard.routes.ts`, `ngopinomic.routes.ts`, `src/index.ts`. Error `tsc` yang tersisa hanya pada file legacy di luar scope poin (seperti `group.controller.ts`, `PokemonGame.ts`, `TrufGame.ts`, `chessPro.service.ts`). |
| `git status` & `git diff` Audit | **TERVERIFIKASI** | Perubahan poin terisolasi di backend + `docs/points/`. File `.gitignore`, `frontend/app/(main)/contacts.tsx`, dan `frontend/eas.json` adalah perubahan pra-existing di working tree — **jangan di-commit** bersama patch points cutover. |
| Audit Caller & JSON Writers | **0 JSON WRITERS** | Seluruh caller poin membaca/menulis via `CentralPointsService` / adapter `PointsManager` & `pointsEconomyService`. Tidak ada lagi `fs.writeFile` ke `warkop_points.json` atau `points.json`. |
| Unit & Integration Test (`npx tsx tests/central_points.test.ts`) | **PASS (11/11)** | `ALL_CENTRAL_POINTS_SERVICE_TESTS_PASS` |
| Staging 176-Account Simulation (`npx tsx tests/staging_points_migration_sim.ts`) | **PASS** | `ALL_STAGING_176_ACCOUNT_MIGRATION_SIMULATION_PASS` (176 akun, total `145,086`, `albantani` = `103,226`). |

---

## 2. Prosedur Pembatasan Sementara Transaksi Poin (Cutover Window)

Tujuan: mencegah race condition mutasi saldo selama jendela ~2–3 menit saat backup, rekonsiliasi, dan restart API berlangsung, **tanpa menghentikan** chat, voice/video call, autentikasi, atau endpoint baca.

1. **Aktifkan Freeze Mutasi Poin Sementara:**
   - Set environment variable `NGOPI_POINTS_FREEZE=true` (atau aktifkan maintenance guard sementara pada route mutasi poin: `/api/ngopinomic/points/claim`, `/api/ngopinomic/marketplace/*`, `/api/bmc/*`, `/api/payment/*`, dan game reward write).
   - Endpoint mutasi mengembalikan `503` dengan pesan ramah: `"Sistem poin sedang dalam pemeliharaan singkat (2-3 menit). Chat & panggilan tetap berjalan normal."`
   - Layanan chat (`Socket.IO`), WebRTC voice/video call, login/auth, dan read-only endpoints tetap berjalan 100% normal.

---

## 3. Prosedur Backup Production (Wajib Sebelum Migrasi)

Jalankan di server production (`/opt/ngopi`) sebelum menyentuh database atau restart service:

```bash
export CUTOVER_TS=$(date +%Y%m%d_%H%M%S)
mkdir -p /opt/ngopi/backups/points_cutover_${CUTOVER_TS}

# 1. Backup PostgreSQL production (ngopi-db)
docker exec ngopi-db pg_dump -U postgres -Fc ngopi > /opt/ngopi/backups/points_cutover_${CUTOVER_TS}/ngopi_db_${CUTOVER_TS}.dump
docker exec ngopi-db pg_dump -U postgres --inserts ngopi > /opt/ngopi/backups/points_cutover_${CUTOVER_TS}/ngopi_db_${CUTOVER_TS}.sql

# 2. Backup kedua file JSON legacy (jangan dihapus!)
cp -p /opt/ngopi/backend/uploads/warkop_points.json /opt/ngopi/backups/points_cutover_${CUTOVER_TS}/warkop_points.json
cp -p /opt/ngopi/backend/data/points.json /opt/ngopi/backups/points_cutover_${CUTOVER_TS}/points.json

# 3. Catat checksum SHA-256 & ukuran file
sha256sum /opt/ngopi/backups/points_cutover_${CUTOVER_TS}/* > /opt/ngopi/backups/points_cutover_${CUTOVER_TS}/SHA256SUMS
ls -lh /opt/ngopi/backups/points_cutover_${CUTOVER_TS}/
```

---

## 4. Urutan Deployment Kode & Rekonsiliasi (Zero Incomplete-Leaderboard Window)

**Prinsip Kritis:** Kode backend baru membaca `/api/leaderboard` langsung dari PostgreSQL (`ngopinomic_points_accounts`). Oleh karena itu, **rekonsiliasi database HARUS selesai dan terverifikasi sebelum `ngopi-api` di-restart dengan kode baru**.

1. **Langkah 1 — Freeze Mutasi Poin:** Aktifkan pembatasan sementara transaksi poin.
2. **Langkah 2 — Backup Penuh:** Jalankan Section 3 (PostgreSQL dump + copy `warkop_points.json` & `points.json`).
3. **Langkah 3 — Tarik Kode Baru Tanpa Restart:**
   ```bash
   cd /opt/ngopi
   git pull origin main
   cd /opt/ngopi/backend
   npm ci --omit=dev
   ```
   *(Jangan jalankan `pm2 restart` dulu pada tahap ini agar proses yang sedang berjalan tidak membaca PostgreSQL yang belum direkonsiliasi).*
4. **Langkah 4 — Eksekusi Rekonsiliasi Idempoten ke PostgreSQL:**
   - Jalankan skrip rekonsiliasi `applyReconciliationDelta` untuk 40 akun dengan delta positif (`+48,220` poin total) menggunakan `activity_code = 'opening_reconciliation'` dan `idempotency_key = 'reconcile:opening:<tanggal>:<user_id>'`.
   - Karena `opening_reconciliation` dikecualikan dari `DAILY_POINTS_EARN_CAP` (500/hari), seluruh delta masuk utuh dalam satu transaksi atomik per akun.
5. **Langkah 5 — Verifikasi Pra-Restart (DB Gate):**
   Jalankan query verifikasi pada `ngopi-db`:
   ```sql
   SELECT COUNT(*) AS total_accounts, COALESCE(SUM(balance), 0) AS total_points
   FROM ngopinomic_points_accounts;
   -- Wajib: total_points = 145086

   SELECT u.username, a.balance
   FROM ngopinomic_points_accounts a
   JOIN users u ON u.id = a.user_id
   WHERE u.username = 'albantani';
   -- Wajib: balance = 103226
   ```
   **JIKA TOTAL TIDAK SAMA DENGAN `145086` ATAU `albantani` TIDAK `103226`, HENTIKAN CUTOVER.**
6. **Langkah 6 — Restart Backend & Buka Freeze:**
   ```bash
   pm2 restart ngopi-api
   ```
   Saat startup, `PointsManager.refreshAllBalancesFromDb()` otomatis memuat seluruh 176 saldo terbaru ke memory cache, dan `/api/leaderboard` langsung menyajikan total `145,086` tanpa pernah melewati kondisi saldo parsial.
   Setelah `pm2 logs ngopi-api` sehat, nonaktifkan freeze mutasi poin.

---

## 5. Verifikasi Seluruh 176 Akun Pasca-Cutover

1. **Verifikasi SQL 176 Akun:**
   - Pastikan total user = `176`, akun non-zero = `48`, akun zero = `128`.
   - Pastikan `SUM(balance) = 145086` (+ delta transaksi baru yang masuk setelah freeze dibuka).
   - Pastikan tidak ada saldo negatif (`WHERE balance < 0` mengembalikan `0` baris).
   - Pastikan `albantani = 103226`.
2. **Verifikasi API & Aplikasi:**
   - `GET https://api.ngopi.top/api/health` -> `200 OK`
   - `GET https://api.ngopi.top/api/leaderboard` -> peringkat #1 menampilkan `albantani` dengan `103,226` poin.
   - `GET https://api.ngopi.top/api/ngopinomic/dashboard` (dengan token `albantani`) -> saldo menampilkan `103,226`.
   - Uji 1 transaksi baru (mis. claim check-in atau game reward) -> saldo bertambah di PostgreSQL dan tidak ada penulisan ke `warkop_points.json` atau `points.json`.

---

## 6. Prosedur Rollback (Tanpa Menghilangkan Transaksi Baru Pasca-Cutover)

### Kondisi Pemicu Rollback
- Total saldo awal pasca-rekonsiliasi tidak sesuai (`145,086`), atau
- Error `5xx` berulang pada `/api/leaderboard`, `/api/ngopinomic/dashboard`, atau `/api/ngopinomic/points/claim`.

### Langkah Rollback Aman
1. **Rollback Kode (< 1 menit):**
   ```bash
   cd /opt/ngopi
   git checkout <commit_sebelum_unifikasi>
   pm2 restart ngopi-api
   ```
   Karena `warkop_points.json` dan `points.json` **tidak dihapus**, rollback kode langsung mengembalikan pembacaan leaderboard legacy.
2. **Rollback Saldo Tanpa Kehilangan Transaksi Baru:**
   - **Jika belum ada transaksi user baru pasca-cutover:** restore `ngopi_db_${CUTOVER_TS}.dump` ke `ngopi-db`.
   - **Jika sudah ada transaksi user baru pasca-cutover:** **JANGAN** lakukan `pg_restore` penuh (karena akan menghapus transaksi baru!). Jalankan **compensating reversal** di dalam transaksi database hanya untuk record `activity_code = 'opening_reconciliation'` (`idempotency_key LIKE 'reconcile:opening:%'`) sehingga saldo kembali ke posisi pra-rekonsiliasi **ditambah** seluruh transaksi sah yang terjadi setelah cutover.
