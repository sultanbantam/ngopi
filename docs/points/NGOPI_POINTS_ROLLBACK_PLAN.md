# NGOPI POINTS — ROLLBACK PLAN

---

## Kondisi Pemicu Rollback
Rollback dilakukan segera apabila setelah cutover ditemukan:
- Total saldo `ngopinomic_points_accounts` tidak sama dengan `145.086` (+ transaksi baru yang sah pasca-cutover).
- Error 5xx pada `/api/leaderboard`, `/api/ngopinomic/dashboard`, atau `/api/ngopinomic/points/claim`.
- Ketidakcocokan saldo pengguna utama (mis. `albantani` tidak menampilkan `103.226`).

---

## Prosedur Rollback (Tanpa Kehilangan Data)

1. **Rollback Kode Backend (Cepat, < 1 menit):**
   ```bash
   cd /opt/ngopi
   git checkout <commit_sebelum_unifikasi>
   cd /opt/ngopi/backend
   pm2 restart ngopi-api
   ```
   Karena `warkop_points.json` dan `points.json` **tidak dihapus**, rollback kode langsung mengembalikan pembacaan Leaderboard dan Warkop seperti semula.

2. **Pemulihan Database (Jika Diperlukan):**
   - Jika migrasi rekonsiliasi baru saja dijalankan dan belum ada transaksi pengguna baru, restore dari backup `ngopi-db` pra-migrasi yang sudah diverifikasi.
   - Jika sudah ada transaksi baru pasca-cutover, **jangan restore penuh**; gunakan compensating reversal transaction terhadap `activity_code = 'opening_reconciliation'` yang teridentifikasi via `idempotency_key LIKE 'reconcile:opening:20261205:%'` agar transaksi pengguna baru tetap aman.
