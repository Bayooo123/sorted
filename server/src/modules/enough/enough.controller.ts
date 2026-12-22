import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiExcludeEndpoint, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { AdminGuard } from '../../common/auth/admin.guard';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { EnoughAccountsService } from './enough-accounts.service';
import { SubmitIdentityDto } from './dto/submit-identity.dto';
import { AddIdentityDocumentDto } from './dto/add-identity-document.dto';
import { SetTransactionPinDto } from './dto/set-transaction-pin.dto';
import { SetStrictnessLevelDto } from './dto/set-strictness-level.dto';
import { UpdateDescriptionDto } from './dto/update-description.dto';
import { SetIncomeDto } from './dto/set-income.dto';
import { MigrateToTransactPayByEmailDto } from './dto/migrate-to-transactpay-by-email.dto';
import { ReconcileTransactPayDepositDto } from './dto/reconcile-transactpay-deposit.dto';
import { TestCreditDto } from './dto/test-credit.dto';
import { EnoughAccountViewResponseDto } from './dto/enough-account-view.response.dto';
import { HistoryPageResponseDto } from './dto/history-page.response.dto';
import { OkResponseDto } from './dto/ok.response.dto';

/**
 * PLAN.md "Enough: Bachs Connect account per signup" — reuses Sorted's
 * existing JwtAuthGuard/User, not a parallel auth system. See
 * EnoughAccountsService's doc comment for the full flow.
 */
@ApiTags('Enough - Account')
@Controller('enough/account')
export class EnoughController {
  constructor(private readonly accounts: EnoughAccountsService) {}

