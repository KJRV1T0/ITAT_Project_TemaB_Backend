# Dokumen Arsitektur Backend — Tema B: Dompet Digital Kampus ("Klik dua kali")

Dokumen ini berisi perancangan arsitektur sisi **Backend & Integrasi Database** untuk proyek **Dompet Digital Kampus** (Tema B ITAT), diselaraskan dengan ERD dan low-fidelity prototype kelompok.

---

## 1. Diagram Arsitektur Sistem (Backend Focus)

Backend dibangun secara terpisah dari Frontend dan berkomunikasi murni melalui **REST API (JSON)** menggunakan arsitektur berlapis (*layered architecture*):

```mermaid
flowchart LR
    FE_MHS["Frontend Mobile / Web\n(Mahasiswa & Kantin)"] -->|HTTPS / REST JSON\nBearer JWT + Idempotency-Key| MW
    FE_ADM["Frontend Admin\n(Dashboard Top Up & Audit)"] -->|HTTPS / REST JSON\nBearer JWT + Idempotency-Key| MW

    subgraph BE["Backend API Server (Node.js + Express + TypeScript)"]
        MW["Middleware Layer\n(Helmet, CORS, Rate Limit,\nZod Validation, JWT Auth & RBAC)"]
        CTRL["Controller Layer\n(Auth, Wallet, Transfer,\nTransaction, Admin)"]
        SVC["Service Layer\n(Atomic Transfer, Idempotency Check,\nPIN Verification, Top Up, Reporting)"]
        DB_ADAPTER["Database Client Adapter\n(Transaction Manager: BEGIN / COMMIT / ROLLBACK)"]

        MW --> CTRL --> SVC --> DB_ADAPTER
    end

    DB_ADAPTER -->|SQL + Row Lock FOR UPDATE| PG[("PostgreSQL 16\nakun, dompet, kontak,\ntransaksi, invoice")]
```

### Penjelasan Aliran Tanggung Jawab Tiap Layer
1. **Middleware Layer**: Memastikan keamanan awal (Helmet, CORS, Rate Limiting), validasi skema input (Zod), autentikasi JWT (`authenticate`), dan otorisasi peran (`requireRole('admin')` vs `requireRole('mahasiswa', 'toko')`).
2. **Controller Layer**: Menerima HTTP request, mengekstrak `Idempotency-Key` dan parameter, memanggil Service, serta memetakan output ke status code HTTP yang tepat (`200`, `201`, `400`, `401`, `403`, `404`, `409`, `422`, `500`).
3. **Service Layer**: Menyimpan seluruh aturan bisnis (validasi saldo, verifikasi PIN, pencegahan transfer ke diri sendiri, pengecekan hash payload idempotency, kalkulasi ringkasan admin).
4. **Database Adapter Layer**: Mengelola transaksi ACID PostgreSQL (`BEGIN` -> `COMMIT` / `ROLLBACK`) dan menjaga agar kegagalan di tengah proses membatalkan seluruh perubahan saldo.

---

## 2. Flow & Sequence Diagram Seluruh Alur Aplikasi

### 2.1 Alur Login & Pembatasan Role (RBAC)

```mermaid
sequenceDiagram
    actor User as Pengguna / Admin
    participant API as Backend API
    participant DB as PostgreSQL

    User->>API: POST /api/v1/auth/login (email, password)
    API->>DB: SELECT akun + dompet WHERE email = $1
    DB-->>API: Data akun (role, password_hash, saldo)
    API->>API: bcrypt.compare(password, password_hash)
    alt Kredensial salah
        API-->>User: 401 Unauthorized (INVALID_CREDENTIALS)
    else Kredensial valid
        API->>API: Sign JWT { sub: id_akun, role }
        API-->>User: 200 OK { token, user, dompet }
    end

    Note over User,API: Contoh mahasiswa mencoba endpoint admin
    User->>API: GET /api/v1/admin/transactions (JWT role=mahasiswa)
    API->>API: authenticate() -> requireRole('admin')
    API-->>User: 403 Forbidden (FORBIDDEN)
```

### 2.2 Alur Admin Top-Up Saldo

