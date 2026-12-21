import { randomUUID } from 'crypto';
import { BeforeInsert, Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

export enum AuditKind {
  VERIFICATION_CONFIRMED = 'VERIFICATION_CONFIRMED',
  VERIFICATION_REJECTED = 'VERIFICATION_REJECTED',
  DAILY_LIMIT_REFUSED = 'DAILY_LIMIT_REFUSED',
  RECIPIENT_NOT_VERIFIED = 'RECIPIENT_NOT_VERIFIED',
}

/** Journal des contrôles : vérifications d'identité et refus automatiques (D4) */
@Entity('audit_events')
export class AuditEvent {
  @PrimaryColumn('uuid')
  id!: string;

  @Column({ type: 'varchar' })
  kind!: AuditKind;

  @Column({ name: 'wallet_id', type: 'uuid', nullable: true })
  walletId!: string | null;

  @Column({ type: 'varchar' })
  detail!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp' })
  createdAt!: Date;

  @BeforeInsert()
  generateId() {
    this.id ??= randomUUID();
  }
}
