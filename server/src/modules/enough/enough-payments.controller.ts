import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { AdminGuard } from '../../common/auth/admin.guard';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { EnoughPaymentsService } from './enough-payments.service';
import { ResolveAccountDto } from './dto/resolve-account.dto';
import { InitiatePaymentDto } from './dto/initiate-payment.dto';
import { TransactPayPayoutDiagnosticDto } from './dto/transactpay-payout-diagnostic.dto';

/** PLAN.md "Enough: Make Payment" — see EnoughPaymentsService's doc comment. */
@ApiTags('Enough - Payments')
@Controller('enough/payments')
export class EnoughPaymentsController {
  constructor(private readonly payments: EnoughPaymentsService) {}

  @UseGuards(JwtAuthGuard)
  @Get('banks')
  listBanks() {
    return this.payments.listBanks();
  }

  @UseGuards(JwtAuthGuard)
  @Post('resolve')
  resolve(@CurrentUser() user: AuthenticatedUser, @Body() dto: ResolveAccountDto) {
    return this.payments.resolveAccount(user.userId, dto.bankCode, dto.accountNumber);
  }

  @UseGuards(JwtAuthGuard)
  @Get()
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.payments.listPayments(user.userId);
  }

  @UseGuards(JwtAuthGuard)
  @Post()
  initiate(@CurrentUser() user: AuthenticatedUser, @Body() dto: InitiatePaymentDto) {
    return this.payments.initiatePayment(
      user.userId,
      dto.source.type === 'purpose' ? { type: 'purpose', purposeId: dto.source.purposeId! } : { type: 'landing_spot' },
      BigInt(dto.amountKobo),
      dto.bankCode,
      dto.accountNumber,
      dto.pin,
    );
  }

  /**
   * Admin-only (x-admin-key) — see EnoughPaymentsService.
   * transactPayPayoutDiagnostic's doc comment. Moves REAL money via
   * TransactPay's live payout API the moment it's called; never call with
   * an unconfirmed amount or destination.
   */
  @ApiExcludeEndpoint()
  @UseGuards(AdminGuard)
  @Post('admin/transactpay-payout-diagnostic')
  transactPayPayoutDiagnostic(@Body() dto: TransactPayPayoutDiagnosticDto) {
    return this.payments.transactPayPayoutDiagnostic({
      bankCode: dto.bankCode,
      accountNumber: dto.accountNumber,
      accountName: dto.accountName,
      amountKobo: BigInt(dto.amountKobo),
      email: dto.email ?? 'ops@sorted.com.ng',
    });
  }
}
