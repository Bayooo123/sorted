import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthModule } from '../../common/auth/auth.module';
import { ReputationNotificationsModule } from '../reputation-notifications/reputation-notifications.module';
import { PaymentsModule } from '../payments/payments.module';
import { EnoughAccountsService } from './enough-accounts.service';
import { EnoughPurposesService } from './enough-purposes.service';
import { EnoughPlanService } from './enough-plan.service';
import { EnoughPaymentsService } from './enough-payments.service';
import { EnoughPayeesService } from './enough-payees.service';
import { EnoughController } from './enough.controller';
import { EnoughPurposesController } from './enough-purposes.controller';
import { EnoughPlanController } from './enough-plan.controller';
import { EnoughPaymentsController } from './enough-payments.controller';
import { EnoughPayeesController } from './enough-payees.controller';
import { EnoughWebhookController } from './enough-webhook.controller';
import { EnoughPayoutWebhookController } from './enough-payout-webhook.controller';
import { NombaWebhookController } from './nomba-webhook.controller';
import { PagaWebhookController } from './paga-webhook.controller';
import { SettlementSweepService } from './settlement-sweep.service';
import { SettlementCronController } from './settlement-cron.controller';
import { BachsConnectAccountProvider } from './providers/bachs-connect-account.provider';
import { BachsPayoutProvider } from './providers/bachs-payout.provider';
import { NombaConnectAccountProvider } from './providers/nomba-connect-account.provider';
import { NombaPayoutProvider } from './providers/nomba-payout.provider';
import { PagaConnectAccountProvider } from './providers/paga-connect-account.provider';
import { PagaPayoutProvider } from './providers/paga-payout.provider';
import { TransactPayConnectAccountProvider } from './providers/transactpay-connect-account.provider';
import { TransactPayPayoutProvider } from './providers/transactpay-payout.provider';
import { TransactPayWebhookController } from './transactpay-webhook.controller';
import {
  BachsConnectAccountPort,
  BachsPayoutPort,
  BACHS_CONNECT_ACCOUNT_PORT,
  BACHS_PAYOUT_PORT,
  SETTLEMENT_PAYOUT_PORT,
} from './enough.interface';

/**
 * PLAN.md "Enough: Bachs Connect account per signup" — AuthModule imported
 * directly for JwtAuthGuard on EnoughController's routes, same reasoning as
 * GigsModule's own doc comment on why it does the same. ReputationNotifications
 * imported for the welcome/deposit/payment-status emails fired from this
 * module's services.
 */
@Module({
  imports: [AuthModule, ReputationNotificationsModule, PaymentsModule],
  controllers: [
    EnoughController,
    EnoughPurposesController,
    EnoughPlanController,
    EnoughPaymentsController,
    EnoughPayeesController,
    EnoughWebhookController,
    EnoughPayoutWebhookController,
    NombaWebhookController,
    PagaWebhookController,
    TransactPayWebhookController,
    SettlementCronController,
  ],
  providers: [
    EnoughAccountsService,
    EnoughPurposesService,
    EnoughPlanService,
    EnoughPaymentsService,
    EnoughPayeesService,
    SettlementSweepService,
    BachsConnectAccountProvider,
    BachsPayoutProvider,
    NombaConnectAccountProvider,
    NombaPayoutProvider,
    PagaConnectAccountProvider,
    PagaPayoutProvider,
    TransactPayConnectAccountProvider,
    TransactPayPayoutProvider,
    {
      provide: BACHS_CONNECT_ACCOUNT_PORT,
      // TransactPay is the default (unset, or any value other than
      // 'bachs'/'nomba'/'paga') as of an explicit product decision
      // 2026-11-29 to replace Paga for new signups — see
      // TransactPayConnectAccountProvider's doc comment for the
      // (unresolved) webhook-signature caveat before relying on this at
      // real volume. 'bachs'/'nomba'/'paga' all stay explicitly
      // selectable as a rollback path.
      useFactory: (
        config: ConfigService,
        bachs: BachsConnectAccountProvider,
        nomba: NombaConnectAccountProvider,
        paga: PagaConnectAccountProvider,
        transactpay: TransactPayConnectAccountProvider,
      ): BachsConnectAccountPort => {
        const key = config.get<string>('ENOUGH_PROVIDER_KEY');
        return key === 'bachs' ? bachs : key === 'nomba' ? nomba : key === 'paga' ? paga : transactpay;
      },
      inject: [ConfigService, BachsConnectAccountProvider, NombaConnectAccountProvider, PagaConnectAccountProvider, TransactPayConnectAccountProvider],
    },
    {
      provide: BACHS_PAYOUT_PORT,
      useFactory: (
        config: ConfigService,
        bachs: BachsPayoutProvider,
        nomba: NombaPayoutProvider,
        paga: PagaPayoutProvider,
        transactpay: TransactPayPayoutProvider,
      ): BachsPayoutPort => {
        const key = config.get<string>('ENOUGH_PROVIDER_KEY');
        return key === 'bachs' ? bachs : key === 'nomba' ? nomba : key === 'paga' ? paga : transactpay;
      },
      inject: [ConfigService, BachsPayoutProvider, NombaPayoutProvider, PagaPayoutProvider, TransactPayPayoutProvider],
    },
    {
      provide: SETTLEMENT_PAYOUT_PORT,
      // PLAN.md "Settlement sweep" — deliberately NOT read from
      // ENOUGH_PROVIDER_KEY: that variable only controls which provider
      // NEW signups are created under, and defaults to TransactPay, but
      // every REAL user payout (EnoughPaymentsService.initiatePayment,
      // for every account regardless of its own provider) executes
      // through whichever provider this resolves to — switching it
      // affects live money movement for the whole product immediately,
      // not just new accounts, so it needs its own explicit opt-in,
      // separate from and independent of ENOUGH_PROVIDER_KEY.
      //
      // Defaults to Paga — the one rail actually proven to pay out in
      // production today — until SETTLEMENT_PAYOUT_PROVIDER_KEY=transactpay
      // is set deliberately, after TransactPay's payout flow (Name
      // Enquiry / Initiate / Requery, and the payout-webhook
      // reconciliation in EnoughPaymentsService.handlePayoutWebhook) has
      // actually been exercised against real money. Flipping this before
      // that would silently move EVERY existing user's live payouts onto
      // an unproven rail the moment it deploys — see
      // TransactPayPayoutProvider's doc comment for what's still
      // unconfirmed (no documented webhook signature, no confirmed
      // list-banks endpoint).
      useFactory: (config: ConfigService, paga: PagaPayoutProvider, transactpay: TransactPayPayoutProvider): BachsPayoutPort => {
        const key = config.get<string>('SETTLEMENT_PAYOUT_PROVIDER_KEY');
        return key === 'transactpay' ? transactpay : paga;
      },
      inject: [ConfigService, PagaPayoutProvider, TransactPayPayoutProvider],
    },
  ],
})
export class EnoughModule {}
