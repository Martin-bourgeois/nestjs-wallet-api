import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AuditKind } from '../audit/audit-event.entity';
import { AuditService } from '../audit/audit.service';
import { DailyLimitExceededError, RecipientNotVerifiedError } from './control-errors';
import { EntryDirection, LedgerEntry } from './ledger-entry.entity';
import { Transaction, TransactionType } from './transaction.entity';
import { LedgerPoster } from './ledger-poster';
import { Movement } from './movement';

@Injectable()
export class TransactionsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly poster: LedgerPoster,
  ) {}

  /** Cash-in : l'argent entre dans le portefeuille depuis l'extérieur (agent, mobile money…) */
  deposit(walletId: string, amount: number, reference?: string, idempotencyKey?: string) {
    return this.execute({
      type: TransactionType.DEPOSIT,
      amount,
      fromWalletId: null,
      toWalletId: walletId,
      reference,
      idempotencyKey,
      requiresVerifiedRecipient: false,
    });
  }

  /** Cash-out : l'argent sort du portefeuille vers l'extérieur */
  withdraw(walletId: string, amount: number, reference?: string, idempotencyKey?: string) {
    return this.execute({
      type: TransactionType.WITHDRAWAL,
      amount,
      fromWalletId: walletId,
      toWalletId: null,
      reference,
      idempotencyKey,
      requiresVerifiedRecipient: false,
    });
  }

  /** Transfert entre deux portefeuilles du système */
  transfer(fromWalletId: string, toWalletId: string, amount: number, reference?: string, idempotencyKey?: string) {
    if (fromWalletId === toWalletId) {
      throw new UnprocessableEntityException('Le portefeuille source et le portefeuille destinataire doivent être différents');
    }
    return this.execute({
      type: TransactionType.TRANSFER,
      amount,
      fromWalletId,
      toWalletId,
      reference,
      idempotencyKey,
      requiresVerifiedRecipient: true,
    });
  }

  /**
   * Remboursement (E1) : écriture inverse d'un transfert, sans effacer l'original.
   * Sans montant, rembourse le reste non remboursé. Le total remboursé ne dépasse jamais
   * le montant du transfert (E2), et tout est fait dans une seule transaction SQL :
   * si le destinataire n'a plus assez d'argent, rien n'est modifié.
   */
  async refund(
    transactionId: string,
    requestedAmount?: number,
    reference?: string,
    idempotencyKey?: string,
  ): Promise<Transaction> {
    const original = await this.findTransaction(transactionId);

    if (idempotencyKey) {
      const replay = await this.findRefundReplay(transactionId, idempotencyKey, requestedAmount);
      if (replay) return replay;
    }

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
      if (idempotencyKey && this.isUniqueViolation(error)) {
        const replay = await this.findRefundReplay(transactionId, idempotencyKey, requestedAmount);
        if (replay) return replay;
      }
      await this.journalControlRefusal(error);
      throw error;
    }
  }

  async findTransaction(id: string): Promise<Transaction> {
    const transaction = await this.dataSource.getRepository(Transaction).findOne({ where: { id } });
    if (!transaction) throw new NotFoundException(`Opération ${id} introuvable`);
    return transaction;
  }

  historyFor(walletId: string) {
    return this.dataSource.getRepository(Transaction).find({
      where: [{ fromWalletId: walletId }, { toWalletId: walletId }],
      order: { createdAt: 'DESC' },
    });
  }

  /** Solde recalculé depuis le grand livre : somme des crédits - somme des débits */
  async ledgerBalance(walletId: string): Promise<number> {
    const entries = await this.dataSource.getRepository(LedgerEntry).find({ where: { walletId } });
    return entries.reduce(
      (sum, e) => sum + (e.direction === EntryDirection.CREDIT ? e.amount : -e.amount),
      0,
    );
  }

  private async execute(movement: Movement): Promise<Transaction> {
    if (movement.idempotencyKey) {
      const replay = await this.findReplay(movement);
      if (replay) return replay;
    }

    try {
      return await this.dataSource.transaction((manager) => this.poster.post(manager, movement));
    } catch (error) {
      // Deux requêtes simultanées avec la même clé : la seconde renvoie la première
      if (movement.idempotencyKey && this.isUniqueViolation(error)) {
        const replay = await this.findReplay(movement);
        if (replay) return replay;
      }
      await this.journalControlRefusal(error);
      throw error;
    }
  }

  private async findReplay(movement: Movement): Promise<Transaction | null> {
    const existing = await this.dataSource
      .getRepository(Transaction)
      .findOne({ where: { idempotencyKey: movement.idempotencyKey } });
    if (!existing) return null;

    const same =
      existing.type === movement.type &&
      existing.amount === movement.amount &&
      existing.fromWalletId === movement.fromWalletId &&
      existing.toWalletId === movement.toWalletId &&
      existing.refundOfId === (movement.refundOfId ?? null);
    if (!same) {
      throw new ConflictException('Cette clé d’idempotence a déjà été utilisée pour une autre opération');
    }
    return existing;
  }

  /** Rejeu d'un remboursement : même transfert d'origine, même montant si précisé */
  private async findRefundReplay(
    transactionId: string,
    idempotencyKey: string,
    requestedAmount?: number,
  ): Promise<Transaction | null> {
    const existing = await this.dataSource
      .getRepository(Transaction)
      .findOne({ where: { idempotencyKey } });
    if (!existing) return null;

    const same =
      existing.type === TransactionType.REFUND &&
      existing.refundOfId === transactionId &&
      (requestedAmount === undefined || existing.amount === requestedAmount);
    if (!same) {
      throw new ConflictException('Cette clé d’idempotence a déjà été utilisée pour une autre opération');
    }
    return existing;
  }

  /** Les refus de contrôle sont conservés dans le journal ; l'écriture se fait après l'annulation SQL */
  private async journalControlRefusal(error: unknown): Promise<void> {
    if (error instanceof DailyLimitExceededError) {
      await this.audit.record(AuditKind.DAILY_LIMIT_REFUSED, error.walletId, error.message);
    } else if (error instanceof RecipientNotVerifiedError) {
      await this.audit.record(AuditKind.RECIPIENT_NOT_VERIFIED, error.walletId, error.message);
    }
  }

  private isUniqueViolation(error: unknown): boolean {
    const code = (error as { code?: string; driverError?: { code?: string } })?.driverError?.code
      ?? (error as { code?: string })?.code;
    return code === '23505';
  }
}
