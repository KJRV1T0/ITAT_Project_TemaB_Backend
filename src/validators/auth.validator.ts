import { z } from 'zod';

export const registerSchema = z.object({
  nama: z.string().trim().min(2, 'Nama minimal 2 karakter').max(120),
  email: z.string().trim().email('Format email tidak valid').max(150).toLowerCase(),
  password: z.string().min(6, 'Password minimal 6 karakter').max(100),
  role: z.enum(['mahasiswa', 'toko']).default('mahasiswa'),
  pin: z
    .string()
    .regex(/^\d{4}$/, 'PIN harus terdiri dari 4 digit angka')
    .optional(),
  profile_picture: z.string().url('URL profile_picture tidak valid').optional()
});

export const loginSchema = z.object({
  email: z.string().trim().email('Format email tidak valid').toLowerCase(),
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
