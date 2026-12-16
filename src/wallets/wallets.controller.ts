import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/auth.decorators';
import { TransactionsService } from '../transactions/transactions.service';
import { CreateWalletDto } from './dto/create-wallet.dto';
import { DailyLimitDto } from './dto/daily-limit.dto';
import { VerifyWalletDto } from './dto/verify-wallet.dto';
import { WalletsService } from './wallets.service';

@ApiTags('Portefeuilles')
@Controller('wallets')
export class WalletsController {
  constructor(
    private readonly walletsService: WalletsService,
    private readonly transactionsService: TransactionsService,
  ) {}

  @Post()
  @Roles('agent', 'treasurer', 'admin')
  @ApiCreatedResponse({ description: 'Portefeuille créé avec un solde de 0 XOF' })
  create(@Body() dto: CreateWalletDto) {
    return this.walletsService.create(dto);
  }

  @Post(':id/verification')
  @Roles('treasurer', 'admin')
  @ApiOkResponse({ description: 'Identité confirmée : le portefeuille peut recevoir des paiements' })
  verify(@Param('id', ParseUUIDPipe) id: string, @Body() dto: VerifyWalletDto) {
    return this.walletsService.verify(id, dto.ownerName);
  }

  @Put(':id/daily-limit')
  @Roles('treasurer', 'admin')
  @ApiOkResponse({ description: 'Plafond journalier de sorties mis à jour' })
  setDailyLimit(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DailyLimitDto) {
    return this.walletsService.setDailyLimit(id, dto.limit ?? null);
  }

  @Get(':id')
  @ApiOkResponse({ description: 'Portefeuille et solde courant' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.walletsService.findOne(id);
  }

  @Get(':id/transactions')
  @ApiOkResponse({ description: 'Historique des opérations, la plus récente en premier' })
  async history(@Param('id', ParseUUIDPipe) id: string) {
    await this.walletsService.findOne(id);
    return this.transactionsService.historyFor(id);
  }

  @Get(':id/ledger-balance')
  @ApiOkResponse({ description: 'Solde recalculé à partir du grand livre (contrôle d’intégrité)' })
  async ledgerBalance(@Param('id', ParseUUIDPipe) id: string) {
    const wallet = await this.walletsService.findOne(id);
    const ledger = await this.transactionsService.ledgerBalance(id);
    return { walletId: id, cachedBalance: wallet.balance, ledgerBalance: ledger, consistent: ledger === wallet.balance };
  }
}
