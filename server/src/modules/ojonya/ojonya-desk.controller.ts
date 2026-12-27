import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { AdminGuard, RequestWithAdmin } from '../../common/auth/admin.guard';
import { OjonyaDeskService } from './ojonya-desk.service';
import { AdvanceDto, AssignDto, DeclineDto, DeskDecisionDto, PaymentDto, QuoteDto, SettleDto, TextDto } from './dto/ojonya.dto';

/** Backs ojonya-desk.html. Same admin login as Sorted's other dashboards. */
@ApiExcludeController()
@UseGuards(AdminGuard)
@Controller('ojonya/desk')
export class OjonyaDeskController {
  constructor(private readonly desk: OjonyaDeskService) {}

  @Get() overview() { return this.desk.overview(); }
  @Post('designers/:id') designer(@Param('id') id: string, @Body() dto: DeskDecisionDto) { return this.desk.decideDesigner(id, dto); }
  @Post('items/:id') item(@Param('id') id: string, @Body() dto: DeskDecisionDto) { return this.desk.decideItem(id, dto); }
  @Post('orders/:id/quote') quote(@Param('id') id: string, @Body() dto: QuoteDto) { return this.desk.quote(id, dto); }
  @Post('orders/:id/payment') payment(@Req() req: RequestWithAdmin, @Param('id') id: string, @Body() dto: PaymentDto) { return this.desk.recordPayment(id, dto, req.admin?.username ?? 'admin key'); }
  @Post('orders/:id/assign') assign(@Param('id') id: string, @Body() dto: AssignDto) { return this.desk.assign(id, dto.designerId); }
  @Post('orders/:id/advance') advance(@Param('id') id: string, @Body() dto: AdvanceDto) { return this.desk.advance(id, dto.from, dto.note); }
  @Post('orders/:id/cancel') cancel(@Param('id') id: string, @Body() dto: DeclineDto) { return this.desk.cancel(id, dto.reason); }
  @Post('orders/:id/designer-paid') paid(@Param('id') id: string) { return this.desk.markDesignerPaid(id); }
  @Post('orders/:id/messages') message(@Param('id') id: string, @Body() dto: TextDto) { return this.desk.message(id, dto.body); }
  @Post('complaints/:id/settle') settle(@Param('id') id: string, @Body() dto: SettleDto) { return this.desk.settle(id, dto.decision); }
}
