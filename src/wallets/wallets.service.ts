import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuditKind } from '../audit/audit-event.entity';
import { AuditService } from '../audit/audit.service';
import { CreateWalletDto } from './dto/create-wallet.dto';
import { Wallet } from './wallet.entity';

/** Compare deux noms sans tenir compte de la casse, des accents ni des espaces multiples */
export function sameName(a: string, b: string): boolean {
  const normalize = (value: string) =>
    value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  return normalize(a) === normalize(b);
}

@Injectable()
export class WalletsService {
  constructor(
    @InjectRepository(Wallet) private readonly wallets: Repository<Wallet>,
    private readonly audit: AuditService,
  ) {}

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

  /** Vérification d'identité (D1) : le nom confirmé doit correspondre au titulaire enregistré */
  async verify(id: string, confirmedOwnerName: string): Promise<Wallet> {
    const wallet = await this.findOne(id);
    if (!sameName(wallet.ownerName, confirmedOwnerName)) {
      await this.audit.record(AuditKind.VERIFICATION_REJECTED, id, 'Nom confirmé différent du titulaire enregistré');
      throw new UnprocessableEntityException(
        'Le nom confirmé ne correspond pas au titulaire du portefeuille',
      );
    }
    wallet.verifiedAt = new Date();
    await this.audit.record(AuditKind.VERIFICATION_CONFIRMED, id, 'Identité du titulaire confirmée');
    return this.wallets.save(wallet);
  }

  /** Plafond journalier de sorties (D2). null supprime le plafond. */
  async setDailyLimit(id: string, limit: number | null): Promise<Wallet> {
    const wallet = await this.findOne(id);
    wallet.dailyLimit = limit;
    return this.wallets.save(wallet);
  }
}
