import type { Request, Response } from 'express';
import type { AdminService } from '../services/admin.service.js';
import { resolveIdempotencyKey } from '../services/idempotency.helper.js';
import type { TopUpService } from '../services/topup.service.js';
import type { TransactionStatus, TransactionType, UserRole } from '../types/domain.js';

export function createAdminController(
  topUpService: TopUpService,
  adminService: AdminService
) {
  return {
    topUp: async (req: Request, res: Response) => {
      const idempotencyKey = resolveIdempotencyKey(
        req.headers['idempotency-key'],
        req.body.idempotency_key
      );
      const outcome = await topUpService.executeTopUp({
        adminId: req.user!.id_akun,
        id_penerima: req.body.id_penerima,
        nomor_akun_penerima: req.body.nomor_akun_penerima,
        jumlah: req.body.jumlah,
        catatan: req.body.catatan,
        idempotencyKey
      });
      res.status(outcome.statusCode).json({ success: true, data: outcome.data });
    },

    listAccounts: async (req: Request, res: Response) => {
      const query = req.query as unknown as {
        role?: UserRole;
        q?: string;
        limit: number;
        offset: number;
      };
      const result = await adminService.listAccounts(query);
      res.status(200).json({ success: true, data: result });
    },

    listTransactions: async (req: Request, res: Response) => {
      const query = req.query as unknown as {
        role?: 'MAHASISWA' | 'TOKO';
        tipe?: TransactionType;
        status?: TransactionStatus;
        id_akun?: number;
        date?: string;
        start_date?: string;
        end_date?: string;
        limit: number;
        offset: number;
      };
      const result = await adminService.listAllTransactions(query);
      res.status(200).json({ success: true, data: result });
    },

    listAccountTransactions: async (req: Request, res: Response) => {
      const query = req.query as unknown as {
        date?: string;
        start_date?: string;
        end_date?: string;
        limit: number;
        offset: number;
      };
      const result = await adminService.listAccountTransactions(
        Number(req.params.idAkun),
        query
      );
      res.status(200).json({ success: true, data: result });
    },

    getSummary: async (_req: Request, res: Response) => {
      const summary = await adminService.getSummary();
      res.status(200).json({ success: true, data: summary });
    }
  };
}
