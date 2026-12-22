import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { EnoughPlanService } from './enough-plan.service';
import { ApplyPlanDto } from './dto/apply-plan.dto';
import { PlanPurposeResponseDto } from './dto/plan-purpose.response.dto';
import { PurposeViewResponseDto } from './dto/purpose-view.response.dto';

/** PLAN.md "Enough: describe yourself -> plan" — see EnoughPlanService's doc comment. */
@ApiTags('Enough - Plan')
@Controller('enough/plan')
export class EnoughPlanController {
  constructor(private readonly plan: EnoughPlanService) {}

  @ApiCreatedResponse({ type: PlanPurposeResponseDto, isArray: true })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('generate')
  generate(@CurrentUser() user: AuthenticatedUser): Promise<PlanPurposeResponseDto[]> {
    return this.plan.generatePlan(user.userId);
  }

  @ApiCreatedResponse({ type: PurposeViewResponseDto, isArray: true })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('apply')
  apply(@CurrentUser() user: AuthenticatedUser, @Body() dto: ApplyPlanDto): Promise<PurposeViewResponseDto[]> {
    return this.plan.applyPlan(user.userId, dto.purposes);
  }
}
