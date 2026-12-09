import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { ForbiddenError, UnauthorizedError } from '../errors/AppError.js';
import type { AuthUser, UserRole } from '../types/domain.js';

interface JwtPayloadShape {
  sub: number;
  email: string;
  nama: string;
  nomor_akun: string;
  role: UserRole;
}

export function signAccessToken(user: AuthUser): string {
  const payload: JwtPayloadShape = {
    sub: user.id_akun,
    email: user.email,
    nama: user.nama,
    nomor_akun: user.nomor_akun,
    role: user.role
  };
  return jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn']
  });
}

export function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    next(UnauthorizedError('Header Authorization Bearer token wajib disertakan.'));
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    next(UnauthorizedError('Token JWT kosong.'));
    return;
  }

  try {
    const decoded = jwt.verify(token, env.JWT_SECRET) as unknown as JwtPayloadShape;
    req.user = {
      id_akun: Number(decoded.sub),
      email: decoded.email,
      nama: decoded.nama,
      nomor_akun: decoded.nomor_akun,
      role: decoded.role
    };
    next();
  } catch {
    next(UnauthorizedError('Token JWT tidak valid atau sudah kedaluwarsa.'));
  }
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(UnauthorizedError());
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      next(
        ForbiddenError(
          `Akses ditolak. Endpoint ini hanya untuk role: ${allowedRoles.join(', ')}.`
        )
      );
      return;
    }
    next();
  };
}
