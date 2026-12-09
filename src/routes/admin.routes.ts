import { Router } from 'express';
import type { DatabaseClient } from '../db/client.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { AdminService } from '../services/admin.service.js';
import { TopUpService } from '../services/topup.service.js';
import { createAdminController } from '../controllers/admin.controller.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import {
  adminAccountIdParamSchema,
  adminAccountsQuerySchema,
  adminTopUpSchema,
  adminTransactionsQuerySchema
} from '../validators/transaction.validator.js';

export function createAdminRouter(db: DatabaseClient): Router {
  const router = Router();
  const controller = createAdminController(
    new TopUpService(db),
    new AdminService(db)
  );

  router.use(authenticate, requireRole('admin'));

  router.post(
    '/topup',
    validate({ body: adminTopUpSchema }),
    asyncHandler(controller.topUp)
  );
  router.get(
    '/accounts',
    validate({ query: adminAccountsQuerySchema }),
    asyncHandler(controller.listAccounts)
  );
  router.get(
    '/transactions',
    validate({ query: adminTransactionsQuerySchema }),
    asyncHandler(controller.listTransactions)
  );
  router.get(
    '/accounts/:idAkun/transactions',
    validate({
      params: adminAccountIdParamSchema,
      query: adminTransactionsQuerySchema
    }),
    asyncHandler(controller.listAccountTransactions)
  );
  router.get('/summary', asyncHandler(controller.getSummary));

  return router;
}