  @ApiCreatedResponse({ type: EnoughAccountViewResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post()
  submitIdentity(@CurrentUser() user: AuthenticatedUser, @Body() dto: SubmitIdentityDto): Promise<EnoughAccountViewResponseDto> {
    return this.accounts.submitIdentity(user.userId, dto);
  }

  @ApiOkResponse({ type: EnoughAccountViewResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get()
  getAccount(@CurrentUser() user: AuthenticatedUser): Promise<EnoughAccountViewResponseDto> {
    return this.accounts.getAccountView(user.userId);
  }

  /**
   * The Tier-2 upgrade path — a typed ID number, not a document upload;
   * callable any time after the account already exists (not part of
   * signup). See AddIdentityDocumentDto's doc comment.
   */
  @ApiOkResponse({ type: OkResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('identity-document')
  async addIdentityDocument(@CurrentUser() user: AuthenticatedUser, @Body() dto: AddIdentityDocumentDto): Promise<OkResponseDto> {
    await this.accounts.addIdentityDocument(user.userId, dto);
    return { ok: true };
  }

  @ApiOkResponse({ type: OkResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Patch('pin')
  async setPin(@CurrentUser() user: AuthenticatedUser, @Body() dto: SetTransactionPinDto): Promise<OkResponseDto> {
    await this.accounts.setTransactionPin(user.userId, dto.pin, dto.currentPin);
    return { ok: true };
  }

  /**
   * "Financial discipline plans" — governs pocket-transfer fees/delays
   * (EnoughPurposesController.transfer). See
   * EnoughAccountsService.setStrictnessLevel's doc comment for the lock
   * rule a ConflictException here is reporting.
   */
  @ApiOkResponse({ type: EnoughAccountViewResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Patch('strictness')
  setStrictness(@CurrentUser() user: AuthenticatedUser, @Body() dto: SetStrictnessLevelDto): Promise<EnoughAccountViewResponseDto> {
    return this.accounts.setStrictnessLevel(user.userId, dto.level);
  }

  @ApiOkResponse({ type: HistoryPageResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get('history')
  getHistory(@CurrentUser() user: AuthenticatedUser, @Query() { page, limit }: PaginationQueryDto): Promise<HistoryPageResponseDto> {
    return this.accounts.getHistory(user.userId, page, limit);
  }

  @ApiOkResponse({ type: OkResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Patch('description')
  async updateDescription(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpdateDescriptionDto): Promise<OkResponseDto> {
    await this.accounts.updateDescription(user.userId, dto.description);
    return { ok: true };
  }

  /**
   * Structured payday + income — see EnoughAccountsService.setIncome's doc
   * comment on why this is separate from the free-text description above.
   */
  @ApiOkResponse({ type: EnoughAccountViewResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Patch('income')
  setIncome(@CurrentUser() user: AuthenticatedUser, @Body() dto: SetIncomeDto): Promise<EnoughAccountViewResponseDto> {
    return this.accounts.setIncome(user.userId, dto.paydayDayOfMonth, BigInt(dto.incomeKobo));
  }

  /**
   * TEST-ONLY — see EnoughAccountsService.testCredit's doc comment. Excluded
   * from the public OpenAPI docs on top of the env-flag gate the service
   * itself enforces; 404s (same as an unknown route) whenever
   * ENOUGH_TEST_CREDIT_ENABLED isn't exactly 'true'.
   */
  @ApiExcludeEndpoint()
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('test-credit')
  testCredit(@CurrentUser() user: AuthenticatedUser, @Body() dto: TestCreditDto): Promise<EnoughAccountViewResponseDto> {
    return this.accounts.testCredit(user.userId, BigInt(dto.amountKobo), dto.purposeId);
  }

  /**
   * Admin-only (x-admin-key) — see AdminGuard's doc comment. A real
   * user's deposit account number changes as a result (their old Bachs/
   * Nomba virtual account stops being monitored), so this is deliberately
   * a manual, one-at-a-time admin action rather than anything automatic.
   * See EnoughAccountsService.migrateToPaga's doc comment.
   */
  @ApiExcludeEndpoint()
  @UseGuards(AdminGuard)
  @Post('admin/:userId/migrate-to-paga')
  migrateToPaga(@Param('userId') userId: string) {
    return this.accounts.migrateToPaga(userId);
  }

  /** Admin-only (x-admin-key) — see EnoughAccountsService.migrateAllToPaga's doc comment. */
  @ApiExcludeEndpoint()
  @UseGuards(AdminGuard)
  @Post('admin/migrate-all-to-paga')
  migrateAllToPaga() {
    return this.accounts.migrateAllToPaga();
  }

  /** Admin-only (x-admin-key) — see EnoughAccountsService.migrateToTransactPay's doc comment. */
  @ApiExcludeEndpoint()
  @UseGuards(AdminGuard)
  @Post('admin/:userId/migrate-to-transactpay')
  migrateToTransactPay(@Param('userId') userId: string) {
    return this.accounts.migrateToTransactPay(userId);
  }

  /** Admin-only (x-admin-key) — see EnoughAccountsService.migrateAllToTransactPay's doc comment. */
  @ApiExcludeEndpoint()
  @UseGuards(AdminGuard)
  @Post('admin/migrate-all-to-transactpay')
  migrateAllToTransactPay() {
    return this.accounts.migrateAllToTransactPay();
  }

  /**
   * Admin-only (x-admin-key) — same as migrate-to-transactpay above, but
   * by Sorted email instead of userId, for support/ops lookups where the
   * internal id isn't on hand. See EnoughAccountsService.
   * migrateToTransactPayByEmail's doc comment.
   */
  @ApiExcludeEndpoint()
  @UseGuards(AdminGuard)
  @Post('admin/migrate-to-transactpay-by-email')
  migrateToTransactPayByEmail(@Body() dto: MigrateToTransactPayByEmailDto) {
    return this.accounts.migrateToTransactPayByEmail(dto.email);
  }

  /** Admin-only (x-admin-key) — see EnoughAccountsService.getProviderAudit's doc comment. */
  @ApiExcludeEndpoint()
  @UseGuards(AdminGuard)
  @Get('admin/provider-audit')
  getProviderAudit(@Query() { page, limit }: PaginationQueryDto) {
    return this.accounts.getProviderAudit(page, limit);
  }

  /**
   * Admin-only (x-admin-key) — see EnoughAccountsService.
   * reconcileTransactPayDeposit's doc comment. sessionId is TransactPay's
   * own session/transaction id for the deposit (visible on its
   * Transactions dashboard), not anything Enough generates.
   */
  @ApiExcludeEndpoint()
  @UseGuards(AdminGuard)
  @Post('admin/transactpay-reconcile-deposit')
  reconcileTransactPayDeposit(@Body() dto: ReconcileTransactPayDepositDto) {
    return this.accounts.reconcileTransactPayDeposit(dto.sessionId);
  }
}
