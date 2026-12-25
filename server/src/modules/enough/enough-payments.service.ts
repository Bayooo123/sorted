import { BadRequestException, Inject, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../../prisma/prisma.service';
import { NOTIFICATIONS_PORT, NotificationsPort } from '../reputation-notifications/notifications.interface';
import { BankOption, PaymentEventView, PaymentSource, ResolvedAccount, SETTLEMENT_PAYOUT_PORT, BachsPayoutPort } from './enough.interface';
import { TransactPayPayoutProvider } from './providers/transactpay-payout.provider';
import { EnoughPayeesService } from './enough-payees.service';

/**
 * PLAN.md "Enough: Make Payment" / "Settlement sweep" — debits the source
 * (landing spot, or a purpose's balance minus its locked tranches)
 * atomically alongside creating the EnoughPaymentEvent row, THEN calls
 * out to the settlement provider — a synchronous failure there credits
 * the source back immediately; a synchronous success leaves the row
 * 'processing' for the payout webhook to resolve. A webhook-reported
 * failure also credits back, since the money demonstrably never left.
 *
 * Always uses SETTLEMENT_PAYOUT_PORT — Paga by default, TransactPay only
 * once SETTLEMENT_PAYOUT_PROVIDER_KEY=transactpay is explicitly set (see
 * that env var's doc comment in enough.module.ts for why this is pinned
 * independently of ENOUGH_PROVIDER_KEY) — NOT whichever provider this
 * account's own deposits happen to be tagged with (EnoughAccount.provider).
 * A Bachs-, Nomba-, Paga-, or TransactPay-tagged account's money has to be
 * physically swept into the settlement provider's balance first (see
 * SettlementSweepService) before a payout for it can succeed; calling the
 * account's own collection provider directly here would only ever see
 * that one account's own un-swept balance, not the platform's actual
 * settled liquidity.
 */
@Injectable()
export class EnoughPaymentsService {
  private readonly logger = new Logger(EnoughPaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(SETTLEMENT_PAYOUT_PORT) private readonly settlement: BachsPayoutPort,
    @Inject(NOTIFICATIONS_PORT) private readonly notifications: NotificationsPort,
    // Injected directly (not via the switchable SETTLEMENT_PAYOUT_PORT
    // token, even though it happens to resolve to this same class whenever
    // SETTLEMENT_PAYOUT_PROVIDER_KEY=transactpay) — handlePayoutWebhook's
    // TransactPay-specific reconciliation below must always be able to
    // call confirmPayoutStatus whenever that's the CURRENT settlement
    // rail, same reasoning as EnoughAccountsService injecting
    // PagaConnectAccountProvider directly for migrateToPaga.
    private readonly transactPayPayouts: TransactPayPayoutProvider,
    private readonly payees: EnoughPayeesService,
  ) {}

  private toView(p: {
    id: string;
    amountKobo: bigint;
    status: string;
    failureReason: string | null;
    recipientBankName: string | null;
    recipientBankCode: string;
    recipientAccountNumber: string;
    recipientAccountName: string;
    createdAt: Date;
  }): PaymentEventView {
    return {
      id: p.id,
      amountKobo: p.amountKobo.toString(),
      status: p.status as PaymentEventView['status'],
      failureReason: p.failureReason,
      recipientBankName: p.recipientBankName,
      recipientBankCode: p.recipientBankCode,
      recipientAccountNumber: p.recipientAccountNumber,
      recipientAccountName: p.recipientAccountName,
      createdAt: p.createdAt.toISOString(),
    };
  }

  private async requireAccount(userId: string) {
    const account = await this.prisma.enoughAccount.findUnique({ where: { userId }, include: { user: true } });
    if (!account) throw new NotFoundException('Open your Enough account first.');
    return account;
  }

  /** A term-locked purpose (see EnoughPurposesService) has its WHOLE balance locked — tranches are moot underneath that. */
  private async lockedKoboForPurpose(purpose: { id: string; balanceKobo: bigint; lockedUntil: Date | null }): Promise<bigint> {
    if (purpose.lockedUntil && purpose.lockedUntil > new Date()) return purpose.balanceKobo;
    const agg = await this.prisma.enoughPurposeTranche.aggregate({
      where: { purposeId: purpose.id, releaseAt: { gt: new Date() }, releasedEarlyAt: null },
      _sum: { amountKobo: true },
    });
    return agg._sum.amountKobo ?? BigInt(0);
  }

  listBanks(): Promise<BankOption[]> {
    return this.settlement.listBanks();
  }

  async resolveAccount(userId: string, bankCode: string, accountNumber: string): Promise<ResolvedAccount> {
    await this.requireAccount(userId);
    try {
      return await this.settlement.resolveAccount(bankCode, accountNumber);
    } catch (err) {
      // No global exception filter exists in this app — an un-wrapped
      // Error here reaches the client as a generic 500 "Internal server
      // error" with no actionable message, which is what a bad account
      // number or an unreachable provider both looked like before this
      // wrap existed. The real cause is always logged by the provider
      // itself before it throws; this just gives the user something
      // they can act on instead of a dead end.
      throw new BadRequestException(err instanceof Error ? err.message : "Couldn't resolve that account — check the bank and account number.");
    }
  }

  async listPayments(userId: string): Promise<PaymentEventView[]> {
    const account = await this.requireAccount(userId);
    const payments = await this.prisma.enoughPaymentEvent.findMany({
      where: { enoughAccountId: account.id },
      orderBy: { createdAt: 'desc' },
    });
    return payments.map((p) => this.toView(p));
  }

  async initiatePayment(
    userId: string,
    source: PaymentSource,
    amountKobo: bigint,
    bankCode: string,
    accountNumber: string,
    pin: string,
  ): Promise<PaymentEventView> {
    const account = await this.requireAccount(userId);
    if (!account.user.email) throw new BadRequestException('Your Sorted account needs an email on file.');
    if (!account.transactionPinHash) throw new BadRequestException('Set a transaction PIN first (Profile tab).');
    const pinMatches = await bcrypt.compare(pin, account.transactionPinHash);
    if (!pinMatches) throw new UnauthorizedException('Incorrect PIN.');

    // Resolved server-side, authoritative — never trusts a client-supplied
    // name. Wrapped the same way resolveAccount (above) is — no global
    // exception filter exists in this app, so an un-wrapped Error here
    // would reach the client as a bare 500 before any money is even
    // debited, with no indication of what actually went wrong.
    let resolved: ResolvedAccount;
    try {
      resolved = await this.settlement.resolveAccount(bankCode, accountNumber);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Couldn't resolve that account — check the bank and account number.");
    }
    const bank = (await this.settlement.listBanks()).find((b) => b.code === bankCode);

    let purposeId: string | null = null;
    if (source.type === 'purpose') {
      const purpose = await this.prisma.enoughPurpose.findUnique({ where: { id: source.purposeId } });
      if (!purpose || purpose.enoughAccountId !== account.id) throw new NotFoundException('Pocket not found.');
      const locked = await this.lockedKoboForPurpose(purpose);
      const available = purpose.balanceKobo - locked;
      if (available < amountKobo) {
        throw new BadRequestException('Not enough unlocked money in that pocket to send that much.');
      }
      purposeId = purpose.id;
    }

    const paymentEvent = await this.prisma.$transaction(async (tx) => {
      if (purposeId) {
        const debited = await tx.enoughPurpose.updateMany({
          where: { id: purposeId, balanceKobo: { gte: amountKobo } },
          data: { balanceKobo: { decrement: amountKobo } },
        });
        // Belt-and-suspenders against a race between the lock check above and this update — see allocate()'s own comment on the same pattern.
        if (debited.count === 0) throw new BadRequestException('Not enough in that pocket to send that much.');
      } else {
        const debited = await tx.enoughAccount.updateMany({
          where: { id: account.id, availableBalanceKobo: { gte: amountKobo } },
          data: { availableBalanceKobo: { decrement: amountKobo } },
        });
        if (debited.count === 0) throw new BadRequestException('Not enough in your landing spot to send that much.');
      }

      return tx.enoughPaymentEvent.create({
        data: {
          enoughAccountId: account.id,
          sourcePurposeId: purposeId,
          amountKobo,
          recipientBankCode: bankCode,
          recipientBankName: bank?.name ?? null,
          recipientAccountNumber: accountNumber,
          recipientAccountName: resolved.accountName,
          status: 'processing',
        },
      });
    });

    try {
      // pullToPlatform is a no-op for the settlement provider (Paga) —
      // see PagaPayoutProvider's doc comment. account.bachsAccountId is
      // passed through for record-keeping only; Paga never reads it, and
      // this call never actually fails for a reason specific to it.
      const transferId = await this.settlement.pullToPlatform(account.bachsAccountId, amountKobo);
      const withdrawal = await this.settlement.createWithdrawal({
        bankCode,
        accountNumber,
        accountName: resolved.accountName,
        amountKobo,
        reference: paymentEvent.id,
        email: account.user.email,
      });
      // Paga's depositToBank responds synchronously with a definitive
      // "Successfully deposited..." result (see PagaPayoutProvider.
      // createWithdrawal's doc comment) — unlike Nomba/Bachs, there's no
      // async pending state to wait on a webhook for, and Paga's payout-
      // webhook payload is unconfirmed anyway (PagaPayoutProvider.
      // verifyWebhook fails closed), so a Paga-routed payment that waited
      // on that webhook would never resolve. withdrawal.status ===
      // 'completed' is the signal a provider gives when ITS OWN response
      // is already final — resolve immediately rather than leaving the
      // row in 'processing' purgatory. Nomba/Bachs never return this
      // exact value today, so their existing webhook-resolved behavior
      // (leaving the row 'processing' here) is unchanged.
      const resolvedSynchronously = withdrawal.status === 'completed';
      const updated = await this.prisma.enoughPaymentEvent.update({
        where: { id: paymentEvent.id },
        data: {
          bachsTransferId: transferId,
          bachsWithdrawalId: withdrawal.withdrawalId,
          ...(resolvedSynchronously ? { status: 'completed' as const } : {}),
        },
      });

      // Mirrors handlePayoutWebhook's own notification exactly — that
      // path never fires for a provider resolved synchronously here (no
      // webhook is coming), so this is the only place a Paga-routed
      // payment's "completed" email gets sent from.
      if (resolvedSynchronously && account.user.email) {
        this.notifications
          .notify(
            { userId: account.userId, email: account.user.email },
            {
              kind: 'enough_payment_status_changed',
              completed: true,
              amountKobo: Number(amountKobo),
              recipientAccountName: resolved.accountName,
              failureReason: null,
            },
          )
          .catch((err) => {
            this.logger.warn(`Payment status email failed for ${paymentEvent.id}: ${err instanceof Error ? err.message : err}`);
          });
      }

      // Fire-and-log, not fire-and-fail — see this method's other
      // notify() calls for the same discipline. A saved-payee record is
      // a convenience, not something that should fail an already-
      // completed payment.
      if (resolvedSynchronously) {
        this.payees.recordFromPayment(account.id, bankCode, bank?.name ?? null, accountNumber, resolved.accountName).catch((err) => {
          this.logger.warn(`Saving payee for payment ${paymentEvent.id} failed: ${err instanceof Error ? err.message : err}`);
        });
      }

      return this.toView(updated);
    } catch (err) {
      // Synchronous failure — credit the source back and mark failed
      // immediately, rather than leaving money debited with nowhere to go.
      // Most likely cause now: this account's balance hasn't been swept
      // into the settlement provider yet (SettlementSweepService runs on
      // a schedule, not synchronously per-payment) — surfaced as the same
      // generic message as any other failure, since from the user's side
      // there's nothing actionable to tell them apart.
      await this.creditBackAndMarkFailed(paymentEvent.id, account.id, purposeId, amountKobo, err instanceof Error ? err.message : 'Payment failed.');
      throw new BadRequestException('Could not send that payment right now — your money has not left your account.');
    }
  }

  private async creditBackAndMarkFailed(
    paymentEventId: string,
    enoughAccountId: string,
    purposeId: string | null,
    amountKobo: bigint,
    reason: string,
  ): Promise<void> {
    await this.prisma.$transaction([
      purposeId
        ? this.prisma.enoughPurpose.update({ where: { id: purposeId }, data: { balanceKobo: { increment: amountKobo } } })
        : this.prisma.enoughAccount.update({ where: { id: enoughAccountId }, data: { availableBalanceKobo: { increment: amountKobo } } }),
      this.prisma.enoughPaymentEvent.update({ where: { id: paymentEventId }, data: { status: 'failed', failureReason: reason } }),
    ]);
  }

  /** Called from the payouts webhook controller on payout.paid / payout.failed. */
  async handlePayoutWebhook(withdrawalId: string, succeeded: boolean, failureReason: string | null): Promise<void> {
    const payment = await this.prisma.enoughPaymentEvent.findUnique({
      where: { bachsWithdrawalId: withdrawalId },
      include: { enoughAccount: { include: { user: true } } },
    });
    if (!payment) {
      this.logger.warn(`Payout webhook for unknown withdrawal ${withdrawalId} — ignoring`);
      return;
    }
    if (payment.status !== 'processing') {
      this.logger.log(`Payout webhook for ${withdrawalId} already resolved (${payment.status}) — ignoring redelivery`);
      return;
    }

    // TransactPay publishes no webhook signature (see
    // TransactPayPayoutProvider's doc comment) — a claimed "failed" is the
    // one that can manufacture a double-spend (money already left via the
    // real bank transfer, then gets credited back here too), so it's
    // reconciled against TransactPay's own /payout/requery record before
    // acting on it. A claimed "succeeded" only ever flips our own status
    // column and moves no money, so it's left as-is for Bachs/Nomba/Paga
    // parity — hardening it the same way is a reasonable follow-up, not a
    // money-creating gap today.
    //
    // Gated on the CURRENT settlement rail (SETTLEMENT_PAYOUT_PROVIDER_KEY),
    // NOT payment.enoughAccount.provider — every real payout executes
    // through SETTLEMENT_PAYOUT_PORT regardless of which provider the
    // paying account's own deposits are tagged under (see this class's top
    // doc comment), so a Paga-tagged account's payout can still be a
    // TransactPay withdrawal, and vice versa. Checking the account's own
    // provider here would silently skip reconciliation for exactly the
    // payouts it's meant to protect, or wrongly try to reconcile a
    // Paga-executed payout against TransactPay's API.
    const settlementIsTransactPay = this.config.get<string>('SETTLEMENT_PAYOUT_PROVIDER_KEY') === 'transactpay';
    if (!succeeded && settlementIsTransactPay) {
      const confirmed = await this.transactPayPayouts.confirmPayoutStatus(payment.id);
      if (!confirmed) {
        this.logger.warn(`TransactPay payout-failed webhook for ${withdrawalId} did not reconcile against TransactPay's own record — leaving ${payment.id} 'processing' for manual review`);
        return;
      }
      if (confirmed.succeeded) {
        this.logger.warn(`TransactPay webhook claimed payout ${withdrawalId} failed, but /payout/requery says it succeeded — trusting TransactPay's own record, not crediting back`);
        succeeded = true;
        failureReason = null;
      } else {
        failureReason = confirmed.failureReason;
      }
    }

    if (succeeded) {
      await this.prisma.enoughPaymentEvent.update({ where: { id: payment.id }, data: { status: 'completed' } });
      // Fire-and-log, not fire-and-fail — see initiatePayment's own call for the same discipline.
      this.payees
        .recordFromPayment(payment.enoughAccountId, payment.recipientBankCode, payment.recipientBankName, payment.recipientAccountNumber, payment.recipientAccountName)
        .catch((err) => {
          this.logger.warn(`Saving payee for payment ${payment.id} failed: ${err instanceof Error ? err.message : err}`);
        });
    } else {
      await this.creditBackAndMarkFailed(
        payment.id,
        payment.enoughAccountId,
        payment.sourcePurposeId,
        payment.amountKobo,
        failureReason ?? 'Payment failed at the bank.',
      );
    }

    const email = payment.enoughAccount.user.email;
    if (email) {
      this.notifications
        .notify(
          { userId: payment.enoughAccount.userId, email },
          {
            kind: 'enough_payment_status_changed',
            completed: succeeded,
            amountKobo: Number(payment.amountKobo),
            recipientAccountName: payment.recipientAccountName,
            failureReason: succeeded ? null : failureReason ?? 'Payment failed at the bank.',
          },
        )
        .catch((err) => {
          this.logger.warn(`Payment status email failed for ${payment.id}: ${err instanceof Error ? err.message : err}`);
        });
    }
  }

  /**
   * Admin-only diagnostic (see EnoughPaymentsController's admin route) —
   * calls TransactPayPayoutProvider.createWithdrawal DIRECTLY, bypassing
   * resolveAccount entirely (which goes through Paystack and was hitting
   * its test-mode daily live-resolve cap) and the whole ledger/PIN/
   * purpose-debit flow a real initiatePayment goes through. Built to
   * answer one specific open question: does TransactPay's own
   * /payout/initiate have the same "Invalid bank selected" problem
   * /payout/name-enquiry did, independent of Paystack entirely, since
   * createWithdrawal never touches Paystack.
   *
   * Injects TransactPayPayoutProvider directly (not the switchable
   * SETTLEMENT_PAYOUT_PORT) so this always tests TransactPay specifically,
   * regardless of what SETTLEMENT_PAYOUT_PROVIDER_KEY currently points at.
   *
   * Moves REAL money via TransactPay's live API the moment it's called —
   * never call this with an amount or destination that hasn't been
   * explicitly confirmed. Deliberately does NOT touch any EnoughAccount/
   * EnoughPurpose balance or create an EnoughPaymentEvent row: this isn't
   * a real user payment, so it stays outside the normal ledger entirely.
   */
  async transactPayPayoutDiagnostic(input: {
    bankCode: string;
    accountNumber: string;
    accountName: string;
    amountKobo: bigint;
    email: string;
  }): Promise<{ withdrawalId: string; status: string }> {
    const reference = `diag_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    this.logger.warn(
      `TransactPay payout diagnostic starting: ${input.amountKobo} kobo to ${input.accountName} (${input.accountNumber}, bank ${input.bankCode}), ref=${reference}`,
    );
    return this.transactPayPayouts.createWithdrawal({
      bankCode: input.bankCode,
      accountNumber: input.accountNumber,
      accountName: input.accountName,
      amountKobo: input.amountKobo,
      reference,
      email: input.email,
    });
  }
}
