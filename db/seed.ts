import { createDatabaseClient } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seedRunner.js';

async function main(): Promise<void> {
  const db = createDatabaseClient();
  try {
    await runMigrations(db);
    await runSeed(db);
    console.log(`[seed] Seed data berhasil dijalankan (mode: ${db.mode}).`);
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error('[seed] Gagal menjalankan seed:', err);
  process.exit(1);
});
