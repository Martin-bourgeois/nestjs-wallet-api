import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PUBLIC_KEY } from '../auth/auth.decorators';
import { ApiKeyMap } from '../auth/api-keys';
import { API_KEYS } from '../auth/auth.tokens';
import { RATE_LIMITER, RateLimiter } from './rate-limiter';

/**
 * Limite le débit de chaque clé API valide. Ne compte que les clés connues : une clé
 * inventée ne fait pas grossir la mémoire, et l'ordre des gardes n'a pas d'importance
 * (AuthGuard refuse ces requêtes de toute façon). Les routes publiques ne sont pas limitées.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(RATE_LIMITER) private readonly limiter: RateLimiter,
    @Inject(API_KEYS) private readonly keys: ApiKeyMap,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) {
      return true;
    }

    const http = context.switchToHttp();
    const request = http.getRequest();
    const response = http.getResponse();
    const provided = request.headers['x-api-key'];
    if (typeof provided !== 'string' || !this.keys.has(provided)) {
      return true; // non authentifiée : AuthGuard répond 401
    }

    const decision = this.limiter.consume(provided);
    if (!decision.allowed) {
      response.setHeader('Retry-After', String(decision.retryAfterSeconds));
      throw new HttpException(
        `Trop de requêtes : réessayez dans ${decision.retryAfterSeconds} s`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }
}
