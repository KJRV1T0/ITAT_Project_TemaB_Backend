import type { DatabaseClient } from '../db/client.js';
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
  id_akun: number;
  nama: string;
  email: string;
  password_hash: string;
  pin_hash: string | null;
  nomor_akun: string;
  role: UserRole;
  dibuat_pada: string | Date;
  profile_picture: string | null;
  id_dompet: number;
  saldo: string | number;
  diupdate_pada: string | Date;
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

export class AuthService {
  constructor(private readonly db: DatabaseClient) {}

  async register(input: {
    nama: string;
    email: string;
    password: string;
    role: 'mahasiswa' | 'toko';
    pin?: string;
    profile_picture?: string;
  }) {
    const existing = await this.db.query<{ id_akun: number }>(
      'SELECT id_akun FROM akun WHERE email = $1',
      [input.email]
    );
    if (existing.rows.length > 0) {
      throw ConflictError('Email sudah terdaftar.', 'EMAIL_ALREADY_EXISTS');
    }

    const passwordHash = await hashSecret(input.password);
    const pinHash = input.pin ? await hashSecret(input.pin) : null;

    const created = await this.db.withTransaction(async (tx) => {
      let nomorAkun = generateAccountNumber(input.role);
      for (let attempt = 0; attempt < 5; attempt++) {
        const dupNomor = await tx.query<{ id_akun: number }>(
          'SELECT id_akun FROM akun WHERE nomor_akun = $1',
          [nomorAkun]
        );
        if (dupNomor.rows.length === 0) break;
        nomorAkun = generateAccountNumber(input.role);
      }

      const akunRes = await tx.query<{
        id_akun: number;
        nama: string;
        email: string;
        nomor_akun: string;
        role: UserRole;
        dibuat_pada: string | Date;
        profile_picture: string | null;
      }>(
        `INSERT INTO akun (nama, email, password_hash, pin_hash, nomor_akun, role, profile_picture)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id_akun, nama, email, nomor_akun, role, dibuat_pada, profile_picture`,
        [
          input.nama,
          input.email,
          passwordHash,
          pinHash,
          nomorAkun,
          input.role,
          input.profile_picture ?? null
        ]
      );
      const akun = akunRes.rows[0];

      const dompetRes = await tx.query<{
        id_dompet: number;
        saldo: string | number;
        diupdate_pada: string | Date;
      }>(
        `INSERT INTO dompet (id_akun, saldo)
         VALUES ($1, 0)
         RETURNING id_dompet, saldo, diupdate_pada`,
        [akun.id_akun]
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
       JOIN dompet d ON d.id_akun = a.id_akun
       WHERE a.email = $1`,
      [input.email]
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
      dompet: {
        id_dompet: Number(row.id_dompet),
        saldo: Number(row.saldo),
        diupdate_pada: row.diupdate_pada
      }
    };
  }

  async getMe(idAkun: number) {
    const res = await this.db.query<AkunRow>(
      `SELECT a.*, d.id_dompet, d.saldo, d.diupdate_pada
       FROM akun a
       JOIN dompet d ON d.id_akun = a.id_akun
       WHERE a.id_akun = $1`,
      [idAkun]
    );
    if (res.rows.length === 0) {
      throw NotFoundError('Akun tidak ditemukan.', 'ACCOUNT_NOT_FOUND');
    }

    const row = res.rows[0];
    return {
      user: toPublicUser(row),
      dompet: {
        id_dompet: Number(row.id_dompet),
        saldo: Number(row.saldo),
        diupdate_pada: row.diupdate_pada
      }
    };
  }

  async setPin(idAkun: number, input: { pin: string; current_pin?: string }) {
    const res = await this.db.query<{ id_akun: number; pin_hash: string | null }>(
      'SELECT id_akun, pin_hash FROM akun WHERE id_akun = $1',
      [idAkun]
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
    await this.db.query('UPDATE akun SET pin_hash = $1 WHERE id_akun = $2', [
      newPinHash,
      idAkun
    ]);

    return { has_pin: true };
  }

  async verifyPin(idAkun: number, pin: string) {
    const res = await this.db.query<{ pin_hash: string | null }>(
      'SELECT pin_hash FROM akun WHERE id_akun = $1',
      [idAkun]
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
