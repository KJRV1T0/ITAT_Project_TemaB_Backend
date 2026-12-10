import { createDatabaseClient, ensureDatabaseExists } from './client.js';
import { runMigrations, runSeed } from './scripts.js';

async function main(): Promise<void> {
  await ensureDatabaseExists();
  const db = createDatabaseClient();
  try {
    await runMigrations(db);
    await runSeed(db);
    console.log(
      `[seed] Seed data (Database/seed.sql) berhasil dijalankan pada database "${db.databaseName}".`
    );
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error('[seed] Gagal menjalankan seed:', err);
  process.exit(1);
});
