import { createApp } from './app.js';
import { env } from './config/env.js';
import { createDatabaseClient } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { runSeed } from './db/seedRunner.js';

async function bootstrap() {
  const db = createDatabaseClient();

  // Pastikan skema siap saat mode PGlite lokal atau development
  if (db.mode === 'pglite') {
    await runMigrations(db);
    await runSeed(db);
  }

  const app = createApp({ db });

  const server = app.listen(env.PORT, () => {
    console.log(
      `[server] Dompet Digital Kampus API berjalan di http://localhost:${env.PORT} (db: ${db.mode})`
    );
    console.log(`[server] Swagger UI tersedia di http://localhost:${env.PORT}/api-docs`);
  });

  server.on('error', async (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(
        `[server] Port ${env.PORT} sudah digunakan oleh proses lain. Tutup server lama terlebih dahulu atau ubah PORT di file .env.`
      );
    } else {
      console.error('[server] Server error:', err);
    }
    await db.close().catch(() => undefined);
    process.exit(1);
  });

  let isShuttingDown = false;
  const shutdown = async (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`\n[server] Menerima ${signal}, menutup server...`);
    server.close(async () => {
      await db.close().catch(() => undefined);
      process.exit(0);
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((error) => {
  console.error('[server] Gagal memulai aplikasi:', error);
  process.exit(1);
});
