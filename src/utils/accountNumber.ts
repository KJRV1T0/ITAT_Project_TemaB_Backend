import crypto from 'node:crypto';
import type { UserRole } from '../types/domain.js';

const ROLE_PREFIX: Record<UserRole, string> = {
  admin: 'ADM',
  mahasiswa: 'MHS',
  toko: 'TKO'
};

export function generateAccountNumber(role: UserRole): string {
  const prefix = ROLE_PREFIX[role];
  const numericPart = crypto.randomInt(1000, 999999).toString().padStart(6, '0');
  return `${prefix}-${numericPart}`;
}
