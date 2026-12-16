import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { parseApiKeys } from './api-keys';
import { AuthGuard } from './auth.guard';
import { API_KEYS } from './auth.tokens';

/**
 * Authentification par clé API avec rôles.
 * Variable d'environnement : API_KEYS="clé-caisse:treasurer,clé-agent:agent"
 * Sans API_KEYS, toutes les routes protégées répondent 401 (échec fermé).
 */
@Module({
  providers: [
    { provide: API_KEYS, useFactory: () => parseApiKeys(process.env.API_KEYS) },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [API_KEYS],
})
export class AuthModule {}
