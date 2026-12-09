import type { Express } from 'express';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { createDatabaseClient, type DatabaseClient } from '../../src/db/client.js';
import { runMigrations } from '../../src/db/migrate.js';
import { runSeed } from '../../src/db/seedRunner.js';
import type { TransferHooks } from '../../src/types/domain.js';

export interface TestContext {
  app: Express;
  db: DatabaseClient;
  cleanup: () => Promise<void>;
}

export async function createTestContext(
  transferHooks?: TransferHooks
): Promise<TestContext> {
  const testDbUrl = process.env.TEST_DATABASE_URL;
  const db = testDbUrl
    ? createDatabaseClient({ connectionString: testDbUrl, usePglite: false })
    : createDatabaseClient({ inMemory: true });

  if (testDbUrl) {
    await db.exec(
      'DROP TABLE IF EXISTS invoice, transaksi, kontak, dompet, akun CASCADE;'
    );
  }

  await runMigrations(db);
  await runSeed(db);

  const app = createApp({
    db,
    transferHooks,
    enableRateLimit: false
  });

  return {
    app,
    db,
    cleanup: async () => {
      await db.close();
    }
  };
}

export async function loginAs(app: Express, email: string, password: string) {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password });

  if (res.status !== 200) {
    throw new Error(`Login gagal untuk ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  }

  return res.body.data as {
    token: string;
    user: {
      id_akun: number;
      nama: string;
      email: string;
      nomor_akun: string;
      role: 'admin' | 'mahasiswa' | 'toko';
    };
    dompet: {
      id_dompet: number;
      saldo: number;
    };
  };
}
