import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EntryDirection, LedgerEntry } from './ledger-entry.entity';
import { Transaction } from './transaction.entity';

/** Lectures seules : opérations, historique et solde recalculé. Aucune écriture ici. */
@Injectable()
export class TransactionQueries {
  constructor(
    @InjectRepository(Transaction) private readonly transactions: Repository<Transaction>,
    @InjectRepository(LedgerEntry) private readonly entries: Repository<LedgerEntry>,
  ) {}

  async findTransaction(id: string): Promise<Transaction> {
    const transaction = await this.transactions.findOne({ where: { id } });
    if (!transaction) throw new NotFoundException(`Opération ${id} introuvable`);
    return transaction;
  }

  historyFor(walletId: string): Promise<Transaction[]> {
    return this.transactions.find({
      where: [{ fromWalletId: walletId }, { toWalletId: walletId }],
      order: { createdAt: 'DESC' },
    });
  }

  /**
   * Solde recalculé depuis le grand livre : somme des crédits moins somme des débits.
   * Le calcul est fait par PostgreSQL, sans charger les écritures en mémoire.
   */
  async ledgerBalance(walletId: string): Promise<number> {
    const row = await this.entries
      .createQueryBuilder('entry')
      .select(
        'COALESCE(SUM(CASE WHEN entry.direction = :credit THEN entry.amount ELSE -entry.amount END), 0)',
        'total',
      )
      .where('entry.walletId = :walletId', { walletId })
      .setParameter('credit', EntryDirection.CREDIT)
      .getRawOne<{ total: string | number }>();
    return Number(row?.total ?? 0);
  }
}
