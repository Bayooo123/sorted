import { IsString, Length } from 'class-validator';

export class ReconcileTransactPayDepositDto {
  @IsString()
  @Length(1, 200)
  sessionId!: string;
}
