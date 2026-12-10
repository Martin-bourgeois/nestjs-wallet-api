import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataType, newDb } from 'pg-mem';
import { DataSource } from 'typeorm';
import { ENTITIES } from '../src/entities';
import { HealthController } from '../src/health.controller';
import { setupApp } from '../src/setup-app';
import { TransactionsModule } from '../src/transactions/transactions.module';
import { WalletsModule } from '../src/wallets/wallets.module';

/** Démarre l'API sur une base PostgreSQL en mémoire (pg-mem) : aucun serveur requis */
export async function createTestApp(): Promise<{ app: INestApplication; dataSource: DataSource }> {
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
      WalletsModule,
      TransactionsModule,
    ],
    controllers: [HealthController],
  }).compile();

  const app = setupApp(moduleRef.createNestApplication(), ['http://localhost:8080']);
  await app.init();
  return { app, dataSource };
}
