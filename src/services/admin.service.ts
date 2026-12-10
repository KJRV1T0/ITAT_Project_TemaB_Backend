import { sql, type DatabaseClient, type SqlParamValue } from '../db/client.js';
import { NotFoundError } from '../errors/AppError.js';
import type { TransactionStatus, TransactionType, UserRole } from '../types/domain.js';

export class AdminService {
  constructor(private readonly db: DatabaseClient) {}

  async listAccounts(filters: {
    role?: UserRole;
    q?: string;
    limit: number;
    offset: number;
  }) {
    const params: Record<string, SqlParamValue> = {};
    const conditions: string[] = [];

    if (filters.role) {
      params.role = { type: sql.VarChar(10), value: filters.role };
      conditions.push('a.role = @role');
    }

    if (filters.q && filters.q.length > 0) {
      params.q = { type: sql.VarChar(120), value: `%${filters.q}%` };
      conditions.push(
        '(a.nama LIKE @q OR a.email LIKE @q OR a.nomor_akun LIKE @q)'
      );
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRes = await this.db.query<{ total: number | string }>(
      `SELECT COUNT(*) AS total FROM akun a ${whereClause}`,
      params
    );
    const total = Number(countRes.rows[0]?.total ?? 0);

    const listRes = await this.db.query<{
      id_akun: number | string;
      nama: string;
      email: string;
      nomor_akun: string;
      role: UserRole;
      profile_picture: string | null;
      dibuat_pada: string | Date;
      id_dompet: number | string | null;
      saldo: string | number | null;
      diupdate_pada: string | Date | null;
    }>(
      `SELECT a.id_akun, a.nama, a.email, a.nomor_akun, a.role, a.profile_picture, a.dibuat_pada,
              d.id_dompet, d.saldo, d.diupdate_pada
       FROM akun a
       LEFT JOIN dompet d ON d.id_akun = a.id_akun
       ${whereClause}
       ORDER BY a.id_akun ASC
       OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`,
      {
        ...params,
        offset: { type: sql.Int, value: filters.offset },
        limit: { type: sql.Int, value: filters.limit }
      }
    );

    return {
      items: listRes.rows.map((row) => ({
        id_akun: Number(row.id_akun),
        nama: row.nama,
        email: row.email,
        nomor_akun: row.nomor_akun,
        role: row.role,
        profile_picture: row.profile_picture,
        dibuat_pada: row.dibuat_pada,
        dompet:
          row.id_dompet !== null && row.id_dompet !== undefined
            ? {
                id_dompet: Number(row.id_dompet),
                saldo: Number(row.saldo ?? 0),
                diupdate_pada: row.diupdate_pada
              }
            : null
      })),
      pagination: {
        total,
        limit: filters.limit,
        offset: filters.offset
      }
    };
  }

  async listAllTransactions(filters: {
    role?: 'MAHASISWA' | 'TOKO';
    tipe?: TransactionType;
    status?: TransactionStatus;
    id_akun?: number;
    date?: string;
    start_date?: string;
    end_date?: string;
    limit: number;
    offset: number;
  }) {
    const params: Record<string, SqlParamValue> = {};
    const conditions: string[] = [];

    if (filters.role) {
      params.role = { type: sql.VarChar(10), value: filters.role };
      conditions.push('(pengirim.role = @role OR penerima.role = @role)');
    }

    if (filters.tipe) {
      params.tipe = { type: sql.VarChar(10), value: filters.tipe };
      conditions.push('t.tipe = @tipe');
    }

    if (filters.status) {
      params.status = { type: sql.VarChar(10), value: filters.status };
      conditions.push('t.status = @status');
    }

    if (filters.id_akun !== undefined) {
      params.id_akun = { type: sql.BigInt, value: filters.id_akun };
      conditions.push('(t.id_pengirim = @id_akun OR t.id_penerima = @id_akun)');
    }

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

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRes = await this.db.query<{ total: number | string }>(
      `SELECT COUNT(*) AS total
       FROM transaksi t
       LEFT JOIN akun pengirim ON pengirim.id_akun = t.id_pengirim
       INNER JOIN akun penerima ON penerima.id_akun = t.id_penerima
       ${whereClause}`,
      params
    );
    const total = Number(countRes.rows[0]?.total ?? 0);

    const listRes = await this.db.query<{
      id_transaksi: number | string;
      id_pengirim: number | string | null;
      id_penerima: number | string;
      dibuat_oleh: number | string;
      tipe: TransactionType;
      jumlah: string | number;
      idempotency_key: string;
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
      actor_nama: string;
    }>(
      `SELECT t.id_transaksi, t.id_pengirim, t.id_penerima, t.dibuat_oleh,
              t.tipe, t.jumlah, t.idempotency_key, t.status, t.catatan, t.waktu_transaksi,
              i.id_invoice,
              pengirim.nama AS pengirim_nama,
              pengirim.nomor_akun AS pengirim_nomor_akun,
              pengirim.role AS pengirim_role,
              penerima.nama AS penerima_nama,
              penerima.nomor_akun AS penerima_nomor_akun,
              penerima.role AS penerima_role,
              actor.nama AS actor_nama
       FROM transaksi t
       LEFT JOIN invoice i ON i.id_transaksi = t.id_transaksi
       LEFT JOIN akun pengirim ON pengirim.id_akun = t.id_pengirim
       INNER JOIN akun penerima ON penerima.id_akun = t.id_penerima
       INNER JOIN akun actor ON actor.id_akun = t.dibuat_oleh
       ${whereClause}
       ORDER BY t.waktu_transaksi DESC, t.id_transaksi DESC
       OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`,
      {
        ...params,
        offset: { type: sql.Int, value: filters.offset },
        limit: { type: sql.Int, value: filters.limit }
      }
    );

    return {
      items: listRes.rows.map((row) => ({
        id_transaksi: Number(row.id_transaksi),
        id_invoice: row.id_invoice ? Number(row.id_invoice) : null,
        tipe: row.tipe,
        jumlah: Number(row.jumlah),
        idempotency_key: row.idempotency_key,
        status: row.status,
        catatan: row.catatan,
        waktu_transaksi: row.waktu_transaksi,
        dibuat_oleh: {
          id_akun: Number(row.dibuat_oleh),
          nama: row.actor_nama
        },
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
      })),
      pagination: {
        total,
        limit: filters.limit,
        offset: filters.offset
      }
    };
  }

  async listAccountTransactions(
    idAkun: number,
    filters: {
      date?: string;
      start_date?: string;
      end_date?: string;
      limit: number;
      offset: number;
    }
  ) {
    const accountRes = await this.db.query<{
      id_akun: number | string;
      nama: string;
      nomor_akun: string;
      role: UserRole;
      saldo: string | number | null;
    }>(
      `SELECT a.id_akun, a.nama, a.nomor_akun, a.role, d.saldo
       FROM akun a
       LEFT JOIN dompet d ON d.id_akun = a.id_akun
       WHERE a.id_akun = @idAkun`,
      { idAkun: { type: sql.BigInt, value: idAkun } }
    );

    if (accountRes.rows.length === 0) {
      throw NotFoundError('Akun tidak ditemukan.', 'ACCOUNT_NOT_FOUND');
    }

    const account = accountRes.rows[0];
    const transactions = await this.listAllTransactions({
      id_akun: idAkun,
      date: filters.date,
      start_date: filters.start_date,
      end_date: filters.end_date,
      limit: filters.limit,
      offset: filters.offset
    });

    return {
      akun: {
        id_akun: Number(account.id_akun),
        nama: account.nama,
        nomor_akun: account.nomor_akun,
        role: account.role,
        saldo: account.saldo !== null && account.saldo !== undefined ? Number(account.saldo) : null
      },
      ...transactions
    };
  }

  async getSummary() {
    const accountsRes = await this.db.query<{
      role: UserRole;
      jumlah_akun: number | string;
      total_saldo: string | number;
    }>(
      `SELECT a.role, COUNT(*) AS jumlah_akun, COALESCE(SUM(d.saldo), 0) AS total_saldo
       FROM akun a
       LEFT JOIN dompet d ON d.id_akun = a.id_akun
       GROUP BY a.role`
    );

    const trxRes = await this.db.query<{
      tipe: TransactionType;
      jumlah_transaksi: number | string;
      total_nominal: string | number;
    }>(
      `SELECT tipe, COUNT(*) AS jumlah_transaksi, COALESCE(SUM(jumlah), 0) AS total_nominal
       FROM transaksi
       WHERE status = 'SUCCESS'
       GROUP BY tipe`
    );

    const akunPerRole: Record<string, { count: number; total_saldo: number }> = {
      ADMIN: { count: 0, total_saldo: 0 },
      MAHASISWA: { count: 0, total_saldo: 0 },
      TOKO: { count: 0, total_saldo: 0 }
    };
    let totalSaldoBeredar = 0;

    for (const row of accountsRes.rows) {
      const saldo = Number(row.total_saldo);
      akunPerRole[row.role] = {
        count: Number(row.jumlah_akun),
        total_saldo: saldo
      };
      totalSaldoBeredar += saldo;
    }

    let totalTopUpCount = 0;
    let totalTopUpVolume = 0;
    let totalTransferCount = 0;
    let totalTransferVolume = 0;

    for (const row of trxRes.rows) {
      if (row.tipe === 'TOPUP') {
        totalTopUpCount = Number(row.jumlah_transaksi);
        totalTopUpVolume = Number(row.total_nominal);
      } else if (row.tipe === 'TRANSFER') {
        totalTransferCount = Number(row.jumlah_transaksi);
        totalTransferVolume = Number(row.total_nominal);
      }
    }

    return {
      total_saldo_beredar: totalSaldoBeredar,
      akun_per_role: akunPerRole,
      transaksi: {
        total_jumlah: totalTopUpCount + totalTransferCount,
        topup: { count: totalTopUpCount, total_nominal: totalTopUpVolume },
        transfer: { count: totalTransferCount, total_nominal: totalTransferVolume }
      }
    };
  }
}
