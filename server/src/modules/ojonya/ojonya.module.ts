import { Module } from '@nestjs/common';
import { AuthModule } from '../../common/auth/auth.module';
import { IdentityModule } from '../identity/identity.module';
import { OjonyaController, OjonyaPublicController } from './ojonya.controller';
import { OjonyaDeskController } from './ojonya-desk.controller';
import { OjonyaDeskService } from './ojonya-desk.service';
import { OjonyaService } from './ojonya.service';

/** PLAN.md "Ojonya". A leaf module: nothing in Sorted or Enough depends on it. */
@Module({
  imports: [AuthModule, IdentityModule],
  // Desk first: 'ojonya/desk' must match before anything looser under 'ojonya'.
  controllers: [OjonyaDeskController, OjonyaPublicController, OjonyaController],
  providers: [OjonyaService, OjonyaDeskService],
})
export class OjonyaModule {}
