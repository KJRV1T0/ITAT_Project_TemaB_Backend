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

  router.get('/wallet', authenticate, asyncHandler(controller.getWallet));
  router.get(
    '/accounts/search',
    authenticate,
    validate({ query: searchAccountsQuerySchema }),
    asyncHandler(controller.searchAccounts)
  );
  router.get(
    '/accounts/:identifier',
    authenticate,
    validate({ params: accountIdentifierParamSchema }),
    asyncHandler(controller.getAccountByIdentifier)
  );
  router.get('/contacts', authenticate, asyncHandler(controller.listContacts));
  router.post(
    '/contacts',
    authenticate,
    validate({ body: createContactSchema }),
    asyncHandler(controller.addContact)
  );
  router.delete(
    '/contacts/:idKontak',
    authenticate,
    validate({ params: deleteContactParamSchema }),
    asyncHandler(controller.deleteContact)
  );

  return router;
}
