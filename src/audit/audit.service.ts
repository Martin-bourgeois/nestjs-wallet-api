import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuditEvent, AuditKind } from './audit-event.entity';

@Injectable()
export class AuditService {
  constructor(@InjectRepository(AuditEvent) private readonly events: Repository<AuditEvent>) {}

  record(kind: AuditKind, walletId: string | null, detail: string): Promise<AuditEvent> {
    return this.events.save(this.events.create({ kind, walletId, detail }));
  }

  /** Événements les plus récents, filtrables par type et par portefeuille */
  list(filter: { kind?: AuditKind; walletId?: string; limit: number }): Promise<AuditEvent[]> {
    return this.events.find({
      where: {
        ...(filter.kind ? { kind: filter.kind } : {}),
        ...(filter.walletId ? { walletId: filter.walletId } : {}),
      },
      order: { createdAt: 'DESC' },
      take: filter.limit,
    });
  }
}
