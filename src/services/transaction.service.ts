import { sql, type DatabaseClient, type SqlParamValue } from '../db/client.js';
import { ForbiddenError, NotFoundError } from '../errors/AppError.js';
import type { TransactionStatus, TransactionType, UserRole } from '../types/domain.js';

interface JoinedTransactionRow {
  id_transaksi: number | string;
  id_pengirim: number | string | null;
  id_penerima: number | string;
  dibuat_oleh: number | string;
  tipe: TransactionType;
  jumlah: string | number;
  status: TransactionStatus;
  catatan: string | null;
  waktu_transaksi: string | Date;
  id_invoice: number | string | null;
  pengirim_nama: string | null;
  pengirim_nomor_akun: string | null;
  pengirim_role: UserRole | null;
  penerima_nama: string;
  penerima_nomor_akun: string;
  penerima_role: UserRole;
}

function appendDateFilters(
  conditions: string[],
  params: Record<string, SqlParamValue>,
  filters: { date?: string; start_date?: string; end_date?: string }
) {
  if (filters.date) {
    params.date = { type: sql.VarChar(10), value: filters.date };
    conditions.push(
      "CAST(SWITCHOFFSET(t.waktu_transaksi, '+00:00') AS DATE) = CAST(@date AS DATE)"
    );
  } else {
    if (filters.start_date) {
      params.start_date = { type: sql.VarChar(10), value: filters.start_date };
      conditions.push(
        "CAST(SWITCHOFFSET(t.waktu_transaksi, '+00:00') AS DATE) >= CAST(@start_date AS DATE)"
      );
    }
    if (filters.end_date) {
      params.end_date = { type: sql.VarChar(10), value: filters.end_date };
      conditions.push(
        "CAST(SWITCHOFFSET(t.waktu_transaksi, '+00:00') AS DATE) <= CAST(@end_date AS DATE)"
      );
    }
  }
}

export class TransactionService {
  constructor(private readonly db: DatabaseClient) {}

  async listUserTransactions(
    userId: number,
    filters: {
      date?: string;
      start_date?: string;
      end_date?: string;
      tipe?: 'TOPUP' | 'TRANSFER';
      direction: 'in' | 'out' | 'all';
      limit: number;
      offset: number;
    }
  ) {
    const params: Record<string, SqlParamValue> = {
      userId: { type: sql.BigInt, value: userId }
    };
    const conditions: string[] = [];

    if (filters.direction === 'in') {
      conditions.push('t.id_penerima = @userId');
    } else if (filters.direction === 'out') {
      conditions.push('t.id_pengirim = @userId');
    } else {
      conditions.push('(t.id_pengirim = @userId OR t.id_penerima = @userId)');
    }

    if (filters.tipe) {
      params.tipe = { type: sql.VarChar(10), value: filters.tipe };
      conditions.push('t.tipe = @tipe');
    }

    appendDateFilters(conditions, params, filters);

    const whereClause = conditions.join(' AND ');

    const countRes = await this.db.query<{ total: number | string }>(
      `SELECT COUNT(*) AS total FROM transaksi t WHERE ${whereClause}`,
      params
    );
    const total = Number(countRes.rows[0]?.total ?? 0);

    const listRes = await this.db.query<JoinedTransactionRow>(
      `SELECT t.id_transaksi, t.id_pengirim, t.id_penerima, t.dibuat_oleh,
              t.tipe, t.jumlah, t.status, t.catatan, t.waktu_transaksi,
              i.id_invoice,
              pengirim.nama AS pengirim_nama,
              pengirim.nomor_akun AS pengirim_nomor_akun,
              pengirim.role AS pengirim_role,
              penerima.nama AS penerima_nama,
              penerima.nomor_akun AS penerima_nomor_akun,
              penerima.role AS penerima_role
       FROM transaksi t
       LEFT JOIN invoice i ON i.id_transaksi = t.id_transaksi
       LEFT JOIN akun pengirim ON pengirim.id_akun = t.id_pengirim
       INNER JOIN akun penerima ON penerima.id_akun = t.id_penerima
       WHERE ${whereClause}
       ORDER BY t.waktu_transaksi DESC, t.id_transaksi DESC
       OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`,
      {
        ...params,
        offset: { type: sql.Int, value: filters.offset },
        limit: { type: sql.Int, value: filters.limit }
      }
    );

    const items = listRes.rows.map((row) => ({
      id_transaksi: Number(row.id_transaksi),
      id_invoice: row.id_invoice ? Number(row.id_invoice) : null,
      tipe: row.tipe,
      jumlah: Number(row.jumlah),
      status: row.status,
      catatan: row.catatan,
      waktu_transaksi: row.waktu_transaksi,
      arah: Number(row.id_penerima) === userId ? 'MASUK' : 'KELUAR',
      pengirim: row.id_pengirim
        ? {
            id_akun: Number(row.id_pengirim),
            nama: row.pengirim_nama,
            nomor_akun: row.pengirim_nomor_akun,
            role: row.pengirim_role
          }
        : null,
      penerima: {
        id_akun: Number(row.id_penerima),
        nama: row.penerima_nama,
        nomor_akun: row.penerima_nomor_akun,
        role: row.penerima_role
      }
    }));

    return {
      items,
      pagination: {
        total,
        limit: filters.limit,
        offset: filters.offset
      }
    };
  }

