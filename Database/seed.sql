-- seed.sql : 1 admin, 1 mahasiswa, 1 toko.
-- akun demo:  admin@campus.test / Admin123! 
-- mahasiswa@campus.test, kantin@campus.test / User123!   PIN: 1234

BEGIN TRAN;

INSERT INTO akun (nomor_akun, nama, email, password_hash, pin_hash, role)
SELECT v.nomor, v.nama, v.email, v.pw, v.pin, v.role
FROM (VALUES
  ('837401926501', 'Admin Kampus', 'admin@campus.test',
     '$2b$10$niV4znMfEliWG1wy2DEW7u7mP7qdJB4b2TmjpruY3vQFnhBjNW27m', CAST(NULL AS VARCHAR(255)), 'ADMIN'),
  ('519273640812', 'Mahasiswa', 'mahasiswa@campus.test',
     '$2b$10$JFrJ9i.k6hC4wny1vBgCjeHIIwJvth8e.VD6Furl241H0IawaeKFO', '$2b$10$F671so7k9oznt9G77yxk5e0n0uh5ssdCvBEkfA7dLuarpkWzgLUYK', 'MAHASISWA'),
  ('620481739550', 'Kantin', 'kantin@campus.test',
     '$2b$10$JFrJ9i.k6hC4wny1vBgCjeHIIwJvth8e.VD6Furl241H0IawaeKFO', '$2b$10$F671so7k9oznt9G77yxk5e0n0uh5ssdCvBEkfA7dLuarpkWzgLUYK', 'TOKO')
) AS v(nomor, nama, email, pw, pin, role)
WHERE NOT EXISTS (SELECT 1 FROM akun a WHERE a.email = v.email);

-- Wallets for MAHASISWA / TOKO only (the admin holds no money)
INSERT INTO dompet (id_akun)
SELECT a.id_akun FROM akun a
WHERE a.role IN ('MAHASISWA','TOKO')
  AND NOT EXISTS (SELECT 1 FROM dompet d WHERE d.id_akun = a.id_akun);

INSERT INTO kontak (id_pemilik, id_kontak_user)
SELECT m.id_akun, k.id_akun
FROM akun m CROSS JOIN akun k
WHERE m.email = 'mahasiswa@campus.test' AND k.email = 'kantin@campus.test'
  AND NOT EXISTS (SELECT 1 FROM kontak c WHERE c.id_pemilik = m.id_akun AND c.id_kontak_user = k.id_akun);

INSERT INTO transaksi (tipe, id_pengirim, id_penerima, dibuat_oleh, jumlah, idempotency_key, request_hash, catatan)
SELECT 'TOPUP', NULL, m.id_akun, a.id_akun, 100000, 'seed-topup-1', 'seed', 'Top up awal'
FROM akun a CROSS JOIN akun m
WHERE a.email = 'admin@campus.test' AND m.email = 'mahasiswa@campus.test'
  AND NOT EXISTS (SELECT 1 FROM transaksi t WHERE t.dibuat_oleh = a.id_akun AND t.idempotency_key = 'seed-topup-1');

INSERT INTO transaksi (tipe, id_pengirim, id_penerima, dibuat_oleh, jumlah, idempotency_key, request_hash, catatan)
SELECT 'TOPUP', NULL, k.id_akun, a.id_akun, 50000, 'seed-topup-2', 'seed', 'Modal awal kantin'
FROM akun a CROSS JOIN akun k
WHERE a.email = 'admin@campus.test' AND k.email = 'kantin@campus.test'
  AND NOT EXISTS (SELECT 1 FROM transaksi t WHERE t.dibuat_oleh = a.id_akun AND t.idempotency_key = 'seed-topup-2');

INSERT INTO transaksi (tipe, id_pengirim, id_penerima, dibuat_oleh, jumlah, idempotency_key, request_hash, catatan)
SELECT 'TRANSFER', m.id_akun, k.id_akun, m.id_akun, 25000, 'seed-transfer-1', 'seed', 'Makan siang'
FROM akun m CROSS JOIN akun k
WHERE m.email = 'mahasiswa@campus.test' AND k.email = 'kantin@campus.test'
  AND NOT EXISTS (SELECT 1 FROM transaksi t WHERE t.dibuat_oleh = m.id_akun AND t.idempotency_key = 'seed-transfer-1');

-- Invoice for the seeded transfer
INSERT INTO invoice (id_transaksi, id_pengirim, id_penerima)
SELECT t.id_transaksi, t.id_pengirim, t.id_penerima
FROM transaksi t
WHERE t.tipe = 'TRANSFER'
  AND NOT EXISTS (SELECT 1 FROM invoice i WHERE i.id_transaksi = t.id_transaksi);

-- Balances derived from the ledger
UPDATE d
SET saldo =
      COALESCE((SELECT SUM(t.jumlah) FROM transaksi t WHERE t.status = 'SUCCESS' AND t.id_penerima = d.id_akun), 0)
    - COALESCE((SELECT SUM(t.jumlah) FROM transaksi t WHERE t.status = 'SUCCESS' AND t.id_pengirim = d.id_akun), 0),
    diupdate_pada = SYSDATETIMEOFFSET()
FROM dompet d;

COMMIT;
