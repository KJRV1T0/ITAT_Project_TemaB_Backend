CREATE TABLE akun (
  id_akun             BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,   
  nomor_akun          VARCHAR(100) NOT NULL UNIQUE                 -- public account number (random, with check digit, made by the backend)
                      CHECK (nomor_akun NOT LIKE '%[^0-9]%'),
  nama                VARCHAR(100) NOT NULL,
  email               VARCHAR(254) NOT NULL UNIQUE,
  password_hash       VARCHAR(255) NOT NULL, -- ini nyimpen hashnya bukan passwordnya langsung
  pin_hash            VARCHAR(255) NULL,     -- sama kayak password
  role                VARCHAR(10) NOT NULL CHECK (role IN ('ADMIN','MAHASISWA','TOKO')),
  dibuat_pada         DATETIMEOFFSET(3) NOT NULL DEFAULT SYSDATETIMEOFFSET(),
  profile_picture     VARCHAR(255) -- ini store pathnya
);

CREATE TABLE dompet (
  id_dompet          BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
  id_akun            BIGINT NOT NULL UNIQUE REFERENCES akun(id_akun),
  saldo              DECIMAL(20,2) NOT NULL DEFAULT 0 CHECK (saldo >= 0),
  diupdate_pada      DATETIMEOFFSET(3) NOT NULL DEFAULT SYSDATETIMEOFFSET()
);

CREATE TABLE transaksi (
  id_transaksi     BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
  tipe             VARCHAR(10) NOT NULL CHECK (tipe IN ('TOPUP','TRANSFER')),
  id_pengirim      BIGINT NULL REFERENCES akun(id_akun),
  id_penerima      BIGINT NOT NULL REFERENCES akun(id_akun),
  dibuat_oleh      BIGINT NOT NULL REFERENCES akun(id_akun),
  jumlah           DECIMAL(20,2) NOT NULL CHECK (jumlah > 0),
  idempotency_key  VARCHAR(100) COLLATE Latin1_General_100_BIN2 NOT NULL, -- BIN2 = case-sensitive
  request_hash     VARCHAR(64) NOT NULL,
  status           VARCHAR(10) NOT NULL DEFAULT 'SUCCESS' CHECK (status IN ('SUCCESS','FAILED')),
  catatan          VARCHAR(200) NULL,
  waktu_transaksi  DATETIMEOFFSET(3) NOT NULL DEFAULT SYSDATETIMEOFFSET(),
  CHECK (tipe <> 'TRANSFER' OR (id_pengirim IS NOT NULL AND id_pengirim <> id_penerima)),
  CHECK (tipe <> 'TOPUP'    OR id_pengirim IS NULL)
);

CREATE TABLE invoice (
  id_invoice       BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
  id_transaksi     BIGINT NOT NULL UNIQUE REFERENCES transaksi(id_transaksi),
  id_pengirim      BIGINT NOT NULL REFERENCES akun(id_akun),
  id_penerima      BIGINT NOT NULL REFERENCES akun(id_akun),
  dibuat_pada      DATETIMEOFFSET(3) NOT NULL DEFAULT SYSDATETIMEOFFSET()
);

CREATE TABLE kontak (
  id_kontak          BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
  id_pemilik         BIGINT NOT NULL REFERENCES akun(id_akun),
  id_kontak_user     BIGINT NOT NULL REFERENCES akun(id_akun),
  UNIQUE (id_pemilik, id_kontak_user),
  CHECK (id_pemilik <> id_kontak_user)
);

-- Idempotency guarantee
CREATE UNIQUE INDEX uq_tx_idem ON transaksi (dibuat_oleh, idempotency_key);

CREATE INDEX idx_tx_sender   ON transaksi (id_pengirim, waktu_transaksi DESC);
CREATE INDEX idx_tx_receiver ON transaksi (id_penerima, waktu_transaksi DESC);
CREATE INDEX idx_tx_created  ON transaksi (waktu_transaksi DESC);
