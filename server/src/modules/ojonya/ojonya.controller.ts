import { Body, Controller, Get, Header, Param, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { AuthenticatedUser, JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { OjonyaService } from './ojonya.service';
import {
  AdvanceDto, ComplaintDto, CreateOrderDto, DeclineDto, DelayDto, ItemDto, ItemStatusDto, PayPlanDto, PersonDto, PhotoDto, ProfileDto, RegisterDto, ReviewDto,
  TextDto, UpdateMeDto,
} from './dto/ojonya.dto';

/** PLAN.md "Ojonya". Public routes first; everything in the second controller needs a login. */
@ApiExcludeController()
@Controller('ojonya')
export class OjonyaPublicController {
  constructor(private readonly ojonya: OjonyaService) {}

  @Post('register') register(@Body() dto: RegisterDto) { return this.ojonya.register(dto); }
  @Get('items') items(@Query('wearer') wearer?: string, @Query('category') category?: string, @Query('q') q?: string) {
    return this.ojonya.items({ wearer: str(wearer), category: str(category), q: str(q) });
  }
  @Get('items/:id') item(@Param('id') id: string) { return this.ojonya.item(id); }
  @Get('designers/:id') designer(@Param('id') id: string) { return this.ojonya.designerPage(id); }

  @Get('photos/:id')
  @Header('Cache-Control', 'public, max-age=31536000, immutable')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Cross-Origin-Resource-Policy', 'cross-origin')
  async photo(@Param('id') id: string, @Res() res: Response) {
    const photo = await this.ojonya.photo(id);
    res.type(photo.mime).send(Buffer.from(photo.bytes));
  }
}

/** ?q=a&q=b arrives as an array — never hand that to a query. */
function str(v: unknown): string | undefined {
  return typeof v === 'string' && v ? v : undefined;
}

@ApiExcludeController()
@UseGuards(JwtAuthGuard)
@Controller('ojonya')
export class OjonyaController {
  constructor(private readonly ojonya: OjonyaService) {}

  @Get('me') me(@CurrentUser() u: AuthenticatedUser) { return this.ojonya.me(u.userId); }
  @Post('me') createProfile(@CurrentUser() u: AuthenticatedUser, @Body() dto: ProfileDto) { return this.ojonya.createProfile(u.userId, dto); }
  @Patch('me') updateMe(@CurrentUser() u: AuthenticatedUser, @Body() dto: UpdateMeDto) { return this.ojonya.updateMe(u.userId, dto); }
  @Post('photos') addPhoto(@CurrentUser() u: AuthenticatedUser, @Body() dto: PhotoDto) { return this.ojonya.addPhoto(u.userId, dto.dataUri); }

  @Get('people') people(@CurrentUser() u: AuthenticatedUser) { return this.ojonya.people(u.userId); }
  @Post('people') addPerson(@CurrentUser() u: AuthenticatedUser, @Body() dto: PersonDto) { return this.ojonya.savePerson(u.userId, dto); }
  @Patch('people/:id') editPerson(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Body() dto: PersonDto) { return this.ojonya.savePerson(u.userId, dto, id); }

  @Get('orders') orders(@CurrentUser() u: AuthenticatedUser) { return this.ojonya.orders(u.userId); }
  @Post('orders') createOrder(@CurrentUser() u: AuthenticatedUser, @Body() dto: CreateOrderDto) { return this.ojonya.createOrder(u.userId, dto); }
  @Get('orders/:id') order(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string) { return this.ojonya.order(u.userId, id); }
  @Post('orders/:id/plan') plan(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Body() dto: PayPlanDto) { return this.ojonya.choosePlan(u.userId, id, dto.plan); }
  @Post('orders/:id/cancel') cancel(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string) { return this.ojonya.cancel(u.userId, id); }
  @Post('orders/:id/fits') fits(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string) { return this.ojonya.confirmFit(u.userId, id); }
  @Post('orders/:id/review') review(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Body() dto: ReviewDto) { return this.ojonya.review(u.userId, id, dto); }
  @Post('orders/:id/messages') message(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Body() dto: TextDto) { return this.ojonya.message(u.userId, id, dto.body); }

  @Get('complaints') complaints(@CurrentUser() u: AuthenticatedUser) { return this.ojonya.complaints(u.userId); }
  @Post('complaints') complain(@CurrentUser() u: AuthenticatedUser, @Body() dto: ComplaintDto) { return this.ojonya.complain(u.userId, dto); }

  @Get('designer/items') myItems(@CurrentUser() u: AuthenticatedUser) { return this.ojonya.designerItems(u.userId); }
  @Post('designer/items') addItem(@CurrentUser() u: AuthenticatedUser, @Body() dto: ItemDto) { return this.ojonya.saveItem(u.userId, dto); }
  @Patch('designer/items/:id') editItem(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Body() dto: ItemDto) { return this.ojonya.saveItem(u.userId, dto, id); }
  @Patch('designer/items/:id/status') itemStatus(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Body() dto: ItemStatusDto) { return this.ojonya.setItemStatus(u.userId, id, dto.status); }
  @Get('designer/orders') designerOrders(@CurrentUser() u: AuthenticatedUser) { return this.ojonya.designerOrders(u.userId); }
  @Post('designer/orders/:id/advance') advance(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Body() dto: AdvanceDto) { return this.ojonya.designerAdvance(u.userId, id, dto); }
  @Post('designer/orders/:id/decline') decline(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Body() dto: DeclineDto) { return this.ojonya.decline(u.userId, id, dto.reason); }
  @Post('designer/orders/:id/delay') delay(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Body() dto: DelayDto) { return this.ojonya.delay(u.userId, id, dto); }
  @Post('designer/complaints/:id/reply') replyComplaint(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Body() dto: TextDto) { return this.ojonya.replyComplaint(u.userId, id, dto.body); }
  @Post('designer/reviews/:id/reply') replyReview(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Body() dto: TextDto) { return this.ojonya.replyReview(u.userId, id, dto.body); }
}
