import { UnprocessableEntityException } from '@nestjs/common';

/** Refus automatique d'un contrôle (plafond, identité) : il est journalisé, pas seulement renvoyé */
export class DailyLimitExceededError extends UnprocessableEntityException {
  constructor(
    readonly walletId: string,
    message: string,
  ) {
    super(message);
  }
}

export class RecipientNotVerifiedError extends UnprocessableEntityException {
  constructor(readonly walletId: string) {
    super('Le destinataire n’a pas d’identité vérifiée : paiement refusé');
  }
}
