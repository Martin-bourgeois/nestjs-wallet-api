import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { AuditKind } from '../audit/audit-event.entity';
import { AuditService } from '../audit/audit.service';
import { Wallet, WalletStatus } from '../wallets/wallet.entity';
import { DailyLimitExceededError, RecipientNotVerifiedError } from './control-errors';
import { EntryDirection, EXTERNAL_ACCOUNT, LedgerEntry } from './ledger-entry.entity';
import { Transaction, TransactionType } from './transaction.entity';
import { WALLET_LOCKER, WalletLocker } from './wallet-locker';

interface Movement {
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

@Injectable()
export class TransactionsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    @Inject(WALLET_LOCKER) private readonly locker: WalletLocker,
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
        const refund = await this.post(manager, {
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
      return await this.dataSource.transaction((manager) => this.post(manager, movement));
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

  /** Écrit une opération et ses deux écritures comptables, à l'intérieur d'une transaction SQL */
  private async post(manager: EntityManager, movement: Movement): Promise<Transaction> {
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