  async listUserInvoices(
    userId: number,
    filters: {
      date?: string;
      start_date?: string;
      end_date?: string;
      limit: number;
      offset: number;
    }
  ) {
    const params: Record<string, SqlParamValue> = {
      userId: { type: sql.BigInt, value: userId }
    };
    const conditions: string[] = ['(i.id_pengirim = @userId OR i.id_penerima = @userId)'];

    appendDateFilters(conditions, params, filters);

    const whereClause = conditions.join(' AND ');

    const countRes = await this.db.query<{ total: number | string }>(
      `SELECT COUNT(*) AS total
       FROM invoice i
       INNER JOIN transaksi t ON t.id_transaksi = i.id_transaksi
       WHERE ${whereClause}`,
      params
    );
    const total = Number(countRes.rows[0]?.total ?? 0);

    const listRes = await this.db.query<{
      id_invoice: number | string;
      id_transaksi: number | string;
      id_pengirim: number | string;
      id_penerima: number | string;
      dibuat_pada: string | Date;
      tipe: TransactionType;
      jumlah: string | number;
      status: TransactionStatus;
      catatan: string | null;
      waktu_transaksi: string | Date;
      pengirim_nama: string;
      pengirim_nomor_akun: string;
      penerima_nama: string;
      penerima_nomor_akun: string;
    }>(
      `SELECT i.id_invoice, i.id_transaksi, i.id_pengirim, i.id_penerima, i.dibuat_pada,
              t.tipe, t.jumlah, t.status, t.catatan, t.waktu_transaksi,
              pengirim.nama AS pengirim_nama,
              pengirim.nomor_akun AS pengirim_nomor_akun,
              penerima.nama AS penerima_nama,
              penerima.nomor_akun AS penerima_nomor_akun
       FROM invoice i
       INNER JOIN transaksi t ON t.id_transaksi = i.id_transaksi
       INNER JOIN akun pengirim ON pengirim.id_akun = i.id_pengirim
       INNER JOIN akun penerima ON penerima.id_akun = i.id_penerima
       WHERE ${whereClause}
       ORDER BY t.waktu_transaksi DESC, i.id_invoice DESC
       OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`,
      {
        ...params,
        offset: { type: sql.Int, value: filters.offset },
        limit: { type: sql.Int, value: filters.limit }
      }
    );

    return {
      items: listRes.rows.map((row) => ({
        id_invoice: Number(row.id_invoice),
        id_transaksi: Number(row.id_transaksi),
        tipe: row.tipe,
        jumlah: Number(row.jumlah),
        status: row.status,
        catatan: row.catatan,
        arah: Number(row.id_penerima) === userId ? 'MASUK' : 'KELUAR',
        waktu_transaksi: row.waktu_transaksi,
        dibuat_pada: row.dibuat_pada,
        pengirim: {
          id_akun: Number(row.id_pengirim),
          nama: row.pengirim_nama,
          nomor_akun: row.pengirim_nomor_akun
        },
        penerima: {
          id_akun: Number(row.id_penerima),
          nama: row.penerima_nama,
          nomor_akun: row.penerima_nomor_akun
        }
      })),
      pagination: {
        total,
        limit: filters.limit,
        offset: filters.offset
      }
    };
  }

  async getInvoiceDetail(
    idInvoice: number,
    requester: { id_akun: number; role: UserRole }
  ) {
    const res = await this.db.query<{
      id_invoice: number | string;
      id_transaksi: number | string;
      id_pengirim: number | string;
      id_penerima: number | string;
      dibuat_pada: string | Date;
      tipe: TransactionType;
      jumlah: string | number;
      status: TransactionStatus;
      catatan: string | null;
      waktu_transaksi: string | Date;
      pengirim_nama: string;
      pengirim_nomor_akun: string;
      penerima_nama: string;
      penerima_nomor_akun: string;
    }>(
      `SELECT i.id_invoice, i.id_transaksi, i.id_pengirim, i.id_penerima, i.dibuat_pada,
              t.tipe, t.jumlah, t.status, t.catatan, t.waktu_transaksi,
              pengirim.nama AS pengirim_nama,
              pengirim.nomor_akun AS pengirim_nomor_akun,
              penerima.nama AS penerima_nama,
              penerima.nomor_akun AS penerima_nomor_akun
       FROM invoice i
       INNER JOIN transaksi t ON t.id_transaksi = i.id_transaksi
       INNER JOIN akun pengirim ON pengirim.id_akun = i.id_pengirim
       INNER JOIN akun penerima ON penerima.id_akun = i.id_penerima
       WHERE i.id_invoice = @idInvoice`,
      { idInvoice: { type: sql.BigInt, value: idInvoice } }
    );

    if (res.rows.length === 0) {
      throw NotFoundError('Invoice tidak ditemukan.', 'INVOICE_NOT_FOUND');
    }

    const row = res.rows[0];
    const isOwner =
      Number(row.id_pengirim) === requester.id_akun ||
      Number(row.id_penerima) === requester.id_akun;

    if (!isOwner && requester.role !== 'ADMIN') {
      throw ForbiddenError(
        'Anda tidak memiliki akses ke invoice milik pengguna lain.',
        'INVOICE_FORBIDDEN'
      );
    }

    return {
      id_invoice: Number(row.id_invoice),
      id_transaksi: Number(row.id_transaksi),
      status_label:
        row.status === 'SUCCESS'
          ? 'Transaction successful'
          : `Transaction ${row.status.toLowerCase()}`,
      status: row.status,
      tipe: row.tipe,
      tanggal_transaksi: row.waktu_transaksi,
      nominal_transfer: Number(row.jumlah),
      catatan: row.catatan,
      nama_penerima: row.penerima_nama,
      nomor_rekening_penerima: row.penerima_nomor_akun,
      nama_pengirim: row.pengirim_nama,
      nomor_rekening_pengirim: row.pengirim_nomor_akun,
      dibuat_pada: row.dibuat_pada
    };
  }
}
