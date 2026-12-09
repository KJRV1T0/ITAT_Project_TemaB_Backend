export type UserRole = 'admin' | 'mahasiswa' | 'toko';
export type TransactionType = 'TOP_UP' | 'TRANSFER';
export type TransactionStatus = 'PENDING' | 'SUCCESS' | 'FAILED';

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
