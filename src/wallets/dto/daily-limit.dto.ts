import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class DailyLimitDto {
  /** Plafond de sorties par jour en XOF. Absent ou null : pas de plafond. */
  @ApiPropertyOptional({ example: 250000, nullable: true, minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100_000_000)
  limit?: number | null;
}
