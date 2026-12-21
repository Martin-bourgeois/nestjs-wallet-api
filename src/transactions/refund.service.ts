import { ConflictException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { isUniqueViolation } from '../common/db-errors';
import { ControlRefusalJournal } from './control-refusal-journal';
import { IdempotentReplay } from './idempotent-replay';
import { LedgerPoster } from './ledger-poster';
import { Transaction, TransactionType } from './transaction.entity';
import { TransactionQueries } from './transaction-queries';

/**
 * Remboursement (E1) : écriture inverse d'un transfert, sans effacer l'original.
 * Le total remboursé ne dépasse jamais le montant du transfert (E2). Tout se fait dans une
 * seule transaction SQL : si le destinataire n'a plus assez d'argent, rien n'est modifié.
 */
@Injectable()
export class RefundService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly poster: LedgerPoster,
    private readonly queries: TransactionQueries,
    private readonly replay: IdempotentReplay,
    private readonly refusals: ControlRefusalJournal,
  ) {}

  /** Sans montant, rembourse le reste non remboursé */
  async refund(
    transactionId: string,
    requestedAmount?: number,
    reference?: string,
    idempotencyKey?: string,
  ): Promise<Transaction> {
    const original = await this.queries.findTransaction(transactionId);

    if (idempotencyKey) {
      const previous = await this.replay.findRefund(transactionId, idempotencyKey, requestedAmount);
      if (previous) return previous;
    }

    const amount = this.amountFor(original, requestedAmount);

    try {
      return await this.dataSource.transaction(async (manager) => {
        // Écriture en partie double d'abord : un refus (fonds insuffisants) n'a rien modifié
        const refund = await this.poster.post(manager, {
          type: TransactionType.REFUND,
          amount,
          fromWalletId: original.toWalletId,
          toWalletId: original.fromWalletId,
          reference,
          idempotencyKey,
          refundOfId: original.id,
          requiresVerifiedRecipient: true,
        });

        // Réservation sur le transfert d'origine (compare-and-set) : ne passe que si le total
        // remboursé n'a pas bougé depuis la lecture ; sinon une autre requête a gagné la course
        const reserved = await manager
          .createQueryBuilder()
          .update(Transaction)
          .set({ refundedAmount: original.refundedAmount + amount })
          .where('id = :id AND type = :type AND refunded_amount = :refundedBefore', {
            id: transactionId,
            type: TransactionType.TRANSFER,
            refundedBefore: original.refundedAmount,
          })
          .execute();
        if (!reserved.affected) {
          throw new ConflictException('Le reste remboursable a changé pendant la requête : réessayez');
        }
        return refund;
      });
    } catch (error) {
      if (idempotencyKey && isUniqueViolation(error)) {
        const winner = await this.replay.findRefund(transactionId, idempotencyKey, requestedAmount);
        if (winner) return winner;
      }
      await this.refusals.record(error);
      throw error;
    }
  }

  /** Montant à rembourser, après vérification qu'il reste de quoi rembourser */
  private amountFor(original: Transaction, requestedAmount?: number): number {
    if (original.type !== TransactionType.TRANSFER) {
      throw new UnprocessableEntityException('Seul un transfert peut être remboursé');
    }
    const remaining = original.amount - original.refundedAmount;
    if (remaining <= 0) {
      throw new UnprocessableEntityException('Ce transfert est déjà entièrement remboursé');
    }
    const amount = requestedAmount ?? remaining;
    if (amount > remaining) {
      throw new UnprocessableEntityException(
        `Remboursement de ${amount} XOF impossible : il reste ${remaining} XOF remboursable`,
      );
    }
    return amount;
  }
}