```mermaid
sequenceDiagram
    actor Admin
    participant API as Backend API
    participant DB as PostgreSQL

    Admin->>API: POST /api/v1/admin/topup\nHeader: Idempotency-Key
    API->>API: authenticate() & requireRole('admin')
    API->>DB: BEGIN TRANSACTION
    API->>DB: Cek idempotency_key di transaksi
    alt Idempotency-Key sudah pernah sukses
        API-->>Admin: 200 OK (idempotent_replay: true)
    else Request baru
        API->>DB: SELECT saldo FROM dompet WHERE id_akun = penerima FOR UPDATE
        API->>DB: UPDATE dompet SET saldo = saldo + jumlah
        API->>DB: INSERT INTO transaksi (tipe='TOP_UP', id_pengirim=NULL, status='SUCCESS')
        API->>DB: INSERT INTO invoice (...)
        API->>DB: COMMIT
        API-->>Admin: 201 Created { saldo_penerima, transaksi, invoice }
    end
```

### 2.3 Alur Transfer Normal (Mahasiswa Bayar ke Kantin)

```mermaid
sequenceDiagram
    actor Mhs as Mahasiswa
    participant API as Backend API
    participant DB as PostgreSQL

    Mhs->>API: GET /api/v1/contacts atau /accounts/search?q=kantin
    API-->>Mhs: 200 OK (Daftar akun kantin)
    Mhs->>API: POST /api/v1/transfers\nHeader: Idempotency-Key: uuid-1\nBody: { nomor_akun_penerima, jumlah, pin }
    API->>API: Validasi Zod & cek bcrypt(pin, pin_hash)
    API->>DB: BEGIN TRANSACTION
    API->>DB: Cek idempotency_key (belum ada)
    API->>DB: SELECT dompet WHERE id_akun IN (min, max) ORDER BY id_akun ASC FOR UPDATE
    API->>API: Cek saldo >= jumlah
    API->>DB: UPDATE dompet (pengirim) SET saldo = saldo - jumlah WHERE saldo >= jumlah
    API->>DB: UPDATE dompet (penerima) SET saldo = saldo + jumlah
    API->>DB: INSERT transaksi (SUCCESS) & INSERT invoice
    API->>DB: COMMIT
    API-->>Mhs: 201 Created { sisa_saldo, jumlah_transfer, akun_tujuan, invoice }
```

### 2.4 Alur Kasus Khusus 1: Tombol "Bayar" Tertekan Dua Kali (Double-Click / Sinyal Lemah)

```mermaid
sequenceDiagram
    actor Mhs as Mahasiswa (Sinyal Lemah)
    participant API as Backend API
    participant DB as PostgreSQL

    par Request 1 (Klik Pertama)
        Mhs->>API: POST /api/v1/transfers (Idempotency-Key: pay-001)
    and Request 2 (Klik Kedua / Retry Jaringan)
        Mhs->>API: POST /api/v1/transfers (Idempotency-Key: pay-001)
    end

    Note over API,DB: Request 1 memproses lebih dulu
    API->>DB: BEGIN -> Lock dompet -> Debit pengirim -> Kredit kantin -> INSERT transaksi(idempotency_key='pay-001') -> COMMIT
    API-->>Mhs: 201 Created { idempotent_replay: false, sisa_saldo: 110000 }

    Note over API,DB: Request 2 tiba dengan key yang sama
    API->>DB: BEGIN -> Cek SELECT transaksi WHERE idempotency_key='pay-001'
    DB-->>API: Ditemukan! (request_hash cocok)
    API->>DB: ROLLBACK / Read-only end (tidak mengubah saldo!)
    API-->>Mhs: 200 OK { idempotent_replay: true, sisa_saldo: 110000, invoice }

    Note over API,DB: Jika Request 1 & 2 masuk bersamaan persis ke DB:\nUNIQUE(idempotency_key) melempar PG error 23505 pada Request 2,\nRequest 2 otomatis rollback & mengembalikan hasil Request 1 (200 OK).
```

### 2.5 Alur Kasus Khusus 2: Transfer Gagal di Tengah Jalan & Saldo Tidak Boleh Minus

```mermaid
flowchart TD
    A["POST /api/v1/transfers"] --> B{"Cek Saldo >= Jumlah?"}
    B -->|Tidak| C["Throw 422 INSUFFICIENT_BALANCE\nSaldo tidak berubah (tidak pernah minus)"]
    B -->|Ya| D["BEGIN TRANSACTION\nLock kedua dompet (ORDER BY id_akun ASC FOR UPDATE)"]
    D --> E["UPDATE dompet pengirim\nSET saldo = saldo - jumlah WHERE saldo >= jumlah"]
    E --> F{"Terjadi Error di Tengah Jalan?\n(Crash / Network / DB Error sebelum kredit penerima)"}
    F -->|Ya| G["CATCH ERROR -> ROLLBACK\nSaldo pengirim kembali utuh!\nSaldo penerima tetap!\nTidak ada row transaksi/invoice"]
    G --> H["Return 500 INTERNAL_SERVER_ERROR\n(Client bisa retry aman dengan Idempotency-Key yang sama)"]
    F -->|Tidak| I["UPDATE dompet penerima (saldo + jumlah)\nINSERT transaksi + INSERT invoice\nCOMMIT"]
    I --> J["Return 201 Created"]
```

