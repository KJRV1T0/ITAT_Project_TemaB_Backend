import type { DatabaseClient } from '../db/client.js';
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
      id_dompet: number;
      id_akun: number;
      nama: string;
      nomor_akun: string;
      role: UserRole;
      saldo: string | number;
      diupdate_pada: string | Date;
    }>(
      `SELECT d.id_dompet, d.id_akun, a.nama, a.nomor_akun, a.role, d.saldo, d.diupdate_pada
       FROM dompet d
       JOIN akun a ON a.id_akun = d.id_akun
       WHERE d.id_akun = $1`,
      [idAkun]
    );

    if (res.rows.length === 0) {
      throw NotFoundError('Dompet tidak ditemukan.', 'WALLET_NOT_FOUND');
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
    filters: { q?: string; role?: 'mahasiswa' | 'toko'; limit: number }
  ): Promise<PublicAccountSummary[]> {
    const params: unknown[] = [requesterId];
    const conditions: string[] = ["role IN ('mahasiswa', 'toko')", 'id_akun <> $1'];

    if (filters.role) {
      params.push(filters.role);
      conditions.push(`role = $${params.length}`);
    }

    if (filters.q && filters.q.length > 0) {
      params.push(`%${filters.q}%`);
      const idx = params.length;
      conditions.push(
        `(nama ILIKE $${idx} OR email ILIKE $${idx} OR nomor_akun ILIKE $${idx})`
      );
    }

    params.push(filters.limit);
    const limitIdx = params.length;

    const res = await this.db.query<PublicAccountSummary>(
      `SELECT id_akun, nama, nomor_akun, role, profile_picture
       FROM akun
       WHERE ${conditions.join(' AND ')}
       ORDER BY CASE WHEN role = 'toko' THEN 0 ELSE 1 END, nama ASC
       LIMIT $${limitIdx}`,
      params
    );

    return res.rows.map((row) => ({
      ...row,
      id_akun: Number(row.id_akun)
    }));
  }

  async getAccountByIdentifier(identifier: string): Promise<PublicAccountSummary> {
    const isNumeric = /^\d+$/.test(identifier);
    const res = await this.db.query<PublicAccountSummary>(
      isNumeric
        ? `SELECT id_akun, nama, nomor_akun, role, profile_picture
           FROM akun WHERE id_akun = $1`
        : `SELECT id_akun, nama, nomor_akun, role, profile_picture
           FROM akun WHERE UPPER(nomor_akun) = UPPER($1)`,
      [isNumeric ? Number(identifier) : identifier]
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
      id_kontak: number;
      id_kontak_user: number;
      nama: string;
      nomor_akun: string;
      role: UserRole;
      profile_picture: string | null;
    }>(
      `SELECT k.id_kontak, k.id_kontak_user, a.nama, a.nomor_akun, a.role, a.profile_picture
       FROM kontak k
       JOIN akun a ON a.id_akun = k.id_kontak_user
       WHERE k.id_pemilik = $1
       ORDER BY CASE WHEN a.role = 'toko' THEN 0 ELSE 1 END, a.nama ASC`,
      [ownerId]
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
      id_akun: number;
      nama: string;
      nomor_akun: string;
      role: UserRole;
      profile_picture: string | null;
    }>(
      target.id_kontak_user !== undefined
        ? 'SELECT id_akun, nama, nomor_akun, role, profile_picture FROM akun WHERE id_akun = $1'
        : 'SELECT id_akun, nama, nomor_akun, role, profile_picture FROM akun WHERE UPPER(nomor_akun) = UPPER($1)',
      [target.id_kontak_user ?? target.nomor_akun]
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

    if (targetAcc.role === 'admin') {
      throw BadRequestError(
        'Akun admin tidak dapat ditambahkan sebagai kontak transfer.',
        'INVALID_CONTACT_TARGET'
      );
    }

    const dup = await this.db.query<{ id_kontak: number }>(
      'SELECT id_kontak FROM kontak WHERE id_pemilik = $1 AND id_kontak_user = $2',
      [ownerId, targetId]
    );
    if (dup.rows.length > 0) {
      throw ConflictError('Akun sudah ada di daftar kontak.', 'CONTACT_ALREADY_EXISTS');
    }

    const inserted = await this.db.query<{ id_kontak: number }>(
      'INSERT INTO kontak (id_pemilik, id_kontak_user) VALUES ($1, $2) RETURNING id_kontak',
      [ownerId, targetId]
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
    const res = await this.db.query<{ id_kontak: number }>(
      'DELETE FROM kontak WHERE id_kontak = $1 AND id_pemilik = $2 RETURNING id_kontak',
      [idKontak, ownerId]
    );
    if (res.rows.length === 0) {
      throw NotFoundError('Kontak tidak ditemukan.', 'CONTACT_NOT_FOUND');
    }
    return { deleted: true, id_kontak: idKontak };
  }
}
