import { Router } from 'express';
import type { DatabaseClient } from '../db/client.js';
import { authenticate } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { WalletService } from '../services/wallet.service.js';
import { createWalletController } from '../controllers/wallet.controller.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import {
  accountIdentifierParamSchema,
  createContactSchema,
  deleteContactParamSchema,
  searchAccountsQuerySchema
} from '../validators/wallet.validator.js';

export function createWalletRouter(db: DatabaseClient): Router {
  const router = Router();
  const controller = createWalletController(new WalletService(db));

  router.use(authenticate);

  router.get('/wallet', asyncHandler(controller.getWallet));
  router.get(
    '/accounts/search',
    validate({ query: searchAccountsQuerySchema }),
    asyncHandler(controller.searchAccounts)
  );
  router.get(
    '/accounts/:identifier',
    validate({ params: accountIdentifierParamSchema }),
    asyncHandler(controller.getAccountByIdentifier)
  );
  router.get('/contacts', asyncHandler(controller.listContacts));
  router.post(
    '/contacts',
    validate({ body: createContactSchema }),
    asyncHandler(controller.addContact)
  );
  router.delete(
    '/contacts/:idKontak',
    validate({ params: deleteContactParamSchema }),
    asyncHandler(controller.deleteContact)
  );

  return router;
}