---

## 3. Penyelarasan Desain Data (ERD Kelompok)

Skema SQL di `db/migrations/001_init.sql` mengimplementasikan seluruh 5 tabel pada ERD kelompok (`akun`, `dompet`, `kontak`, `transaksi`, `invoice`), dengan penyesuaian minimal yang selaras dengan low-fidelity prototype:

| Tabel | Kolom Sesuai ERD | Tambahan untuk Prototype | Keterangan & Constraint |
| :--- | :--- | :--- | :--- |
| **`akun`** | `id_akun` (PK), `nama`, `email`, `password_hash`, `role`, `dibuat_pada`, `profile_picture` | `nomor_akun` (UNIQUE), `pin_hash` (nullable) | `role IN ('admin', 'mahasiswa', 'toko')` mendukung pemisahan History Toko vs User di UI Admin. |
| **`dompet`** | `id_dompet` (PK), `id_akun` (FK UNIQUE), `saldo`, `diupdate_pada` | — | `saldo BIGINT NOT NULL DEFAULT 0 CHECK (saldo >= 0)` menjamin di level DB saldo tidak pernah minus. |
| **`kontak`** | `id_kontak` (PK), `id_pemilik` (FK), `id_kontak_user` (FK) | — | `UNIQUE (id_pemilik, id_kontak_user)` & `CHECK (id_pemilik <> id_kontak_user)`. |
| **`transaksi`** | `id_transaksi` (PK), `id_pengirim` (FK), `id_penerima` (FK), `dibuat_oleh` (FK), `tipe`, `jumlah`, `idempotency_key`, `request_hash`, `status`, `catatan`, `waktu_transaksi` | — | `id_pengirim` nullable untuk `TOP_UP`. `idempotency_key VARCHAR(128) UNIQUE`, `jumlah BIGINT CHECK (jumlah > 0)`. |
| **`invoice`** | `id_invoice` (PK), `id_pengirim` (FK), `id_penerima` (FK), `id_transaksi` (FK UNIQUE), `dibuat_pada` | — | 1-to-1 dengan `transaksi` agar layar Detail Invoice pada prototype selalu konsisten. |

**Alasan memilih PostgreSQL & tipe `BIGINT`**:
- **ACID Transaction & Row-Level Locking**: Kasus khusus Dompet Digital membutuhkan isolasi transaksi ketat (`BEGIN ... COMMIT / ROLLBACK`) serta `SELECT ... FOR UPDATE` untuk mencegah *race condition* dan *double spending* saat request paralel masuk.
- **Database-Level Guard**: `CHECK (saldo >= 0)` dan `UNIQUE (idempotency_key)` menjadi benteng terakhir di level penyimpanan walaupun terjadi bug atau konkurensi ekstrem di aplikasi.
- **`BIGINT` untuk nominal Rupiah**: Menghindari kesalahan pembulatan bilangan desimal (*floating-point precision bug* seperti pada `FLOAT`/`DOUBLE`).

---

## 4. Daftar Lengkap Endpoint API & Matriks Role (RBAC)

Base path seluruh API: `/api/v1` (ditambah `/health` dan `/api-docs`).

