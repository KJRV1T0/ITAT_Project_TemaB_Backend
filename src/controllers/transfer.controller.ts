import type { Request, Response } from 'express';
import { resolveIdempotencyKey } from '../services/idempotency.helper.js';
import type { TransferService } from '../services/transfer.service.js';

export function createTransferController(transferService: TransferService) {
  return {
    createTransfer: async (req: Request, res: Response) => {
      const idempotencyKey = resolveIdempotencyKey(
        req.headers['idempotency-key'],
        req.body.idempotency_key
      );
      const outcome = await transferService.executeTransfer({
        senderId: req.user!.id_akun,
        id_penerima: req.body.id_penerima,
        nomor_akun_penerima: req.body.nomor_akun_penerima,
        jumlah: req.body.jumlah,
        catatan: req.body.catatan,
        pin: req.body.pin,
        idempotencyKey
      });
      res.status(outcome.statusCode).json({ success: true, data: outcome.data });
    }
  };
}
