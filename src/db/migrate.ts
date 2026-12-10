import { createDatabaseClient, ensureDatabaseExists } from './client.js';
import { runMigrations } from './scripts.js';

async function main(): Promise<void> {
  await ensureDatabaseExists();
  const db = createDatabaseClient();
  try {
    await runMigrations(db);
    console.log(
      `[migrate] Skema & stored procedures SQL Server berhasil diterapkan pada database "${db.databaseName}".`
    );
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error('[migrate] Gagal menjalankan migrasi:', err);
  process.exit(1);
});
