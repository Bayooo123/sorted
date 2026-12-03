import { Controller, HttpCode, Logger, Post, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';
import { EnoughAccountsService } from './enough-accounts.service';
import { EnoughPaymentsService } from './enough-payments.service';
import { TransactPayConnectAccountProvider } from './providers/transactpay-connect-account.provider';

interface RequestWithRawBody extends Request {
  rawBody?: Buffer;
}

/**
 * PLAN.md "TransactPay integration" — ONE webhook endpoint for every
 * TransactPay event (card/bank-transfer order payments, reserved-account
 * funding, AND payouts), same reasoning as NombaWebhookController getting
 * a single endpoint: TransactPay's dashboard has one configurable webhook
 * URL for the whole account (Settings & Security -> API & Webhooks), and
 * every event type lands here — dispatched by shape, since the four
 * sample payloads on the Webhooks page don't share a common discriminator
 * field (two wrap everything in a lowercase "data" object alongside
 * sibling "status"/"statusCode"; the Reserved Account Funding sample is
 * flat with no wrapper at all; the Payout sample uses PascalCase keys
 * under a capital "Data").
 *
 * Enough never creates TransactPay "orders" (Create Order / Pay Order —
 * TransactPay's separate checkout-gateway product, not Virtual Account
 * Generation) — so the two Collection-webhook shapes (card payment, bank
 * transfer order) are intentionally no-ops here, logged and ignored
 * rather than silently matched against anything.
 *
 * Same non-negotiable as every other webhook controller in this
 * codebase: always 200, never rethrow as a non-2xx — TransactPay's own
 * "Expected Webhook Response" section asks for exactly this.
 *
 * Only registered/consumed when ENOUGH_PROVIDER_KEY is unset or
 * 'transactpay' — see enough.module.ts. Harmless to leave mounted either
 * way: with TRANSACTPAY_* unconfigured, TransactPayConnectAccountProvider.
 * confirmFunding always returns null and every funding event is
 * logged-and-ignored.
 */
@ApiExcludeController()
@Controller('webhooks/transactpay')
export class TransactPayWebhookController {
  private readonly logger = new Logger(TransactPayWebhookController.name);

  constructor(
    private readonly accounts: EnoughAccountsService,
    private readonly payments: EnoughPaymentsService,
    private readonly transactPay: TransactPayConnectAccountProvider,
  ) {}

  @Post()
  @HttpCode(200)
  async handle(@Req() req: RequestWithRawBody) {
    const { valid, payload } = this.transactPay.verifyWebhook(req.rawBody ?? Buffer.alloc(0), {});
    if (!valid) {
      this.logger.warn('TransactPay webhook body was not valid JSON — ignoring');
      return { received: true };
    }

    const event = payload as Record<string, unknown>;

    try {
      const payoutData = (event.Data ?? null) as { PayoutReference?: string; Status?: string; PayoutResponseMessage?: string } | null;
      const productName = (event as { productName?: string }).productName;

      if (payoutData?.PayoutReference && payoutData.Status) {
        // Payout event — see EnoughPaymentsService.handlePayoutWebhook's own
        // reconciliation for why a claimed "Failed" isn't trusted on this
        // payload alone.
        if (payoutData.Status === 'Successful') {
          await this.payments.handlePayoutWebhook(payoutData.PayoutReference, true, null);
        } else if (payoutData.Status === 'Failed') {
          await this.payments.handlePayoutWebhook(payoutData.PayoutReference, false, payoutData.PayoutResponseMessage ?? 'Payout failed at the bank.');
        }
      } else if (productName === 'Account Funding') {
        // Reserved Account Funding — see TransactPayConnectAccountProvider.
        // confirmFunding's doc comment on why the webhook body's own
        // amount/accountReference are never trusted directly.
        const sessionId = (event as { sessionId?: string }).sessionId;
        if (sessionId) {
          const confirmed = await this.transactPay.confirmFunding(sessionId);
          if (confirmed) {
            await this.accounts.handleDeposit(sessionId, confirmed.accountReference, confirmed.chargeId, confirmed.amountKobo);
          } else {
            this.logger.warn(`TransactPay funding webhook for session ${sessionId} did not reconcile against TransactPay's own record — not crediting`);
          }
        }
      }
      // productName === 'Collection' (card/bank-transfer order payments) —
      // intentionally a no-op, see this class's doc comment.
    } catch (err) {
      this.logger.error(`Failed to process TransactPay webhook: ${err instanceof Error ? err.message : err}`);
    }

    return { received: true };
  }
}
