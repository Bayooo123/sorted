import { Body, Controller, Delete, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { EnoughPayeesService } from './enough-payees.service';
import { AddPayeeDto } from './dto/add-payee.dto';
import { PayeeViewResponseDto } from './dto/payee-view.response.dto';
import { OkResponseDto } from './dto/ok.response.dto';

/** Design's "Payees" screen — see EnoughPayeesService's doc comment. */
@ApiTags('Enough - Payees')
@Controller('enough/payees')
export class EnoughPayeesController {
  constructor(private readonly payees: EnoughPayeesService) {}

  @ApiOkResponse({ type: PayeeViewResponseDto, isArray: true })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get()
  list(@CurrentUser() user: AuthenticatedUser): Promise<PayeeViewResponseDto[]> {
    return this.payees.listPayees(user.userId);
  }

  @ApiCreatedResponse({ type: PayeeViewResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post()
  add(@CurrentUser() user: AuthenticatedUser, @Body() dto: AddPayeeDto): Promise<PayeeViewResponseDto> {
    return this.payees.addPayee(user.userId, dto.bankCode, dto.accountNumber);
  }

  @ApiOkResponse({ type: OkResponseDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Delete(':id')
  async remove(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string): Promise<OkResponseDto> {
    await this.payees.removePayee(user.userId, id);
    return { ok: true };
  }
}
