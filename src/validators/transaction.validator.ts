import { z } from 'zod';

const dateOnlyRegex = /^\d{4}-\d{2}-\d{2}$/;

const optionalTipeSchema = z
  .string()
  .trim()
  .transform((v) => {
    const upper = v.toUpperCase();
    return upper === 'TOP_UP' ? 'TOPUP' : upper;
  })
  .pipe(z.enum(['TOPUP', 'TRANSFER']))
  .optional();

const optionalRoleSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(z.enum(['ADMIN', 'MAHASISWA', 'TOKO']))
  .optional();

const optionalNonAdminRoleSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(z.enum(['MAHASISWA', 'TOKO']))
  .optional();

const optionalStatusSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(z.enum(['SUCCESS', 'FAILED']))
  .optional();

const nominalAmountSchema = z
  .number({ invalid_type_error: 'Nominal harus berupa angka' })
  .finite('Nominal tidak valid')
  .positive('Nominal harus lebih dari 0')
  .max(100_000_000, 'Nominal melebihi batas maksimum per transaksi')
  .refine((val) => Math.round(val * 100) === val * 100, {
    message: 'Nominal maksimal 2 angka di belakang koma'
  });

export const createTransferSchema = z
  .object({
    id_penerima: z.coerce.number().int().positive().optional(),
    nomor_akun_penerima: z.string().trim().min(3).max(100).optional(),
    jumlah: nominalAmountSchema,
    catatan: z.string().trim().max(200).optional(),
    pin: z
      .string()
      .regex(/^\d{4}$/, 'PIN harus terdiri dari 4 digit angka')
      .optional(),
    idempotency_key: z.string().trim().min(8).max(100).optional()
  })
  .refine(
    (data) => data.id_penerima !== undefined || data.nomor_akun_penerima !== undefined,
    {
      message: 'Tujuan transfer wajib diisi (id_penerima atau nomor_akun_penerima).'
    }
  );

export const adminTopUpSchema = z
  .object({
    id_penerima: z.coerce.number().int().positive().optional(),
    nomor_akun_penerima: z.string().trim().min(3).max(100).optional(),
    jumlah: nominalAmountSchema,
    catatan: z.string().trim().max(200).optional(),
    idempotency_key: z.string().trim().min(8).max(100).optional()
  })
  .refine(
    (data) => data.id_penerima !== undefined || data.nomor_akun_penerima !== undefined,
    {
      message: 'Target akun top up wajib diisi (id_penerima atau nomor_akun_penerima).'
    }
  );

export const userTransactionsQuerySchema = z.object({
  date: z.string().regex(dateOnlyRegex, 'Format date harus YYYY-MM-DD').optional(),
  start_date: z
    .string()
    .regex(dateOnlyRegex, 'Format start_date harus YYYY-MM-DD')
    .optional(),
  end_date: z
    .string()
    .regex(dateOnlyRegex, 'Format end_date harus YYYY-MM-DD')
    .optional(),
  tipe: optionalTipeSchema,
  direction: z.enum(['in', 'out', 'all']).default('all'),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0)
});

export const invoiceIdParamSchema = z.object({
  idInvoice: z.coerce.number().int().positive('idInvoice harus berupa angka positif')
});

export const adminAccountsQuerySchema = z.object({
  role: optionalRoleSchema,
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0)
});

export const adminTransactionsQuerySchema = z.object({
  role: optionalNonAdminRoleSchema,
  tipe: optionalTipeSchema,
  status: optionalStatusSchema,
  id_akun: z.coerce.number().int().positive().optional(),
  date: z.string().regex(dateOnlyRegex, 'Format date harus YYYY-MM-DD').optional(),
  start_date: z
    .string()
    .regex(dateOnlyRegex, 'Format start_date harus YYYY-MM-DD')
    .optional(),
  end_date: z
    .string()
    .regex(dateOnlyRegex, 'Format end_date harus YYYY-MM-DD')
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).default(0)
});

export const adminAccountIdParamSchema = z.object({
  idAkun: z.coerce.number().int().positive('idAkun harus berupa angka positif')
});
