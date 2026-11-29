import { IsEmail, IsInt, IsNotEmpty, IsOptional, IsString, Min } from 'class-validator';

/**
 * Admin-only diagnostic input — see EnoughPaymentsService.
 * transactPayPayoutDiagnostic's doc comment. bankCode is TransactPay's
 * own zero-padded 6-digit NIP code (what listBanks/resolveAccount already
 * hand back), not a raw Paystack code.
 */
export class TransactPayPayoutDiagnosticDto {
  @IsString()
  @IsNotEmpty()
  bankCode!: string;

  @IsString()
  @IsNotEmpty()
  accountNumber!: string;

  @IsString()
  @IsNotEmpty()
  accountName!: string;

  @IsInt()
  @Min(100) // at least ₦1 — guards against an accidental 0/negative test amount
  amountKobo!: number;

  @IsOptional()
  @IsEmail()
  email?: string;
}
