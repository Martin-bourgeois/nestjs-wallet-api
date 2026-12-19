import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { Wallet } from '../wallets/wallet.entity';

/**
 * Verrouille les portefeuilles d'un mouvement avant toute écriture.
 * Abstraction (principe d'inversion des dépendances) : la production utilise des verrous
 * PostgreSQL, les tests sur base en mémoire peuvent fournir une implémentation vide.
 */
export interface WalletLocker {
  lock(manager: EntityManager, walletIds: readonly string[]): Promise<void>;
}

export const WALLET_LOCKER = Symbol('WALLET_LOCKER');

/**
 * Verrous pessimistes PostgreSQL (SELECT … FOR UPDATE).
 *
 * Règle d'ordre : les portefeuilles sont toujours verrouillés par identifiant croissant.
 * Deux virements en sens opposés (A→B et B→A) prennent alors leurs verrous dans le même
 * ordre : ils attendent l'un l'autre au lieu de s'interbloquer. Sans cette règle, PostgreSQL
 * annule une des requêtes (erreur 40P01), ce que l'API répondait en 500.
 */
@Injectable()
export class PessimisticWalletLocker implements WalletLocker {
  async lock(manager: EntityManager, walletIds: readonly string[]): Promise<void> {
    const ids = [...new Set(walletIds)].sort();
    if (ids.length === 0) return;

    await manager
      .createQueryBuilder(Wallet, 'wallet')
      .select('wallet.id')
      .where('wallet.id IN (:...ids)', { ids })
      .orderBy('wallet.id', 'ASC')
      .setLock('pessimistic_write')
      .getMany();
  }
}
