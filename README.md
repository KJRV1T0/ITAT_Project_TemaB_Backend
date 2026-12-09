# Dompet Digital Kampus — Backend REST API (Tema B ITAT)

Backend REST API untuk project **ITAT Tema B: Dompet Digital Kampus ("Klik dua kali")** menggunakan **Node.js + Express + TypeScript + PostgreSQL**.

> **Ruang Lingkup:** Repository ini khusus mencakup komponen **Backend, Skema Database (Migration & Seed), Dokumentasi API (OpenAPI/Swagger & Postman), Dokumen Arsitektur Backend, dan Automated Tests** yang diselaraskan dengan ERD dan low-fidelity prototype kelompok.

---

## Prasyarat & Versi

- **Node.js**: `>= 20.0.0` (diuji pada Node.js `v24.18.0`)
- **npm**: `>= 10.0.0`
- **PostgreSQL**: `16` (opsional via Docker Compose; tersedia mode embedded PostgreSQL `@electric-sql/pglite` untuk menjalankan langsung tanpa instalasi Postgres terpisah)
- **Docker & Docker Compose** (opsional, direkomendasikan untuk mode PostgreSQL penuh)

---

## Struktur Direktori

```text
├── db/
│   ├── migrations/001_init.sql     # DDL 5 tabel ERD (akun, dompet, kontak, transaksi, invoice) + index
│   └── seed.ts                     # Entrypoint seed data (1 admin, 2 mahasiswa, 2 toko kantin)
├── docs/
│   ├── ARSITEKTUR_BACKEND.md       # Dokumen arsitektur, diagram, ERD alignment, & rencana scaling 100x
│   ├── openapi.yaml                # Spesifikasi OpenAPI 3.0.3 (Swagger)
│   └── postman_collection.json     # Koleksi Postman siap impor
├── src/
│   ├── config/env.ts               # Validasi environment variable (Zod)
│   ├── controllers/                # HTTP request/response handlers
│   ├── db/                         # PostgreSQL / PGlite adapter, migrate, seedRunner
│   ├── errors/AppError.ts          # Error classes terstruktur
│   ├── middleware/                 # JWT Auth, RBAC, Rate Limiter, Zod Validator, Error Handler
│   ├── routes/                     # Route definitions (/api/v1/*)
│   ├── services/                   # Business logic (Transfer, TopUp, Idempotency, Auth, Wallet, Admin)
│   ├── types/                      # TypeScript types & Express augmentation
│   ├── utils/                      # Hashing, account number generator, asyncHandler
│   ├── validators/                 # Zod schemas untuk seluruh endpoint
│   ├── app.ts                      # Express app factory
│   └── server.ts                   # Server entrypoint
├── tests/
│   ├── helpers/testApp.ts          # Test harness dengan DB terisolasi
│   ├── auth-rbac.test.ts           # Test autentikasi, PIN, dan proteksi role admin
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


### 2. Opsi A — Jalankan Langsung dengan Embedded PostgreSQL (`PGlite`, Tanpa Docker/Postgres Terpisah)

Cocok untuk menjalankan dan menguji API secara cepat di mesin lokal mana pun:

```bash
npm install
```

Pastikan di `.env` tertulis:
```env
USE_PGLITE=true
PGLITE_DATA_DIR=.pglite-data
```

Jalankan server development (migrasi dan seed otomatis berjalan saat startup mode `pglite`):

```bash
npm run dev
```

Atau build & jalankan versi produksi:

```bash
npm run build
npm start
```

### 3. Opsi B — Jalankan dengan PostgreSQL Penuh via Docker Compose

Pastikan `USE_PGLITE=false` di `.env`, lalu jalankan:

```bash
docker compose up --build
```

Atau jika ingin menjalankan PostgreSQL saja di Docker dan backend di lokal:

```bash
docker compose up -d postgres
npm run db:migrate
npm run db:seed
npm run dev
```

Server akan aktif di `http://localhost:3000`.

---

## Akun Demo (Seed Data)

Seed data otomatis membuat 1 Admin, 2 Mahasiswa, dan 2 Akun Kantin (Toko) beserta saldo dan transaksi contoh:

| Role | Nama | Email | Password | Nomor Akun | PIN | Saldo Awal Seed |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `admin` | Admin Kampus | `admin@kampus.ac.id` | `Admin123!` | `ADM-0001` | — | Rp 0 |
| `mahasiswa` | Budi Santoso | `budi@kampus.ac.id` | `User123!` | `MHS-1001` | `1234` | Rp 125.000 |
| `mahasiswa` | Siti Rahma | `siti@kampus.ac.id` | `User123!` | `MHS-1002` | `1234` | Rp 82.000 |
| `toko` | Kantin Bu Sari | `kantin.sari@kampus.ac.id` | `Toko123!` | `TKO-2001` | `1234` | Rp 25.000 |
| `toko` | Kantin Kopi Kampus | `kantin.kopi@kampus.ac.id` | `Toko123!` | `TKO-2002` | `1234` | Rp 18.000 |

---

## Cara Menjalankan Automated Test

Test suite membuktikan seluruh fitur wajib, proteksi role (`403 Forbidden`), validasi input (`400`/`422`), serta **kasus khusus**:
1. Request pembayaran yang sama terkirim dua kali (baik berurutan maupun paralel via `Promise.all`) -> **saldo hanya terpotong 1 kali**.
2. Penggunaan ulang `Idempotency-Key` dengan payload berbeda -> ditolak `409 Conflict`.
3. Transfer melebihi saldo / transfer paralel melebihi saldo -> ditolak `422 Unprocessable Entity`, **saldo tidak pernah minus**.
4. Simulasi transfer gagal di tengah jalan (error setelah debit pengirim, sebelum kredit penerima) -> PostgreSQL `ROLLBACK` otomatis, **saldo pengirim dan penerima kembali utuh**.

Jalankan semua test:

```bash
npm test
```

Typecheck dan build:

```bash
npm run typecheck
npm run build
```

> Untuk menjalankan test terhadap instance PostgreSQL eksternal (bukan PGlite), set `TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/dompet_kampus_test` sebelum menjalankan `npm test`.

---

## Dokumentasi API (Swagger & Postman)

- **Swagger UI** (saat server berjalan): `http://localhost:3000/api-docs`
- **OpenAPI JSON**: `http://localhost:3000/api-docs.json`
- **File OpenAPI YAML**: [`docs/openapi.yaml`](docs/openapi.yaml)
- **Koleksi Postman**: [`docs/postman_collection.json`](docs/postman_collection.json) (impor ke Postman lalu jalankan folder `Auth` -> `Kasus Khusus - Double Click`)
- **Dokumen Arsitektur Backend**: [`docs/ARSITEKTUR_BACKEND.md`](docs/ARSITEKTUR_BACKEND.md)
