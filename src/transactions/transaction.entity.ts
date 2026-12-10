import { randomUUID } from 'crypto';
import {
  BeforeInsert,
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryColumn,
} from 'typeorm';
import { bigintTransformer } from '../common/bigint.transformer';
import { LedgerEntry } from './ledger-entry.entity';

export enum TransactionType {
  DEPOSIT = 'DEPOSIT',
  WITHDRAWAL = 'WITHDRAWAL',
  TRANSFER = 'TRANSFER',
}

export enum TransactionStatus {
  COMPLETED = 'COMPLETED',
}

@Entity('transactions')
export class Transaction {
  @PrimaryColumn('uuid')
  id: string;

  @Column({ type: 'varchar' })
  type: TransactionType;

  @Column({ type: 'varchar', default: TransactionStatus.COMPLETED })
  status: TransactionStatus;

  @Column('bigint', { transformer: bigintTransformer })
  amount: number;

  @Column({ default: 'XOF' })
  currency: string;

  @Column({ name: 'from_wallet_id', type: 'uuid', nullable: true })
  fromWalletId: string | null;

  @Column({ name: 'to_wallet_id', type: 'uuid', nullable: true })
  toWalletId: string | null;

  /** Référence libre (n° d'opération opérateur, motif…) */
  @Column({ type: 'varchar', nullable: true })
  reference: string | null;

  /** Clé fournie par le client pour rejouer une requête sans double débit */
  @Column({ name: 'idempotency_key', type: 'varchar', nullable: true, unique: true })
  idempotencyKey: string | null;

  @OneToMany(() => LedgerEntry, (entry) => entry.transaction, { cascade: true })
  entries: LedgerEntry[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamp' })
  createdAt: Date;

  @BeforeInsert()
  generateId() {
    this.id ??= randomUUID();
  }
}
