import { sql, type DatabaseClient, type QueryExecutor } from '../db/client.js';
import {
  AppError,
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  UnprocessableError
} from '../errors/AppError.js';
import type { TransferHooks, UserRole } from '../types/domain.js';
import { computeRequestHash, verifySecret } from '../utils/hash.js';
import {
  assertIdempotencyMatch,
  findTransactionById,
  findTransactionByIdempotencyKey,
  isSqlUniqueViolation,
  type StoredTransactionWithInvoice
} from './idempotency.helper.js';

export interface TransferInput {
  senderId: number;
  id_penerima?: number;
  nomor_akun_penerima?: string;
  jumlah: number;
  catatan?: string;
  pin?: string;
  idempotencyKey: string;
}

function formatTransferResponse(
  row: StoredTransactionWithInvoice,
  sisaSaldo: number,
  idempotentReplay: boolean
) {
  return {
    idempotent_replay: idempotentReplay,
    sisa_saldo: sisaSaldo,
    jumlah_transfer: Number(row.jumlah),
    akun_tujuan: {
      id_akun: Number(row.id_penerima),
      nama: row.penerima_nama,
      nomor_akun: row.penerima_nomor_akun,
      role: row.penerima_role
    },
    transaksi: {
      id_transaksi: Number(row.id_transaksi),
      id_pengirim: Number(row.id_pengirim),
      id_penerima: Number(row.id_penerima),
      dibuat_oleh: Number(row.dibuat_oleh),
      tipe: row.tipe,
      jumlah: Number(row.jumlah),
      idempotency_key: row.idempotency_key,
      status: row.status,
      catatan: row.catatan,
      waktu_transaksi: row.waktu_transaksi
    },
    invoice: row.id_invoice
      ? {
          id_invoice: Number(row.id_invoice),
          id_pengirim: Number(row.id_pengirim),
          id_penerima: Number(row.id_penerima),
          id_transaksi: Number(row.id_transaksi),
          dibuat_pada: row.invoice_dibuat_pada
        }
      : null
  };
}

export class TransferService {
  constructor(
    private readonly db: DatabaseClient,
    private readonly hooks?: TransferHooks
  ) {}

