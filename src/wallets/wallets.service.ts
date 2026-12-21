import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { isUniqueViolation } from '../common/db-errors';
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

  /**
   * La contrainte UNIQUE sur le numéro fait foi : une vérification préalable ne suffirait pas
   * si deux créations arrivent ensemble. La seconde reçoit alors un 409, pas une erreur serveur.
   */
  async create(dto: CreateWalletDto): Promise<Wallet> {
    try {
      return await this.wallets.save(this.wallets.create({ ...dto, balance: 0 }));
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('Un portefeuille existe déjà pour ce numéro');
      }
      throw error;
    }
  }

  async findOne(id: string): Promise<Wallet> {
    const wallet = await this.wallets.findOne({ where: { id } });
    if (!wallet) {
      throw new NotFoundException(`Portefeuille ${id} introuvable`);
    }
    return wallet;
  }

  /**
   * Vérification d'identité (D1) : le nom confirmé doit correspondre au titulaire enregistré.
   * Seule la colonne concernée est écrite : un enregistrement complet réécrirait le solde lu
   * avant un mouvement concurrent (mise à jour perdue).
   */
  async verify(id: string, confirmedOwnerName: string): Promise<Wallet> {
    const wallet = await this.findOne(id);
    if (!sameName(wallet.ownerName, confirmedOwnerName)) {
      await this.audit.record(AuditKind.VERIFICATION_REJECTED, id, 'Nom confirmé différent du titulaire enregistré');
      throw new UnprocessableEntityException(
        'Le nom confirmé ne correspond pas au titulaire du portefeuille',
      );
    }
    await this.wallets.update({ id }, { verifiedAt: new Date() });
    await this.audit.record(AuditKind.VERIFICATION_CONFIRMED, id, 'Identité du titulaire confirmée');
    return this.findOne(id);
  }

  /** Plafond journalier de sorties (D2). null supprime le plafond. Seule la colonne est écrite. */
  async setDailyLimit(id: string, limit: number | null): Promise<Wallet> {
    await this.findOne(id);
    await this.wallets.update({ id }, { dailyLimit: limit });
    return this.findOne(id);
  }
}
