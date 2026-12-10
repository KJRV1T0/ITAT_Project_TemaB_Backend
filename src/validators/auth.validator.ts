import { z } from 'zod';

export const registerSchema = z.object({
  nama: z.string().trim().min(2, 'Nama minimal 2 karakter').max(100),
  email: z.string().trim().email('Format email tidak valid').max(254).toLowerCase(),
  password: z.string().min(6, 'Password minimal 6 karakter').max(100),
  role: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(z.enum(['MAHASISWA', 'TOKO']))
    .default('MAHASISWA'),
  pin: z
    .string()
    .regex(/^\d{4}$/, 'PIN harus terdiri dari 4 digit angka')
    .optional(),
  profile_picture: z
    .string()
    .trim()
    .max(255, 'Path/URL profile_picture maksimal 255 karakter')
    .optional()
});

export const loginSchema = z.object({
  email: z.string().trim().email('Format email tidak valid').max(254).toLowerCase(),
  password: z.string().min(1, 'Password wajib diisi')
});

export const setPinSchema = z.object({
  pin: z.string().regex(/^\d{4}$/, 'PIN harus terdiri dari 4 digit angka'),
  current_pin: z
    .string()
    .regex(/^\d{4}$/, 'PIN saat ini harus 4 digit angka')
    .optional()
});

export const verifyPinSchema = z.object({
  pin: z.string().regex(/^\d{4}$/, 'PIN harus terdiri dari 4 digit angka')
});
