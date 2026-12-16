import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataType, newDb } from 'pg-mem';
import { DataSource } from 'typeorm';
import { AuditModule } from '../src/audit/audit.module';
import { AuthModule } from '../src/auth/auth.module';
import { ENTITIES } from '../src/entities';
import { HealthController } from '../src/health.controller';
import { setupApp } from '../src/setup-app';
import { TransactionsModule } from '../src/transactions/transactions.module';
import { WalletsModule } from '../src/wallets/wallets.module';

/** Clés API de test, une par rôle */
export const TEST_API_KEYS = {
  treasurer: 'cle-test-tresorerie',
  agent: 'cle-test-agent',
  admin: 'cle-test-admin',
} as const;

/** Démarre l'API sur une base PostgreSQL en mémoire (pg-mem) : aucun serveur requis */
export async function createTestApp(): Promise<{ app: INestApplication; dataSource: DataSource }> {
  process.env.API_KEYS = [
    `${TEST_API_KEYS.treasurer}:treasurer`,
    `${TEST_API_KEYS.agent}:agent`,
    `${TEST_API_KEYS.admin}:admin`,
  ].join(',');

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
      AuthModule,
      AuditModule,
      WalletsModule,
      TransactionsModule,
    ],
    controllers: [HealthController],
  }).compile();

  const app = setupApp(moduleRef.createNestApplication(), ['http://localhost:8080']);
  await app.init();
  return { app, dataSource };
}
