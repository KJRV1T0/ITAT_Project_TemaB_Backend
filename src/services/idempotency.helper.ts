import { sql, type QueryExecutor } from '../db/client.js';
import { BadRequestError, ConflictError } from '../errors/AppError.js';
import type { TransactionStatus, TransactionType, UserRole } from '../types/domain.js';

export function resolveIdempotencyKey(
  headerValue: string | string[] | undefined,
  bodyValue?: string
): string {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  const candidate = (raw ?? bodyValue ?? '').trim();
  if (candidate.length < 8 || candidate.length > 100) {
    throw BadRequestError(
      'Header Idempotency-Key wajib diisi (minimal 8 karakter, maksimal 100 karakter) untuk mencegah transaksi ganda.',
      'IDEMPOTENCY_KEY_REQUIRED'
    );
  }
  return candidate;
}

export interface StoredTransactionWithInvoice {
  id_transaksi: number | string;
  id_pengirim: number | string | null;
  id_penerima: number | string;
  dibuat_oleh: number | string;
  tipe: TransactionType;
  jumlah: string | number;
  idempotency_key: string;
  request_hash: string;
  status: TransactionStatus;
  catatan: string | null;
  waktu_transaksi: string | Date;
  id_invoice: number | string | null;
  invoice_dibuat_pada: string | Date | null;
  penerima_nama: string;
  penerima_nomor_akun: string;
  penerima_role: UserRole;
  pengirim_nama: string | null;
  pengirim_nomor_akun: string | null;
}

const BASE_TX_SELECT = `
  SELECT t.*,
         i.id_invoice,
         i.dibuat_pada AS invoice_dibuat_pada,
         penerima.nama AS penerima_nama,
         penerima.nomor_akun AS penerima_nomor_akun,
         penerima.role AS penerima_role,
         pengirim.nama AS pengirim_nama,
         pengirim.nomor_akun AS pengirim_nomor_akun
  FROM transaksi t
  LEFT JOIN invoice i ON i.id_transaksi = t.id_transaksi
  INNER JOIN akun penerima ON penerima.id_akun = t.id_penerima
  LEFT JOIN akun pengirim ON pengirim.id_akun = t.id_pengirim
`;

export async function findTransactionById(
  executor: QueryExecutor,
  idTransaksi: number
): Promise<StoredTransactionWithInvoice | null> {
  const res = await executor.query<StoredTransactionWithInvoice>(
    `${BASE_TX_SELECT} WHERE t.id_transaksi = @id_transaksi`,
    { id_transaksi: { type: sql.BigInt, value: idTransaksi } }
  );
  return res.rows[0] ?? null;
}

export async function findTransactionByIdempotencyKey(
  executor: QueryExecutor,
  actorId: number,
  idempotencyKey: string
): Promise<StoredTransactionWithInvoice | null> {
  const res = await executor.query<StoredTransactionWithInvoice>(
    `${BASE_TX_SELECT} WHERE t.dibuat_oleh = @actorId AND t.idempotency_key = @key`,
    {
      actorId: { type: sql.BigInt, value: actorId },
      key: { type: sql.VarChar(100), value: idempotencyKey }
    }
  );
  return res.rows[0] ?? null;
}

export function assertIdempotencyMatch(
  existingHash: string | null | undefined,
  requestHash: string
): void {
  if (existingHash !== requestHash) {
    throw ConflictError(
      'Idempotency-Key sudah pernah digunakan untuk request yang berbeda.',
      'IDEMPOTENCY_KEY_CONFLICT'
    );
  }
}

export function isSqlUniqueViolation(error: unknown): boolean {
  const e = error as {
    number?: number;
    originalError?: { info?: { number?: number }; number?: number };
    precedingErrors?: Array<{ number?: number }>;
  } | null;
  const num =
    e?.number ??
    e?.originalError?.info?.number ??
    e?.originalError?.number ??
    e?.precedingErrors?.[0]?.number;
  return num === 2601 || num === 2627;
}
