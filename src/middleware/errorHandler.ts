import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../errors/AppError.js';

interface SqlLikeError extends Error {
  number?: number;
  code?: string;
  originalError?: {
    info?: {
      number?: number;
      message?: string;
    };
    number?: number;
  };
  precedingErrors?: Array<{ number?: number }>;
}

function extractSqlErrorNumber(err: SqlLikeError): number | undefined {
  return (
    err?.number ??
    err?.originalError?.info?.number ??
    err?.originalError?.number ??
    err?.precedingErrors?.[0]?.number
  );
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {})
      }
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Input tidak valid.',
        details: err.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message
        }))
      }
    });
    return;
  }

  if (err instanceof SyntaxError && 'body' in err) {
    res.status(400).json({
      success: false,
      error: {
        code: 'INVALID_JSON',
        message: 'Body JSON tidak valid.'
      }
    });
    return;
  }

  const sqlErr = err as SqlLikeError;
  const sqlErrNum = extractSqlErrorNumber(sqlErr);

  // SQL Server 2601 (unique index) & 2627 (unique constraint)
  if (sqlErrNum === 2601 || sqlErrNum === 2627) {
    res.status(409).json({
      success: false,
      error: {
        code: 'DUPLICATE_RESOURCE',
        message: 'Data duplikat melanggar constraint unik database.'
      }
    });
    return;
  }

  // SQL Server 547 (CHECK constraint or FOREIGN KEY violation)
  if (sqlErrNum === 547) {
    const isForeignKey = /FOREIGN KEY|REFERENCE constraint/i.test(sqlErr.message ?? '');
    if (isForeignKey) {
      res.status(400).json({
        success: false,
        error: {
          code: 'FOREIGN_KEY_VIOLATION',
          message: 'Referensi akun atau transaksi tidak ditemukan.'
        }
      });
      return;
    }

    res.status(422).json({
      success: false,
      error: {
        code: 'CONSTRAINT_VIOLATION',
        message: 'Operasi melanggar aturan integritas data (mis. saldo tidak boleh minus).'
      }
    });
    return;
  }

  console.error('[errorHandler]', err);
  res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Terjadi kesalahan internal pada server.'
    }
  });
}
