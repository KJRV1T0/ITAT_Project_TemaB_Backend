import type { Request, Response } from 'express';
import type { AuthService } from '../services/auth.service.js';

export function createAuthController(authService: AuthService) {
  return {
    register: async (req: Request, res: Response) => {
      const result = await authService.register(req.body);
      res.status(201).json({ success: true, data: result });
    },

    login: async (req: Request, res: Response) => {
      const result = await authService.login(req.body);
      res.status(200).json({ success: true, data: result });
    },

    me: async (req: Request, res: Response) => {
      const result = await authService.getMe(req.user!.id_akun);
      res.status(200).json({ success: true, data: result });
    },

    setPin: async (req: Request, res: Response) => {
      const result = await authService.setPin(req.user!.id_akun, req.body);
      res.status(200).json({ success: true, data: result });
    },

    verifyPin: async (req: Request, res: Response) => {
      const result = await authService.verifyPin(req.user!.id_akun, req.body.pin);
      res.status(200).json({ success: true, data: result });
    }
  };
}
