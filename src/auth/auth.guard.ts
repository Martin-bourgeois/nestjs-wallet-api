import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiKeyMap, Role } from './api-keys';
import { API_KEYS } from './auth.tokens';
import { PUBLIC_KEY, ROLES_KEY } from './auth.decorators';

/**
 * Contrôle chaque requête : clé API valide (en-tête X-Api-Key) puis rôle autorisé pour la route.
 * Appliqué globalement ; seules les routes marquées @Public() y échappent.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(API_KEYS) private readonly keys: ApiKeyMap,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const provided = request.headers['x-api-key'];
    const role = typeof provided === 'string' ? this.keys.get(provided) : undefined;
    if (!role) {
      throw new UnauthorizedException('Clé API manquante ou invalide (en-tête X-Api-Key)');
    }

    const allowed = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, targets);
    if (allowed && !allowed.includes(role)) {
      throw new ForbiddenException(`Le rôle « ${role} » ne permet pas cette opération`);
    }
    return true;
  }
}
