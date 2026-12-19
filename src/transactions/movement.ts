import { TransactionType } from './transaction.entity';

/** Un mouvement d'argent : débit d'un portefeuille, crédit d'un autre, ou entrée/sortie externe */
export interface Movement {
  type: TransactionType;
  amount: number;
  fromWalletId: string | null;
  toWalletId: string | null;
  reference?: string;
  idempotencyKey?: string;
  refundOfId?: string;
  /** Le destinataire doit avoir une identité vérifiée (D1) */
  requiresVerifiedRecipient: boolean;
}
