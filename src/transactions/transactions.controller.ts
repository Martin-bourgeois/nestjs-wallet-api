import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import {
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { Roles } from '../auth/auth.decorators';
import { AmountDto } from './dto/amount.dto';
import { RefundDto } from './dto/refund.dto';
import { TransferDto } from './dto/transfer.dto';
import { RefundService } from './refund.service';
import { TransactionQueries } from './transaction-queries';
import { TransactionsService } from './transactions.service';

const IDEMPOTENCY_HEADER = {
  name: 'Idempotency-Key',
  required: false,
  description: 'Clé unique côté client : rejouer la même requête ne débite pas deux fois',
};

@ApiTags('Opérations')
@Controller()
export class TransactionsController {
  constructor(
    private readonly transactions: TransactionsService,
    private readonly refunds: RefundService,
    private readonly queries: TransactionQueries,
  ) {}

  @Post('wallets/:id/deposits')
  @Roles('treasurer', 'admin')
  @HttpCode(201)
  @ApiHeader(IDEMPOTENCY_HEADER)
  deposit(
    @Param('id', ParseUUIDPipe) walletId: string,
    @Body() dto: AmountDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.transactions.deposit(walletId, dto.amount, dto.reference, idempotencyKey);
  }

  @Post('wallets/:id/withdrawals')
  @Roles('treasurer', 'admin')
  @HttpCode(201)
  @ApiHeader(IDEMPOTENCY_HEADER)
  @ApiUnprocessableEntityResponse({ description: 'Solde insuffisant ou portefeuille gelé' })
  withdraw(
    @Param('id', ParseUUIDPipe) walletId: string,
    @Body() dto: AmountDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.transactions.withdraw(walletId, dto.amount, dto.reference, idempotencyKey);
  }

  @Get('transactions/:id')
  @ApiOkResponse({ description: 'Opération, avec le montant déjà remboursé' })
  @ApiNotFoundResponse({ description: 'Opération introuvable' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.queries.findTransaction(id);
  }

  @Post('transactions/:id/refunds')
  @Roles('treasurer', 'admin')
  @HttpCode(201)
  @ApiHeader(IDEMPOTENCY_HEADER)
  @ApiOkResponse({ description: 'Remboursement exécuté (écriture inverse du transfert)' })
  @ApiUnprocessableEntityResponse({ description: 'Montant supérieur au reste remboursable, ou destinataire à court de fonds' })
  refund(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RefundDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.refunds.refund(id, dto.amount, dto.reference, idempotencyKey);
  }

  @Post('transfers')
  @Roles('treasurer', 'admin')
  @HttpCode(201)
  @ApiHeader(IDEMPOTENCY_HEADER)
  @ApiOkResponse({ description: 'Transfert exécuté' })
  transfer(@Body() dto: TransferDto, @Headers('idempotency-key') idempotencyKey?: string) {
    return this.transactions.transfer(dto.fromWalletId, dto.toWalletId, dto.amount, dto.reference, idempotencyKey);
  }
}
