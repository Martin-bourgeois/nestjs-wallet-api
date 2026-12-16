import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class RefundDto {
  /** Montant à rembourser ; absent, le reste non remboursé du transfert est remboursé */
  @ApiPropertyOptional({ example: 2000, minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10_000_000)
  amount?: number;

  @ApiPropertyOptional({ example: 'Pesée erronée' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  reference?: string;
}