| No | Method | Endpoint | Akses Role | Deskripsi | Status Code Utama |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 1 | `GET` | `/health` | Publik | Cek kesehatan server & koneksi PostgreSQL | `200` |
| 2 | `POST` | `/api/v1/auth/register` | Publik | Registrasi akun `mahasiswa`/`toko` + buat dompet otomatis | `201, 400, 409` |
| 3 | `POST` | `/api/v1/auth/login` | Publik | Login dan mendapatkan JWT token + saldo awal | `200, 400, 401` |
| 4 | `GET` | `/api/v1/auth/me` | Semua Role (JWT) | Ambil profil login & saldo terkini | `200, 401` |
| 5 | `PUT` | `/api/v1/auth/pin` | Semua Role (JWT) | Atur / ubah PIN transaksi 4 digit | `200, 400, 403` |
| 6 | `POST` | `/api/v1/auth/verify-pin` | Semua Role (JWT) | Verifikasi PIN 4 digit (layar Enter PIN) | `200, 400, 403` |
| 7 | `GET` | `/api/v1/wallet` | Semua Role (JWT) | Lihat saldo dompet milik akun yang login | `200, 401` |
| 8 | `GET` | `/api/v1/accounts/search` | Semua Role (JWT) | Cari akun tujuan (`?q=&role=toko\|mahasiswa`) | `200, 401` |
| 9 | `GET` | `/api/v1/accounts/:identifier` | Semua Role (JWT) | Lookup akun by `id_akun` atau `nomor_akun` | `200, 404` |
| 10 | `GET` | `/api/v1/contacts` | Semua Role (JWT) | Daftar kontak tersimpan untuk shortcut transfer | `200, 401` |
| 11 | `POST` | `/api/v1/contacts` | Semua Role (JWT) | Tambah akun kantin/mahasiswa ke daftar kontak | `201, 400, 404, 409` |
| 12 | `DELETE` | `/api/v1/contacts/:idKontak` | Semua Role (JWT) | Hapus kontak milik sendiri | `200, 404` |
| 13 | `POST` | `/api/v1/transfers` | `mahasiswa`, `toko` | Kirim saldo ke akun lain (wajib `Idempotency-Key`) | `201, 200, 400, 403, 404, 409, 422` |
| 14 | `GET` | `/api/v1/transactions` | Semua Role (JWT) | Riwayat transaksi pribadi (`date`, `start_date`, `end_date`, `tipe`, `direction`) | `200, 400` |
| 15 | `GET` | `/api/v1/invoices` | Semua Role (JWT) | Daftar invoice milik akun yang login | `200, 400` |
| 16 | `GET` | `/api/v1/invoices/:idInvoice` | Pemilik / `admin` | Detail lengkap invoice (tolak `403` jika milik orang lain) | `200, 403, 404` |
| 17 | `POST` | `/api/v1/admin/topup` | **`admin` saja** | Top up saldo mahasiswa/toko (wajib `Idempotency-Key`) | `201, 200, 400, 403, 404, 409` |
| 18 | `GET` | `/api/v1/admin/accounts` | **`admin` saja** | Daftar semua akun + saldo (`?role=&q=`) | `200, 403` |
| 19 | `GET` | `/api/v1/admin/transactions` | **`admin` saja** | Lihat semua transaksi (`?role=toko\|mahasiswa&date=...`) | `200, 403` |
| 20 | `GET` | `/api/v1/admin/accounts/:idAkun/transactions` | **`admin` saja** | Riwayat transaksi per toko/user (drill-down UI Admin) | `200, 403, 404` |
| 21 | `GET` | `/api/v1/admin/summary` | **`admin` saja** | Statistik total saldo beredar & volume transaksi | `200, 403` |

---

## 5. Alasan Pemilihan Tech Stack Backend

1. **Node.js + Express + TypeScript**:
   - Ekosistem REST API yang ringan, cepat di-setup, dan mudah dijelaskan saat demo seleksi.
   - TypeScript memberikan *compile-time type safety* untuk struktur DTO, payload transaksi, dan kontrak API dengan tim Frontend.
2. **PostgreSQL (`pg` + `@electric-sql/pglite`)**:
   - PostgreSQL dipilih karena kebutuhan **integritas finansial ACID** yang mutlak pada dompet digital (berbeda dengan NoSQL yang tidak mengutamakan relasi ketat dan multi-table atomic locking secara default).
   - Dukungan `@electric-sql/pglite` membuat backend dan test suite tetap bisa menjalankan **real PostgreSQL engine** secara instan tanpa kendala instalasi lokal, sementara `docker-compose.yml` menjalankan `postgres:16-alpine` untuk lingkungan produksi/integrasi.
3. **Zod + JWT + bcryptjs + Swagger (OpenAPI 3.0)**:
   - **Zod** memvalidasi input tipe data, nominal bulat positif, format tanggal, dan format PIN 4 digit secara ketat sebelum masuk ke logic bisnis.
   - **JWT + middleware `requireRole`** menjaga pemisahan hak akses *stateless* antara `admin` dan `mahasiswa`/`toko`.
   - **OpenAPI + Swagger UI (`/api-docs`)** memudahkan anggota tim Frontend melihat skema request/response secara langsung.

---

## 6. Cara Penyelesaian Kasus Khusus

