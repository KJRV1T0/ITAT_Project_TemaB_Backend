import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import YAML from 'yaml';
import { env } from './config/env.js';
import type { DatabaseClient } from './db/client.js';
import { NotFoundError } from './errors/AppError.js';
import { errorHandler } from './middleware/errorHandler.js';
import { createApiLimiter, createLoginLimiter } from './middleware/rateLimiter.js';
import { createAdminRouter } from './routes/admin.routes.js';
import { createAuthRouter } from './routes/auth.routes.js';
import { createTransactionRouter } from './routes/transaction.routes.js';
import { createTransferRouter } from './routes/transfer.routes.js';
import { createWalletRouter } from './routes/wallet.routes.js';
import type { TransferHooks } from './types/domain.js';

export interface CreateAppOptions {
  db: DatabaseClient;
  transferHooks?: TransferHooks;
  enableRateLimit?: boolean;
}

function loadOpenApiSpec(): Record<string, unknown> | null {
  const candidates = [
    path.resolve(process.cwd(), 'docs/openapi.yaml'),
    path.resolve(process.cwd(), '../docs/openapi.yaml')
  ];
  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf-8');
      return YAML.parse(raw) as Record<string, unknown>;
    }
  }
  return null;
}

export function createApp(options: CreateAppOptions): Express {
  const app = express();
  const rateLimitEnabled = options.enableRateLimit ?? env.RATE_LIMIT_ENABLED;

  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(
    cors({
      origin: env.CORS_ORIGIN === '*' ? true : env.CORS_ORIGIN.split(','),
      credentials: true
    })
  );
  app.use(express.json({ limit: '1mb' }));

  const apiLimiter = createApiLimiter(rateLimitEnabled);
  const loginLimiter = createLoginLimiter(rateLimitEnabled);

  app.get('/health', async (_req, res, next) => {
    try {
      await options.db.query('SELECT 1 AS ok');
      res.status(200).json({
        success: true,
        status: 'ok',
        database: options.db.mode,
        timestamp: new Date().toISOString()
      });
    } catch (error) {
      next(error);
    }
  });

  const openApiSpec = loadOpenApiSpec();
  if (openApiSpec) {
    app.get('/api-docs.json', (_req, res) => {
      res.status(200).json(openApiSpec);
    });
    app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));
  }

  app.use('/api/v1', apiLimiter);
  app.use('/api/v1/auth', createAuthRouter(options.db, loginLimiter));
  app.use('/api/v1', createWalletRouter(options.db));
  app.use('/api/v1/transfers', createTransferRouter(options.db, options.transferHooks));
  app.use('/api/v1', createTransactionRouter(options.db));
  app.use('/api/v1/admin', createAdminRouter(options.db));

  app.use((_req, _res, next) => {
    next(NotFoundError('Endpoint tidak ditemukan.', 'ROUTE_NOT_FOUND'));
  });

  app.use(errorHandler);

  return app;
}
