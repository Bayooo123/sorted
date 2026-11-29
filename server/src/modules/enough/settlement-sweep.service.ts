import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { BachsPayoutPort } from './enough.interface';
import { BachsPayoutProvider } from './providers/bachs-payout.provider';
import { NombaPayoutProvider } from './providers/nomba-payout.provider';
import { PagaPayoutProvider } from './providers/paga-payout.provider';
import { TransactPayPayoutProvider } from './providers/transactpay-payout.provider';

export interface SweepResult {
  amountKobo: string;
  accountsSwept: number;
  status: 'completed' | 'failed' | 'skipped';
  failureReason: string | null;
}

/**
 * PLAN.md "Settlement sweep" — the piece that actually answers "the total
 * across the whole product is ₦300k but only ₦100k of it is sitting in
 * the settlement provider, how do we send ₦200k": physically moves money
 * collected on a secondary provider over to the one designated settlement
 * provider that EnoughPaymentsService.initiatePayment always pays out
 * through — see SETTLEMENT_PAYOUT_PORT's doc comment on why that's Paga
 * by default, not TransactPay, until SETTLEMENT_PAYOUT_PROVIDER_KEY is
 * explicitly flipped. This class reads that SAME env var (not a second,
 * separate one) so the sweep's destination always matches
 * SETTLEMENT_PAYOUT_PORT's actual binding — whichever provider that is,
 * every OTHER provider becomes a sweep source. SETTLEMENT_DESTINATION_
 * ACCOUNT_NUMBER/BANK_CODE/ACCOUNT_NAME (below) must point at whichever
 * provider is currently the destination's own real bank account.
 *
 * Deliberately does NOT touch EnoughAccount.availableBalanceKobo anywhere
 * in this file. A sweep only changes WHERE the cash physically sits, not
 * who's entitled to it — that ledger is already correct the moment a
 * deposit webhook lands, regardless of which bank is holding the money.
 *
 * Injects every concrete payout-provider class directly rather than
 * through the switchable BACHS_PAYOUT_PORT token — a sweep must always be
 * able to reach EVERY provider that might hold collected-but-unswept
 * funds, regardless of which one ENOUGH_PROVIDER_KEY currently points new
 * signups at or which one SETTLEMENT_PAYOUT_PROVIDER_KEY currently names
 * as the destination. Whichever provider ISN'T the current destination
 * becomes an ordinary source — e.g. while the destination is Paga
 * (today's default), a 'transactpay'-tagged account's deposits still need
 * sweeping somewhere, since ENOUGH_PROVIDER_KEY (new-signup provider) and
 * SETTLEMENT_PAYOUT_PROVIDER_KEY (payout rail) are independent switches.
 * Bachs'/Nomba's/Paga's own doc comments about having no per-user
 * sub-ledger (pullToPlatform) are about each provider's own internal
 * structure, not about whether it's a source or the destination here.
 *
 * Two-step per secondary provider, mirroring exactly what a real user
 * payout already does against that provider (EnoughPaymentsService used
 * to call these same two methods directly before the settlement-port
 * split): pullToPlatform moves each account's own sub-ledger balance up
 * to that provider's PLATFORM balance (a no-op for Nomba/Paga/TransactPay,
 * which have no per-user sub-ledger — see their own doc comments);
 * createWithdrawal then moves the platform balance's aggregate total out
 * to the destination's one designated settlement account. If the second
 * step fails after the first succeeded, the money sits at the secondary
 * provider's platform level until the next sweep run retries the
 * withdrawal — safe (no double-pull risk, since a pulled sub-account's
 * balance already reads as spent at the provider's end) but not
 * self-healing beyond "try again next run"; a provider that keeps failing
 * here needs a human to look at it, not a cleverer retry loop.
 */
