import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { JoinWaitlistDto } from './dto/join-waitlist.dto';

/**
 * Public, unauthenticated — the only thing enough.html's "Join the
 * waitlist" form posts to (see its WAITLIST_ENDPOINT). Upserts on contact
 * so a double-submit (double-click, revisit) updates the row instead of
 * duplicating it — same capture-don't-validate posture as
 * SiteEventsController.
 */
@Controller('enough/waitlist')
export class EnoughWaitlistController {
  constructor(private readonly prisma: PrismaService) {}

  @Post()
  @HttpCode(204)
  async join(@Body() dto: JoinWaitlistDto): Promise<void> {
    const contact = dto.contact.trim();
    await this.prisma.enoughWaitlistSignup.upsert({
      where: { contact },
      create: { contact, source: dto.source },
      update: { source: dto.source },
    });
  }
}
