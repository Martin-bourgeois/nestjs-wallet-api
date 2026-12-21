import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditModule } from '../audit/audit.module';
import { ControlRefusalJournal } from './control-refusal-journal';
import { IdempotentReplay } from './idempotent-replay';
import { LedgerEntry } from './ledger-entry.entity';
import { LedgerPoster } from './ledger-poster';
import { RefundService } from './refund.service';
import { Transaction } from './transaction.entity';
import { TransactionQueries } from './transaction-queries';
import { TransactionsController } from './transactions.controller';
import { TransactionsService } from './transactions.service';
import { PessimisticWalletLocker, WALLET_LOCKER } from './wallet-locker';

@Module({
  imports: [TypeOrmModule.forFeature([Transaction, LedgerEntry]), AuditModule],
  controllers: [TransactionsController],
  providers: [
    LedgerPoster,
    IdempotentReplay,
    ControlRefusalJournal,
    TransactionQueries,
    TransactionsService,
    RefundService,
    { provide: WALLET_LOCKER, useClass: PessimisticWalletLocker },
  ],
  exports: [TransactionQueries],
})
export class TransactionsModule {}