1. **Double-Click / Sinyal Lemah (`Idempotency-Key` + `request_hash` + `UNIQUE`)**:
   - Setiap request `POST /api/v1/transfers` maupun `POST /api/v1/admin/topup` wajib membawa header `Idempotency-Key`.
   - Backend menghitung `request_hash = SHA-256(canonical_json(pengirim, penerima, jumlah, catatan))`.
   - Jika key sama + hash sama dikirim dua kali (baik berurutan maupun paralel via `Promise.all`), transaksi hanya dieksekusi **1 kali**. Request duplikat menerima status `200 OK` dengan `idempotent_replay: true` dan saldo tidak terpotong lagi.
   - Jika key yang sama dipakai ulang dengan nominal/penerima berbeda, backend menolak dengan `409 Conflict` (`IDEMPOTENCY_KEY_CONFLICT`) untuk mencegah manipulasi transaksi.
2. **Saldo Tidak Boleh Minus (`FOR UPDATE` + `WHERE saldo >= jumlah` + `CHECK (saldo >= 0)`)**:
   - Baris dompet dikunci dengan `SELECT ... FOR UPDATE` dalam **urutan `id_akun` ascending** (`min(idA, idB)` lalu `max(idA, idB)`) untuk mencegah **deadlock** bila A mengirim ke B dan B mengirim ke A pada detik yang sama.
   - Jika saldo kurang, backend mengembalikan `422 Unprocessable Entity` (`INSUFFICIENT_BALANCE`).
   - Query debit juga menyertakan guard `WHERE saldo >= $1` dan kolom tabel memiliki constraint `CHECK (saldo >= 0)`.
3. **Transfer Gagal di Tengah Jalan (Atomic `BEGIN ... COMMIT / ROLLBACK`)**:
   - Pengurangan saldo pengirim, penambahan saldo penerima, pencatatan `transaksi`, dan pembuatan `invoice` berada dalam **satu database transaction**.
   - Jika terjadi kegagalan tepat setelah saldo pengirim terpotong dan sebelum saldo penerima bertambah (dibuktikan melalui unit/integration test dengan fault injection `afterSenderDebit`), blok `catch` menjalankan `ROLLBACK` sehingga saldo pengirim kembali utuh dan tidak ada uang yang hilang.

---

## 7. Keterbatasan Solusi Saat Ini & Rencana Scaling Jika Pengguna Bertambah 100x Lipat

### Keterbatasan Solusi Saat Ini
1. **Penyimpanan Idempotency di Tabel `transaksi` Saja**: Saat traffic sangat tinggi, pengecekan `idempotency_key` langsung mengenai PostgreSQL terlebih dahulu sebelum ditolak/di-replay.
2. **Single Node Backend & Single Primary DB**: Semua read (riwayat transaksi, summary admin) dan write (transfer, top-up) masih mengarah ke satu instance PostgreSQL dan satu proses Node.js.
3. **Ketiadaan Audit Ledger Terpisah (Double-Entry Journal)**: Saldo disimpan langsung sebagai kolom `saldo` di `dompet` dengan `transaksi` sebagai riwayat; untuk standar perbankan skala besar biasanya ditambah tabel *immutable ledger entries* (debit/credit rows).
4. **Rate Limiter In-Memory**: `express-rate-limit` bawaan masih menyimpan counter di memori proses, sehingga tidak berbagi state jika backend dijalankan dalam beberapa replica container.

### Perubahan yang Akan Dilakukan Jika Pengguna Bertambah 100x Lipat
1. **Horizontal Scaling Stateless API + Load Balancer**: Menjalankan beberapa replica container backend di belakang Nginx / Cloud Load Balancer (karena autentikasi memakai JWT yang *stateless*).
2. **Redis Cache & Distributed Idempotency / Rate Limiting**:
   - Menyimpan store `express-rate-limit` di Redis agar konsisten di semua replica.
   - Menaruh *fast-path idempotency lock* (TTL 24 jam) di Redis untuk meredam lonjakan request duplikat sebelum menyentuh database, tetap dengan `UNIQUE(idempotency_key)` di Postgres sebagai *source of truth*.
3. **Read Replica & Connection Pooling (PgBouncer)**: Memisahkan query baca berat (`GET /admin/transactions`, `GET /admin/summary`, `GET /transactions`) ke PostgreSQL Read Replica, sementara write transfer tetap ke Primary DB melalui PgBouncer.
4. **Table Partitioning & Indexing**: Mempartisi tabel `transaksi` dan `invoice` secara bulanan (`RANGE (waktu_transaksi)`) agar query riwayat dan kalender tetap cepat meski data mencapai jutaan baris.
5. **Asynchronous Invoice / Notification Queue**: Proses sekunder (seperti notifikasi push ke HP kasir kantin atau pembuatan PDF struk) dipindah ke message queue (RabbitMQ / BullMQ) agar endpoint `POST /transfers` tetap memiliki latensi rendah.
