# NGOPI POINTS — RECONCILIATION REPORT (READ-ONLY AUDIT)

**Tanggal Audit:** 2026-12-05  
**Scope:** Seluruh 176 akun pengguna pada production (`ngopi-db` + `/opt/ngopi/backend/uploads/warkop_points.json` + `/opt/ngopi/backend/data/points.json`)  
**Status Mutasi:** 0 perubahan data (100% read-only)

---

## 1. Ringkasan Eksekutif

| Sistem / Sumber | Lokasi Penyimpanan | Jumlah Akun (> 0) | Total Poin |
| :--- | :--- | ---: | ---: |
| **Leaderboard Klasemen Warkop** (`PointsManager`) | `/opt/ngopi/backend/uploads/warkop_points.json` | 48 | **145.086** |
| **Legacy Economy File** (`pointsEconomyService`) | `/opt/ngopi/backend/data/points.json` | 0 | **0** |
| **Ngopinomic Accounts** (PostgreSQL) | `ngopinomic_points_accounts` | 15 | **96.866** |
| **Target Unified PostgreSQL** (Rekonsiliasi Tanpa Kehilangan Poin) | `ngopinomic_points_accounts` | 48 | **145.086** |
| **Selisih Agregat (`Leaderboard - Ngopinomic`)** | — | 40 akun | **48.220** |

- **Total Akun Terdaftar (`"User"`):** `176` (`48` akun memiliki poin > 0; `128` akun bersaldo `0`).
- **Orphan Keys di `warkop_points.json`:** `0` (`[]`) — seluruh 96 key di `warkop_points.json` cocok dengan `id` atau `username` pengguna yang valid di `"User"`.
- **Total `lifetime_earned` tercatat di `ngopinomic_points_accounts`:** `330`
- **Total `lifetime_redeemed` tercatat di `ngopinomic_points_accounts`:** `25.000`
- **BMC Token:** Terpisah di `ngopinomic_bmc_transactions` / blockchain, tidak termasuk dalam tabel poin di atas.

---

## 2. Penyebab Ketidaksesuaian

1. **Dual-Storage Split:** Modul Warkop/Game/Pustaka/Green/Album menulis ke `PointsManager` (`warkop_points.json`), sedangkan modul Ngopinomic menulis ke PostgreSQL (`ngopinomic_points_accounts` & `ngopinomic_points_transactions`).
2. **Sync Satu Arah Hanya Saat Dashboard Dibuka:** `GET /api/ngopinomic/dashboard` hanya menyinkronkan saldo `PointsManager` → `ngopinomic_points_accounts` ketika pengguna membuka tab Ngopinomic. Pengguna yang belum membuka `/ngopinomic` tetap bersaldo `0` di PostgreSQL meskipun memiliki saldo sah di Leaderboard.
3. **Keying Campuran (`user_id` vs `username`):** Beberapa modul lama memanggil `PointsManager.addPoints(username, ...)` sementara modul baru memanggil `PointsManager.addPoints(user.id, ...)`, menyebabkan perbedaan kecil antara key `id` dan `username` pada beberapa akun (mis. `saliwang_cute`: `19.100` vs `19.110`, `rae111`: `11.120` vs `11.130`, `hilman`: `0` vs `150`).

---

## 3. Trace Detail Akun `@albantani`

- **User ID:** `cce98fa4-d5b0-451e-88f7-94c307558993`
- **Leaderboard (`warkop_points.json`):** `103.226` (`wpId = 103.226`, `wpName = 103.226`)
- **PostgreSQL (`ngopinomic_points_accounts`):** `95.723` (`lifetime_earned = 214`, `lifetime_redeemed = 25.000`)
- **Selisih (`103.226 - 95.723`):** **`+7.503` poin** (diperoleh dari aktivitas Warkop/game/interaksi di `warkop_points.json` setelah sinkronisasi terakhir ke Ngopinomic).
- **Histori Ledger PostgreSQL (`ngopinomic_points_transactions`):** 8 transaksi (`+10` daily_checkin, `+50` referral, `-25.000` redeem, `+50` referral, `+1` daily_checkin, `+3` daily_checkin, `+50` referral, `+50` referral).

---

## 4. Simulasi Rekonsiliasi Lengkap Seluruh 176 Akun (Preflight Terbaru)

Aturan simulasi: `proposed_opening_balance = MAX(leaderboard_balance, postgres_balance)`, lalu `reconciliation_delta = proposed_opening_balance - postgres_balance`.

