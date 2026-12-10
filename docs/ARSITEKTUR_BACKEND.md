# Dokumen Arsitektur Backend — Tema B: Dompet Digital Kampus ("Klik dua kali")

Dokumen ini berisi perancangan arsitektur sisi **Backend & Integrasi Database** untuk proyek **Dompet Digital Kampus** (Tema B ITAT), diselaraskan 100% dengan skema **Microsoft SQL Server (T-SQL)** kelompok pada folder `Database/` (`001_init.sql`, `002_procedures.sql`, `seed.sql`, `reset.sql`) serta low-fidelity prototype Figma.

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
        SVC["Service Layer\n(PIN Verify, Request Hash,\nCall usp_transfer & usp_topup, Reporting)"]
        DB_ADAPTER["SQL Server Adapter\n(mssql + msnodesqlv8 / Tedious,\nStored Procedure & ACID Transaction)"]

        MW --> CTRL --> SVC --> DB_ADAPTER
    end

    DB_ADAPTER -->|T-SQL & Stored Procedures\nusp_transfer / usp_topup| MSSQL[("Microsoft SQL Server\nakun, dompet, transaksi,\ninvoice, kontak")]
```

### Penjelasan Aliran Tanggung Jawab Tiap Layer
1. **Middleware Layer**: Memastikan keamanan awal (Helmet, CORS, Rate Limiting), validasi skema input (Zod), autentikasi JWT (`authenticate`), dan otorisasi peran (`requireRole('ADMIN')` vs `requireRole('MAHASISWA', 'TOKO')`).
2. **Controller Layer**: Menerima HTTP request, mengekstrak `Idempotency-Key` dan parameter, memanggil Service, serta memetakan output ke status code HTTP yang tepat (`200`, `201`, `400`, `401`, `403`, `404`, `409`, `422`, `500`).
3. **Service Layer**: Menyimpan aturan bisnis aplikasi (verifikasi PIN `bcrypt`, validasi akun tujuan, pembentukan `request_hash` SHA-256, pemanggilan stored procedure `usp_transfer` / `usp_topup`, dan pemetaan hasil output stored procedure ke respons API).
4. **SQL Server Adapter Layer**: Mengelola koneksi pool ke Microsoft SQL Server (baik Windows Authentication `.\SQLEXPRESS` via `msnodesqlv8` maupun SQL Authentication via `mssql`/Tedious), mengeksekusi stored procedure, dan mengelola transaksi ACID (`BEGIN TRAN` / `COMMIT` / `ROLLBACK`).

---

## 2. Flow & Sequence Diagram Seluruh Alur Aplikasi

### 2.1 Alur Login & Pembatasan Role (RBAC)

```mermaid
sequenceDiagram
    actor User as Pengguna / Admin
    participant API as Backend API
    participant DB as SQL Server

    User->>API: POST /api/v1/auth/login (email, password)
    API->>DB: SELECT akun LEFT JOIN dompet WHERE email = @email
    DB-->>API: Data akun (role, password_hash, dompet/null)
    API->>API: bcrypt.compare(password, password_hash)
    alt Kredensial salah
        API-->>User: 401 Unauthorized (INVALID_CREDENTIALS)
    else Kredensial valid
        API->>API: Sign JWT { sub: id_akun, role }
        API-->>User: 200 OK { token, user, dompet }
    end

    Note over User,API: Contoh mahasiswa mencoba endpoint admin
    User->>API: GET /api/v1/admin/transactions (JWT role=MAHASISWA)
    API->>API: authenticate() -> requireRole('ADMIN')
    API-->>User: 403 Forbidden (FORBIDDEN)
