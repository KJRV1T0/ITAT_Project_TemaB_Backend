import { Router, type RequestHandler } from 'express';
import type { DatabaseClient } from '../db/client.js';
import { authenticate } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { AuthService } from '../services/auth.service.js';
import { createAuthController } from '../controllers/auth.controller.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import {
  loginSchema,
  registerSchema,
  setPinSchema,
  verifyPinSchema
} from '../validators/auth.validator.js';

export function createAuthRouter(
  db: DatabaseClient,
  loginLimiter: RequestHandler
): Router {
  const router = Router();
  const controller = createAuthController(new AuthService(db));

  router.post(
    '/register',
    validate({ body: registerSchema }),
    asyncHandler(controller.register)
  );
  router.post(
    '/login',
    loginLimiter,
    validate({ body: loginSchema }),
    asyncHandler(controller.login)
  );
  router.get('/me', authenticate, asyncHandler(controller.me));
  router.put(
    '/pin',
    authenticate,
    validate({ body: setPinSchema }),
    asyncHandler(controller.setPin)
  );
  router.post(
    '/verify-pin',
    authenticate,
    validate({ body: verifyPinSchema }),
    asyncHandler(controller.verifyPin)
  );

  return router;
}
