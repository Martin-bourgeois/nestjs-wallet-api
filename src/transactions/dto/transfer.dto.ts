import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';
import { AmountDto } from './amount.dto';

export class TransferDto extends AmountDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  fromWalletId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  toWalletId!: string;
}
