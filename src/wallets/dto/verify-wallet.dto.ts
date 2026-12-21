import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class VerifyWalletDto {
  /** Nom du titulaire confirmé par la coopérative (pièce d'identité), à comparer au nom enregistré */
  @ApiProperty({ example: 'Awa Dossou' })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  ownerName!: string;
}
