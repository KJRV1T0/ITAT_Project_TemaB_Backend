import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z
    .string()
    .default('postgresql://postgres:postgres@localhost:5432/dompet_kampus'),
  USE_PGLITE: z
    .string()
    .optional()
    .transform((val) => val === 'true'),
  PGLITE_DATA_DIR: z.string().default('.pglite-data'),
  JWT_SECRET: z
    .string()
    .min(16, 'JWT_SECRET minimal 16 karakter')
    .default('itat_dompet_kampus_local_dev_secret_key_2026'),
  JWT_EXPIRES_IN: z.string().default('1d'),
  CORS_ORIGIN: z.string().default('*'),
  RATE_LIMIT_ENABLED: z
    .string()
    .optional()
    .transform((val) => val !== 'false')
});

export type AppEnv = z.infer<typeof envSchema>;

export function loadEnv(): AppEnv {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ');
    throw new Error(`Konfigurasi environment tidak valid: ${issues}`);
  }
  return parsed.data;
}

export const env = loadEnv();
