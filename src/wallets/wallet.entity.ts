import { randomUUID } from 'crypto';
import {
  BeforeInsert,
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { bigintTransformer } from '../common/bigint.transformer';

export enum WalletStatus {
  ACTIVE = 'ACTIVE',
  FROZEN = 'FROZEN',
}

@Entity('wallets')
export class Wallet {
  @PrimaryColumn('uuid')
  id: string;

  @Column({ name: 'owner_name' })
  ownerName: string;

  /** Numéro mobile money au format international, ex. +22997000000 */
  @Column({ unique: true })
  phone: string;

  @Column({ default: 'XOF' })
  currency: string;

  /**
   * Solde en cache. La source de vérité reste le grand livre (ledger_entries) :
   * le solde est toujours égal à la somme des crédits moins la somme des débits.
   */
  @Column('bigint', { default: 0, transformer: bigintTransformer })
  balance: number;

  @Column({ type: 'varchar', default: WalletStatus.ACTIVE })
  status: WalletStatus;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp' })
  updatedAt: Date;

  @BeforeInsert()
  generateId() {
    this.id ??= randomUUID();
  }
}
