import type { DatabaseClient, QueryExecutor } from '../db/client.js';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  UnprocessableError
} from '../errors/AppError.js';
import type { TransferHooks, UserRole } from '../types/domain.js';
import { computeRequestHash, verifySecret } from '../utils/hash.js';
import {
  assertIdempotencyMatch,
  findTransactionByIdempotencyKey,
  isPgUniqueViolation,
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
    invoice: {
      id_invoice: Number(row.id_invoice),
      id_pengirim: Number(row.id_pengirim),
      id_penerima: Number(row.id_penerima),
      id_transaksi: Number(row.id_transaksi),
      dibuat_pada: row.invoice_dibuat_pada
    }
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
      'SELECT saldo FROM dompet WHERE id_akun = $1',
      [senderId]
    );
    return Number(res.rows[0]?.saldo ?? 0);
  }

  async executeTransfer(input: TransferInput) {
    // 1. Validasi pengirim & PIN sebelum membuka transaksi pembayaran
    const senderRes = await this.db.query<{
      id_akun: number;
      nama: string;
      nomor_akun: string;
      pin_hash: string | null;
    }>('SELECT id_akun, nama, nomor_akun, pin_hash FROM akun WHERE id_akun = $1', [
      input.senderId
    ]);
    if (senderRes.rows.length === 0) {
      throw NotFoundError('Akun pengirim tidak ditemukan.', 'ACCOUNT_NOT_FOUND');
    }
    const sender = senderRes.rows[0];

    if (sender.pin_hash) {
      if (!input.pin) {
        throw BadRequestError(
          'PIN transaksi wajib diisi.',
          'PIN_REQUIRED'
        );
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
    if (recipient.role === 'admin') {
      throw BadRequestError(
        'Tidak dapat melakukan transfer ke akun admin.',
        'INVALID_RECIPIENT'
      );
    }

    const normalizedNote = input.catatan ?? '';
    const requestHash = computeRequestHash({
      id_pengirim: input.senderId,
      id_penerima: recipient.id_akun,
      jumlah: input.jumlah,
      catatan: normalizedNote
    });

    try {
      const outcome = await this.db.withTransaction(async (tx) => {
        // 3. Cek idempotency key di dalam transaksi
        const existing = await findTransactionByIdempotencyKey(tx, input.idempotencyKey);
        if (existing) {
          assertIdempotencyMatch(existing, input.senderId, requestHash);
          const currentSaldo = await this.getSenderSaldo(tx, input.senderId);
          return {
            statusCode: 200 as const,
            data: formatTransferResponse(existing, currentSaldo, true)
          };
        }

        // 4. Kunci baris dompet dalam urutan id_akun ascending untuk mencegah deadlock
        const [firstId, secondId] =
          input.senderId < recipient.id_akun
            ? [input.senderId, recipient.id_akun]
            : [recipient.id_akun, input.senderId];

        const walletsRes = await tx.query<{
          id_dompet: number;
          id_akun: number;
          saldo: string | number;
        }>(
          `SELECT id_dompet, id_akun, saldo
           FROM dompet
           WHERE id_akun IN ($1, $2)
           ORDER BY id_akun ASC
           FOR UPDATE`,
          [firstId, secondId]
        );

        const senderWallet = walletsRes.rows.find(
          (w) => Number(w.id_akun) === input.senderId
        );
        const receiverWallet = walletsRes.rows.find(
          (w) => Number(w.id_akun) === recipient.id_akun
        );

        if (!senderWallet || !receiverWallet) {
          throw NotFoundError('Dompet pengirim atau penerima tidak ditemukan.');
        }

        const currentSenderSaldo = Number(senderWallet.saldo);
        if (currentSenderSaldo < input.jumlah) {
          throw UnprocessableError(
            `Saldo tidak mencukupi. Saldo tersedia Rp ${currentSenderSaldo.toLocaleString('id-ID')}, nominal transfer Rp ${input.jumlah.toLocaleString('id-ID')}.`,
            'INSUFFICIENT_BALANCE'
          );
        }

        // 5. Potong saldo pengirim secara atomik (tetap jaga saldo >= 0)
        const debitRes = await tx.query<{ saldo: string | number }>(
          `UPDATE dompet
           SET saldo = saldo - $1, diupdate_pada = NOW()
           WHERE id_akun = $2 AND saldo >= $1
           RETURNING saldo`,
          [input.jumlah, input.senderId]
        );
        if (debitRes.rows.length === 0) {
          throw UnprocessableError(
            'Saldo tidak mencukupi untuk menyelesaikan transfer.',
            'INSUFFICIENT_BALANCE'
          );
        }
        const sisaSaldo = Number(debitRes.rows[0].saldo);

        // Hook khusus untuk simulasi test kegagalan di tengah transfer (setelah debit, sebelum kredit)
        if (this.hooks?.afterSenderDebit) {
          await this.hooks.afterSenderDebit({
            senderId: input.senderId,
            receiverId: recipient.id_akun,
            jumlah: input.jumlah,
            idempotencyKey: input.idempotencyKey
          });
        }

        // 6. Tambah saldo penerima
        await tx.query(
          `UPDATE dompet
           SET saldo = saldo + $1, diupdate_pada = NOW()
           WHERE id_akun = $2`,
          [input.jumlah, recipient.id_akun]
        );

        // 7. Catat transaksi & buat invoice
        const trxRes = await tx.query<{
          id_transaksi: number;
          waktu_transaksi: string | Date;
        }>(
          `INSERT INTO transaksi (
            id_pengirim, id_penerima, dibuat_oleh, tipe, jumlah,
            idempotency_key, request_hash, status, catatan
          )
          VALUES ($1, $2, $1, 'TRANSFER', $3, $4, $5, 'SUCCESS', $6)
          RETURNING id_transaksi, waktu_transaksi`,
          [
            input.senderId,
            recipient.id_akun,
            input.jumlah,
            input.idempotencyKey,
            requestHash,
            input.catatan ?? null
          ]
        );
        const idTransaksi = Number(trxRes.rows[0].id_transaksi);

        const invRes = await tx.query<{
          id_invoice: number;
          dibuat_pada: string | Date;
        }>(
          `INSERT INTO invoice (id_pengirim, id_penerima, id_transaksi)
           VALUES ($1, $2, $3)
           RETURNING id_invoice, dibuat_pada`,
          [input.senderId, recipient.id_akun, idTransaksi]
        );

        const storedRow: StoredTransactionWithInvoice = {
          id_transaksi: idTransaksi,
          id_pengirim: input.senderId,
          id_penerima: recipient.id_akun,
          dibuat_oleh: input.senderId,
          tipe: 'TRANSFER',
          jumlah: input.jumlah,
          idempotency_key: input.idempotencyKey,
          request_hash: requestHash,
          status: 'SUCCESS',
          catatan: input.catatan ?? null,
          waktu_transaksi: trxRes.rows[0].waktu_transaksi,
          id_invoice: Number(invRes.rows[0].id_invoice),
          invoice_dibuat_pada: invRes.rows[0].dibuat_pada,
          penerima_nama: recipient.nama,
          penerima_nomor_akun: recipient.nomor_akun,
          penerima_role: recipient.role,
          pengirim_nama: sender.nama,
          pengirim_nomor_akun: sender.nomor_akun
        };

        return {
          statusCode: 201 as const,
          data: formatTransferResponse(storedRow, sisaSaldo, false)
        };
      });

      return outcome;
    } catch (error) {
      // Menangani race condition paralel jika dua request lolos cek awal secara bersamaan
      if (isPgUniqueViolation(error)) {
        const existing = await findTransactionByIdempotencyKey(
          this.db,
          input.idempotencyKey
        );
        if (existing) {
          assertIdempotencyMatch(existing, input.senderId, requestHash);
          const currentSaldo = await this.getSenderSaldo(this.db, input.senderId);
          return {
            statusCode: 200 as const,
            data: formatTransferResponse(existing, currentSaldo, true)
          };
        }
      }
      throw error;
    }
  }
}