@Injectable()
export class SettlementSweepService {
  private readonly logger = new Logger(SettlementSweepService.name);
  private readonly allProviders: Array<{ key: string; port: BachsPayoutPort }>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    bachs: BachsPayoutProvider,
    nomba: NombaPayoutProvider,
    paga: PagaPayoutProvider,
    transactpay: TransactPayPayoutProvider,
  ) {
    this.allProviders = [
      { key: 'bachs', port: bachs },
      { key: 'nomba', port: nomba },
      { key: 'paga', port: paga },
      { key: 'transactpay', port: transactpay },
    ];
  }

  async runSweep(): Promise<SweepResult> {
    // Must match SETTLEMENT_PAYOUT_PORT's own factory in enough.module.ts
    // exactly — this is the one thing both reads keep in sync on, from the
    // same env var, rather than this class assuming a fixed destination.
    const destinationKey = this.config.get<string>('SETTLEMENT_PAYOUT_PROVIDER_KEY') === 'transactpay' ? 'transactpay' : 'paga';
    const secondaryProviders = this.allProviders.filter((p) => p.key !== destinationKey);

    const accountNumber = this.config.get<string>('SETTLEMENT_DESTINATION_ACCOUNT_NUMBER');
    const bankCode = this.config.get<string>('SETTLEMENT_DESTINATION_BANK_CODE');
    const accountName = this.config.get<string>('SETTLEMENT_DESTINATION_ACCOUNT_NAME');
    const notifyEmail = this.config.get<string>('SETTLEMENT_NOTIFICATION_EMAIL');
    if (!accountNumber || !bankCode || !accountName || !notifyEmail) {
      this.logger.warn(
        'Settlement sweep skipped — missing SETTLEMENT_DESTINATION_ACCOUNT_NUMBER/SETTLEMENT_DESTINATION_BANK_CODE/SETTLEMENT_DESTINATION_ACCOUNT_NAME/SETTLEMENT_NOTIFICATION_EMAIL',
      );
      return { amountKobo: '0', accountsSwept: 0, status: 'skipped', failureReason: 'Settlement destination not configured' };
    }

    let grandTotalPulled = BigInt(0);
    let grandAccountsSwept = 0;
    let anyFailure: string | null = null;

    for (const { key, port } of secondaryProviders) {
      const candidates = await this.prisma.enoughAccount.findMany({
        where: { provider: key, availableBalanceKobo: { gt: BigInt(0) } },
        select: { id: true, bachsAccountId: true, availableBalanceKobo: true },
      });

      let totalPulled = BigInt(0);
      let accountsSwept = 0;
      for (const account of candidates) {
        try {
          await port.pullToPlatform(account.bachsAccountId, account.availableBalanceKobo);
          totalPulled += account.availableBalanceKobo;
          accountsSwept += 1;
        } catch (err) {
          this.logger.warn(`Sweep: pull failed for ${key} account ${account.bachsAccountId}: ${err instanceof Error ? err.message : err}`);
        }
      }

      if (totalPulled === BigInt(0)) continue;

      try {
        await port.createWithdrawal({
          bankCode,
          accountNumber,
          accountName,
          amountKobo: totalPulled,
          reference: `sweep_${key}_${Date.now()}`,
          email: notifyEmail,
        });
        await this.prisma.settlementSweep.create({
          data: { fromProvider: key, toProvider: destinationKey, amountKobo: totalPulled, accountsSwept, status: 'completed' },
        });
        this.logger.log(`Settlement sweep completed: ${totalPulled} kobo from ${accountsSwept} ${key} account(s) moved to ${destinationKey} settlement account`);
        grandTotalPulled += totalPulled;
        grandAccountsSwept += accountsSwept;
      } catch (err) {
        const failureReason = err instanceof Error ? err.message : 'Sweep withdrawal failed';
        await this.prisma.settlementSweep.create({
          data: { fromProvider: key, toProvider: destinationKey, amountKobo: totalPulled, accountsSwept, status: 'failed', failureReason },
        });
        this.logger.error(
          `Settlement sweep: withdrawal to ${destinationKey} settlement account failed after pulling ${totalPulled} kobo from ${accountsSwept} ${key} account(s): ${failureReason}`,
        );
        grandTotalPulled += totalPulled;
        grandAccountsSwept += accountsSwept;
        anyFailure = failureReason;
      }
    }

    return {
      amountKobo: grandTotalPulled.toString(),
      accountsSwept: grandAccountsSwept,
      status: anyFailure ? 'failed' : 'completed',
      failureReason: anyFailure,
    };
  }
}
