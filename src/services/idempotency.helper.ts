import type { QueryExecutor } from '../db/client.js';
import { BadRequestError, ConflictError } from '../errors/AppError.js';
import type { TransactionStatus, TransactionType, UserRole } from '../types/domain.js';

export function resolveIdempotencyKey(
  headerValue: string | string[] | undefined,
  bodyValue?: string
): string {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  const candidate = (raw ?? bodyValue ?? '').trim();
  if (candidate.length < 8 || candidate.length > 128) {
    throw BadRequestError(
      'Header Idempotency-Key wajib diisi (minimal 8 karakter, maksimal 128 karakter) untuk mencegah transaksi ganda.',
      'IDEMPOTENCY_KEY_REQUIRED'
    );
  }
  return candidate;
}

export interface StoredTransactionWithInvoice {
  id_transaksi: number;
  id_pengirim: number | null;
  id_penerima: number;
  dibuat_oleh: number;
  tipe: TransactionType;
  jumlah: string | number;
  idempotency_key: string;
  request_hash: string;
  status: TransactionStatus;
  catatan: string | null;
  waktu_transaksi: string | Date;
  id_invoice: number;
  invoice_dibuat_pada: string | Date;
  penerima_nama: string;
  penerima_nomor_akun: string;
  penerima_role: UserRole;
  pengirim_nama: string | null;
  pengirim_nomor_akun: string | null;
}

export async function findTransactionByIdempotencyKey(
  executor: QueryExecutor,
  idempotencyKey: string
): Promise<StoredTransactionWithInvoice | null> {
  const res = await executor.query<StoredTransactionWithInvoice>(
    `SELECT t.*,
            i.id_invoice,
            i.dibuat_pada AS invoice_dibuat_pada,
            penerima.nama AS penerima_nama,
            penerima.nomor_akun AS penerima_nomor_akun,
            penerima.role AS penerima_role,
            pengirim.nama AS pengirim_nama,
            pengirim.nomor_akun AS pengirim_nomor_akun
     FROM transaksi t
     JOIN invoice i ON i.id_transaksi = t.id_transaksi
     JOIN akun penerima ON penerima.id_akun = t.id_penerima
     LEFT JOIN akun pengirim ON pengirim.id_akun = t.id_pengirim
     WHERE t.idempotency_key = $1`,
    [idempotencyKey]
  );
  return res.rows[0] ?? null;
}

export function assertIdempotencyMatch(
  existing: StoredTransactionWithInvoice,
  actorId: number,
  requestHash: string
): void {
  if (Number(existing.dibuat_oleh) !== actorId || existing.request_hash !== requestHash) {
    throw ConflictError(
      'Idempotency-Key sudah pernah digunakan untuk request yang berbeda.',
      'IDEMPOTENCY_KEY_CONFLICT'
    );
  }
}

export function isPgUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === '23505';
}
