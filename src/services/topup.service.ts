import { sql, type DatabaseClient } from '../db/client.js';
import { AppError, BadRequestError, NotFoundError } from '../errors/AppError.js';
import type { UserRole } from '../types/domain.js';
import { computeRequestHash } from '../utils/hash.js';
import {
  assertIdempotencyMatch,
  findTransactionById,
  type StoredTransactionWithInvoice
} from './idempotency.helper.js';

export interface TopUpInput {
  adminId: number;
  id_penerima?: number;
  nomor_akun_penerima?: string;
  jumlah: number;
  catatan?: string;
  idempotencyKey: string;
}

function formatTopUpResponse(
  row: StoredTransactionWithInvoice,
  saldoBaru: number,
  idempotentReplay: boolean
) {
  return {
    idempotent_replay: idempotentReplay,
    saldo_penerima: saldoBaru,
    jumlah_topup: Number(row.jumlah),
    akun_penerima: {
      id_akun: Number(row.id_penerima),
      nama: row.penerima_nama,
      nomor_akun: row.penerima_nomor_akun,
      role: row.penerima_role
    },
    transaksi: {
      id_transaksi: Number(row.id_transaksi),
      id_pengirim: null,
      id_penerima: Number(row.id_penerima),
      dibuat_oleh: Number(row.dibuat_oleh),
      tipe: row.tipe,
      jumlah: Number(row.jumlah),
      idempotency_key: row.idempotency_key,
      status: row.status,
      catatan: row.catatan,
      waktu_transaksi: row.waktu_transaksi
    },
    invoice: null
  };
}

export class TopUpService {
  constructor(private readonly db: DatabaseClient) {}

  async executeTopUp(input: TopUpInput) {
    const recipientRes = await this.db.query<{
      id_akun: number | string;
      nama: string;
      nomor_akun: string;
      role: UserRole;
    }>(
      input.id_penerima !== undefined
        ? 'SELECT id_akun, nama, nomor_akun, role FROM akun WHERE id_akun = @target'
        : 'SELECT id_akun, nama, nomor_akun, role FROM akun WHERE nomor_akun = @target',
      {
        target:
          input.id_penerima !== undefined
            ? { type: sql.BigInt, value: input.id_penerima }
            : { type: sql.VarChar(100), value: input.nomor_akun_penerima }
      }
    );

    if (recipientRes.rows.length === 0) {
      throw NotFoundError('Akun penerima top up tidak ditemukan.', 'RECIPIENT_NOT_FOUND');
    }

    const recipient = {
      id_akun: Number(recipientRes.rows[0].id_akun),
      nama: recipientRes.rows[0].nama,
      nomor_akun: recipientRes.rows[0].nomor_akun,
      role: recipientRes.rows[0].role
    };

    if (recipient.role === 'ADMIN') {
      throw BadRequestError(
        'Top up hanya dapat dilakukan untuk akun MAHASISWA atau TOKO.',
        'INVALID_TOPUP_TARGET'
      );
    }

    const catatan = input.catatan ?? 'Top up saldo oleh Admin';
    const requestHash = computeRequestHash({
      id_penerima: recipient.id_akun,
      jumlah: Number(input.jumlah.toFixed(2)),
      catatan
    });

    const procResult = await this.db.executeProcedure(
      'usp_topup',
      {
        admin: { type: sql.BigInt, value: input.adminId },
        target: { type: sql.BigInt, value: recipient.id_akun },
        jumlah: { type: sql.Decimal(20, 2), value: input.jumlah },
        key: { type: sql.VarChar(100), value: input.idempotencyKey },
        hash: { type: sql.VarChar(64), value: requestHash },
        catatan: { type: sql.VarChar(200), value: catatan }
      },
      {
        result: { type: sql.VarChar(20) },
        tx_id: { type: sql.BigInt },
        stored_hash: { type: sql.VarChar(64) }
      }
    );

    const status = String(procResult.output.result ?? '');
    if (status === 'NOT_FOUND') {
      throw NotFoundError('Dompet penerima tidak ditemukan.', 'WALLET_NOT_FOUND');
    }

    if (status === 'DUPLICATE') {
      assertIdempotencyMatch(
        procResult.output.stored_hash as string | null,
        requestHash
      );
    } else if (status !== 'OK') {
      throw new AppError(
        500,
        'PROCEDURE_ERROR',
        `Unexpected stored procedure result: ${status || 'EMPTY'}`
      );
    }

    const txId = Number(procResult.output.tx_id);
    const stored = await findTransactionById(this.db, txId);
    if (!stored) {
      throw NotFoundError('Transaksi top up tidak ditemukan.', 'TRANSACTION_NOT_FOUND');
    }

    const walletRes = await this.db.query<{ saldo: string | number }>(
      'SELECT saldo FROM dompet WHERE id_akun = @id_akun',
      { id_akun: { type: sql.BigInt, value: recipient.id_akun } }
    );
    const saldoBaru = Number(walletRes.rows[0]?.saldo ?? 0);

    const isReplay = status === 'DUPLICATE';
    return {
      statusCode: isReplay ? (200 as const) : (201 as const),
      data: formatTopUpResponse(stored, saldoBaru, isReplay)
    };
  }
}
