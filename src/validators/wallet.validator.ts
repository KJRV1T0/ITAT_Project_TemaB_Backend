import { z } from 'zod';

const optionalUserRoleFilter = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(z.enum(['MAHASISWA', 'TOKO']))
  .optional();

export const searchAccountsQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  role: optionalUserRoleFilter,
  limit: z.coerce.number().int().min(1).max(50).default(20)
});

export const accountIdentifierParamSchema = z.object({
  identifier: z.string().trim().min(1, 'Identifier akun wajib diisi').max(100)
});

export const createContactSchema = z
  .object({
    id_kontak_user: z.coerce.number().int().positive().optional(),
    nomor_akun: z.string().trim().min(3).max(100).optional()
  })
  .refine((data) => data.id_kontak_user !== undefined || data.nomor_akun !== undefined, {
    message: 'Isi id_kontak_user atau nomor_akun target kontak.'
  });

export const deleteContactParamSchema = z.object({
  idKontak: z.coerce.number().int().positive('idKontak harus berupa angka positif')
});
