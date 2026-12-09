import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createDatabaseClient, type DatabaseClient } from './client.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveMigrationPath(): string {
  // Mendukung eksekusi dari src/db/ (tsx) maupun dist/src/db/ (node)
  const fromRoot = path.resolve(process.cwd(), 'db/migrations/001_init.sql');
  return fromRoot;
}

export async function runMigrations(db: DatabaseClient): Promise<void> {
  const migrationPath = resolveMigrationPath();
  let sql: string;
  try {
    sql = await fs.readFile(migrationPath, 'utf-8');
  } catch {
    const fallbackPath = path.resolve(__dirname, '../../db/migrations/001_init.sql');
    sql = await fs.readFile(fallbackPath, 'utf-8');
  }
  await db.exec(sql);
}

async function main(): Promise<void> {
  const db = createDatabaseClient();
  try {
    await runMigrations(db);
    console.log(`[migrate] Migrasi database berhasil dijalankan (mode: ${db.mode}).`);
  } finally {
    await db.close();
  }
}

const isEntryPoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntryPoint) {
  main().catch((err) => {
    console.error('[migrate] Gagal menjalankan migrasi:', err);
    process.exit(1);
  });
}