```

### 2.2 Alur Admin Top-Up Saldo (`usp_topup`)

```mermaid
sequenceDiagram
    actor Admin
    participant API as Backend API
    participant DB as SQL Server (usp_topup)

    Admin->>API: POST /api/v1/admin/topup<br/>Header: Idempotency-Key
    API->>API: authenticate() & requireRole('ADMIN')
    API->>API: Resolve target (non-ADMIN) & hitung request_hash
    API->>DB: EXEC usp_topup @admin, @target, @jumlah, @key, @hash
    DB->>DB: 1. BEGIN TRAN + INSERT transaksi (claim key)
    DB->>DB: 2. UPDATE dompet (+jumlah) + COMMIT
    alt @result = 'DUPLICATE'
        API->>API: Bandingkan @stored_hash vs request_hash (409 jika beda)
        API-->>Admin: 200 OK (idempotent_replay: true)
    else @result = 'OK'
        API-->>Admin: 201 Created { saldo_penerima, transaksi }
    end
```

### 2.3 Alur Transfer Normal (Mahasiswa Bayar ke Kantin via `usp_transfer`)

```mermaid
sequenceDiagram
    actor Mhs as Mahasiswa
    participant API as Backend API
    participant DB as SQL Server (usp_transfer)

    Mhs->>API: GET /api/v1/contacts atau /accounts/search?q=kantin
    API-->>Mhs: 200 OK (Daftar akun kantin)
    Mhs->>API: POST /api/v1/transfers<br/>Header: Idempotency-Key: uuid-1<br/>Body: { nomor_akun_penerima, jumlah, pin }
    API->>API: Validasi Zod & cek bcrypt(pin, pin_hash)
    API->>DB: EXEC usp_transfer @pengirim, @penerima, @jumlah, @key, @hash
    DB->>DB: 1. BEGIN TRAN + INSERT transaksi (claim key)
    DB->>DB: 2. Lock dompet @lo lalu @hi (UPDLOCK, ROWLOCK)
    DB->>DB: 3. Guarded debit (WHERE saldo >= @jumlah)
    DB->>DB: 4. Credit penerima + INSERT invoice + COMMIT
    DB-->>API: @result = 'OK', @tx_id
    API-->>Mhs: 201 Created { sisa_saldo, jumlah_transfer, akun_tujuan, invoice }
```

### 2.4 Alur Kasus Khusus 1: Tombol "Bayar" Tertekan Dua Kali (Double-Click / Sinyal Lemah)

```mermaid
sequenceDiagram
    actor Mhs as Mahasiswa (Sinyal Lemah)
    participant API as Backend API
    participant DB as SQL Server (usp_transfer)

    par Request 1 (Klik Pertama)
        Mhs->>API: POST /api/v1/transfers (Idempotency-Key: pay-001)
    and Request 2 (Klik Kedua / Retry Jaringan)
        Mhs->>API: POST /api/v1/transfers (Idempotency-Key: pay-001)
    end

    Note over API,DB: Request 1 mengklaim unique index uq_tx_idem (dibuat_oleh, idempotency_key)
    API->>DB: Request 1 -> EXEC usp_transfer -> INSERT transaksi -> Debit & Kredit -> COMMIT
    DB-->>API: @result = 'OK', @tx_id = 10
    API-->>Mhs: 201 Created { idempotent_replay: false, sisa_saldo }

    Note over API,DB: Request 2 menabrak unique index (error 2601/2627)
    API->>DB: Request 2 -> EXEC usp_transfer -> CATCH 2601 -> ROLLBACK
    DB-->>API: @result = 'DUPLICATE', @tx_id = 10, @stored_hash
    API->>API: Validasi @stored_hash == request_hash (409 jika payload diubah)
    API-->>Mhs: 200 OK { idempotent_replay: true, sisa_saldo, invoice }
