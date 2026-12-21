import { Injectable } from '@nestjs/common';
import { AuditKind } from '../audit/audit-event.entity';
import { AuditService } from '../audit/audit.service';
import { DailyLimitExceededError, RecipientNotVerifiedError } from './control-errors';

/**
 * Journalise les refus automatiques (plafond, identité). L'écriture se fait après l'annulation
 * de la transaction SQL : un refus est donc conservé même si le mouvement n'a pas abouti.
 */
@Injectable()
export class ControlRefusalJournal {
  constructor(private readonly audit: AuditService) {}

  async record(error: unknown): Promise<void> {
    if (error instanceof DailyLimitExceededError) {
      await this.audit.record(AuditKind.DAILY_LIMIT_REFUSED, error.walletId, error.message);
    } else if (error instanceof RecipientNotVerifiedError) {
      await this.audit.record(AuditKind.RECIPIENT_NOT_VERIFIED, error.walletId, error.message);
    }
  }
}
