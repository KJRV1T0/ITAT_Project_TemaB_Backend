import type { DatabaseClient } from '../db/client.js';
import { BadRequestError, NotFoundError } from '../errors/AppError.js';
import type { UserRole } from '../types/domain.js';
import { computeRequestHash } from '../utils/hash.js';
import {
  assertIdempotencyMatch,
  findTransactionByIdempotencyKey,
  isPgUniqueViolation,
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
    invoice: {
      id_invoice: Number(row.id_invoice),
      id_pengirim: null,
      id_penerima: Number(row.id_penerima),
      id_transaksi: Number(row.id_transaksi),
      dibuat_pada: row.invoice_dibuat_pada
    }
  };
}

export class TopUpService {
  constructor(private readonly db: DatabaseClient) {}

  async executeTopUp(input: TopUpInput) {
    const recipientRes = await this.db.query<{
      id_akun: number;
      nama: string;
      nomor_akun: string;
      role: UserRole;
    }>(
      input.id_penerima !== undefined
        ? 'SELECT id_akun, nama, nomor_akun, role FROM akun WHERE id_akun = $1'
        : 'SELECT id_akun, nama, nomor_akun, role FROM akun WHERE UPPER(nomor_akun) = UPPER($1)',
      [input.id_penerima ?? input.nomor_akun_penerima]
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

    if (recipient.role === 'admin') {
      throw BadRequestError(
        'Top up hanya dapat dilakukan untuk akun mahasiswa atau toko.',
        'INVALID_TOPUP_TARGET'
      );
    }

    const requestHash = computeRequestHash({
      id_penerima: recipient.id_akun,
      jumlah: input.jumlah,
      catatan: input.catatan ?? ''
    });

    try {
      return await this.db.withTransaction(async (tx) => {
        const existing = await findTransactionByIdempotencyKey(tx, input.idempotencyKey);
        if (existing) {
          assertIdempotencyMatch(existing, input.adminId, requestHash);
          const walletRes = await tx.query<{ saldo: string | number }>(
            'SELECT saldo FROM dompet WHERE id_akun = $1',
            [recipient.id_akun]
          );
          return {
            statusCode: 200 as const,
            data: formatTopUpResponse(
              existing,
              Number(walletRes.rows[0]?.saldo ?? 0),
              true
            )
          };
        }

        const lockRes = await tx.query<{ id_dompet: number; saldo: string | number }>(
          'SELECT id_dompet, saldo FROM dompet WHERE id_akun = $1 FOR UPDATE',
          [recipient.id_akun]
        );
        if (lockRes.rows.length === 0) {
          throw NotFoundError('Dompet penerima tidak ditemukan.', 'WALLET_NOT_FOUND');
        }

        const creditRes = await tx.query<{ saldo: string | number }>(
          `UPDATE dompet
           SET saldo = saldo + $1, diupdate_pada = NOW()
           WHERE id_akun = $2
           RETURNING saldo`,
          [input.jumlah, recipient.id_akun]
        );
        const saldoBaru = Number(creditRes.rows[0].saldo);

        const trxRes = await tx.query<{
          id_transaksi: number;
          waktu_transaksi: string | Date;
        }>(
          `INSERT INTO transaksi (
            id_pengirim, id_penerima, dibuat_oleh, tipe, jumlah,
            idempotency_key, request_hash, status, catatan
          )
          VALUES (NULL, $1, $2, 'TOP_UP', $3, $4, $5, 'SUCCESS', $6)
          RETURNING id_transaksi, waktu_transaksi`,
          [
            recipient.id_akun,
            input.adminId,
            input.jumlah,
            input.idempotencyKey,
            requestHash,
            input.catatan ?? 'Top up saldo oleh Admin'
          ]
        );
        const idTransaksi = Number(trxRes.rows[0].id_transaksi);

        const invRes = await tx.query<{
          id_invoice: number;
          dibuat_pada: string | Date;
        }>(
          `INSERT INTO invoice (id_pengirim, id_penerima, id_transaksi)
           VALUES (NULL, $1, $2)
           RETURNING id_invoice, dibuat_pada`,
          [recipient.id_akun, idTransaksi]
        );

        const stored: StoredTransactionWithInvoice = {
          id_transaksi: idTransaksi,
          id_pengirim: null,
          id_penerima: recipient.id_akun,
          dibuat_oleh: input.adminId,
          tipe: 'TOP_UP',
          jumlah: input.jumlah,
          idempotency_key: input.idempotencyKey,
          request_hash: requestHash,
          status: 'SUCCESS',
          catatan: input.catatan ?? 'Top up saldo oleh Admin',
          waktu_transaksi: trxRes.rows[0].waktu_transaksi,
          id_invoice: Number(invRes.rows[0].id_invoice),
          invoice_dibuat_pada: invRes.rows[0].dibuat_pada,
          penerima_nama: recipient.nama,
          penerima_nomor_akun: recipient.nomor_akun,
          penerima_role: recipient.role,
          pengirim_nama: null,
          pengirim_nomor_akun: null
        };

        return {
          statusCode: 201 as const,
          data: formatTopUpResponse(stored, saldoBaru, false)
        };
      });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        const existing = await findTransactionByIdempotencyKey(
          this.db,
          input.idempotencyKey
        );
        if (existing) {
          assertIdempotencyMatch(existing, input.adminId, requestHash);
          const walletRes = await this.db.query<{ saldo: string | number }>(
            'SELECT saldo FROM dompet WHERE id_akun = $1',
            [recipient.id_akun]
          );
          return {
            statusCode: 200 as const,
            data: formatTopUpResponse(
              existing,
              Number(walletRes.rows[0]?.saldo ?? 0),
              true
            )
          };
        }
      }
      throw error;
    }
  }
}