```

### 2.5 Alur Kasus Khusus 2: Transfer Gagal di Tengah Jalan & Saldo Tidak Boleh Minus

```mermaid
flowchart TD
    A["POST /api/v1/transfers -> EXEC usp_transfer"] --> B["BEGIN TRAN + Claim key di transaksi\nLock dompet @lo & @hi (UPDLOCK, ROWLOCK)"]
    B --> C{"UPDATE dompet pengirim\nWHERE saldo >= @jumlah\n(@@ROWCOUNT > 0?)"}
    C -->|Tidak / Saldo Kurang| D["ROLLBACK (key ikut dilepas agar bisa retry setelah top-up)\nReturn 422 INSUFFICIENT_BALANCE\nSaldo tidak pernah minus"]
    C -->|Ya| E{"Terjadi Error di Tengah Jalan?\n(Crash / Network / DB Error sebelum COMMIT)"}
    E -->|Ya| F["XACT_ABORT ON + CATCH -> ROLLBACK\nSaldo pengirim kembali utuh!\nSaldo penerima tetap!\nTidak ada row transaksi/invoice"]
    F --> G["Return 500 INTERNAL_SERVER_ERROR\n(Client bisa retry aman dengan Idempotency-Key sama)"]
    E -->|Tidak| H["UPDATE dompet penerima (+jumlah)\nINSERT invoice\nCOMMIT"]
    H --> I["Return 201 Created"]
