import { z } from 'zod';

const dateOnlyRegex = /^\d{4}-\d{2}-\d{2}$/;

export const createTransferSchema = z
  .object({
    id_penerima: z.coerce.number().int().positive().optional(),
    nomor_akun_penerima: z.string().trim().min(3).max(32).optional(),
    jumlah: z
      .number({ invalid_type_error: 'Jumlah transfer harus berupa angka bulat' })
      .int('Jumlah transfer harus bilangan bulat (Rupiah)')
      .positive('Jumlah transfer harus lebih dari 0')
      .max(100_000_000, 'Nominal transfer melebihi batas maksimum per transaksi'),
    catatan: z.string().trim().max(255).optional(),
    pin: z
      .string()
      .regex(/^\d{4}$/, 'PIN harus terdiri dari 4 digit angka')
      .optional(),
    idempotency_key: z.string().trim().min(8).max(128).optional()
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
    nomor_akun_penerima: z.string().trim().min(3).max(32).optional(),
    jumlah: z
      .number({ invalid_type_error: 'Jumlah top up harus berupa angka bulat' })
      .int('Jumlah top up harus bilangan bulat (Rupiah)')
      .positive('Jumlah top up harus lebih dari 0')
      .max(100_000_000, 'Nominal top up melebihi batas maksimum'),
    catatan: z.string().trim().max(255).optional(),
    idempotency_key: z.string().trim().min(8).max(128).optional()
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
  tipe: z.enum(['TOP_UP', 'TRANSFER']).optional(),
  direction: z.enum(['in', 'out', 'all']).default('all'),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0)
});

export const invoiceIdParamSchema = z.object({
  idInvoice: z.coerce.number().int().positive('idInvoice harus berupa angka positif')
});

export const adminAccountsQuerySchema = z.object({
  role: z.enum(['admin', 'mahasiswa', 'toko']).optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0)
});

export const adminTransactionsQuerySchema = z.object({
  role: z.enum(['mahasiswa', 'toko']).optional(),
  tipe: z.enum(['TOP_UP', 'TRANSFER']).optional(),
  status: z.enum(['PENDING', 'SUCCESS', 'FAILED']).optional(),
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
