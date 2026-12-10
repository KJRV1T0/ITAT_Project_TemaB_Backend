import { createApp } from './app.js';
import { env } from './config/env.js';
import { createDatabaseClient } from './db/client.js';

async function bootstrap() {
  const db = createDatabaseClient();

  try {
    await db.query('SELECT 1 AS ok');
  } catch (error) {
    console.error(
      `[server] Gagal terhubung ke SQL Server (${env.DB_SERVER} / db: ${db.databaseName}). Pastikan SQL Server berjalan dan jalankan 'npm run db:migrate' & 'npm run db:seed' terlebih dahulu.`
    );
    throw error;
  }

  const app = createApp({ db });

  const server = app.listen(env.PORT, () => {
    console.log(
      `[server] Dompet Digital Kampus API berjalan di http://localhost:${env.PORT} (db: ${db.mode} / ${db.databaseName})`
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