### Ringkasan Validasi Total (176 Akun)
- **SUM(`leaderboard_balance`):** `145.086`
- **SUM(`postgres_balance`):** `96.866`
- **SUM(`proposed_opening_balance`):** `145.086`
- **SUM(`reconciliation_delta`):** `+48.220`
- **Akun delta positif (`lb > pg`):** `40`
- **Akun delta negatif (`delta < 0`):** `0`
- **Akun dengan `pg > lb`:** `0`
- **Akun bersaldo `0` di kedua sistem (tanpa transaksi):** `128` (semua `OK`, delta `0`)

### Tabel Lengkap 48 Akun Non-Zero / Memiliki Transaksi

| Username | User ID | `leaderboard_balance` | `postgres_balance` | `proposed_opening_balance` | `reconciliation_delta` | `lifetime_earned` | `lifetime_redeemed` | `tx_count` | Integrity |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| albantani | `cce98fa4-d5b0-451e-88f7-94c307558993` | 103226 | 95723 | 103226 | +7503 | 214 | 25000 | 8 | OK |
| saliwang_cute | `fbe9cd87-2ea3-4da9-b6a4-1678d18233b0` | 19110 | 0 | 19110 | +19110 | 0 | 0 | 0 | OK |
| rae111 | `a90bff33-f057-4079-8b5d-6f17b83ae368` | 11130 | 0 | 11130 | +11130 | 0 | 0 | 0 | OK |
| setiadjin.a | `b60b5292-d68c-4c0f-8157-733791fcbb9d` | 6772 | 0 | 6772 | +6772 | 0 | 0 | 0 | OK |
| sultanbantam | `b9b1e7c5-40a7-493e-af2c-17c3ae40ec99` | 1000 | 0 | 1000 | +1000 | 0 | 0 | 0 | OK |
| nuel | `5dc26ed9-7597-4cfb-9c58-8c2fbdc3ebaa` | 901 | 0 | 901 | +901 | 0 | 0 | 0 | OK |
| ngopi | `b7f81e94-eeda-42e5-8790-445b78622b87` | 620 | 620 | 620 | +0 | 52 | 0 | 3 | OK |
| ngopikawan | `6a1cd640-3b8c-4671-8837-b4119ba4417c` | 276 | 0 | 276 | +276 | 0 | 0 | 0 | OK |
| sun_tea | `ba4db507-865e-4561-b5c1-4c28838b4aa6` | 250 | 0 | 250 | +250 | 0 | 0 | 0 | OK |
| alfi | `5a2a8873-53a7-45e3-ad80-778326798936` | 170 | 170 | 170 | +0 | 0 | 0 | 0 | OK |
| demo_google | `3bdd5361-1e10-41b7-b1bf-45fc5a2ccefe` | 163 | 163 | 163 | +0 | 2 | 0 | 2 | OK |
| bjo | `14ff40c6-b690-4f55-acd7-9759817df0ee` | 150 | 0 | 150 | +150 | 0 | 0 | 0 | OK |
| hilman | `c6a72d60-dae1-4327-81a1-3135589803ab` | 150 | 0 | 150 | +150 | 0 | 0 | 0 | OK |
| ngopiyuk | `4b4aebfa-19c9-439c-8f88-188b2c7050e9` | 140 | 0 | 140 | +140 | 0 | 0 | 0 | OK |
| jawara | `67abb9f8-d7d3-46f8-be69-e2ecefcc42a4` | 102 | 51 | 102 | +51 | 51 | 0 | 2 | OK |
| azhar | `f7120bca-3646-4070-af42-136bd76c936f` | 100 | 0 | 100 | +100 | 0 | 0 | 0 | OK |
| jems | `12a990f4-f76b-4c57-8dfd-a35f64f58b74` | 100 | 0 | 100 | +100 | 0 | 0 | 0 | OK |
| spectre | `270ab266-6a06-4175-b64c-d43682590e12` | 100 | 0 | 100 | +100 | 0 | 0 | 0 | OK |
| gobenzo | `14d53c77-5b65-41a4-8518-d7819e1c86f5` | 80 | 0 | 80 | +80 | 0 | 0 | 0 | OK |
| iamucok | `2cb4884a-e501-40f6-a992-9f1d1f19acd2` | 70 | 0 | 70 | +70 | 0 | 0 | 0 | OK |
| mohamadamin | `fe81cfc8-8024-449b-a9c6-b865a0d85918` | 61 | 1 | 61 | +60 | 1 | 0 | 1 | OK |
| malam | `9b840539-efe5-46d0-92ff-a6a6a1a2ad4e` | 60 | 0 | 60 | +60 | 0 | 0 | 0 | OK |
| yuno | `4ad8c0a4-1b98-4ddc-9632-1a45d851d233` | 56 | 46 | 56 | +10 | 1 | 0 | 1 | OK |
| perpubi | `ca1f6623-f8d4-40a5-821b-7e9943bbb2e5` | 52 | 52 | 52 | +0 | 4 | 0 | 2 | OK |
| subhan19 | `117836ee-e48c-474a-8358-10c7426bdfc4` | 50 | 0 | 50 | +50 | 0 | 0 | 0 | OK |
| kopibambu | `4cf933cf-95ba-4224-bdfa-322c59eae3e0` | 36 | 35 | 36 | +1 | 0 | 0 | 0 | OK |
| simplemente | `1f426a42-47ca-45b1-97ff-89ceb800d1ff` | 20 | 0 | 20 | +20 | 0 | 0 | 0 | OK |
| kawanlama | `e01d90bb-3215-42f8-8b20-8efe8f8d0214` | 12 | 0 | 12 | +12 | 0 | 0 | 0 | OK |
| djdjdj | `0d6fa59f-fb5a-4d82-a6c1-f8dfcd8aaa3c` | 10 | 0 | 10 | +10 | 0 | 0 | 0 | OK |
| ethadi | `0b03e9be-94d1-4632-a982-9ca9096390ad` | 10 | 0 | 10 | +10 | 0 | 0 | 0 | OK |
| garpheet | `03ba55ca-041d-42e2-9b18-3e678caf5dcc` | 10 | 0 | 10 | +10 | 0 | 0 | 0 | OK |
| gemma_0 | `e4968fe0-351f-444d-9ded-2f39a6ef4939` | 10 | 0 | 10 | +10 | 0 | 0 | 0 | OK |
| hfs2026 | `78c0bf9f-8ae7-45ea-9a0b-b90692f563a9` | 10 | 0 | 10 | +10 | 0 | 0 | 0 | OK |
| ibnu | `6deb7969-c5f3-4151-bf80-e5ce5b78b45d` | 10 | 0 | 10 | +10 | 0 | 0 | 0 | OK |
| ikhwan | `cdfa5ef9-9ecf-4f2a-8143-a399d0b2e9b5` | 10 | 0 | 10 | +10 | 0 | 0 | 0 | OK |
| lay | `4bdc1388-46b0-4ee9-bcc9-d9425b0eb748` | 10 | 0 | 10 | +10 | 0 | 0 | 0 | OK |
| leo | `a89f3669-4b7a-4141-be05-c9cc515c7749` | 10 | 0 | 10 | +10 | 0 | 0 | 0 | OK |
| nusamart | `0c40f027-e0bd-4b2a-979c-085485e8a2e1` | 10 | 0 | 10 | +10 | 0 | 0 | 0 | OK |
| ojan | `6ceeeec1-6489-431c-9b3a-0c43be57bf4d` | 10 | 0 | 10 | +10 | 0 | 0 | 0 | OK |
| purwandono | `605f01cc-1614-46bd-9ada-f93b9add8b1f` | 10 | 0 | 10 | +10 | 0 | 0 | 0 | OK |
| petani | `259ba505-3e4d-4780-9fbd-b64a948f0d55` | 2 | 1 | 2 | +1 | 1 | 0 | 1 | OK |
| bigboss | `d87e47b3-83b8-4280-86c6-5032c20e572f` | 1 | 1 | 1 | +0 | 1 | 0 | 1 | OK |
| coffee | `09a65b3f-3636-40d5-8862-0ce722115db6` | 1 | 1 | 1 | +0 | 1 | 0 | 1 | OK |
| dikopi | `add64020-1670-4a22-a46e-bb2249580665` | 1 | 0 | 1 | +1 | 0 | 0 | 0 | OK |
| jaro | `40d0f9f6-09ba-45ab-84d1-8b922884e84c` | 1 | 1 | 1 | +0 | 1 | 0 | 1 | OK |
| kopiuwong | `c3a44c81-81f8-4373-b004-3b9a836dd389` | 1 | 0 | 1 | +1 | 0 | 0 | 0 | OK |
| lilupita | `8c07f1ea-9ddf-4ce6-8643-7141d9401555` | 1 | 1 | 1 | +0 | 1 | 0 | 1 | OK |
| warung | `fb71b1d3-e1cd-4982-af6b-e3f0661a9dfd` | 1 | 0 | 1 | +1 | 0 | 0 | 0 | OK |
| **128 akun lainnya** | *(seluruh akun bersaldo 0)* | 0 | 0 | 0 | +0 | 0 | 0 | 0 | OK |
| **TOTAL (176 akun)** | — | **145.086** | **96.866** | **145.086** | **+48.220** | **330** | **25.000** | **22** | **OK** |
