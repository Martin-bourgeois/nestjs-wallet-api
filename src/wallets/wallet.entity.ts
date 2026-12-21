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
  id!: string;

  @Column({ name: 'owner_name' })
  ownerName!: string;

  /** Numéro mobile money au format international, ex. +22997000000 */
  @Column({ unique: true })
  phone!: string;

  @Column({ default: 'XOF' })
  currency!: string;

  /**
   * Solde en cache. La source de vérité reste le grand livre (ledger_entries) :
   * le solde est toujours égal à la somme des crédits moins la somme des débits.
   */
  @Column('bigint', { default: 0, transformer: bigintTransformer })
  balance!: number;

  @Column({ type: 'varchar', default: WalletStatus.ACTIVE })
  status!: WalletStatus;

  /** Identité confirmée par la coopérative (D1). Null tant que le titulaire n'est pas vérifié. */
  @Column({ name: 'verified_at', type: 'timestamp', nullable: true })
  verifiedAt!: Date | null;

  /** Plafond de sorties par jour UTC (D2). Null = pas de plafond. */
  @Column('bigint', { name: 'daily_limit', nullable: true, transformer: bigintTransformer })
  dailyLimit!: number | null;

  /** Sorties déjà enregistrées pour le jour `outflowDay` (UTC, format AAAA-MM-JJ). */
  @Column('bigint', { name: 'outflow_today', default: 0, transformer: bigintTransformer })
  outflowToday!: number;

  @Column({ name: 'outflow_day', type: 'varchar', nullable: true })
  outflowDay!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp' })
  updatedAt!: Date;

  @BeforeInsert()
  generateId() {
    this.id ??= randomUUID();
  }
}
