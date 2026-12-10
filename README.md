# Dompet Digital Kampus — Backend REST API (Tema B ITAT)

Backend REST API untuk project **ITAT Tema B: Dompet Digital Kampus ("Klik dua kali")** menggunakan **Node.js + Express + TypeScript + Microsoft SQL Server (T-SQL)**.

> **Ruang Lingkup:** Repository ini mencakup komponen **Backend REST API, integrasi penuh skema & stored procedures SQL Server pada folder `Database/`, Dokumentasi API (OpenAPI/Swagger & Postman), Dokumen Arsitektur Backend, dan Automated Tests**.

---

## Prasyarat & Versi

- **Node.js**: `>= 20.0.0` (diuji pada Node.js `v24.18.0`)
- **npm**: `>= 10.0.0`
- **Microsoft SQL Server**:
  - **Lokal Windows (Direkomendasikan untuk dev Windows)**: SQL Server Express / Developer (`.\SQLEXPRESS`) dengan **ODBC Driver 18 for SQL Server** (Windows Authentication), **atau**
  - **Docker**: `mcr.microsoft.com/mssql/server:2022-latest` (via `docker-compose.yml`).

---

## Struktur Direktori

```text
├── Database/                       # File SQL resmi kelompok (JANGAN DIUBAH)
│   ├── 001_init.sql                # DDL 5 tabel (akun, dompet, transaksi, invoice, kontak) + index
│   ├── 002_procedures.sql          # Stored Procedures: usp_topup & usp_transfer
│   ├── seed.sql                    # Seed data awal (1 ADMIN, 1 MAHASISWA, 1 TOKO + transaksi contoh)
│   └── reset.sql                   # Drop semua procedures & tabel
├── docs/
│   ├── ARSITEKTUR_BACKEND.md       # Dokumen arsitektur, diagram, & rencana scaling 100x
│   ├── openapi.yaml                # Spesifikasi OpenAPI 3.0.3 (Swagger)
│   └── postman_collection.json     # Koleksi Postman siap impor
├── src/
│   ├── config/env.ts               # Validasi environment variable (Zod)
│   ├── controllers/                # HTTP request/response handlers
│   ├── db/                         # SQL Server client (msnodesqlv8 & tedious), migrate, seed, reset
│   ├── errors/AppError.ts          # Error classes terstruktur
│   ├── middleware/                 # JWT Auth, RBAC, Rate Limiter, Zod Validator, Error Handler
│   ├── routes/                     # Route definitions (/api/v1/*)
│   ├── services/                   # Business logic & eksekusi usp_transfer / usp_topup
│   ├── types/                      # TypeScript types & deklarasi modul
│   ├── utils/                      # Hashing, generator nomor_akun Luhn 12 digit, asyncHandler
│   ├── validators/                 # Zod schemas untuk seluruh endpoint
│   ├── app.ts                      # Express app factory
│   └── server.ts                   # Server entrypoint
├── tests/
│   ├── helpers/testApp.ts          # Test harness dengan database SQL Server terisolasi
│   ├── auth-rbac.test.ts           # Test autentikasi, PIN, dan proteksi role ADMIN
│   ├── core-features.test.ts       # Test fitur wajib, kontak, riwayat, invoice, dan validasi input
│   └── special-cases.test.ts       # Test double-click (sequential & concurrent), saldo minus, & rollback
├── Dockerfile
├── docker-compose.yml
├── .env.example
└── package.json
```

---

## Cara Menjalankan Aplikasi

### 1. Persiapan Environment

Salin file `.env.example` menjadi `.env`:

```bash
cp .env.example .env
```

> **Catatan Aturan Pengumpulan:** Jangan pernah meng-commit file `.env` yang berisi secret ke repository Git. Sertakan `.env` hanya di dalam arsip `.zip` saat pengumpulan.

### 2. Opsi A — Jalankan Langsung dengan SQL Server Express Lokal (`.\SQLEXPRESS`, Windows Authentication)

1. Pastikan di `.env` tertulis:
   ```env
   DB_AUTH_MODE=windows
   DB_SERVER=.\SQLEXPRESS
   DB_NAME=dompet_kampus
   TEST_DB_NAME=dompet_kampus_test
   DB_ODBC_DRIVER=ODBC Driver 18 for SQL Server
   ```
2. Install dependencies, buat database + tabel + stored procedures, dan isi seed data:
   ```bash
   npm install
   npm run db:migrate
   npm run db:seed
   ```
3. Jalankan server development:
   ```bash
   npm run dev
   ```
   Atau build & jalankan versi produksi:
   ```bash
   npm run build
   npm start
   ```

### 3. Opsi B — Jalankan dengan Docker Compose (`mcr.microsoft.com/mssql/server:2022-latest`)

Pastikan Docker berjalan dan set variabel `DB_PASSWORD` & `JWT_SECRET` di `.env`, lalu jalankan:

```bash
docker compose up --build
```

Server akan aktif di `http://localhost:3000`.

---

## Akun Demo (Dari `Database/seed.sql`)

| Role | Nama | Email | Password | Nomor Akun | PIN | Saldo Awal Seed |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `ADMIN` | Admin Kampus | `admin@campus.test` | `Admin123!` | `837401926501` | — | *(Tidak punya dompet)* |
| `MAHASISWA` | Mahasiswa | `mahasiswa@campus.test` | `User123!` | `519273640812` | `1234` | Rp 75.000 |
| `TOKO` | Kantin | `kantin@campus.test` | `User123!` | `620481739550` | `1234` | Rp 75.000 |

---

## Cara Menjalankan Automated Test

Test suite berjalan langsung melawan **Microsoft SQL Server asli** (menggunakan database terisolasi `TEST_DB_NAME`, default `dompet_kampus_test`, yang di-reset & di-seed ulang di setiap test case) dan membuktikan:
1. Proteksi role (`403 Forbidden` jika `MAHASISWA`/`TOKO` memanggil endpoint `ADMIN`) & privasi invoice.
2. Seluruh fitur wajib (`usp_topup`, `usp_transfer`, pencarian akun, kontak, riwayat, detail invoice) dan validasi input (`400`/`422`).
3. **Kasus khusus Tema B**:
   - Double-click berurutan dan 5x paralel (`Promise.all`) dengan `Idempotency-Key` sama -> **saldo hanya terpotong 1 kali**.
   - Penggunaan ulang `Idempotency-Key` dengan payload berbeda -> ditolak `409 Conflict`.
   - Transfer melebihi saldo / transfer paralel melebihi saldo -> ditolak `422 Unprocessable Entity`, **saldo tidak pernah minus**.
   - Simulasi transfer gagal di tengah jalan (error setelah debit pengirim, sebelum kredit penerima) -> SQL Server `ROLLBACK` otomatis, **saldo pengirim dan penerima kembali utuh**.

Jalankan semua test:

```bash
npm test
```

Typecheck, build, dan reset database:

```bash
npm run typecheck
npm run build
npm run db:reset
```

---

## Dokumentasi API (Swagger & Postman)

- **Swagger UI** (saat server berjalan): `http://localhost:3000/api-docs`
- **OpenAPI JSON**: `http://localhost:3000/api-docs.json`
- **File OpenAPI YAML**: [`docs/openapi.yaml`](docs/openapi.yaml)
- **Koleksi Postman**: [`docs/postman_collection.json`](docs/postman_collection.json)
- **Dokumen Arsitektur Backend**: [`docs/ARSITEKTUR_BACKEND.md`](docs/ARSITEKTUR_BACKEND.md)
