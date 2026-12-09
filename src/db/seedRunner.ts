import bcrypt from 'bcryptjs';
import type { DatabaseClient, QueryExecutor } from './client.js';
import { computeRequestHash } from '../utils/hash.js';

interface SeedAccountSpec {
  nama: string;
  email: string;
  password: string;
  pin: string | null;
  nomorAkun: string;
  role: 'admin' | 'mahasiswa' | 'toko';
}

const SEED_ACCOUNTS: SeedAccountSpec[] = [
  {
    nama: 'Admin Kampus',
    email: 'admin@kampus.ac.id',
    password: 'Admin123!',
    pin: null,
    nomorAkun: 'ADM-0001',
    role: 'admin'
  },
  {
    nama: 'Budi Santoso',
    email: 'budi@kampus.ac.id',
    password: 'User123!',
    pin: '1234',
    nomorAkun: 'MHS-1001',
    role: 'mahasiswa'
  },
  {
    nama: 'Siti Rahma',
    email: 'siti@kampus.ac.id',
    password: 'User123!',
    pin: '1234',
    nomorAkun: 'MHS-1002',
    role: 'mahasiswa'
  },
  {
    nama: 'Kantin Bu Sari',
    email: 'kantin.sari@kampus.ac.id',
    password: 'Toko123!',
    pin: '1234',
    nomorAkun: 'TKO-2001',
    role: 'toko'
  },
  {
    nama: 'Kantin Kopi Kampus',
    email: 'kantin.kopi@kampus.ac.id',
    password: 'Toko123!',
    pin: '1234',
    nomorAkun: 'TKO-2002',
    role: 'toko'
  }
];

async function upsertAccount(
  tx: QueryExecutor,
  spec: SeedAccountSpec
): Promise<number> {
  const existing = await tx.query<{ id_akun: number }>(
    'SELECT id_akun FROM akun WHERE email = $1',
    [spec.email]
  );
  if (existing.rows.length > 0) {
    return existing.rows[0].id_akun;
  }

  const passwordHash = await bcrypt.hash(spec.password, 10);
  const pinHash = spec.pin ? await bcrypt.hash(spec.pin, 10) : null;

  const inserted = await tx.query<{ id_akun: number }>(
    `INSERT INTO akun (nama, email, password_hash, pin_hash, nomor_akun, role, profile_picture)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id_akun`,
    [spec.nama, spec.email, passwordHash, pinHash, spec.nomorAkun, spec.role, null]
  );
  const idAkun = inserted.rows[0].id_akun;

  await tx.query(
    'INSERT INTO dompet (id_akun, saldo) VALUES ($1, $2) ON CONFLICT (id_akun) DO NOTHING',
    [idAkun, 0]
  );

  return idAkun;
}

async function seedContact(
  tx: QueryExecutor,
  ownerId: number,
  targetId: number
): Promise<void> {
  await tx.query(
    `INSERT INTO kontak (id_pemilik, id_kontak_user)
     VALUES ($1, $2)
     ON CONFLICT (id_pemilik, id_kontak_user) DO NOTHING`,
    [ownerId, targetId]
  );
}

async function seedTopUp(
  tx: QueryExecutor,
  adminId: number,
  recipientId: number,
  jumlah: number,
  catatan: string,
  idempotencyKey: string
): Promise<void> {
  const exists = await tx.query<{ id_transaksi: number }>(
    'SELECT id_transaksi FROM transaksi WHERE idempotency_key = $1',
    [idempotencyKey]
  );
  if (exists.rows.length > 0) {
    return;
  }

  const requestHash = computeRequestHash({
    id_penerima: recipientId,
    jumlah,
    catatan
  });

  await tx.query(
    'UPDATE dompet SET saldo = saldo + $1, diupdate_pada = NOW() WHERE id_akun = $2',
    [jumlah, recipientId]
  );

  const trxRes = await tx.query<{ id_transaksi: number }>(
    `INSERT INTO transaksi (
      id_pengirim, id_penerima, dibuat_oleh, tipe, jumlah,
      idempotency_key, request_hash, status, catatan
    )
    VALUES (NULL, $1, $2, 'TOP_UP', $3, $4, $5, 'SUCCESS', $6)
    RETURNING id_transaksi`,
    [recipientId, adminId, jumlah, idempotencyKey, requestHash, catatan]
  );

  await tx.query(
    `INSERT INTO invoice (id_pengirim, id_penerima, id_transaksi)
     VALUES (NULL, $1, $2)`,
    [recipientId, trxRes.rows[0].id_transaksi]
  );
}

