import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthModule } from '../auth/auth.module';
import { InMemoryRateLimiter, RATE_LIMITER } from './rate-limiter';
import { RateLimitGuard } from './rate-limit.guard';

/** Variable RATE_LIMIT_PER_MINUTE : requêtes autorisées par clé API et par minute (défaut 600) */
export function rateLimitPerMinute(raw: string | undefined): number {
  if (raw === undefined || raw === '') return 600;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`RATE_LIMIT_PER_MINUTE invalide : « ${raw} » (entier positif attendu)`);
  }
  return value;
}

@Module({
  imports: [AuthModule],
  providers: [
    {
      provide: RATE_LIMITER,
      useFactory: () =>
        new InMemoryRateLimiter(rateLimitPerMinute(process.env.RATE_LIMIT_PER_MINUTE), 60_000),
    },
    { provide: APP_GUARD, useClass: RateLimitGuard },
  ],
})
export class RateLimitModule {}
