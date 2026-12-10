import { Router } from 'express';
import type { DatabaseClient } from '../db/client.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { TransferService } from '../services/transfer.service.js';
import { createTransferController } from '../controllers/transfer.controller.js';
import type { TransferHooks } from '../types/domain.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { createTransferSchema } from '../validators/transaction.validator.js';

export function createTransferRouter(
  db: DatabaseClient,
  transferHooks?: TransferHooks
): Router {
  const router = Router();
  const controller = createTransferController(new TransferService(db, transferHooks));

  router.post(
    '/',
    authenticate,
    requireRole('MAHASISWA', 'TOKO'),
    validate({ body: createTransferSchema }),
    asyncHandler(controller.createTransfer)
  );

  return router;
}
