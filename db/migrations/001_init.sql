-- Migration 001: Skema Database Dompet Digital Kampus (Tema B ITAT)
-- Diselaraskan dengan ERD kelompok + ekstensi opsional nomor_akun dan pin_hash

CREATE TABLE IF NOT EXISTS akun (
    id_akun SERIAL PRIMARY KEY,
    nama VARCHAR(120) NOT NULL,
    email VARCHAR(150) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    pin_hash TEXT,
    nomor_akun VARCHAR(32) NOT NULL UNIQUE,
    role VARCHAR(20) NOT NULL CHECK (role IN ('admin', 'mahasiswa', 'toko')),
    dibuat_pada TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    profile_picture TEXT
);

CREATE TABLE IF NOT EXISTS dompet (
    id_dompet SERIAL PRIMARY KEY,
    id_akun INTEGER NOT NULL UNIQUE REFERENCES akun(id_akun) ON DELETE CASCADE,
    saldo BIGINT NOT NULL DEFAULT 0 CHECK (saldo >= 0),
    diupdate_pada TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS kontak (
    id_kontak SERIAL PRIMARY KEY,
    id_pemilik INTEGER NOT NULL REFERENCES akun(id_akun) ON DELETE CASCADE,
    id_kontak_user INTEGER NOT NULL REFERENCES akun(id_akun) ON DELETE CASCADE,
    CONSTRAINT uq_kontak_pemilik_target UNIQUE (id_pemilik, id_kontak_user),
    CONSTRAINT chk_kontak_tidak_diri_sendiri CHECK (id_pemilik <> id_kontak_user)
);

CREATE TABLE IF NOT EXISTS transaksi (
    id_transaksi SERIAL PRIMARY KEY,
    id_pengirim INTEGER REFERENCES akun(id_akun),
    id_penerima INTEGER NOT NULL REFERENCES akun(id_akun),
    dibuat_oleh INTEGER NOT NULL REFERENCES akun(id_akun),
    tipe VARCHAR(20) NOT NULL CHECK (tipe IN ('TOP_UP', 'TRANSFER')),
    jumlah BIGINT NOT NULL CHECK (jumlah > 0),
    idempotency_key VARCHAR(128) NOT NULL UNIQUE,
    request_hash VARCHAR(64) NOT NULL,
    status VARCHAR(20) NOT NULL CHECK (status IN ('PENDING', 'SUCCESS', 'FAILED')),
    catatan TEXT,
    waktu_transaksi TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS invoice (
    id_invoice SERIAL PRIMARY KEY,
    id_pengirim INTEGER REFERENCES akun(id_akun),
    id_penerima INTEGER NOT NULL REFERENCES akun(id_akun),
    id_transaksi INTEGER NOT NULL UNIQUE REFERENCES transaksi(id_transaksi) ON DELETE CASCADE,
    dibuat_pada TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_akun_nomor ON akun (nomor_akun);
CREATE INDEX IF NOT EXISTS idx_akun_role ON akun (role);
CREATE INDEX IF NOT EXISTS idx_transaksi_pengirim_waktu ON transaksi (id_pengirim, waktu_transaksi DESC);
CREATE INDEX IF NOT EXISTS idx_transaksi_penerima_waktu ON transaksi (id_penerima, waktu_transaksi DESC);
CREATE INDEX IF NOT EXISTS idx_transaksi_waktu ON transaksi (waktu_transaksi DESC);
CREATE INDEX IF NOT EXISTS idx_transaksi_tipe ON transaksi (tipe);
CREATE INDEX IF NOT EXISTS idx_invoice_pengirim ON invoice (id_pengirim);
CREATE INDEX IF NOT EXISTS idx_invoice_penerima ON invoice (id_penerima);
