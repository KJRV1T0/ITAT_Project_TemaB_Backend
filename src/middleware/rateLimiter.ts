import rateLimit from 'express-rate-limit';
import type { RequestHandler } from 'express';

const passthrough: RequestHandler = (_req, _res, next) => next();

export function createLoginLimiter(enabled: boolean): RequestHandler {
  if (!enabled) {
    return passthrough;
  }
  return rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Terlalu banyak percobaan login. Silakan coba lagi dalam 1 menit.'
      }
    }
  });
}

export function createApiLimiter(enabled: boolean): RequestHandler {
  if (!enabled) {
    return passthrough;
  }
  return rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Batas request API tercapai. Silakan coba lagi sebentar.'
      }
    }
  });
}
