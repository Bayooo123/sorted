import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiExcludeEndpoint, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { IdentityService } from './identity.service';
import { AuthResultResponseDto } from './dto/auth-result.response.dto';
import { IdentityUserResponseDto } from './dto/identity-user.response.dto';
import { MessageResponseDto } from './dto/message.response.dto';
import { AuthenticatedUser, JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { AdminGuard } from '../../common/auth/admin.guard';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { SignupDto } from './dto/signup.dto';
import { LoginDto } from './dto/login.dto';
import { CompleteRoleProfileDto } from './dto/complete-role-profile.dto';
import { PayoutDestinationDto } from './dto/payout-destination.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { UpdateAvatarDto } from './dto/update-avatar.dto';
import { ApplyKycDto } from './dto/apply-kyc.dto';
import { ReviewKycDto } from './dto/review-kyc.dto';
import { ListProfessionalsDto } from './dto/list-professionals.dto';
import { AdminCreateProfessionalDto } from './dto/admin-create-professional.dto';
import { AdminRenameUserDto } from './dto/admin-rename-user.dto';
import { AdminSetAcceptingOrdersDto } from './dto/admin-set-accepting-orders.dto';
import { AdminAddServiceOfferingDto } from './dto/admin-add-service-offering.dto';

/**
 * The only thing in the Identity module that touches HTTP/Express — every
 * other file is transport-agnostic, per the "modules talk through
 * interfaces" rule. Endpoints match PLAN.md's "Registration: account type"
 * section.
 */
@ApiTags('Auth')
@Controller()
export class IdentityController {
  constructor(private readonly identity: IdentityService) {}

  @ApiCreatedResponse({ type: AuthResultResponseDto })
  @Post('auth/signup')
  signup(@Body() dto: SignupDto): Promise<AuthResultResponseDto> {
    return this.identity.signup(dto);
  }

  @ApiCreatedResponse({ type: AuthResultResponseDto })
  @Post('auth/login')
  login(@Body() dto: LoginDto): Promise<AuthResultResponseDto> {
    return this.identity.login(dto);
  }

  @ApiCreatedResponse({ type: MessageResponseDto })
  @Post('auth/forgot-password')
  forgotPassword(@Body() dto: ForgotPasswordDto): Promise<MessageResponseDto> {
    return this.identity.requestPasswordReset(dto);
  }

  @ApiCreatedResponse({ type: MessageResponseDto })
  @Post('auth/reset-password')
  resetPassword(@Body() dto: ResetPasswordDto): Promise<MessageResponseDto> {
    return this.identity.resetPassword(dto);
  }

  @ApiOkResponse({ type: IdentityUserResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get('me')
  getMe(@CurrentUser() user: AuthenticatedUser): Promise<IdentityUserResponseDto> {
    return this.identity.getUser(user.userId);
  }

  @ApiOkResponse({ type: IdentityUserResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Patch('me/profile')
  updateProfile(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpdateProfileDto): Promise<IdentityUserResponseDto> {
    return this.identity.updateProfile(user.userId, dto);
  }

  // PLAN.md "Bank list endpoint" — IdentityPort.getPayoutDestination
  // already existed (EscrowService reads it internally), just never had
  // an HTTP route; the payout-details screen needs to show what's
  // already saved, not just write blind.
  @ApiExcludeEndpoint()
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get('me/payout-destination')
  getPayoutDestination(@CurrentUser() user: AuthenticatedUser) {
    return this.identity.getPayoutDestination(user.userId);
  }

  @ApiExcludeEndpoint()
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Patch('me/payout-destination')
  setPayoutDestination(@CurrentUser() user: AuthenticatedUser, @Body() dto: PayoutDestinationDto) {
    return this.identity.setPayoutDestination(user.userId, dto);
  }

  @ApiExcludeEndpoint()
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('me/role-profile')
  completeRoleProfile(@CurrentUser() user: AuthenticatedUser, @Body() dto: CompleteRoleProfileDto) {
    return this.identity.completeRoleProfile(user.userId, dto);
  }

  @ApiOkResponse({ type: IdentityUserResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Patch('me/avatar')
  updateAvatar(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpdateAvatarDto): Promise<IdentityUserResponseDto> {
    return this.identity.updateAvatar(user.userId, dto);
  }

  @ApiExcludeEndpoint()
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('me/kyc/apply')
  applyForKyc(@CurrentUser() user: AuthenticatedUser, @Body() dto: ApplyKycDto) {
    return this.identity.applyForKyc(user.userId, dto);
  }

  @ApiExcludeEndpoint()
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get('me/kyc')
  getMyKyc(@CurrentUser() user: AuthenticatedUser) {
    return this.identity.getMyKycRequest(user.userId);
  }

  /** Public — matches GigsController's public browse. PLAN.md "Professional directory". */
  @ApiExcludeEndpoint()
  @Get('professionals')
  listProfessionals(@Query() query: ListProfessionalsDto) {
    return this.identity.listProfessionalsBySubmarket(query.submarket);
  }

  /** Admin-only (x-admin-key) — dashboard.html "All users". */
  @ApiExcludeEndpoint()
  @UseGuards(AdminGuard)
  @Get('admin/users')
  listAllUsers() {
    return this.identity.listAllUsers();
  }

  /**
   * Admin-only (x-admin-key) — see AdminGuard's doc comment. No web UI in
   * the main app on purpose; reviewed from a separate, unlinked admin
   * page. ?purpose=professional|enough_identity narrows to one flow;
   * omitted, both are listed together (now that Enough's BVN-step
   * document shares this same table/queue).
   */
  @ApiExcludeEndpoint()
  @UseGuards(AdminGuard)
  @Get('admin/kyc/pending')
  listPendingKyc(@Query('purpose') purpose?: 'professional' | 'enough_identity') {
    return this.identity.listPendingKycRequests(purpose);
  }

  @ApiExcludeEndpoint()
  @UseGuards(AdminGuard)
  @Post('admin/kyc/:id/review')
  reviewKyc(@Param('id') id: string, @Body() dto: ReviewKycDto) {
    return this.identity.reviewKyc(id, dto);
  }

  /** PLAN.md "Directory order-eligibility gate" — a directory-only dummy listing, no login. */
  @ApiExcludeEndpoint()
  @UseGuards(AdminGuard)
  @Post('admin/professionals')
  adminCreateProfessional(@Body() dto: AdminCreateProfessionalDto) {
    return this.identity.adminCreateDummyProfessional(dto);
  }

  @ApiExcludeEndpoint()
  @UseGuards(AdminGuard)
  @Patch('admin/users/:id/display-name')
  adminRenameUser(@Param('id') id: string, @Body() dto: AdminRenameUserDto) {
    return this.identity.adminRenameUser(id, dto.displayName);
  }

  /** Idempotent — adds (or re-enables) one submarket listing for an existing user, without touching their other categories. */
  @ApiExcludeEndpoint()
  @UseGuards(AdminGuard)
  @Patch('admin/professionals/:userId/submarkets/:submarketKey/add')
  async adminAddServiceOffering(
    @Param('userId') userId: string,
    @Param('submarketKey') submarketKey: string,
    @Body() dto: AdminAddServiceOfferingDto,
  ) {
    await this.identity.adminAddServiceOffering(userId, submarketKey, dto.acceptingOrders);
    return { ok: true };
  }

  /** Removes only this one submarket listing — the account itself is untouched. */
  @ApiExcludeEndpoint()
  @UseGuards(AdminGuard)
  @Patch('admin/professionals/:userId/submarkets/:submarketKey/remove')
  async adminRemoveServiceOffering(@Param('userId') userId: string, @Param('submarketKey') submarketKey: string) {
    await this.identity.adminRemoveServiceOffering(userId, submarketKey);
    return { ok: true };
  }

  @ApiExcludeEndpoint()
  @UseGuards(AdminGuard)
  @Patch('admin/professionals/:userId/submarkets/:submarketKey/accepting-orders')
  async adminSetAcceptingOrders(
    @Param('userId') userId: string,
    @Param('submarketKey') submarketKey: string,
    @Body() dto: AdminSetAcceptingOrdersDto,
  ) {
    await this.identity.adminSetAcceptingOrders(userId, submarketKey, dto.acceptingOrders);
    return { ok: true };
  }
}
