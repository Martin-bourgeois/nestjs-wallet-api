import { Body, Controller, Headers, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiHeader, ApiOkResponse, ApiTags, ApiUnprocessableEntityResponse } from '@nestjs/swagger';
import { Roles } from '../auth/auth.decorators';
import { AmountDto } from './dto/amount.dto';
import { TransferDto } from './dto/transfer.dto';
import { TransactionsService } from './transactions.service';

const IDEMPOTENCY_HEADER = {
  name: 'Idempotency-Key',
  required: false,
  description: 'Clé unique côté client : rejouer la même requête ne débite pas deux fois',
};

@ApiTags('Opérations')
@Controller()
export class TransactionsController {
  constructor(private readonly transactions: TransactionsService) {}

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

  @Post('transfers')
  @Roles('treasurer', 'admin')
  @HttpCode(201)
  @ApiHeader(IDEMPOTENCY_HEADER)
  @ApiOkResponse({ description: 'Transfert exécuté' })
  transfer(@Body() dto: TransferDto, @Headers('idempotency-key') idempotencyKey?: string) {
    return this.transactions.transfer(dto.fromWalletId, dto.toWalletId, dto.amount, dto.reference, idempotencyKey);
  }
}
