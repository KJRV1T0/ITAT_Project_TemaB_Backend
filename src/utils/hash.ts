import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

export async function hashSecret(plain: string): Promise<string> {
  return bcrypt.hash(plain, 10);
}

export async function verifySecret(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export function computeRequestHash(payload: Record<string, unknown>): string {
  const ordered: Record<string, unknown> = {};
  for (const key of Object.keys(payload).sort()) {
    ordered[key] = payload[key];
  }
  const canonical = JSON.stringify(ordered);
  return crypto.createHash('sha256').update(canonical).digest('hex');
}
