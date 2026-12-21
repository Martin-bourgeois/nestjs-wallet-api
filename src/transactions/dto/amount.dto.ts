import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

/** Montant en francs CFA (entier, XOF n'a pas de subdivision) */
export class AmountDto {
  @ApiProperty({ example: 5000, minimum: 1, description: 'Montant en XOF' })
  @IsInt()
  @Min(1)
  @Max(10_000_000)
  amount!: number;

  @ApiPropertyOptional({ example: 'MTN-MOMO-123456' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  reference?: string;
}
