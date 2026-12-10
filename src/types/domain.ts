export type UserRole = 'ADMIN' | 'MAHASISWA' | 'TOKO';
export type TransactionType = 'TOPUP' | 'TRANSFER';
export type TransactionStatus = 'SUCCESS' | 'FAILED';

export interface AuthUser {
  id_akun: number;
  email: string;
  nama: string;
  nomor_akun: string;
  role: UserRole;
}

export interface TransferHooks {
  afterSenderDebit?: (context: {
    senderId: number;
    receiverId: number;
    jumlah: number;
    idempotencyKey: string;
  }) => Promise<void> | void;
}
