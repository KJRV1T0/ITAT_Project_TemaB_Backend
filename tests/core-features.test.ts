import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, loginAs, type TestContext } from './helpers/testApp.js';

describe('Fitur Wajib Dompet Digital Kampus & Validasi Input', () => {
  let ctx: TestContext;

  beforeEach(async () => {
    ctx = await createTestContext();
  });

  afterEach(async () => {
    await ctx.cleanup();
  });

  it('Admin dapat melakukan top up saldo pengguna dan tercatat di transaksi + invoice', async () => {
    const admin = await loginAs(ctx.app, 'admin@kampus.ac.id', 'Admin123!');
    const budi = await loginAs(ctx.app, 'budi@kampus.ac.id', 'User123!');
    const initialSaldo = budi.dompet.saldo;

    const topupRes = await request(ctx.app)
      .post('/api/v1/admin/topup')
      .set('Authorization', `Bearer ${admin.token}`)
      .set('Idempotency-Key', 'test-admin-topup-001')
      .send({
        nomor_akun_penerima: 'MHS-1001',
        jumlah: 50000,
        catatan: 'Top up tunai loket BEM'
      });

    expect(topupRes.status).toBe(201);
    expect(topupRes.body.data.idempotent_replay).toBe(false);
    expect(topupRes.body.data.saldo_penerima).toBe(initialSaldo + 50000);
    expect(topupRes.body.data.transaksi.tipe).toBe('TOP_UP');
    expect(topupRes.body.data.invoice.id_invoice).toBeTypeOf('number');

    const walletRes = await request(ctx.app)
      .get('/api/v1/wallet')
      .set('Authorization', `Bearer ${budi.token}`);
    expect(walletRes.status).toBe(200);
    expect(walletRes.body.data.saldo).toBe(initialSaldo + 50000);
  });

  it('Mahasiswa dapat mencari akun kantin, mengelola kontak, transfer, melihat riwayat & detail invoice', async () => {
    const budi = await loginAs(ctx.app, 'budi@kampus.ac.id', 'User123!');
    const kantin = await loginAs(ctx.app, 'kantin.sari@kampus.ac.id', 'Toko123!');

    // 1. Cari akun kantin
    const searchRes = await request(ctx.app)
      .get('/api/v1/accounts/search?q=Sari&role=toko')
      .set('Authorization', `Bearer ${budi.token}`);
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.data.items.length).toBeGreaterThanOrEqual(1);
    expect(searchRes.body.data.items[0].nomor_akun).toBe('TKO-2001');

    // 2. Cek daftar kontak seed dan tambah kontak baru (Kantin Kopi atau registrasi user baru)
    const contactsRes = await request(ctx.app)
      .get('/api/v1/contacts')
      .set('Authorization', `Bearer ${budi.token}`);
    expect(contactsRes.status).toBe(200);
    expect(contactsRes.body.data.items.length).toBe(3);

    // Hapus lalu tambah lagi satu kontak untuk menguji CRUD kontak
    const targetContact = contactsRes.body.data.items.find(
      (c: { nomor_akun: string }) => c.nomor_akun === 'MHS-1002'
    );
    const delRes = await request(ctx.app)
      .delete(`/api/v1/contacts/${targetContact.id_kontak}`)
      .set('Authorization', `Bearer ${budi.token}`);
    expect(delRes.status).toBe(200);

    const addRes = await request(ctx.app)
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${budi.token}`)
      .send({ nomor_akun: 'MHS-1002' });
    expect(addRes.status).toBe(201);

    // 3. Transfer ke Kantin Bu Sari
    const transferRes = await request(ctx.app)
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${budi.token}`)
      .set('Idempotency-Key', 'test-transfer-budi-kantin-001')
      .send({
        nomor_akun_penerima: 'TKO-2001',
        jumlah: 15000,
        catatan: 'Es teh manis dan bakwan',
        pin: '1234'
      });

    expect(transferRes.status).toBe(201);
    expect(transferRes.body.data.idempotent_replay).toBe(false);
    expect(transferRes.body.data.sisa_saldo).toBe(budi.dompet.saldo - 15000);
    expect(transferRes.body.data.akun_tujuan.nama).toBe('Kantin Bu Sari');

    // Verifikasi saldo kantin bertambah 15.000
    const kantinWalletRes = await request(ctx.app)
      .get('/api/v1/wallet')
      .set('Authorization', `Bearer ${kantin.token}`);
    expect(kantinWalletRes.body.data.saldo).toBe(kantin.dompet.saldo + 15000);

    // 4. Riwayat transaksi & filter tanggal kalender hari ini (UTC)
    const todayUtc = new Date().toISOString().slice(0, 10);
    const historyRes = await request(ctx.app)
      .get(`/api/v1/transactions?date=${todayUtc}&direction=out`)
      .set('Authorization', `Bearer ${budi.token}`);
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.data.items.length).toBeGreaterThanOrEqual(1);
    expect(historyRes.body.data.items[0].arah).toBe('KELUAR');

    // 5. Detail invoice sesuai layar Detail Invoice di prototype
    const invoiceId = transferRes.body.data.invoice.id_invoice;
    const invDetailRes = await request(ctx.app)
      .get(`/api/v1/invoices/${invoiceId}`)
      .set('Authorization', `Bearer ${budi.token}`);
    expect(invDetailRes.status).toBe(200);
    expect(invDetailRes.body.data.status_label).toBe('Transaction successful');
    expect(invDetailRes.body.data.nominal_transfer).toBe(15000);
    expect(invDetailRes.body.data.nama_penerima).toBe('Kantin Bu Sari');
    expect(invDetailRes.body.data.nomor_rekening_penerima).toBe('TKO-2001');
  });

  it('Admin dapat melihat semua transaksi, filter Toko vs User, dan ringkasan sistem', async () => {
    const admin = await loginAs(ctx.app, 'admin@kampus.ac.id', 'Admin123!');

    const allTrx = await request(ctx.app)
      .get('/api/v1/admin/transactions')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(allTrx.status).toBe(200);
    expect(allTrx.body.data.items.length).toBe(4); // 2 topup + 2 transfer seed

    const tokoTrx = await request(ctx.app)
      .get('/api/v1/admin/transactions?role=toko')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(tokoTrx.status).toBe(200);
    expect(tokoTrx.body.data.items.length).toBe(2);

    const accountsRes = await request(ctx.app)
      .get('/api/v1/admin/accounts?role=toko')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(accountsRes.status).toBe(200);
    expect(accountsRes.body.data.items.length).toBe(2);

    const tokoId = accountsRes.body.data.items[0].id_akun;
    const drillDown = await request(ctx.app)
      .get(`/api/v1/admin/accounts/${tokoId}/transactions`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(drillDown.status).toBe(200);
    expect(drillDown.body.data.akun.id_akun).toBe(tokoId);

    const summary = await request(ctx.app)
      .get('/api/v1/admin/summary')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(summary.status).toBe(200);
    expect(summary.body.data.total_saldo_beredar).toBe(250000);
    expect(summary.body.data.transaksi.total_jumlah).toBe(4);
  });

  it('memvalidasi input yang tidak valid dengan status code 400', async () => {
    const budi = await loginAs(ctx.app, 'budi@kampus.ac.id', 'User123!');

    // Tanpa Idempotency-Key
    const noKey = await request(ctx.app)
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${budi.token}`)
      .send({ nomor_akun_penerima: 'TKO-2001', jumlah: 5000, pin: '1234' });
    expect(noKey.status).toBe(400);
    expect(noKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    // Nominal negatif / nol
    const negAmount = await request(ctx.app)
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${budi.token}`)
      .set('Idempotency-Key', 'invalid-amount-test-001')
      .send({ nomor_akun_penerima: 'TKO-2001', jumlah: -5000, pin: '1234' });
    expect(negAmount.status).toBe(400);
    expect(negAmount.body.error.code).toBe('VALIDATION_ERROR');

    // Transfer ke diri sendiri
    const selfTransfer = await request(ctx.app)
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${budi.token}`)
      .set('Idempotency-Key', 'self-transfer-test-001')
      .send({ nomor_akun_penerima: 'MHS-1001', jumlah: 5000, pin: '1234' });
    expect(selfTransfer.status).toBe(400);
    expect(selfTransfer.body.error.code).toBe('SELF_TRANSFER_NOT_ALLOWED');
  });
});
