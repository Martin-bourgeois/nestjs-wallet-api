import { SetMetadata } from '@nestjs/common';
import { Role } from './api-keys';

export const ROLES_KEY = 'auth:roles';
export const PUBLIC_KEY = 'auth:public';

/** Limite une route aux rôles indiqués. Sans ce décorateur, toute clé valide est acceptée. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

/** Route accessible sans clé API (ex. sondes de santé). */
export const Public = () => SetMetadata(PUBLIC_KEY, true);
