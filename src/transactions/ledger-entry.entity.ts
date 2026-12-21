import { randomUUID } from 'crypto';
import {
  BeforeInsert,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { bigintTransformer } from '../common/bigint.transformer';
import { Transaction } from './transaction.entity';

export enum EntryDirection {
  DEBIT = 'DEBIT',
  CREDIT = 'CREDIT',
}

/** Compte d'un portefeuille du système */
export const WALLET_ACCOUNT = 'WALLET';
/** Compte de contrepartie pour l'argent qui entre ou sort du système (cash-in / cash-out) */
export const EXTERNAL_ACCOUNT = 'EXTERNAL_CASH';

/**
 * Écriture comptable. Chaque transaction produit exactement deux écritures
 * de même montant (un débit, un crédit) : c'est la comptabilité en partie double.
 */
@Entity('ledger_entries')
export class LedgerEntry {
  @PrimaryColumn('uuid')
  id!: string;

  @ManyToOne(() => Transaction, (tx) => tx.entries, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'transaction_id' })
  transaction!: Transaction;

  /** Portefeuille concerné, ou null pour le compte externe */
  @Column({ name: 'wallet_id', type: 'uuid', nullable: true })
  walletId!: string | null;

  /** WALLET_ACCOUNT ou EXTERNAL_ACCOUNT */
  @Column()
  account!: string;

  @Column({ type: 'varchar' })
  direction!: EntryDirection;

  @Column('bigint', { transformer: bigintTransformer })
  amount!: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp' })
  createdAt!: Date;

  @BeforeInsert()
  generateId() {
    this.id ??= randomUUID();
  }
}
