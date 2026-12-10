import { sql, type DatabaseClient, type SqlParamValue } from '../db/client.js';
import {
  BadRequestError,
  ConflictError,
  NotFoundError
} from '../errors/AppError.js';
import type { UserRole } from '../types/domain.js';

export interface PublicAccountSummary {
  id_akun: number;
  nama: string;
  nomor_akun: string;
  role: UserRole;
  profile_picture: string | null;
}

export class WalletService {
  constructor(private readonly db: DatabaseClient) {}

  async getMyWallet(idAkun: number) {
    const res = await this.db.query<{
      id_dompet: number | string;
      id_akun: number | string;
      nama: string;
      nomor_akun: string;
      role: UserRole;
      saldo: string | number;
      diupdate_pada: string | Date;
    }>(
      `SELECT d.id_dompet, d.id_akun, a.nama, a.nomor_akun, a.role, d.saldo, d.diupdate_pada
       FROM dompet d
       INNER JOIN akun a ON a.id_akun = d.id_akun
       WHERE d.id_akun = @id_akun`,
      { id_akun: { type: sql.BigInt, value: idAkun } }
    );

    if (res.rows.length === 0) {
      throw NotFoundError(
        'Dompet tidak ditemukan (akun ADMIN tidak memiliki saldo dompet).',
        'WALLET_NOT_FOUND'
      );
    }

    const row = res.rows[0];
    return {
      id_dompet: Number(row.id_dompet),
      id_akun: Number(row.id_akun),
      nama: row.nama,
      nomor_akun: row.nomor_akun,
      role: row.role,
      saldo: Number(row.saldo),
      diupdate_pada: row.diupdate_pada
    };
  }

  async searchAccounts(
    requesterId: number,
    filters: { q?: string; role?: 'MAHASISWA' | 'TOKO'; limit: number }
  ): Promise<PublicAccountSummary[]> {
    const params: Record<string, SqlParamValue> = {
      requesterId: { type: sql.BigInt, value: requesterId },
      limit: { type: sql.Int, value: filters.limit }
    };
    const conditions: string[] = [
      "role IN ('MAHASISWA', 'TOKO')",
      'id_akun <> @requesterId'
    ];

    if (filters.role) {
      params.role = { type: sql.VarChar(10), value: filters.role };
      conditions.push('role = @role');
    }

    if (filters.q && filters.q.length > 0) {
      params.q = { type: sql.VarChar(120), value: `%${filters.q}%` };
      conditions.push(
        '(nama LIKE @q OR email LIKE @q OR nomor_akun LIKE @q)'
      );
    }

    const res = await this.db.query<PublicAccountSummary>(
      `SELECT TOP (@limit) id_akun, nama, nomor_akun, role, profile_picture
       FROM akun
       WHERE ${conditions.join(' AND ')}
       ORDER BY CASE WHEN role = 'TOKO' THEN 0 ELSE 1 END, nama ASC`,
      params
    );

    return res.rows.map((row) => ({
      ...row,
      id_akun: Number(row.id_akun)
    }));
  }

  async getAccountByIdentifier(identifier: string): Promise<PublicAccountSummary> {
    const res = await this.db.query<PublicAccountSummary>(
      `SELECT id_akun, nama, nomor_akun, role, profile_picture
       FROM akun
       WHERE nomor_akun = @identifier OR id_akun = TRY_CAST(@identifier AS BIGINT)`,
      { identifier: { type: sql.VarChar(100), value: identifier } }
    );

    if (res.rows.length === 0) {
      throw NotFoundError('Akun tujuan tidak ditemukan.', 'ACCOUNT_NOT_FOUND');
    }

    const row = res.rows[0];
    return {
      ...row,
      id_akun: Number(row.id_akun)
    };
  }

