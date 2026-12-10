import crypto from 'node:crypto';
import type { UserRole } from '../types/domain.js';

const ROLE_LEADING_DIGIT: Record<UserRole, string> = {
  ADMIN: '8',
  MAHASISWA: '5',
  TOKO: '6'
};

function computeLuhnCheckDigit(digitsWithoutCheck: string): string {
  let sum = 0;
  let shouldDouble = true;
  for (let i = digitsWithoutCheck.length - 1; i >= 0; i--) {
    let digit = Number(digitsWithoutCheck[i]);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  const checkDigit = (10 - (sum % 10)) % 10;
  return String(checkDigit);
}

/**
 * Menghasilkan nomor akun 12 digit numerik murni dengan check digit Luhn
 * agar memenuhi constraint DB: CHECK (nomor_akun NOT LIKE '%[^0-9]%').
 */
export function generateAccountNumber(role: UserRole): string {
  const prefix = ROLE_LEADING_DIGIT[role];
  const randomBody = crypto.randomInt(0, 10_000_000_000).toString().padStart(10, '0');
  const base11 = `${prefix}${randomBody}`;
  const checkDigit = computeLuhnCheckDigit(base11);
  return `${base11}${checkDigit}`;
}
