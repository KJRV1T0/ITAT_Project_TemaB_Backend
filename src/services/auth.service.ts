import { sql, type DatabaseClient } from '../db/client.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError
} from '../errors/AppError.js';
import { signAccessToken } from '../middleware/auth.js';
import type { UserRole } from '../types/domain.js';
import { generateAccountNumber } from '../utils/accountNumber.js';
import { hashSecret, verifySecret } from '../utils/hash.js';

interface AkunRow {
  id_akun: number | string;
  nama: string;
  email: string;
  password_hash: string;
  pin_hash: string | null;
  nomor_akun: string;
  role: UserRole;
  dibuat_pada: string | Date;
  profile_picture: string | null;
  id_dompet: number | string | null;
  saldo: string | number | null;
  diupdate_pada: string | Date | null;
}

export interface PublicUserDto {
  id_akun: number;
  nama: string;
  email: string;
  nomor_akun: string;
  role: UserRole;
  profile_picture: string | null;
  has_pin: boolean;
  dibuat_pada: string | Date;
}

function toPublicUser(row: AkunRow): PublicUserDto {
  return {
    id_akun: Number(row.id_akun),
    nama: row.nama,
    email: row.email,
    nomor_akun: row.nomor_akun,
    role: row.role,
    profile_picture: row.profile_picture,
    has_pin: Boolean(row.pin_hash),
    dibuat_pada: row.dibuat_pada
  };
}

function toDompetDto(row: AkunRow) {
  if (row.id_dompet === null || row.id_dompet === undefined) {
    return null;
  }
  return {
    id_dompet: Number(row.id_dompet),
    saldo: Number(row.saldo ?? 0),
    diupdate_pada: row.diupdate_pada
  };
}

export class AuthService {
  constructor(private readonly db: DatabaseClient) {}

  async register(input: {
    nama: string;
    email: string;
    password: string;
    role: 'MAHASISWA' | 'TOKO';
    pin?: string;
    profile_picture?: string;
  }) {
    const existing = await this.db.query<{ id_akun: number | string }>(
      'SELECT id_akun FROM akun WHERE email = @email',
      { email: { type: sql.VarChar(254), value: input.email } }
    );
    if (existing.rows.length > 0) {
      throw ConflictError('Email sudah terdaftar.', 'EMAIL_ALREADY_EXISTS');
    }

    const passwordHash = await hashSecret(input.password);
    const pinHash = input.pin ? await hashSecret(input.pin) : null;

    const created = await this.db.withTransaction(async (tx) => {
      let nomorAkun = generateAccountNumber(input.role);
      for (let attempt = 0; attempt < 5; attempt++) {
        const dupNomor = await tx.query<{ id_akun: number | string }>(
          'SELECT id_akun FROM akun WHERE nomor_akun = @nomor_akun',
          { nomor_akun: { type: sql.VarChar(100), value: nomorAkun } }
        );
        if (dupNomor.rows.length === 0) break;
        nomorAkun = generateAccountNumber(input.role);
      }

      const akunRes = await tx.query<{
        id_akun: number | string;
        nama: string;
        email: string;
        nomor_akun: string;
        role: UserRole;
        dibuat_pada: string | Date;
        profile_picture: string | null;
      }>(
        `INSERT INTO akun (nomor_akun, nama, email, password_hash, pin_hash, role, profile_picture)
         OUTPUT INSERTED.id_akun, INSERTED.nama, INSERTED.email, INSERTED.nomor_akun,
                INSERTED.role, INSERTED.dibuat_pada, INSERTED.profile_picture
         VALUES (@nomor_akun, @nama, @email, @password_hash, @pin_hash, @role, @profile_picture)`,
        {
          nomor_akun: { type: sql.VarChar(100), value: nomorAkun },
          nama: { type: sql.VarChar(100), value: input.nama },
          email: { type: sql.VarChar(254), value: input.email },
          password_hash: { type: sql.VarChar(255), value: passwordHash },
          pin_hash: { type: sql.VarChar(255), value: pinHash },
          role: { type: sql.VarChar(10), value: input.role },
          profile_picture: {
            type: sql.VarChar(255),
            value: input.profile_picture ?? null
          }
        }
      );
      const akun = akunRes.rows[0];

      const dompetRes = await tx.query<{
        id_dompet: number | string;
        saldo: string | number;
        diupdate_pada: string | Date;
      }>(
        `INSERT INTO dompet (id_akun, saldo)
         OUTPUT INSERTED.id_dompet, INSERTED.saldo, INSERTED.diupdate_pada
         VALUES (@id_akun, 0)`,
        { id_akun: { type: sql.BigInt, value: Number(akun.id_akun) } }
      );
      const dompet = dompetRes.rows[0];

      return { akun, dompet };
    });

    const user: PublicUserDto = {
      id_akun: Number(created.akun.id_akun),
      nama: created.akun.nama,
      email: created.akun.email,
      nomor_akun: created.akun.nomor_akun,
      role: created.akun.role,
      profile_picture: created.akun.profile_picture,
      has_pin: Boolean(pinHash),
      dibuat_pada: created.akun.dibuat_pada
    };

    const token = signAccessToken(user);

    return {
      token,
      user,
      dompet: {
        id_dompet: Number(created.dompet.id_dompet),
        saldo: Number(created.dompet.saldo),
        diupdate_pada: created.dompet.diupdate_pada
      }
    };
  }

