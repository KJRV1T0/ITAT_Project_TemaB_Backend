import type { Request, Response } from 'express';
import type { WalletService } from '../services/wallet.service.js';

export function createWalletController(walletService: WalletService) {
  return {
    getWallet: async (req: Request, res: Response) => {
      const wallet = await walletService.getMyWallet(req.user!.id_akun);
      res.status(200).json({ success: true, data: wallet });
    },

    searchAccounts: async (req: Request, res: Response) => {
      const { q, role, limit } = req.query as unknown as {
        q?: string;
        role?: 'mahasiswa' | 'toko';
        limit: number;
      };
      const items = await walletService.searchAccounts(req.user!.id_akun, {
        q,
        role,
        limit
      });
      res.status(200).json({ success: true, data: { items } });
    },

    getAccountByIdentifier: async (req: Request, res: Response) => {
      const account = await walletService.getAccountByIdentifier(
        String(req.params.identifier)
      );
      res.status(200).json({ success: true, data: account });
    },

    listContacts: async (req: Request, res: Response) => {
      const items = await walletService.listContacts(req.user!.id_akun);
      res.status(200).json({ success: true, data: { items } });
    },

    addContact: async (req: Request, res: Response) => {
      const contact = await walletService.addContact(req.user!.id_akun, req.body);
      res.status(201).json({ success: true, data: contact });
    },

    deleteContact: async (req: Request, res: Response) => {
      const result = await walletService.deleteContact(
        req.user!.id_akun,
        Number(req.params.idKontak)
      );
      res.status(200).json({ success: true, data: result });
    }
  };
}
