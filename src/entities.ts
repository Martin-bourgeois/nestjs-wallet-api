import { AuditEvent } from './audit/audit-event.entity';
import { LedgerEntry } from './transactions/ledger-entry.entity';
import { Transaction } from './transactions/transaction.entity';
import { Wallet } from './wallets/wallet.entity';

export const ENTITIES = [Wallet, Transaction, LedgerEntry, AuditEvent];
