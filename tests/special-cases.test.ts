import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestContext, loginAs, type TestContext } from './helpers/testApp.js';

describe('Kasus Khusus Tema B: Klik Dua Kali, Saldo Tidak Minus, & Kegagalan di Tengah Transfer (SQL Server)', () => {
  let ctx: TestContext | null = null;

  afterEach(async () => {
    if (ctx) {
      await ctx.cleanup();
      ctx = null;
    }
  });

  it('Test 1 (Sequential Double-Click): Request pembayaran sama dikirim 2x berurutan -> saldo hanya terpotong 1x', async () => {
    ctx = await createTestContext();
    const mhs = await loginAs(ctx.app, 'mahasiswa@campus.test', 'User123!');
    const kantin = await loginAs(ctx.app, 'kantin@campus.test', 'User123!');

    const saldoAwalMhs = mhs.dompet!.saldo; // 75.000
    const saldoAwalKantin = kantin.dompet!.saldo; // 75.000
    const nominalBayar = 20000;
    const idempotencyKey = 'double-click-seq-kantin-001';

    const payload = {
      nomor_akun_penerima: '620481739550',
      jumlah: nominalBayar,
      catatan: 'Bayar ayam penyet kantin',
      pin: '1234'
    };

    // Request ke-1 (klik tombol Bayar pertama)
    const firstRes = await request(ctx.app)
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${mhs.token}`)
      .set('Idempotency-Key', idempotencyKey)
      .send(payload);

    expect(firstRes.status).toBe(201);
    expect(firstRes.body.data.idempotent_replay).toBe(false);
    expect(firstRes.body.data.sisa_saldo).toBe(saldoAwalMhs - nominalBayar);

    // Request ke-2 (klik kedua / retry akibat sinyal kantin lemah)
    const secondRes = await request(ctx.app)
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${mhs.token}`)
      .set('Idempotency-Key', idempotencyKey)
      .send(payload);

    expect(secondRes.status).toBe(200);
    expect(secondRes.body.data.idempotent_replay).toBe(true);
    expect(secondRes.body.data.transaksi.id_transaksi).toBe(
      firstRes.body.data.transaksi.id_transaksi
    );
    expect(secondRes.body.data.invoice.id_invoice).toBe(
      firstRes.body.data.invoice.id_invoice
    );

    // Verifikasi saldo di DB: hanya terpotong 1x
    const mhsWallet = await request(ctx.app)
      .get('/api/v1/wallet')
      .set('Authorization', `Bearer ${mhs.token}`);
    const kantinWallet = await request(ctx.app)
      .get('/api/v1/wallet')
      .set('Authorization', `Bearer ${kantin.token}`);

    expect(mhsWallet.body.data.saldo).toBe(saldoAwalMhs - nominalBayar);
    expect(kantinWallet.body.data.saldo).toBe(saldoAwalKantin + nominalBayar);

    // Verifikasi hanya 1 row transaksi yang tercipta untuk key tersebut
    const countRes = await ctx.db.query<{ cnt: number }>(
      'SELECT COUNT(*) AS cnt FROM transaksi WHERE idempotency_key = @key',
      { key: idempotencyKey }
    );
    expect(Number(countRes.rows[0].cnt)).toBe(1);
  });

  it('Test 2 (Concurrent Double-Click): 5 request pembayaran identik dikirim bersamaan (Promise.all) ke usp_transfer -> saldo terpotong 1x', async () => {
    ctx = await createTestContext();
    const mhs = await loginAs(ctx.app, 'mahasiswa@campus.test', 'User123!');
    const kantin = await loginAs(ctx.app, 'kantin@campus.test', 'User123!');

    const saldoAwalMhs = mhs.dompet!.saldo;
    const saldoAwalKantin = kantin.dompet!.saldo;
    const nominalBayar = 30000;
    const idempotencyKey = 'double-click-concurrent-001';

    const payload = {
      nomor_akun_penerima: '620481739550',
      jumlah: nominalBayar,
      catatan: 'Bayar soto dan jus (sinyal lemah)',
      pin: '1234'
    };

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(ctx.app)
          .post('/api/v1/transfers')
          .set('Authorization', `Bearer ${mhs.token}`)
          .set('Idempotency-Key', idempotencyKey)
          .send(payload)
      )
    );

    const createdCount = responses.filter((r) => r.status === 201).length;
    const replayCount = responses.filter((r) => r.status === 200).length;

    expect(createdCount).toBe(1);
    expect(replayCount).toBe(4);

    const transactionIds = new Set(
      responses.map((r) => r.body.data.transaksi.id_transaksi)
    );
    expect(transactionIds.size).toBe(1);

    const mhsWallet = await request(ctx.app)
      .get('/api/v1/wallet')
      .set('Authorization', `Bearer ${mhs.token}`);
    const kantinWallet = await request(ctx.app)
      .get('/api/v1/wallet')
      .set('Authorization', `Bearer ${kantin.token}`);

    expect(mhsWallet.body.data.saldo).toBe(saldoAwalMhs - nominalBayar);
    expect(kantinWallet.body.data.saldo).toBe(saldoAwalKantin + nominalBayar);
  });

  it('Test 3: Idempotency-Key yang sama dengan nominal/tujuan berbeda ditolak 409 Conflict', async () => {
    ctx = await createTestContext();
    const mhs = await loginAs(ctx.app, 'mahasiswa@campus.test', 'User123!');
    const key = 'reused-key-diff-payload-001';

    const first = await request(ctx.app)
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${mhs.token}`)
      .set('Idempotency-Key', key)
      .send({
        nomor_akun_penerima: '620481739550',
        jumlah: 10000,
        pin: '1234'
      });
    expect(first.status).toBe(201);

    const conflict = await request(ctx.app)
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${mhs.token}`)
      .set('Idempotency-Key', key)
      .send({
        nomor_akun_penerima: '620481739550',
        jumlah: 60000,
        pin: '1234'
      });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('IDEMPOTENCY_KEY_CONFLICT');
  });

  it('Test 4: Admin Top-Up double-click dengan Idempotency-Key sama hanya menambah saldo 1x', async () => {
    ctx = await createTestContext();
    const admin = await loginAs(ctx.app, 'admin@campus.test', 'Admin123!');
    const mhs = await loginAs(ctx.app, 'mahasiswa@campus.test', 'User123!');
    const key = 'admin-topup-double-click-001';

    const [r1, r2] = await Promise.all([
      request(ctx.app)
        .post('/api/v1/admin/topup')
        .set('Authorization', `Bearer ${admin.token}`)
        .set('Idempotency-Key', key)
        .send({ nomor_akun_penerima: '519273640812', jumlah: 50000 }),
      request(ctx.app)
        .post('/api/v1/admin/topup')
        .set('Authorization', `Bearer ${admin.token}`)
        .set('Idempotency-Key', key)
        .send({ nomor_akun_penerima: '519273640812', jumlah: 50000 })
    ]);

    expect([r1.status, r2.status].sort()).toEqual([200, 201]);

    const mhsWallet = await request(ctx.app)
      .get('/api/v1/wallet')
      .set('Authorization', `Bearer ${mhs.token}`);
    expect(mhsWallet.body.data.saldo).toBe(mhs.dompet!.saldo + 50000);
  });

  it('Test 5: Saldo tidak boleh minus (422) meskipun dikirim 2 transfer berbeda secara bersamaan', async () => {
    ctx = await createTestContext();
    const mhs = await loginAs(ctx.app, 'mahasiswa@campus.test', 'User123!');
    // Saldo awal Mahasiswa = 75.000. Kirim 2 request berbeda masing-masing 50.000 bersamaan.
    expect(mhs.dompet!.saldo).toBe(75000);

    const [resA, resB] = await Promise.all([
      request(ctx.app)
        .post('/api/v1/transfers')
        .set('Authorization', `Bearer ${mhs.token}`)
        .set('Idempotency-Key', 'race-balance-001')
        .send({ nomor_akun_penerima: '620481739550', jumlah: 50000, pin: '1234' }),
      request(ctx.app)
        .post('/api/v1/transfers')
        .set('Authorization', `Bearer ${mhs.token}`)
        .set('Idempotency-Key', 'race-balance-002')
        .send({ nomor_akun_penerima: '620481739550', jumlah: 50000, pin: '1234' })
    ]);

    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual([201, 422]);

    const mhsWallet = await request(ctx.app)
      .get('/api/v1/wallet')
      .set('Authorization', `Bearer ${mhs.token}`);
    expect(mhsWallet.body.data.saldo).toBe(25000);
    expect(mhsWallet.body.data.saldo).toBeGreaterThanOrEqual(0);
  });

  it('Test 6 (Transfer Gagal di Tengah Jalan): Error setelah debit pengirim sebelum kredit penerima -> ROLLBACK, saldo tidak berubah', async () => {
    let shouldFailMidTransfer = true;

    ctx = await createTestContext({
      afterSenderDebit: async () => {
        if (shouldFailMidTransfer) {
          throw new Error('SIMULATED_MID_TRANSFER_FAILURE_BEFORE_CREDIT');
        }
      }
    });

    const mhs = await loginAs(ctx.app, 'mahasiswa@campus.test', 'User123!');
    const kantin = await loginAs(ctx.app, 'kantin@campus.test', 'User123!');

    const saldoAwalMhs = mhs.dompet!.saldo;
    const saldoAwalKantin = kantin.dompet!.saldo;
    const key = 'mid-transfer-failure-001';

    // Eksekusi transfer yang gagal tepat setelah saldo pengirim terpotong
    const failedRes = await request(ctx.app)
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${mhs.token}`)
      .set('Idempotency-Key', key)
      .send({
        nomor_akun_penerima: '620481739550',
        jumlah: 40000,
        catatan: 'Uji kegagalan di tengah transfer',
        pin: '1234'
      });

    expect(failedRes.status).toBe(500);
    expect(failedRes.body.success).toBe(false);

    // Pastikan saldo pengirim KEMBALI UTUH (tidak berubah) dan saldo penerima tidak berubah
    const mhsAfterFail = await request(ctx.app)
      .get('/api/v1/wallet')
      .set('Authorization', `Bearer ${mhs.token}`);
    const kantinAfterFail = await request(ctx.app)
      .get('/api/v1/wallet')
      .set('Authorization', `Bearer ${kantin.token}`);

    expect(mhsAfterFail.body.data.saldo).toBe(saldoAwalMhs);
    expect(kantinAfterFail.body.data.saldo).toBe(saldoAwalKantin);

    // Pastikan tidak ada transaksi/invoice menggantung untuk key yang di-rollback
    const trxCountAfterFail = await ctx.db.query<{ cnt: number }>(
      'SELECT COUNT(*) AS cnt FROM transaksi WHERE idempotency_key = @key',
      { key }
    );
    expect(Number(trxCountAfterFail.rows[0].cnt)).toBe(0);

    // Bonus verifikasi: jika sistem pulih dan client me-retry dengan Idempotency-Key yang sama, transfer berhasil normal!
    shouldFailMidTransfer = false;
    const retryRes = await request(ctx.app)
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${mhs.token}`)
      .set('Idempotency-Key', key)
      .send({
        nomor_akun_penerima: '620481739550',
        jumlah: 40000,
        catatan: 'Uji kegagalan di tengah transfer',
        pin: '1234'
      });

    expect(retryRes.status).toBe(201);
    expect(retryRes.body.data.sisa_saldo).toBe(saldoAwalMhs - 40000);
  });
});
