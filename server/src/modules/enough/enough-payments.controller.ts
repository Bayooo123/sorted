import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiExcludeEndpoint, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { AdminGuard } from '../../common/auth/admin.guard';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { EnoughPaymentsService } from './enough-payments.service';
import { ResolveAccountDto } from './dto/resolve-account.dto';
import { InitiatePaymentDto } from './dto/initiate-payment.dto';
import { TransactPayPayoutDiagnosticDto } from './dto/transactpay-payout-diagnostic.dto';
import { BankOptionResponseDto } from './dto/bank-option.response.dto';
import { ResolvedAccountResponseDto } from './dto/resolved-account.response.dto';
import { PaymentEventViewResponseDto } from './dto/payment-event-view.response.dto';

/** PLAN.md "Enough: Make Payment" — see EnoughPaymentsService's doc comment. */
@ApiTags('Enough - Payments')
@Controller('enough/payments')
export class EnoughPaymentsController {
  constructor(private readonly payments: EnoughPaymentsService) {}

  @ApiOkResponse({ type: BankOptionResponseDto, isArray: true })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get('banks')
  listBanks(): Promise<BankOptionResponseDto[]> {
    return this.payments.listBanks();
  }

  @ApiCreatedResponse({ type: ResolvedAccountResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('resolve')
  resolve(@CurrentUser() user: AuthenticatedUser, @Body() dto: ResolveAccountDto): Promise<ResolvedAccountResponseDto> {
    return this.payments.resolveAccount(user.userId, dto.bankCode, dto.accountNumber);
  }

  @ApiOkResponse({ type: PaymentEventViewResponseDto, isArray: true })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get()
  list(@CurrentUser() user: AuthenticatedUser): Promise<PaymentEventViewResponseDto[]> {
    return this.payments.listPayments(user.userId);
  }

  @ApiCreatedResponse({ type: PaymentEventViewResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post()
  initiate(@CurrentUser() user: AuthenticatedUser, @Body() dto: InitiatePaymentDto): Promise<PaymentEventViewResponseDto> {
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
