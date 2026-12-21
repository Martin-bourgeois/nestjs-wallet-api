import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { isUniqueViolation } from '../common/db-errors';
import { ControlRefusalJournal } from './control-refusal-journal';
import { IdempotentReplay } from './idempotent-replay';
import { LedgerPoster } from './ledger-poster';
import { Movement } from './movement';
import { Transaction, TransactionType } from './transaction.entity';

/** Mouvements d'argent : entrées, sorties et transferts entre portefeuilles */
@Injectable()
export class TransactionsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly poster: LedgerPoster,
    private readonly replay: IdempotentReplay,
    private readonly refusals: ControlRefusalJournal,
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

  /** Une seule écriture par clé : le rejeu renvoie l'opération d'origine, la concurrence aussi */
  private async execute(movement: Movement): Promise<Transaction> {
    const previous = await this.replay.findMovement(movement);
    if (previous) return previous;

    try {
      return await this.dataSource.transaction((manager) => this.poster.post(manager, movement));
    } catch (error) {
      // Deux requêtes simultanées avec la même clé : la seconde renvoie la première
      if (movement.idempotencyKey && isUniqueViolation(error)) {
        const winner = await this.replay.findMovement(movement);
        if (winner) return winner;
      }
      await this.refusals.record(error);
      throw error;
    }
  }
}
