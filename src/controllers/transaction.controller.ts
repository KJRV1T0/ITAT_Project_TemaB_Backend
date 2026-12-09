import type { Request, Response } from 'express';
import type { TransactionService } from '../services/transaction.service.js';

export function createTransactionController(transactionService: TransactionService) {
  return {
    listMyTransactions: async (req: Request, res: Response) => {
      const query = req.query as unknown as {
        date?: string;
        start_date?: string;
        end_date?: string;
        tipe?: 'TOP_UP' | 'TRANSFER';
        direction: 'in' | 'out' | 'all';
        limit: number;
        offset: number;
      };
      const result = await transactionService.listUserTransactions(
        req.user!.id_akun,
        query
      );
      res.status(200).json({ success: true, data: result });
    },

    listMyInvoices: async (req: Request, res: Response) => {
      const query = req.query as unknown as {
        date?: string;
        start_date?: string;
        end_date?: string;
        limit: number;
        offset: number;
      };
      const result = await transactionService.listUserInvoices(req.user!.id_akun, query);
      res.status(200).json({ success: true, data: result });
    },

    getInvoiceDetail: async (req: Request, res: Response) => {
      const detail = await transactionService.getInvoiceDetail(
        Number(req.params.idInvoice),
        { id_akun: req.user!.id_akun, role: req.user!.role }
      );
      res.status(200).json({ success: true, data: detail });
    }
  };
}
