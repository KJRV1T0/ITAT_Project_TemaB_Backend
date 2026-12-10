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

  it('dapat mendaftarkan MAHASISWA baru dengan nomor_akun numerik 12 digit & dompet bersaldo 0', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/auth/register')
      .send({
        nama: 'Rina Kusuma',
        email: 'rina@campus.test',
        password: 'Password123!',
        role: 'MAHASISWA',
        pin: '5678'
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.token).toBeTypeOf('string');
    expect(res.body.data.user.role).toBe('MAHASISWA');
    expect(res.body.data.user.nomor_akun).toMatch(/^\d{12}$/);
    expect(res.body.data.user.has_pin).toBe(true);
    expect(res.body.data.dompet.saldo).toBe(0);
  });

  it('menolak registrasi dengan role ADMIN (role publik hanya MAHASISWA/TOKO)', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/auth/register')
      .send({
        nama: 'Fake Admin',
        email: 'fakeadmin@campus.test',
        password: 'Password123!',
        role: 'ADMIN'
      });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('ADMIN login sukses dan memiliki dompet = null (sesuai seed.sql)', async () => {
    const admin = await loginAs(ctx.app, 'admin@campus.test', 'Admin123!');
    expect(admin.user.role).toBe('ADMIN');
    expect(admin.dompet).toBeNull();
  });

  it('menolak login dengan password salah (401)', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({
        email: 'mahasiswa@campus.test',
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

  it('mengembalikan 404 ROUTE_NOT_FOUND untuk endpoint /api/v1/* yang tidak ada', async () => {
    const res = await request(ctx.app).get('/api/v1/route-tidak-ada');
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('ROUTE_NOT_FOUND');
  });

  it('memblokir MAHASISWA & TOKO mengakses seluruh endpoint ADMIN (403 Forbidden)', async () => {
    const mhs = await loginAs(ctx.app, 'mahasiswa@campus.test', 'User123!');
    const kantin = await loginAs(ctx.app, 'kantin@campus.test', 'User123!');

    const adminEndpoints = [
      {
        method: 'post' as const,
        path: '/api/v1/admin/topup',
        body: { nomor_akun_penerima: '519273640812', jumlah: 10000 }
      },
      { method: 'get' as const, path: '/api/v1/admin/accounts' },
      { method: 'get' as const, path: '/api/v1/admin/transactions' },
      {
        method: 'get' as const,
        path: `/api/v1/admin/accounts/${mhs.user.id_akun}/transactions`
      },
      { method: 'get' as const, path: '/api/v1/admin/summary' }
    ];

    for (const actor of [mhs, kantin]) {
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
    const mhs = await loginAs(ctx.app, 'mahasiswa@campus.test', 'User123!');

    // Daftar user baru (bukan pengirim maupun penerima invoice seed)
    const regRes = await request(ctx.app)
      .post('/api/v1/auth/register')
      .send({
        nama: 'Budi Kedua',
        email: 'budi2@campus.test',
        password: 'User123!',
        role: 'MAHASISWA',
        pin: '1234'
      });
    expect(regRes.status).toBe(201);
    const otherToken = regRes.body.data.token as string;

    const mhsInvRes = await request(ctx.app)
      .get('/api/v1/invoices')
      .set('Authorization', `Bearer ${mhs.token}`);
    expect(mhsInvRes.status).toBe(200);
    expect(mhsInvRes.body.data.items.length).toBeGreaterThanOrEqual(1);

    const invoiceId = mhsInvRes.body.data.items[0].id_invoice;

    const forbiddenRead = await request(ctx.app)
      .get(`/api/v1/invoices/${invoiceId}`)
      .set('Authorization', `Bearer ${otherToken}`);

    expect(forbiddenRead.status).toBe(403);
    expect(forbiddenRead.body.error.code).toBe('INVOICE_FORBIDDEN');
  });

  it('mendukung atur PIN baru dan verifikasi PIN (benar 200, salah 403)', async () => {
    const mhs = await loginAs(ctx.app, 'mahasiswa@campus.test', 'User123!');

    const okRes = await request(ctx.app)
      .post('/api/v1/auth/verify-pin')
      .set('Authorization', `Bearer ${mhs.token}`)
      .send({ pin: '1234' });
    expect(okRes.status).toBe(200);
    expect(okRes.body.data.valid).toBe(true);

    const wrongRes = await request(ctx.app)
      .post('/api/v1/auth/verify-pin')
      .set('Authorization', `Bearer ${mhs.token}`)
      .send({ pin: '9999' });
    expect(wrongRes.status).toBe(403);
    expect(wrongRes.body.error.code).toBe('INVALID_PIN');

    const updateRes = await request(ctx.app)
      .put('/api/v1/auth/pin')
      .set('Authorization', `Bearer ${mhs.token}`)
      .send({ current_pin: '1234', pin: '4321' });
    expect(updateRes.status).toBe(200);

    const verifyNew = await request(ctx.app)
      .post('/api/v1/auth/verify-pin')
      .set('Authorization', `Bearer ${mhs.token}`)
      .send({ pin: '4321' });
    expect(verifyNew.status).toBe(200);
  });
});
