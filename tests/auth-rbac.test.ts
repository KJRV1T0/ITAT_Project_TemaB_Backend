import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, loginAs, type TestContext } from './helpers/testApp.js';

describe('Autentikasi, PIN & Role-Based Access Control (RBAC)', () => {
  let ctx: TestContext;

  beforeEach(async () => {
    ctx = await createTestContext();
  });

  afterEach(async () => {
    await ctx.cleanup();
  });

  it('dapat mendaftarkan mahasiswa baru dan otomatis membuat dompet bersaldo 0', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/auth/register')
      .send({
        nama: 'Rina Kusuma',
        email: 'rina@kampus.ac.id',
        password: 'Password123!',
        role: 'mahasiswa',
        pin: '5678'
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.token).toBeTypeOf('string');
    expect(res.body.data.user.role).toBe('mahasiswa');
    expect(res.body.data.user.nomor_akun).toMatch(/^MHS-\d{6}$/);
    expect(res.body.data.user.has_pin).toBe(true);
    expect(res.body.data.dompet.saldo).toBe(0);
  });

  it('menolak registrasi dengan role admin (role publik hanya mahasiswa/toko)', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/auth/register')
      .send({
        nama: 'Fake Admin',
        email: 'fakeadmin@kampus.ac.id',
        password: 'Password123!',
        role: 'admin'
      });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('menolak login dengan password salah (401)', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({
        email: 'budi@kampus.ac.id',
        password: 'SalahPassword'
      });

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('menolak akses endpoint terproteksi tanpa token (401)', async () => {
    const res = await request(ctx.app).get('/api/v1/wallet');
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it('memblokir mahasiswa & toko mengakses seluruh endpoint admin (403 Forbidden)', async () => {
    const budi = await loginAs(ctx.app, 'budi@kampus.ac.id', 'User123!');
    const kantin = await loginAs(ctx.app, 'kantin.sari@kampus.ac.id', 'Toko123!');

    const adminEndpoints = [
      { method: 'post' as const, path: '/api/v1/admin/topup', body: { nomor_akun_penerima: 'MHS-1001', jumlah: 10000 } },
      { method: 'get' as const, path: '/api/v1/admin/accounts' },
      { method: 'get' as const, path: '/api/v1/admin/transactions' },
      { method: 'get' as const, path: `/api/v1/admin/accounts/${budi.user.id_akun}/transactions` },
      { method: 'get' as const, path: '/api/v1/admin/summary' }
    ];

    for (const actor of [budi, kantin]) {
      for (const ep of adminEndpoints) {
        const req = request(ctx.app)[ep.method](ep.path).set(
          'Authorization',
          `Bearer ${actor.token}`
        );
        if (ep.method === 'post') {
          req.set('Idempotency-Key', 'forbidden-topup-test-001').send(ep.body);
        }
        const res = await req;
        expect(res.status).toBe(403);
        expect(res.body.success).toBe(false);
        expect(res.body.error.code).toBe('FORBIDDEN');
      }
    }
  });

  it('menjaga privasi invoice: pengguna lain tidak boleh melihat invoice bukan miliknya (403)', async () => {
    const budi = await loginAs(ctx.app, 'budi@kampus.ac.id', 'User123!');
    const siti = await loginAs(ctx.app, 'siti@kampus.ac.id', 'User123!');

    // Ambil invoice transfer milik Budi (Budi -> Kantin Bu Sari dari seed)
    const budiInvRes = await request(ctx.app)
      .get('/api/v1/invoices')
      .set('Authorization', `Bearer ${budi.token}`);
    expect(budiInvRes.status).toBe(200);

    const transferInvoice = budiInvRes.body.data.items.find(
      (i: { tipe: string }) => i.tipe === 'TRANSFER'
    );
    expect(transferInvoice).toBeDefined();

    // Siti mencoba membuka invoice milik Budi
    const sitiRead = await request(ctx.app)
      .get(`/api/v1/invoices/${transferInvoice.id_invoice}`)
      .set('Authorization', `Bearer ${siti.token}`);

    expect(sitiRead.status).toBe(403);
    expect(sitiRead.body.error.code).toBe('INVOICE_FORBIDDEN');
  });

  it('mendukung atur PIN baru dan verifikasi PIN (benar 200, salah 403)', async () => {
    const budi = await loginAs(ctx.app, 'budi@kampus.ac.id', 'User123!');

    const okRes = await request(ctx.app)
      .post('/api/v1/auth/verify-pin')
      .set('Authorization', `Bearer ${budi.token}`)
      .send({ pin: '1234' });
    expect(okRes.status).toBe(200);
    expect(okRes.body.data.valid).toBe(true);

    const wrongRes = await request(ctx.app)
      .post('/api/v1/auth/verify-pin')
      .set('Authorization', `Bearer ${budi.token}`)
      .send({ pin: '9999' });
    expect(wrongRes.status).toBe(403);
    expect(wrongRes.body.error.code).toBe('INVALID_PIN');

    const updateRes = await request(ctx.app)
      .put('/api/v1/auth/pin')
      .set('Authorization', `Bearer ${budi.token}`)
      .send({ current_pin: '1234', pin: '4321' });
    expect(updateRes.status).toBe(200);

    const verifyNew = await request(ctx.app)
      .post('/api/v1/auth/verify-pin')
      .set('Authorization', `Bearer ${budi.token}`)
      .send({ pin: '4321' });
    expect(verifyNew.status).toBe(200);
  });
});
