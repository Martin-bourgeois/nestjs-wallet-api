import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { Wallet, WalletStatus } from '../wallets/wallet.entity';
import { EntryDirection, EXTERNAL_ACCOUNT, LedgerEntry } from './ledger-entry.entity';
import { Transaction, TransactionType } from './transaction.entity';

interface Movement {
  type: TransactionType;
  amount: number;
  fromWalletId: string | null;
  toWalletId: string | null;
  reference?: string;
  idempotencyKey?: string;
}

@Injectable()
export class TransactionsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** Cash-in : l'argent entre dans le portefeuille depuis l'extérieur (agent, mobile money…) */
  deposit(walletId: string, amount: number, reference?: string, idempotencyKey?: string) {
    return this.execute({ type: TransactionType.DEPOSIT, amount, fromWalletId: null, toWalletId: walletId, reference, idempotencyKey });
  }

  /** Cash-out : l'argent sort du portefeuille vers l'extérieur */
  withdraw(walletId: string, amount: number, reference?: string, idempotencyKey?: string) {
    return this.execute({ type: TransactionType.WITHDRAWAL, amount, fromWalletId: walletId, toWalletId: null, reference, idempotencyKey });
  }

  /** Transfert entre deux portefeuilles du système */
  transfer(fromWalletId: string, toWalletId: string, amount: number, reference?: string, idempotencyKey?: string) {
    if (fromWalletId === toWalletId) {
      throw new UnprocessableEntityException('Le portefeuille source et le portefeuille destinataire doivent être différents');
    }
    return this.execute({ type: TransactionType.TRANSFER, amount, fromWalletId, toWalletId, reference, idempotencyKey });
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
      return await this.dataSource.transaction(async (manager) => {
        // 1. Débit (atomique : échoue si le solde est insuffisant)
        if (movement.fromWalletId) {
          await this.debit(manager, movement.fromWalletId, movement.amount);
        }
        // 2. Crédit
        if (movement.toWalletId) {
          await this.credit(manager, movement.toWalletId, movement.amount);
        }
        // 3. Écritures en partie double
        const tx = manager.create(Transaction, {
          type: movement.type,
          amount: movement.amount,
          fromWalletId: movement.fromWalletId,
          toWalletId: movement.toWalletId,
          reference: movement.reference ?? null,
          idempotencyKey: movement.idempotencyKey ?? null,
          entries: [
            manager.create(LedgerEntry, {
              walletId: movement.fromWalletId,
              account: movement.fromWalletId ? 'WALLET' : EXTERNAL_ACCOUNT,
              direction: EntryDirection.DEBIT,
              amount: movement.amount,
            }),
            manager.create(LedgerEntry, {
              walletId: movement.toWalletId,
              account: movement.toWalletId ? 'WALLET' : EXTERNAL_ACCOUNT,
              direction: EntryDirection.CREDIT,
              amount: movement.amount,
            }),
          ],
        });
        const saved = await manager.save(tx);
        delete (saved as Partial<Transaction>).entries;
        return saved;
      });
    } catch (error) {
      // Deux requêtes simultanées avec la même clé : la seconde renvoie la première
      if (movement.idempotencyKey && this.isUniqueViolation(error)) {
        const replay = await this.findReplay(movement);
        if (replay) return replay;
      }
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
      existing.toWalletId === movement.toWalletId;
    if (!same) {
      throw new ConflictException('Cette clé d’idempotence a déjà été utilisée pour une autre opération');
    }
    return existing;
  }

  private async debit(manager: EntityManager, walletId: string, amount: number) {
    // Mise à jour conditionnelle : pas de verrou applicatif, pas de solde négatif possible
    const result = await manager
      .createQueryBuilder()
      .update(Wallet)
      .set({ balance: () => `balance - ${amount}` })
      .where('id = :walletId AND status = :status AND balance >= :amount', {
        walletId,
        status: WalletStatus.ACTIVE,
        amount,
      })
      .execute();

    if (!result.affected) {
      const wallet = await this.requireWallet(manager, walletId);
      if (wallet.status !== WalletStatus.ACTIVE) {
        throw new UnprocessableEntityException(`Le portefeuille ${walletId} est gelé`);
      }
      throw new UnprocessableEntityException(
        `Solde insuffisant : ${wallet.balance} XOF disponibles, ${amount} XOF demandés`,
      );
    }
  }

  private async credit(manager: EntityManager, walletId: string, amount: number) {
    const result = await manager
      .createQueryBuilder()
      .update(Wallet)
      .set({ balance: () => `balance + ${amount}` })
      .where('id = :walletId AND status = :status', { walletId, status: WalletStatus.ACTIVE })
      .execute();

    if (!result.affected) {
      await this.requireWallet(manager, walletId);
      throw new UnprocessableEntityException(`Le portefeuille ${walletId} est gelé`);
    }
  }

  private async requireWallet(manager: EntityManager, walletId: string) {
    const wallet = await manager.findOne(Wallet, { where: { id: walletId } });
    if (!wallet) throw new NotFoundException(`Portefeuille ${walletId} introuvable`);
    return wallet;
  }

  private isUniqueViolation(error: unknown): boolean {
    const code = (error as { code?: string; driverError?: { code?: string } })?.driverError?.code
      ?? (error as { code?: string })?.code;
    return code === '23505';
  }
}
