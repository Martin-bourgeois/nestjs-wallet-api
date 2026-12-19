import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataType, newDb } from 'pg-mem';
import { DataSource } from 'typeorm';
import { AuditModule } from '../src/audit/audit.module';
import { AuthModule } from '../src/auth/auth.module';
import { RateLimitModule } from '../src/rate-limit/rate-limit.module';
import { ENTITIES } from '../src/entities';
import { HealthController } from '../src/health.controller';
import { setupApp } from '../src/setup-app';
import { TransactionsModule } from '../src/transactions/transactions.module';
import { WALLET_LOCKER, WalletLocker } from '../src/transactions/wallet-locker';
import { WalletsModule } from '../src/wallets/wallets.module';

/** Clés API de test, une par rôle */
export const TEST_API_KEYS = {
  treasurer: 'cle-test-tresorerie',
  agent: 'cle-test-agent',
  admin: 'cle-test-admin',
} as const;

export interface TestAppOptions {
  /**
   * URL d'une base PostgreSQL réelle, recréée à chaque lancement.
   * Sans elle, l'API tourne sur pg-mem (base en mémoire, aucun serveur requis).
   */
  databaseUrl?: string;
}

/** Démarre l'API de test, sur pg-mem par défaut ou sur une vraie base PostgreSQL */
export async function createTestApp(
  options: TestAppOptions = {},
): Promise<{ app: INestApplication; dataSource?: DataSource }> {
  process.env.API_KEYS = [
    `${TEST_API_KEYS.treasurer}:treasurer`,
    `${TEST_API_KEYS.agent}:agent`,
    `${TEST_API_KEYS.admin}:admin`,
  ].join(',');

  if (options.databaseUrl) {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({
          type: 'postgres',
          url: options.databaseUrl,
          entities: ENTITIES,
          synchronize: true,
          dropSchema: true,
        }),
        ...testModules(),
      ],
      controllers: [HealthController],
    }).compile();
    const app = setupApp(moduleRef.createNestApplication(), ['http://localhost:8080']);
    await app.init();
    return { app };
  }

  const db = newDb({ autoCreateForeignKeyIndices: true });
  db.public.registerFunction({ name: 'current_database', implementation: () => 'test' });
  db.public.registerFunction({ name: 'version', implementation: () => 'PostgreSQL 16 (pg-mem)' });
  db.public.registerFunction({
    name: 'obj_description',
    args: [DataType.text, DataType.text],
    returns: DataType.text,
    implementation: () => 'test',
  });

  let dataSource!: DataSource;
  const moduleRef = await Test.createTestingModule({
    imports: [
      TypeOrmModule.forRootAsync({
        useFactory: () => ({ type: 'postgres', entities: ENTITIES, synchronize: false }),
        dataSourceFactory: async (options) => {
          dataSource = await db.adapters.createTypeormDataSource(options).initialize();
          await dataSource.synchronize();
          return dataSource;
        },
      }),
      ...testModules(),
    ],
    controllers: [HealthController],
  })
    // pg-mem ne sait pas poser de verrous de lignes : la concurrence réelle est testée sur PostgreSQL
    .overrideProvider(WALLET_LOCKER)
    .useClass(NoWalletLocker)
    .compile();

  const app = setupApp(moduleRef.createNestApplication(), ['http://localhost:8080']);
  await app.init();
  return { app, dataSource };
}

/** Verrou sans effet, réservé aux tests sur pg-mem */
class NoWalletLocker implements WalletLocker {
  async lock(): Promise<void> {}
}

function testModules() {
  return [AuthModule, RateLimitModule, AuditModule, WalletsModule, TransactionsModule];
}
