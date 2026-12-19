import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditModule } from '../audit/audit.module';
import { LedgerEntry } from './ledger-entry.entity';
import { Transaction } from './transaction.entity';
import { TransactionsController } from './transactions.controller';
import { TransactionsService } from './transactions.service';
import { LedgerPoster } from './ledger-poster';
import { PessimisticWalletLocker, WALLET_LOCKER } from './wallet-locker';

@Module({
  imports: [TypeOrmModule.forFeature([Transaction, LedgerEntry]), AuditModule],
  controllers: [TransactionsController],
  providers: [
    LedgerPoster,
    TransactionsService,
    { provide: WALLET_LOCKER, useClass: PessimisticWalletLocker },
  ],
  exports: [TransactionsService],
})
export class TransactionsModule {}
