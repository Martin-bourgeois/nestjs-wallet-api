import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CreateWalletDto } from './dto/create-wallet.dto';
import { Wallet } from './wallet.entity';

@Injectable()
export class WalletsService {
  constructor(@InjectRepository(Wallet) private readonly wallets: Repository<Wallet>) {}

  async create(dto: CreateWalletDto): Promise<Wallet> {
    const existing = await this.wallets.findOne({ where: { phone: dto.phone } });
    if (existing) {
      throw new ConflictException('Un portefeuille existe déjà pour ce numéro');
    }
    return this.wallets.save(this.wallets.create({ ...dto, balance: 0 }));
  }

  async findOne(id: string): Promise<Wallet> {
    const wallet = await this.wallets.findOne({ where: { id } });
    if (!wallet) {
      throw new NotFoundException(`Portefeuille ${id} introuvable`);
    }
    return wallet;
  }
}
