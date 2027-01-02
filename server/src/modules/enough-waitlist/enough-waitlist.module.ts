import { Module } from '@nestjs/common';
import { EnoughWaitlistController } from './enough-waitlist.controller';

/** Only needs the global PrismaService — no cross-module deps. */
@Module({
  controllers: [EnoughWaitlistController],
})
export class EnoughWaitlistModule {}
