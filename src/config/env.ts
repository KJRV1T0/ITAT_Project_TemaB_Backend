import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const boolFromEnv = (defaultVal: boolean) =>
  z
    .string()
    .optional()
    .transform((val) => {
      if (val === undefined) return defaultVal;
      return val.toLowerCase() === 'true';
    });

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DB_AUTH_MODE: z.enum(['windows', 'sql']).default('windows'),
  DB_SERVER: z.string().min(1).default('.\\SQLEXPRESS'),
  DB_PORT: z.coerce.number().int().positive().default(1433),
  DB_NAME: z
    .string()
    .regex(/^[A-Za-z0-9_]+$/, 'DB_NAME hanya boleh huruf, angka, dan underscore')
    .default('dompet_kampus'),
  TEST_DB_NAME: z
    .string()
    .regex(/^[A-Za-z0-9_]+$/, 'TEST_DB_NAME hanya boleh huruf, angka, dan underscore')
    .default('dompet_kampus_test'),
  DB_ODBC_DRIVER: z.string().default('ODBC Driver 18 for SQL Server'),
  DB_USER: z.string().default('sa'),
  DB_PASSWORD: z.string().default(''),
  DB_ENCRYPT: boolFromEnv(false),
  DB_TRUST_SERVER_CERTIFICATE: boolFromEnv(true),
  JWT_SECRET: z.string().optional(),
  JWT_EXPIRES_IN: z.string().default('1d'),
  CORS_ORIGIN: z.string().default('*'),
  RATE_LIMIT_ENABLED: z
    .string()
    .optional()
    .transform((val) => val !== 'false')
});

export type AppEnv = Omit<z.infer<typeof envSchema>, 'JWT_SECRET'> & {
  JWT_SECRET: string;
};

export function loadEnv(): AppEnv {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ');
    throw new Error(`Konfigurasi environment tidak valid: ${issues}`);
  }

  const jwtSecret =
    parsed.data.JWT_SECRET ??
    (parsed.data.NODE_ENV === 'test'
      ? 'test_only_jwt_secret_key_for_vitest_suite'
      : '');

  if (jwtSecret.length < 16) {
    throw new Error(
      'Konfigurasi environment tidak valid: JWT_SECRET wajib diisi minimal 16 karakter pada file .env'
    );
  }

  return {
    ...parsed.data,
    JWT_SECRET: jwtSecret
  };
}

export const env = loadEnv();