  async login(input: { email: string; password: string }) {
    const res = await this.db.query<AkunRow>(
      `SELECT a.*, d.id_dompet, d.saldo, d.diupdate_pada
       FROM akun a
       LEFT JOIN dompet d ON d.id_akun = a.id_akun
       WHERE a.email = @email`,
      { email: { type: sql.VarChar(254), value: input.email } }
    );

    if (res.rows.length === 0) {
      throw UnauthorizedError('Email atau password salah.', 'INVALID_CREDENTIALS');
    }

    const row = res.rows[0];
    const passwordValid = await verifySecret(input.password, row.password_hash);
    if (!passwordValid) {
      throw UnauthorizedError('Email atau password salah.', 'INVALID_CREDENTIALS');
    }

    const user = toPublicUser(row);
    const token = signAccessToken(user);

    return {
      token,
      user,
      dompet: toDompetDto(row)
    };
  }

  async getMe(idAkun: number) {
    const res = await this.db.query<AkunRow>(
      `SELECT a.*, d.id_dompet, d.saldo, d.diupdate_pada
       FROM akun a
       LEFT JOIN dompet d ON d.id_akun = a.id_akun
       WHERE a.id_akun = @id_akun`,
      { id_akun: { type: sql.BigInt, value: idAkun } }
    );
    if (res.rows.length === 0) {
      throw NotFoundError('Akun tidak ditemukan.', 'ACCOUNT_NOT_FOUND');
    }

    const row = res.rows[0];
    return {
      user: toPublicUser(row),
      dompet: toDompetDto(row)
    };
  }

  async setPin(idAkun: number, input: { pin: string; current_pin?: string }) {
    const res = await this.db.query<{ id_akun: number | string; pin_hash: string | null }>(
      'SELECT id_akun, pin_hash FROM akun WHERE id_akun = @id_akun',
      { id_akun: { type: sql.BigInt, value: idAkun } }
    );
    if (res.rows.length === 0) {
      throw NotFoundError('Akun tidak ditemukan.', 'ACCOUNT_NOT_FOUND');
    }

    const existingHash = res.rows[0].pin_hash;
    if (existingHash && input.current_pin !== undefined) {
      const ok = await verifySecret(input.current_pin, existingHash);
      if (!ok) {
        throw ForbiddenError('PIN saat ini salah.', 'INVALID_PIN');
      }
    }

    const newPinHash = await hashSecret(input.pin);
    await this.db.query(
      'UPDATE akun SET pin_hash = @pin_hash WHERE id_akun = @id_akun',
      {
        pin_hash: { type: sql.VarChar(255), value: newPinHash },
        id_akun: { type: sql.BigInt, value: idAkun }
      }
    );

    return { has_pin: true };
  }

  async verifyPin(idAkun: number, pin: string) {
    const res = await this.db.query<{ pin_hash: string | null }>(
      'SELECT pin_hash FROM akun WHERE id_akun = @id_akun',
      { id_akun: { type: sql.BigInt, value: idAkun } }
    );
    if (res.rows.length === 0) {
      throw NotFoundError('Akun tidak ditemukan.', 'ACCOUNT_NOT_FOUND');
    }
    const pinHash = res.rows[0].pin_hash;
    if (!pinHash) {
      throw BadRequestError('PIN belum diatur untuk akun ini.', 'PIN_NOT_SET');
    }

    const valid = await verifySecret(pin, pinHash);
    if (!valid) {
      throw ForbiddenError('PIN transaksi salah.', 'INVALID_PIN');
    }

    return { valid: true };
  }
}
