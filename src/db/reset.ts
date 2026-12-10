import { createDatabaseClient, ensureDatabaseExists } from './client.js';
import { runReset } from './scripts.js';

async function main(): Promise<void> {
  await ensureDatabaseExists();
  const db = createDatabaseClient();
  try {
    await runReset(db);
    console.log(
      `[reset] Database "${db.databaseName}" berhasil di-reset (Database/reset.sql).`
    );
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error('[reset] Gagal mereset database:', err);
  process.exit(1);
});