  async listContacts(ownerId: number) {
    const res = await this.db.query<{
      id_kontak: number | string;
      id_kontak_user: number | string;
      nama: string;
      nomor_akun: string;
      role: UserRole;
      profile_picture: string | null;
    }>(
      `SELECT k.id_kontak, k.id_kontak_user, a.nama, a.nomor_akun, a.role, a.profile_picture
       FROM kontak k
       INNER JOIN akun a ON a.id_akun = k.id_kontak_user
       WHERE k.id_pemilik = @ownerId
       ORDER BY CASE WHEN a.role = 'TOKO' THEN 0 ELSE 1 END, a.nama ASC`,
      { ownerId: { type: sql.BigInt, value: ownerId } }
    );

    return res.rows.map((r) => ({
      ...r,
      id_kontak: Number(r.id_kontak),
      id_kontak_user: Number(r.id_kontak_user)
    }));
  }

  async addContact(
    ownerId: number,
    target: { id_kontak_user?: number; nomor_akun?: string }
  ) {
    const accountRes = await this.db.query<{
      id_akun: number | string;
      nama: string;
      nomor_akun: string;
      role: UserRole;
      profile_picture: string | null;
    }>(
      target.id_kontak_user !== undefined
        ? 'SELECT id_akun, nama, nomor_akun, role, profile_picture FROM akun WHERE id_akun = @target'
        : 'SELECT id_akun, nama, nomor_akun, role, profile_picture FROM akun WHERE nomor_akun = @target',
      {
        target:
          target.id_kontak_user !== undefined
            ? { type: sql.BigInt, value: target.id_kontak_user }
            : { type: sql.VarChar(100), value: target.nomor_akun }
      }
    );

    if (accountRes.rows.length === 0) {
      throw NotFoundError('Akun target kontak tidak ditemukan.', 'ACCOUNT_NOT_FOUND');
    }

    const targetAcc = accountRes.rows[0];
    const targetId = Number(targetAcc.id_akun);

    if (targetId === ownerId) {
      throw BadRequestError(
        'Tidak dapat menambahkan akun sendiri sebagai kontak.',
        'SELF_CONTACT_NOT_ALLOWED'
      );
    }

    if (targetAcc.role === 'ADMIN') {
      throw BadRequestError(
        'Akun admin tidak dapat ditambahkan sebagai kontak transfer.',
        'INVALID_CONTACT_TARGET'
      );
    }

    const dup = await this.db.query<{ id_kontak: number | string }>(
      'SELECT id_kontak FROM kontak WHERE id_pemilik = @ownerId AND id_kontak_user = @targetId',
      {
        ownerId: { type: sql.BigInt, value: ownerId },
        targetId: { type: sql.BigInt, value: targetId }
      }
    );
    if (dup.rows.length > 0) {
      throw ConflictError('Akun sudah ada di daftar kontak.', 'CONTACT_ALREADY_EXISTS');
    }

    const inserted = await this.db.query<{ id_kontak: number | string }>(
      `INSERT INTO kontak (id_pemilik, id_kontak_user)
       OUTPUT INSERTED.id_kontak
       VALUES (@ownerId, @targetId)`,
      {
        ownerId: { type: sql.BigInt, value: ownerId },
        targetId: { type: sql.BigInt, value: targetId }
      }
    );

    return {
      id_kontak: Number(inserted.rows[0].id_kontak),
      id_kontak_user: targetId,
      nama: targetAcc.nama,
      nomor_akun: targetAcc.nomor_akun,
      role: targetAcc.role,
      profile_picture: targetAcc.profile_picture
    };
  }

  async deleteContact(ownerId: number, idKontak: number) {
    const res = await this.db.query<{ id_kontak: number | string }>(
      `DELETE FROM kontak
       OUTPUT DELETED.id_kontak
       WHERE id_kontak = @idKontak AND id_pemilik = @ownerId`,
      {
        idKontak: { type: sql.BigInt, value: idKontak },
        ownerId: { type: sql.BigInt, value: ownerId }
      }
    );
    if (res.rows.length === 0) {
      throw NotFoundError('Kontak tidak ditemukan.', 'CONTACT_NOT_FOUND');
    }
    return { deleted: true, id_kontak: idKontak };
  }
}