```

---

## 3. Daftar Lengkap Endpoint API & Matriks Role (RBAC)

Base path seluruh API: `/api/v1` (ditambah `/health` dan `/api-docs`).

| No | Method | Endpoint | Akses Role | Deskripsi | Status Code Utama |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 1 | `GET` | `/health` | Publik | Cek kesehatan server & koneksi SQL Server | `200` |
| 2 | `POST` | `/api/v1/auth/register` | Publik | Registrasi akun `MAHASISWA` / `TOKO` + nomor akun numerik Luhn & dompet | `201, 400, 409` |
| 3 | `POST` | `/api/v1/auth/login` | Publik | Login dan mendapatkan JWT token + dompet (`null` untuk `ADMIN`) | `200, 400, 401` |
| 4 | `GET` | `/api/v1/auth/me` | Semua Role (JWT) | Ambil profil login & saldo terkini | `200, 401` |
| 5 | `PUT` | `/api/v1/auth/pin` | Semua Role (JWT) | Atur / ubah PIN transaksi 4 digit | `200, 400, 403` |
| 6 | `POST` | `/api/v1/auth/verify-pin` | Semua Role (JWT) | Verifikasi PIN 4 digit (layar Enter PIN) | `200, 400, 403` |
| 7 | `GET` | `/api/v1/wallet` | Semua Role (JWT) | Lihat saldo dompet milik akun yang login (`MAHASISWA`/`TOKO`) | `200, 401, 404` |
| 8 | `GET` | `/api/v1/accounts/search` | Semua Role (JWT) | Cari akun tujuan (`?q=&role=TOKO\|MAHASISWA`) | `200, 401` |
| 9 | `GET` | `/api/v1/accounts/:identifier` | Semua Role (JWT) | Lookup akun by `id_akun` atau `nomor_akun` | `200, 404` |
| 10 | `GET` | `/api/v1/contacts` | Semua Role (JWT) | Daftar kontak tersimpan untuk shortcut transfer | `200, 401` |
| 11 | `POST` | `/api/v1/contacts` | Semua Role (JWT) | Tambah akun kantin / mahasiswa ke daftar kontak | `201, 400, 404, 409` |
| 12 | `DELETE` | `/api/v1/contacts/:idKontak` | Semua Role (JWT) | Hapus kontak milik sendiri | `200, 404` |
| 13 | `POST` | `/api/v1/transfers` | `MAHASISWA`, `TOKO` | Kirim saldo via `usp_transfer` (wajib `Idempotency-Key`) | `201, 200, 400, 403, 404, 409, 422` |
| 14 | `GET` | `/api/v1/transactions` | Semua Role (JWT) | Riwayat transaksi pribadi (`date`, `start_date`, `end_date`, `tipe`, `direction`) | `200, 400` |
| 15 | `GET` | `/api/v1/invoices` | Semua Role (JWT) | Daftar invoice transfer milik akun yang login | `200, 400` |
| 16 | `GET` | `/api/v1/invoices/:idInvoice` | Pemilik / `ADMIN` | Detail lengkap invoice (tolak `403` jika milik orang lain) | `200, 403, 404` |
| 17 | `POST` | `/api/v1/admin/topup` | **`ADMIN` saja** | Top up saldo mahasiswa / toko via `usp_topup` (wajib `Idempotency-Key`) | `201, 200, 400, 403, 404, 409` |
| 18 | `GET` | `/api/v1/admin/accounts` | **`ADMIN` saja** | Daftar semua akun + saldo (`?role=&q=`) | `200, 403` |
| 19 | `GET` | `/api/v1/admin/transactions` | **`ADMIN` saja** | Lihat semua transaksi (`?role=TOKO\|MAHASISWA&date=...`) | `200, 403` |
| 20 | `GET` | `/api/v1/admin/accounts/:idAkun/transactions` | **`ADMIN` saja** | Riwayat transaksi per toko / user (drill-down UI Admin) | `200, 403, 404` |
| 21 | `GET` | `/api/v1/admin/summary` | **`ADMIN` saja** | Statistik total saldo beredar & volume transaksi | `200, 403` |

---

## 4. Alasan Pemilihan Tech Stack Backend

1. **Node.js + Express + TypeScript**:
   - Ekosistem REST API yang ringan, cepat di-setup, dan mudah dijelaskan saat demo seleksi.
   - TypeScript memberikan *compile-time type safety* untuk struktur DTO, parameter stored procedure, dan kontrak API dengan tim Frontend.
2. **Microsoft SQL Server (`mssql` + `msnodesqlv8`)**:
   - Selaras 100% dengan skema dan stored procedure (`Database/001_init.sql` & `Database/002_procedures.sql`) yang dirancang tim Database.
   - Mendukung **ACID transaction**, `SET XACT_ABORT ON`, row-level locking (`WITH (UPDLOCK, ROWLOCK)`), constraint `CHECK (saldo >= 0)`, dan collation case-sensitive `Latin1_General_100_BIN2` pada `idempotency_key`.
   - Driver `mssql` + `msnodesqlv8` memungkinkan koneksi langsung ke **SQL Server Express lokal (Windows Authentication)** maupun **SQL Server di Docker/Cloud (SQL Auth)**.
3. **Zod + JWT + bcryptjs + Swagger (OpenAPI 3.0)**:
   - **Zod** memvalidasi input tipe data, nominal positif `DECIMAL(20,2)`, format tanggal, dan format PIN 4 digit sebelum masuk ke stored procedure.
   - **JWT + middleware `requireRole`** menjaga pemisahan hak akses *stateless* antara `ADMIN` dan `MAHASISWA`/`TOKO`.
   - **OpenAPI + Swagger UI (`/api-docs`)** memudahkan anggota tim Frontend melihat skema request/response secara langsung.

---

## 5. Cara Penyelesaian Kasus Khusus

1. **Double-Click / Sinyal Lemah (`Idempotency-Key` + `uq_tx_idem` + `request_hash`)**:
   - Setiap request `POST /api/v1/transfers` maupun `POST /api/v1/admin/topup` wajib membawa header `Idempotency-Key`.
   - Backend menghitung `request_hash = SHA-256(canonical_json(pengirim, penerima, jumlah, catatan))` dan mengirimnya ke stored procedure `usp_transfer` / `usp_topup`.
   - Stored procedure mengklaim `uq_tx_idem (dibuat_oleh, idempotency_key)` di awal transaksi. Jika request duplikat masuk bersamaan, request kedua otomatis terblokir hingga request pertama `COMMIT`, lalu menangkap error SQL Server `2601/2627` dan mengembalikan `@result = 'DUPLICATE'`.
   - Request duplikat dengan hash yang sama mengembalikan status `200 OK` (`idempotent_replay: true`) tanpa memotong saldo lagi; jika payload berbeda, backend menolak dengan `409 Conflict` (`IDEMPOTENCY_KEY_CONFLICT`).
2. **Saldo Tidak Boleh Minus (`UPDLOCK, ROWLOCK` + `WHERE saldo >= @jumlah` + `CHECK (saldo >= 0)`)**:
   - Stored procedure mengunci baris `dompet` dalam **urutan `id_akun` ascending** (`@lo` lalu `@hi`) untuk mencegah **deadlock** saat dua pengguna saling mentransfer secara bersamaan.
   - Guarded update `WHERE id_akun = @pengirim AND saldo >= @jumlah` memastikan saldo tidak pernah minus. Jika saldo tidak cukup (`@@ROWCOUNT = 0`), transaksi langsung `ROLLBACK` (melepaskan `idempotency_key` agar user bisa mencoba lagi setelah top-up) dan mengembalikan `422 Unprocessable Entity` (`INSUFFICIENT_BALANCE`).
3. **Transfer Gagal di Tengah Jalan (`SET XACT_ABORT ON` + `BEGIN TRAN ... COMMIT / ROLLBACK`)**:
   - Klaim transaksi, debit pengirim, kredit penerima, dan pencatatan `invoice` berada dalam **satu transaksi atomik**.
   - Jika terjadi kegagalan tepat setelah saldo pengirim terpotong dan sebelum saldo penerima bertambah (dibuktikan oleh automated test dengan fault injection `afterSenderDebit`), blok `CATCH` menjalankan `ROLLBACK` sehingga saldo pengirim kembali utuh dan tidak ada uang yang hilang.

---

## 6. Keterbatasan Solusi Saat Ini & Rencana Scaling Jika Pengguna Bertambah 100x Lipat

### Keterbatasan Solusi Saat Ini
1. **Pengecekan Idempotency Langsung ke SQL Server**: Setiap request transfer atau retry duplikat langsung membuka transaksi di SQL Server sebelum mengembalikan respons replay.
2. **Single Primary SQL Server & Single Node Backend**: Semua query baca (riwayat transaksi, summary admin) dan tulis (transfer, top-up) mengarah ke satu instance SQL Server dan satu proses Node.js.
3. **Rate Limiter In-Memory**: `express-rate-limit` bawaan menyimpan counter di memori proses lokal, sehingga tidak berbagi state jika backend dijalankan dalam beberapa replica container.
4. **Ketergantungan Sinkronisasi Penuh saat Checkout**: Pembentukan data invoice dan seluruh query laporan masih berjalan sinkron di node aplikasi yang sama.

### Perubahan yang Akan Dilakukan Jika Pengguna Bertambah 100x Lipat
1. **Horizontal Scaling Stateless API + Load Balancer**: Menjalankan beberapa replica container backend di belakang Nginx / Cloud Load Balancer (karena autentikasi memakai JWT yang *stateless*).
2. **Redis Cache & Distributed Idempotency / Rate Limiting**:
   - Menyimpan store `express-rate-limit` di Redis agar konsisten di semua replica.
   - Menambahkan *fast-path idempotency cache* (TTL 24 jam) di Redis untuk meredam lonjakan request duplikat sebelum menyentuh SQL Server, tetap dengan `uq_tx_idem` di SQL Server sebagai *source of truth*.
3. **Read Replica / Always On Availability Groups**: Memisahkan query baca berat (`GET /admin/transactions`, `GET /admin/summary`, `GET /transactions`) ke SQL Server Read Replica (`ApplicationIntent=ReadOnly`), sementara write `usp_transfer` dan `usp_topup` tetap ke Primary.
4. **Table Partitioning & Indexing**: Mempartisi tabel `transaksi` dan `invoice` berdasarkan rentang tanggal `waktu_transaksi` (bulanan) agar query riwayat dan filter kalender tetap cepat meski data mencapai jutaan baris.
5. **Asynchronous Notification / Receipt Queue**: Proses sekunder (push notification ke kasir kantin atau generate bukti pembayaran) dipindahkan ke message queue (RabbitMQ / BullMQ) agar latensi `POST /transfers` tetap rendah.
