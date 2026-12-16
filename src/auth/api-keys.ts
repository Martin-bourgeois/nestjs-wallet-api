export const ROLES = ['admin', 'treasurer', 'agent'] as const;
export type Role = (typeof ROLES)[number];

export type ApiKeyMap = ReadonlyMap<string, Role>;

/**
 * Lit la variable API_KEYS au format « clé:rôle,clé:rôle ».
 * Une configuration invalide arrête le démarrage plutôt que d'ouvrir l'API.
 */
export function parseApiKeys(raw: string | undefined): ApiKeyMap {
  const keys = new Map<string, Role>();
  for (const entry of (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const separator = entry.lastIndexOf(':');
    if (separator <= 0) {
      throw new Error(`API_KEYS invalide : « ${entry} » (format attendu : clé:rôle)`);
    }
    const key = entry.slice(0, separator).trim();
    const role = entry.slice(separator + 1).trim();
    if (!(ROLES as readonly string[]).includes(role)) {
      throw new Error(`API_KEYS : rôle inconnu « ${role} » (rôles possibles : ${ROLES.join(', ')})`);
    }
    if (keys.has(key)) {
      throw new Error('API_KEYS : une même clé est déclarée deux fois');
    }
    keys.set(key, role as Role);
  }
  return keys;
}
