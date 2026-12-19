/** Résultat d'une demande de jeton : accordé, ou refusé avec le délai avant le prochain essai */
export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

/**
 * Limitation de débit par clé (principe d'inversion des dépendances : le garde ne connaît
 * que cette interface). L'implémentation en mémoire vaut pour une instance ; une instance
 * partagée (Redis, par exemple) peut être branchée sans toucher au reste.
 */
export interface RateLimiter {
  consume(key: string): RateLimitDecision;
}

export const RATE_LIMITER = Symbol('RATE_LIMITER');

interface Window {
  startedAt: number;
  count: number;
}

/**
 * Fenêtre fixe : au plus `limit` requêtes par clé et par fenêtre de `windowMs`.
 * L'horloge est injectée pour que les tests n'attendent pas.
 */
export class InMemoryRateLimiter implements RateLimiter {
  private readonly windows = new Map<string, Window>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error(`Limite de débit invalide : ${limit}`);
    }
  }

  consume(key: string): RateLimitDecision {
    const now = this.now();
    let window = this.windows.get(key);
    if (!window || now - window.startedAt >= this.windowMs) {
      window = { startedAt: now, count: 0 };
      this.windows.set(key, window);
    }

    if (window.count < this.limit) {
      window.count += 1;
      return { allowed: true, retryAfterSeconds: 0 };
    }
    const retryAfterMs = this.windowMs - (now - window.startedAt);
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)) };
  }
}
