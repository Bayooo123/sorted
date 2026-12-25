import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { EnoughPurposesService } from './enough-purposes.service';
import { CreatePurposeDto } from './dto/create-purpose.dto';
import { AllocatePurposeDto } from './dto/allocate-purpose.dto';
import { TransferBetweenPurposesDto } from './dto/transfer-between-purposes.dto';
import { ExtendScheduleDto } from './dto/extend-schedule.dto';
import { UnlockTrancheDto } from './dto/unlock-tranche.dto';
import { LockPurposeDto } from './dto/lock-purpose.dto';
import { BreakPurposeLockDto } from './dto/break-purpose-lock.dto';
import { PurposeViewResponseDto } from './dto/purpose-view.response.dto';
import { TrancheViewResponseDto } from './dto/tranche-view.response.dto';
import { TranchePageResponseDto } from './dto/tranche-page.response.dto';
import { AllocateResultResponseDto } from './dto/allocate-result.response.dto';
import { PocketTransferResultResponseDto } from './dto/pocket-transfer-result.response.dto';
import { LockBreakResultResponseDto } from './dto/lock-break-result.response.dto';

/** PLAN.md "Enough: landing spot + purposes" / "Enough: scheduled tranches" — see EnoughPurposesService's doc comment. */
@ApiTags('Enough - Purposes')
@Controller('enough/purposes')
export class EnoughPurposesController {
  constructor(private readonly purposes: EnoughPurposesService) {}

  @ApiOkResponse({ type: PurposeViewResponseDto, isArray: true })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get()
  list(@CurrentUser() user: AuthenticatedUser): Promise<PurposeViewResponseDto[]> {
    return this.purposes.listPurposes(user.userId);
  }

  @ApiCreatedResponse({ type: PurposeViewResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post()
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreatePurposeDto): Promise<PurposeViewResponseDto> {
    return this.purposes.createPurpose(user.userId, dto.name);
  }

  @ApiCreatedResponse({ type: AllocateResultResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post(':id/allocate')
  allocate(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: AllocatePurposeDto): Promise<AllocateResultResponseDto> {
    return this.purposes.allocate(user.userId, id, BigInt(dto.amountKobo), dto.schedule);
  }

  /**
   * "Pocket transfers" — moving money between two of the user's own
   * purposes mid-month, at a fee/delay set by the account's strictness
   * level. See EnoughPurposesService.transferBetweenPurposes's doc
   * comment.
   */
  @ApiCreatedResponse({ type: PocketTransferResultResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('transfer')
  transfer(@CurrentUser() user: AuthenticatedUser, @Body() dto: TransferBetweenPurposesDto): Promise<PocketTransferResultResponseDto> {
    return this.purposes.transferBetweenPurposes(user.userId, dto.fromPurposeId, dto.toPurposeId, BigInt(dto.amountKobo));
  }

  @ApiOkResponse({ type: TranchePageResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get(':id/tranches')
  listTranches(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query() { page, limit }: PaginationQueryDto,
  ): Promise<TranchePageResponseDto> {
    return this.purposes.listTranches(user.userId, id, page, limit);
  }

  @ApiOkResponse({ type: TrancheViewResponseDto, isArray: true })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Patch(':id/tranches/schedule')
  extendSchedule(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: ExtendScheduleDto): Promise<TrancheViewResponseDto[]> {
    return this.purposes.extendSchedule(user.userId, id, dto.intervalDays);
  }

  @ApiCreatedResponse({ type: TrancheViewResponseDto, isArray: true })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post(':id/tranches/:trancheId/unlock')
  unlockTranche(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('trancheId') trancheId: string,
    @Body() dto: UnlockTrancheDto,
  ): Promise<TrancheViewResponseDto[]> {
    return this.purposes.unlockTrancheEarly(user.userId, id, trancheId, dto.pin);
  }

  /**
   * "Term-locked pockets" — commit a pocket's whole balance for 6 or 12
   * months (any pocket, Housing is just the obvious first use case). See
   * EnoughPurposesService.lockPurpose's doc comment.
   */
  @ApiCreatedResponse({ type: PurposeViewResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post(':id/lock')
  lock(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: LockPurposeDto): Promise<PurposeViewResponseDto> {
    return this.purposes.lockPurpose(user.userId, id, dto.termMonths);
  }

  /** Early exit from a term lock — 3% fee, processed immediately. See EnoughPurposesService.breakLock's doc comment. */
  @ApiCreatedResponse({ type: LockBreakResultResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post(':id/break-lock')
  breakLock(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: BreakPurposeLockDto): Promise<LockBreakResultResponseDto> {
    return this.purposes.breakLock(user.userId, id, BigInt(dto.amountKobo), dto.pin);
  }
}
