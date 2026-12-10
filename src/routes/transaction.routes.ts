import { Router } from 'express';
import type { DatabaseClient } from '../db/client.js';
import { authenticate } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { TransactionService } from '../services/transaction.service.js';
import { createTransactionController } from '../controllers/transaction.controller.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import {
  invoiceIdParamSchema,
  userTransactionsQuerySchema
} from '../validators/transaction.validator.js';

export function createTransactionRouter(db: DatabaseClient): Router {
  const router = Router();
  const controller = createTransactionController(new TransactionService(db));

  router.get(
    '/transactions',
    authenticate,
    validate({ query: userTransactionsQuerySchema }),
    asyncHandler(controller.listMyTransactions)
  );
  router.get(
    '/invoices',
    authenticate,
    validate({ query: userTransactionsQuerySchema }),
    asyncHandler(controller.listMyInvoices)
  );
  router.get(
    '/invoices/:idInvoice',
    authenticate,
    validate({ params: invoiceIdParamSchema }),
    asyncHandler(controller.getInvoiceDetail)
  );

  return router;
}
