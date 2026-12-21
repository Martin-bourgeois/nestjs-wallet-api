import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';

export class CreateWalletDto {
  @ApiProperty({ example: 'Aïcha Dossou' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  ownerName!: string;

  @ApiProperty({
    example: '+2290197000000',
    description: 'Numéro au format international (E.164)',
  })
  @Matches(/^\+[1-9]\d{7,14}$/, {
    message: 'phone doit être au format international, ex. +2290197000000',
  })
  phone!: string;
}
