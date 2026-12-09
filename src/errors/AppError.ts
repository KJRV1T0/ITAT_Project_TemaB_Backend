export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: unknown
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function BadRequestError(
  message: string,
  code = 'BAD_REQUEST',
  details?: unknown
): AppError {
  return new AppError(400, code, message, details);
}

export function UnauthorizedError(
  message = 'Autentikasi diperlukan atau token tidak valid.',
  code = 'UNAUTHORIZED'
): AppError {
  return new AppError(401, code, message);
}

export function ForbiddenError(
  message = 'Anda tidak memiliki akses ke endpoint ini.',
  code = 'FORBIDDEN'
): AppError {
  return new AppError(403, code, message);
}

export function NotFoundError(
  message = 'Resource tidak ditemukan.',
  code = 'NOT_FOUND'
): AppError {
  return new AppError(404, code, message);
}

export function ConflictError(
  message: string,
  code = 'CONFLICT',
  details?: unknown
): AppError {
  return new AppError(409, code, message, details);
}

export function UnprocessableError(
  message: string,
  code = 'UNPROCESSABLE_ENTITY',
  details?: unknown
): AppError {
  return new AppError(422, code, message, details);
}
