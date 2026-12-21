import { ConflictException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Movement } from './movement';
import { Transaction, TransactionType } from './transaction.entity';

const REUSED_KEY_MESSAGE = 'Cette clé d’idempotence a déjà été utilisée pour une autre opération';

/**
 * Rejeu sans double effet : une clé déjà utilisée renvoie l'opération d'origine si elle
 * correspond à la requête, et refuse (409) si elle a servi à autre chose.
 */
@Injectable()
export class IdempotentReplay {
  constructor(@InjectRepository(Transaction) private readonly transactions: Repository<Transaction>) {}

  async findMovement(movement: Movement): Promise<Transaction | null> {
    if (!movement.idempotencyKey) return null;
    const existing = await this.transactions.findOne({ where: { idempotencyKey: movement.idempotencyKey } });
    if (!existing) return null;

    const same =
      existing.type === movement.type &&
      existing.amount === movement.amount &&
      existing.fromWalletId === movement.fromWalletId &&
      existing.toWalletId === movement.toWalletId &&
      existing.refundOfId === (movement.refundOfId ?? null);
    if (!same) throw new ConflictException(REUSED_KEY_MESSAGE);
    return existing;
  }

  /** Rejeu d'un remboursement : même transfert d'origine, même montant si précisé */
  async findRefund(transactionId: string, idempotencyKey: string, requestedAmount?: number): Promise<Transaction | null> {
    const existing = await this.transactions.findOne({ where: { idempotencyKey } });
    if (!existing) return null;

    const same =
      existing.type === TransactionType.REFUND &&
      existing.refundOfId === transactionId &&
      (requestedAmount === undefined || existing.amount === requestedAmount);
    if (!same) throw new ConflictException(REUSED_KEY_MESSAGE);
    return existing;
  }
}
