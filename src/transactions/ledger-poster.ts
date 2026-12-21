import { Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { Wallet, WalletStatus } from '../wallets/wallet.entity';
import { DailyLimitExceededError, RecipientNotVerifiedError } from './control-errors';
import { EntryDirection, EXTERNAL_ACCOUNT, LedgerEntry, WALLET_ACCOUNT } from './ledger-entry.entity';
import { Transaction } from './transaction.entity';
import { Movement } from './movement';
import { WALLET_LOCKER, WalletLocker } from './wallet-locker';

/** Jour civil UTC, format AAAA-MM-JJ : base du plafond journalier */
const utcDay = (now = new Date()) => now.toISOString().slice(0, 10);

/**
 * Montant inséré tel quel dans une expression SQL (SET ... = balance - 500).
 * Seuls des entiers positifs passent : aucune chaîne venue de l'extérieur n'atteint le SQL.
 */
function sqlAmount(amount: number): string {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error(`Montant SQL invalide : ${amount}`);
  }
  return String(amount);
}

/**
 * Écrit un mouvement d'argent : verrouille les portefeuilles, contrôle le destinataire,
 * débite, crédite et enregistre les deux écritures comptables, dans la transaction SQL
 * de l'appelant. Ne gère ni l'idempotence ni le journal d'audit (responsabilité du service).
 */
@Injectable()
export class LedgerPoster {
  constructor(@Inject(WALLET_LOCKER) private readonly locker: WalletLocker) {}

  /** Écrit une opération et ses deux écritures comptables, à l'intérieur d'une transaction SQL */
  async post(manager: EntityManager, movement: Movement): Promise<Transaction> {
    // 0. Verrous dans un ordre unique, avant toute lecture ou écriture de solde
    await this.locker.lock(
      manager,
      [movement.fromWalletId, movement.toWalletId].filter((id): id is string => id !== null),
    );
    // Contrôles en lecture seule : aucun solde n'est touché si le destinataire ne peut pas recevoir
    if (movement.toWalletId && movement.requiresVerifiedRecipient) {
      await this.assertCanReceive(manager, movement.toWalletId);
    }
    // 1. Débit (atomique : échoue si le solde ou le plafond journalier ne le permet pas)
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
      refundOfId: movement.refundOfId ?? null,
      refundedAmount: 0,
      entries: [
        manager.create(LedgerEntry, {
          walletId: movement.fromWalletId,
          account: movement.fromWalletId ? WALLET_ACCOUNT : EXTERNAL_ACCOUNT,
          direction: EntryDirection.DEBIT,
          amount: movement.amount,
        }),
        manager.create(LedgerEntry, {
          walletId: movement.toWalletId,
          account: movement.toWalletId ? WALLET_ACCOUNT : EXTERNAL_ACCOUNT,
          direction: EntryDirection.CREDIT,
          amount: movement.amount,
        }),
      ],
    });
    const saved = await manager.save(tx);
    delete (saved as Partial<Transaction>).entries;
    return saved;
  }

  private async debit(manager: EntityManager, walletId: string, amount: number) {
    const today = utcDay();
    const amountSql = sqlAmount(amount);
    // Sortie du jour : le compteur repart à zéro quand le jour change
    const outflowAfter = `CASE WHEN outflow_day = '${today}' THEN outflow_today + ${amountSql} ELSE ${amountSql} END`;

    // Mise à jour conditionnelle : pas de verrou applicatif, ni solde négatif, ni dépassement du plafond
    const result = await manager
      .createQueryBuilder()
      .update(Wallet)
      .set({
        balance: () => `balance - ${amountSql}`,
        outflowToday: () => outflowAfter,
        outflowDay: () => `'${today}'`,
      })
      .where(
        `id = :walletId AND status = :status AND balance >= ${amountSql}
         AND (daily_limit IS NULL OR (${outflowAfter}) <= daily_limit)`,
        { walletId, status: WalletStatus.ACTIVE },
      )
      .execute();

    if (!result.affected) {
      const wallet = await this.requireWallet(manager, walletId);
      if (wallet.status !== WalletStatus.ACTIVE) {
        throw new UnprocessableEntityException(`Le portefeuille ${walletId} est gelé`);
      }
      if (wallet.balance < amount) {
        throw new UnprocessableEntityException(
          `Solde insuffisant : ${wallet.balance} XOF disponibles, ${amount} XOF demandés`,
        );
      }
      const spentToday = wallet.outflowDay === today ? wallet.outflowToday : 0;
      throw new DailyLimitExceededError(
        walletId,
        `Plafond journalier dépassé : ${wallet.dailyLimit} XOF par jour, ${spentToday} XOF déjà sortis aujourd’hui`,
      );
    }
  }

  private async assertCanReceive(manager: EntityManager, walletId: string) {
    const wallet = await this.requireWallet(manager, walletId);
    if (wallet.status !== WalletStatus.ACTIVE) {
      throw new UnprocessableEntityException(`Le portefeuille ${walletId} est gelé`);
    }
    if (!wallet.verifiedAt) {
      throw new RecipientNotVerifiedError(walletId);
    }
  }

  private async credit(manager: EntityManager, walletId: string, amount: number) {
    const result = await manager
      .createQueryBuilder()
      .update(Wallet)
      .set({ balance: () => `balance + ${sqlAmount(amount)}` })
      .where('id = :walletId AND status = :status', { walletId, status: WalletStatus.ACTIVE })
      .execute();

    if (!result.affected) {
      await this.assertCanReceive(manager, walletId);
    }
  }

  private async requireWallet(manager: EntityManager, walletId: string) {
    const wallet = await manager.findOne(Wallet, { where: { id: walletId } });
    if (!wallet) throw new NotFoundException(`Portefeuille ${walletId} introuvable`);
    return wallet;
  }
}
