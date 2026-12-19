import { InMemoryRateLimiter } from './rate-limiter';
import { rateLimitPerMinute } from './rate-limit.module';

describe('InMemoryRateLimiter', () => {
  let now: number;
  const clock = () => now;

  beforeEach(() => {
    now = 1_000_000;
  });

  it('accorde exactement la limite par fenêtre, puis refuse', () => {
    const limiter = new InMemoryRateLimiter(3, 60_000, clock);
    expect([1, 2, 3].map(() => limiter.consume('k').allowed)).toEqual([true, true, true]);
    expect(limiter.consume('k').allowed).toBe(false);
  });

  it('indique le délai avant le prochain essai, arrondi à la seconde supérieure', () => {
    const limiter = new InMemoryRateLimiter(1, 60_000, clock);
    limiter.consume('k');
    now += 10_500; // 49,5 s restantes
    expect(limiter.consume('k')).toEqual({ allowed: false, retryAfterSeconds: 50 });
  });

  it('repart à zéro quand la fenêtre est écoulée', () => {
    const limiter = new InMemoryRateLimiter(1, 60_000, clock);
    limiter.consume('k');
    expect(limiter.consume('k').allowed).toBe(false);
    now += 60_000;
    expect(limiter.consume('k').allowed).toBe(true);
  });

  it('compte chaque clé séparément', () => {
    const limiter = new InMemoryRateLimiter(1, 60_000, clock);
    limiter.consume('caisse');
    expect(limiter.consume('agent').allowed).toBe(true);
  });

  it('refuse une limite non entière ou nulle', () => {
    expect(() => new InMemoryRateLimiter(0, 60_000)).toThrow('Limite de débit invalide');
    expect(() => new InMemoryRateLimiter(1.5, 60_000)).toThrow('Limite de débit invalide');
  });
});

describe('rateLimitPerMinute', () => {
  it('vaut 600 par défaut et accepte un entier positif', () => {
    expect(rateLimitPerMinute(undefined)).toBe(600);
    expect(rateLimitPerMinute('120')).toBe(120);
  });

  it('refuse une valeur invalide au démarrage', () => {
    expect(() => rateLimitPerMinute('beaucoup')).toThrow('RATE_LIMIT_PER_MINUTE invalide');
    expect(() => rateLimitPerMinute('0')).toThrow('RATE_LIMIT_PER_MINUTE invalide');
  });
});