  private async resolveRecipient(
    executor: QueryExecutor,
    input: { id_penerima?: number; nomor_akun_penerima?: string }
  ) {
    const res = await executor.query<{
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
    if (res.rows.length === 0) {
      throw NotFoundError('Akun penerima tidak ditemukan.', 'RECIPIENT_NOT_FOUND');
    }
    const row = res.rows[0];
    return {
      id_akun: Number(row.id_akun),
      nama: row.nama,
      nomor_akun: row.nomor_akun,
      role: row.role
    };
  }

  private async getSenderSaldo(executor: QueryExecutor, senderId: number): Promise<number> {
    const res = await executor.query<{ saldo: string | number }>(
      'SELECT saldo FROM dompet WHERE id_akun = @id_akun',
      { id_akun: { type: sql.BigInt, value: senderId } }
    );
    return Number(res.rows[0]?.saldo ?? 0);
  }

  async executeTransfer(input: TransferInput) {
    // 1. Validasi pengirim & PIN sebelum membuka transaksi pembayaran
    const senderRes = await this.db.query<{
      id_akun: number | string;
      nama: string;
      nomor_akun: string;
      pin_hash: string | null;
    }>('SELECT id_akun, nama, nomor_akun, pin_hash FROM akun WHERE id_akun = @id_akun', {
      id_akun: { type: sql.BigInt, value: input.senderId }
    });
    if (senderRes.rows.length === 0) {
      throw NotFoundError('Akun pengirim tidak ditemukan.', 'ACCOUNT_NOT_FOUND');
    }
    const sender = senderRes.rows[0];

    if (sender.pin_hash) {
      if (!input.pin) {
        throw BadRequestError('PIN transaksi wajib diisi.', 'PIN_REQUIRED');
      }
      const pinValid = await verifySecret(input.pin, sender.pin_hash);
      if (!pinValid) {
        throw ForbiddenError('PIN transaksi salah.', 'INVALID_PIN');
      }
    }

    // 2. Resolve penerima dan validasi aturan bisnis dasar
    const recipient = await this.resolveRecipient(this.db, input);
    if (recipient.id_akun === input.senderId) {
      throw BadRequestError(
        'Tidak dapat melakukan transfer ke akun sendiri.',
        'SELF_TRANSFER_NOT_ALLOWED'
      );
    }
    if (recipient.role === 'ADMIN') {
      throw BadRequestError(
        'Tidak dapat melakukan transfer ke akun ADMIN.',
        'INVALID_RECIPIENT'
      );
    }

    const requestHash = computeRequestHash({
      id_pengirim: input.senderId,
      id_penerima: recipient.id_akun,
      jumlah: Number(input.jumlah.toFixed(2)),
      catatan: input.catatan ?? ''
    });

    // Jalur khusus pengujian kegagalan di tengah transfer (afterSenderDebit hook)
    if (this.hooks?.afterSenderDebit) {
      return this.executeTransferWithHook(input, recipient.id_akun, requestHash);
    }

    // Jalur produksi standar: eksekusi stored procedure usp_transfer milik database tim
    const procResult = await this.db.executeProcedure(
      'usp_transfer',
      {
        pengirim: { type: sql.BigInt, value: input.senderId },
        penerima: { type: sql.BigInt, value: recipient.id_akun },
        jumlah: { type: sql.Decimal(20, 2), value: input.jumlah },
        key: { type: sql.VarChar(100), value: input.idempotencyKey },
        hash: { type: sql.VarChar(64), value: requestHash },
        catatan: { type: sql.VarChar(200), value: input.catatan ?? null }
      },
      {
        result: { type: sql.VarChar(20) },
        tx_id: { type: sql.BigInt },
        stored_hash: { type: sql.VarChar(64) }
      }
    );

    const status = String(procResult.output.result ?? '');
    if (status === 'NOT_FOUND') {
      throw NotFoundError(
        'Dompet pengirim atau penerima tidak ditemukan.',
        'WALLET_NOT_FOUND'
      );
    }

    if (status === 'INSUFFICIENT_FUNDS') {
      const currentSaldo = await this.getSenderSaldo(this.db, input.senderId);
      throw UnprocessableError(
        `Saldo tidak mencukupi. Saldo tersedia Rp ${currentSaldo.toLocaleString('id-ID')}, nominal transfer Rp ${input.jumlah.toLocaleString('id-ID')}.`,
        'INSUFFICIENT_BALANCE'
      );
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
      throw NotFoundError('Transaksi transfer tidak ditemukan.', 'TRANSACTION_NOT_FOUND');
    }

    const sisaSaldo = await this.getSenderSaldo(this.db, input.senderId);
    const isReplay = status === 'DUPLICATE';

    return {
      statusCode: isReplay ? (200 as const) : (201 as const),
      data: formatTransferResponse(stored, sisaSaldo, isReplay)
    };
  }

  private async executeTransferWithHook(
    input: TransferInput,
    receiverId: number,
    requestHash: string
  ) {
    try {
      const outcome = await this.db.withTransaction(async (tx) => {
        // 1. Claim key (identik dengan usp_transfer)
        const insertTx = await tx.query<{ id_transaksi: number | string }>(
          `INSERT INTO transaksi (tipe, id_pengirim, id_penerima, dibuat_oleh, jumlah, idempotency_key, request_hash, catatan)
           OUTPUT INSERTED.id_transaksi
           VALUES ('TRANSFER', @pengirim, @penerima, @pengirim, @jumlah, @key, @hash, @catatan)`,
          {
            pengirim: { type: sql.BigInt, value: input.senderId },
            penerima: { type: sql.BigInt, value: receiverId },
            jumlah: { type: sql.Decimal(20, 2), value: input.jumlah },
            key: { type: sql.VarChar(100), value: input.idempotencyKey },
            hash: { type: sql.VarChar(64), value: requestHash },
            catatan: { type: sql.VarChar(200), value: input.catatan ?? null }
          }
        );
        const txId = Number(insertTx.rows[0].id_transaksi);

        // 2. Lock kedua dompet dalam urutan id_akun ascending
        const lo = Math.min(input.senderId, receiverId);
        const hi = Math.max(input.senderId, receiverId);

        const lockLo = await tx.query<{ id_dompet: number | string }>(
          'SELECT id_dompet FROM dompet WITH (UPDLOCK, ROWLOCK) WHERE id_akun = @lo',
          { lo: { type: sql.BigInt, value: lo } }
        );
        const lockHi = await tx.query<{ id_dompet: number | string }>(
          'SELECT id_dompet FROM dompet WITH (UPDLOCK, ROWLOCK) WHERE id_akun = @hi',
          { hi: { type: sql.BigInt, value: hi } }
        );
        if (lockLo.rows.length === 0 || lockHi.rows.length === 0) {
          throw NotFoundError('Dompet pengirim atau penerima tidak ditemukan.');
        }

        // 3. Guarded debit pengirim
        const debitRes = await tx.query<{ saldo: string | number }>(
          `UPDATE dompet
           SET saldo = saldo - @jumlah, diupdate_pada = SYSDATETIMEOFFSET()
           OUTPUT INSERTED.saldo
           WHERE id_akun = @pengirim AND saldo >= @jumlah`,
          {
            jumlah: { type: sql.Decimal(20, 2), value: input.jumlah },
            pengirim: { type: sql.BigInt, value: input.senderId }
          }
        );
        if (debitRes.rows.length === 0) {
          throw UnprocessableError(
            'Saldo tidak mencukupi untuk menyelesaikan transfer.',
            'INSUFFICIENT_BALANCE'
          );
        }
        const sisaSaldo = Number(debitRes.rows[0].saldo);

        // 4. Simulasi kegagalan di tengah transfer sebelum kredit penerima
        await this.hooks?.afterSenderDebit?.({
          senderId: input.senderId,
          receiverId,
          jumlah: input.jumlah,
          idempotencyKey: input.idempotencyKey
        });

        // 5. Kredit penerima
        await tx.query(
          `UPDATE dompet
           SET saldo = saldo + @jumlah, diupdate_pada = SYSDATETIMEOFFSET()
           WHERE id_akun = @penerima`,
          {
            jumlah: { type: sql.Decimal(20, 2), value: input.jumlah },
            penerima: { type: sql.BigInt, value: receiverId }
          }
        );

        // 6. Catat invoice
        await tx.query(
          `INSERT INTO invoice (id_transaksi, id_pengirim, id_penerima)
           VALUES (@tx_id, @pengirim, @penerima)`,
          {
            tx_id: { type: sql.BigInt, value: txId },
            pengirim: { type: sql.BigInt, value: input.senderId },
            penerima: { type: sql.BigInt, value: receiverId }
          }
        );

        const stored = await findTransactionById(tx, txId);
        return {
          statusCode: 201 as const,
          data: formatTransferResponse(stored!, sisaSaldo, false)
        };
      });

      return outcome;
    } catch (error) {
      if (isSqlUniqueViolation(error)) {
        const existing = await findTransactionByIdempotencyKey(
          this.db,
          input.senderId,
          input.idempotencyKey
        );
        if (existing) {
          assertIdempotencyMatch(existing.request_hash, requestHash);
          const sisaSaldo = await this.getSenderSaldo(this.db, input.senderId);
          return {
            statusCode: 200 as const,
            data: formatTransferResponse(existing, sisaSaldo, true)
          };
        }
      }
      throw error;
    }
  }
}