async function seedTransfer(
  tx: QueryExecutor,
  senderId: number,
  recipientId: number,
  jumlah: number,
  catatan: string,
  idempotencyKey: string
): Promise<void> {
  const exists = await tx.query<{ id_transaksi: number }>(
    'SELECT id_transaksi FROM transaksi WHERE idempotency_key = $1',
    [idempotencyKey]
  );
  if (exists.rows.length > 0) {
    return;
  }

  const requestHash = computeRequestHash({
    id_pengirim: senderId,
    id_penerima: recipientId,
    jumlah,
    catatan
  });

  await tx.query(
    'UPDATE dompet SET saldo = saldo - $1, diupdate_pada = NOW() WHERE id_akun = $2 AND saldo >= $1',
    [jumlah, senderId]
  );
  await tx.query(
    'UPDATE dompet SET saldo = saldo + $1, diupdate_pada = NOW() WHERE id_akun = $2',
    [jumlah, recipientId]
  );

  const trxRes = await tx.query<{ id_transaksi: number }>(
    `INSERT INTO transaksi (
      id_pengirim, id_penerima, dibuat_oleh, tipe, jumlah,
      idempotency_key, request_hash, status, catatan
    )
    VALUES ($1, $2, $1, 'TRANSFER', $3, $4, $5, 'SUCCESS', $6)
    RETURNING id_transaksi`,
    [senderId, recipientId, jumlah, idempotencyKey, requestHash, catatan]
  );

  await tx.query(
    `INSERT INTO invoice (id_pengirim, id_penerima, id_transaksi)
     VALUES ($1, $2, $3)`,
    [senderId, recipientId, trxRes.rows[0].id_transaksi]
  );
}

export async function runSeed(db: DatabaseClient): Promise<void> {
  await db.withTransaction(async (tx) => {
    const accountIds = new Map<string, number>();

    for (const spec of SEED_ACCOUNTS) {
      const id = await upsertAccount(tx, spec);
      accountIds.set(spec.email, id);
    }

    const adminId = accountIds.get('admin@kampus.ac.id')!;
    const budiId = accountIds.get('budi@kampus.ac.id')!;
    const sitiId = accountIds.get('siti@kampus.ac.id')!;
    const buSariId = accountIds.get('kantin.sari@kampus.ac.id')!;
    const kopiId = accountIds.get('kantin.kopi@kampus.ac.id')!;

    // Seed kontak sesuai prototype daftar penerima transfer
    await seedContact(tx, budiId, buSariId);
    await seedContact(tx, budiId, kopiId);
    await seedContact(tx, budiId, sitiId);
    await seedContact(tx, sitiId, buSariId);

    // Seed transaksi contoh (idempoten)
    await seedTopUp(
      tx,
      adminId,
      budiId,
      150000,
      'Top up saldo awal semester Budi',
      'seed-topup-budi-001'
    );
    await seedTopUp(
      tx,
      adminId,
      sitiId,
      100000,
      'Top up saldo awal semester Siti',
      'seed-topup-siti-001'
    );
    await seedTransfer(
      tx,
      budiId,
      buSariId,
      25000,
      'Bayar makan siang nasi ayam geprek',
      'seed-transfer-budi-busari-001'
    );
    await seedTransfer(
      tx,
      sitiId,
      kopiId,
      18000,
      'Bayar es kopi susu kampus',
      'seed-transfer-siti-kopi-001'
    );
  });
}
