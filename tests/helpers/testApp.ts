import type { Express } from 'express';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import {
  createDatabaseClient,
  ensureDatabaseExists,
  type DatabaseClient
} from '../../src/db/client.js';
import { runMigrations, runReset, runSeed } from '../../src/db/scripts.js';
import type { TransferHooks } from '../../src/types/domain.js';

export interface TestContext {
  app: Express;
  db: DatabaseClient;
  cleanup: () => Promise<void>;
}

let dbInitialized = false;

export async function createTestContext(
  transferHooks?: TransferHooks
): Promise<TestContext> {
  const testDbName = env.TEST_DB_NAME;
  if (!dbInitialized) {
    await ensureDatabaseExists({ database: testDbName });
    dbInitialized = true;
  }

  const db = createDatabaseClient({ database: testDbName });

  await runReset(db);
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
    throw new Error(
      `Login gagal untuk ${email}: ${res.status} ${JSON.stringify(res.body)}`
    );
  }

  return res.body.data as {
    token: string;
    user: {
      id_akun: number;
      nama: string;
      email: string;
      nomor_akun: string;
      role: 'ADMIN' | 'MAHASISWA' | 'TOKO';
    };
    dompet: {
      id_dompet: number;
      saldo: number;
    } | null;
  };
}
