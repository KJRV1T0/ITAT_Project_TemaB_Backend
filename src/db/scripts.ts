import fs from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseClient } from './client.js';

async function readDatabaseSqlFile(filename: string): Promise<string> {
  const filePath = path.resolve(process.cwd(), 'Database', filename);
  return fs.readFile(filePath, 'utf-8');
}

export async function runReset(db: DatabaseClient): Promise<void> {
  const resetSql = await readDatabaseSqlFile('reset.sql');
  await db.execBatch(resetSql);
}

export async function runMigrations(db: DatabaseClient): Promise<void> {
  const tableCheck = await db.query<{ obj_id: number | null }>(
    "SELECT OBJECT_ID('dbo.akun', 'U') AS obj_id"
  );
  if (!tableCheck.rows[0]?.obj_id) {
    const initSql = await readDatabaseSqlFile('001_init.sql');
    await db.execBatch(initSql);
  }

  const procSql = await readDatabaseSqlFile('002_procedures.sql');
  await db.execBatch(procSql);
}

export async function runSeed(db: DatabaseClient): Promise<void> {
  const seedSql = await readDatabaseSqlFile('seed.sql');
  await db.execBatch(seedSql);
}
