import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../../prisma/prisma.service';
import { NOTIFICATIONS_PORT, NotificationsPort } from '../reputation-notifications/notifications.interface';
import { Paginated, paginate } from '../../common/pagination';
import {
  BACHS_CONNECT_ACCOUNT_PORT,
  BachsConnectAccountPort,
  EnoughAccountView,
  EnoughStrictnessLevel,
  HistoryEntry,
  ProviderAuditResult,
  ProviderAuditRow,
  SubmitIdentityInput,
  AddIdentityDocumentInput,
} from './enough.interface';
import { PagaConnectAccountProvider } from './providers/paga-connect-account.provider';
import { TransactPayConnectAccountProvider } from './providers/transactpay-connect-account.provider';
import { SettlementSweepService } from './settlement-sweep.service';

// Same rounds as IdentityService's own BCRYPT_ROUNDS — not imported, same
// reasoning as that constant being module-local rather than shared.
const BCRYPT_ROUNDS = 12;

/**
 * PLAN.md "Enough: Bachs Connect account per signup". Orchestrates Bachs
 * Connect calls + this module's own tables — BachsConnectAccountProvider
 * never touches Prisma, this service never calls fetch directly, same
 * split as every other PaymentsProvider/EscrowService pairing.
 */
@Injectable()
export class EnoughAccountsService {
  private readonly logger = new Logger(EnoughAccountsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(BACHS_CONNECT_ACCOUNT_PORT) private readonly bachs: BachsConnectAccountPort,
    @Inject(NOTIFICATIONS_PORT) private readonly notifications: NotificationsPort,
    // Injected directly (not via the switchable BACHS_CONNECT_ACCOUNT_PORT
    // token) — migrateToPaga/migrateToTransactPay below must always target
    // Paga/TransactPay specifically, regardless of what ENOUGH_PROVIDER_KEY
    // currently points new signups at, same reasoning as
    // SettlementSweepService/EnoughPaymentsService injecting concrete
    // provider classes directly elsewhere.
    private readonly paga: PagaConnectAccountProvider,
    private readonly transactPay: TransactPayConnectAccountProvider,
    private readonly settlementSweep: SettlementSweepService,
  ) {}

  /**
   * The actual identity-verification step — first+last name and BVN go
   * to Bachs in the SAME call that creates the account (Bachs calls this
   * the account's "representative"), not a separate verification pass.
   * One-time: a second call for a user who already has an EnoughAccount
   * is rejected rather than silently creating a duplicate Bachs account.
   */
  async submitIdentity(userId: string, input: SubmitIdentityInput): Promise<EnoughAccountView> {
    const existing = await this.prisma.enoughAccount.findUnique({ where: { userId } });
    if (existing) {
      throw new ConflictException('An Enough account already exists for this user.');
    }

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.email) {
      throw new BadRequestException('Your Sorted account needs an email on file before creating an Enough account.');
    }

    if (!/^\d{11}$/.test(input.bvn)) {
      throw new BadRequestException('BVN must be exactly 11 digits.');
    }

    const dateOfBirth = new Date(input.dateOfBirth);
    if (Number.isNaN(dateOfBirth.getTime())) {
      throw new BadRequestException('dateOfBirth must be a valid date.');
    }
    const ageYears = (Date.now() - dateOfBirth.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
    if (ageYears < 18) {
      throw new BadRequestException('You must be at least 18 years old to open an Enough account.');
    }
    if (ageYears > 120) {
      throw new BadRequestException('dateOfBirth is not a plausible date of birth.');
    }

    const displayName = `${input.firstName} ${input.lastName} — Enough`;
    const bachsAccountId = await this.bachs.createAccount({
      contactEmail: user.email,
      displayName,
      firstName: input.firstName,
      lastName: input.lastName,
      bvn: input.bvn,
    });
    await this.bachs.submitRepresentative(bachsAccountId, input);

    // Sandbox activates virtual_accounts immediately on account creation
    // (Bachs' own docs, "Virtual accounts" guide, Connected account tab);
    // production won't be active yet here — capability.updated (handled
    // below) carries it the rest of the way. Checking once now, rather
    // than only ever waiting on the webhook, means sandbox testing (and
    // any dev environment without a reachable webhook endpoint yet) still
    // works end to end.
    const capability = await this.bachs.checkCapability(bachsAccountId);

    // PLAN.md "Settlement sweep" — stamps which rail this account's
    // deposits actually land on, read once here (not re-derived later —
    // switching ENOUGH_PROVIDER_KEY afterward must never silently change
    // which provider an EXISTING account's money is tracked against).
    // TransactPay is the default (unset, or anything other than
    // 'bachs'/'nomba'/'paga') as of the 2026-11-29 decision to replace
    // Paga — see enough.module.ts's factories for why. Getting this wrong
    // mis-tags the account for SettlementSweepService (which provider to
    // sweep FROM) and for EnoughPaymentsService.handlePayoutWebhook's
    // TransactPay-specific reconciliation (enoughAccount.provider ===
    // 'transactpay'), so every explicit value must be listed here, not
    // just defaulted past.
    const providerKey = this.config.get<string>('ENOUGH_PROVIDER_KEY');
    const provider = providerKey === 'bachs' || providerKey === 'nomba' || providerKey === 'paga' ? providerKey : 'transactpay';

    const account = await this.prisma.enoughAccount.create({
      data: {
        userId,
        bachsAccountId,
        provider,
        displayName,
        dateOfBirth,
        capabilityStatus: capability.status,
        capabilityStatusDetail: capability.detail,
      },
    });

    // Fire-and-log, not fire-and-fail — same discipline as
    // IdentityService.signup's own welcome email: a Resend outage shouldn't
    // fail the BVN submission that already succeeded with Bachs.
    this.notifications
      .notify({ userId, email: user.email }, { kind: 'enough_account_opened', name: input.firstName })
      .catch((err) => {
        this.logger.warn(`Enough welcome email failed for user ${userId}: ${err instanceof Error ? err.message : err}`);
      });

    if (capability.status === 'active') {
      await this.activateVirtualAccount(account.id, bachsAccountId);
    }

    return this.getAccountView(userId);
  }

  /**
   * The deferred Tier-2 path — see AddIdentityDocumentDto's doc comment.
   * Callable any time after submitIdentity's account already exists;
   * never blocks or re-touches account activation, same as the old
   * optional document upload it replaces (just filed for admin review as
   * a typed number instead of a photo).
   */
  async addIdentityDocument(userId: string, input: AddIdentityDocumentInput): Promise<void> {
    const account = await this.prisma.enoughAccount.findUnique({ where: { userId } });
    if (!account) {
      throw new BadRequestException('Open your Enough account first.');
    }

    await this.prisma.kycRequest.create({
      data: {
        userId,
        documentType: input.documentType,
        documentNumber: input.documentNumber.trim(),
        purpose: 'enough_identity',
        note: input.note?.trim() || null,
      },
    });
  }

  async getAccountView(userId: string): Promise<EnoughAccountView> {
    let account = await this.prisma.enoughAccount.findUnique({ where: { userId } });
    if (!account) {
      return {
        status: 'unrequested',
        statusDetail: null,
        accountName: null,
        virtualAccountNumber: null,
        bankName: null,
        bankCode: null,
        availableBalanceKobo: '0',
        hasTransactionPin: false,
        description: null,
        strictnessLevel: 'beginner',
        strictnessLockedUntil: null,
        paydayDayOfMonth: null,
        incomeKobo: null,
        nextPaydayAt: null,
      };
    }

    // Self-healing: capability.updated already flipped this to active, but
    // activateVirtualAccount's own ensureVirtualAccount call didn't land
    // (e.g. a transient Bachs error, or the bank_code shape bug fixed
    // alongside this) — retry on read rather than wait on a webhook
    // redelivery that may never come, since the capability itself is
    // already confirmed active.
    if (account.capabilityStatus === 'active' && !account.virtualAccountNumber) {
      await this.activateVirtualAccount(account.id, account.bachsAccountId);
      account = await this.prisma.enoughAccount.findUnique({ where: { userId } });
    }

    return {
      status: account!.capabilityStatus,
      statusDetail: account!.capabilityStatusDetail,
      accountName: account!.displayName,
      virtualAccountNumber: account!.virtualAccountNumber,
      bankName: account!.virtualAccountBankName,
      bankCode: account!.virtualAccountBankCode,
      availableBalanceKobo: account!.availableBalanceKobo.toString(),
      hasTransactionPin: !!account!.transactionPinHash,
      description: account!.description,
      strictnessLevel: account!.strictnessLevel,
      strictnessLockedUntil: account!.strictnessLockedUntil?.toISOString() ?? null,
      paydayDayOfMonth: account!.paydayDayOfMonth,
      incomeKobo: account!.incomeKobo?.toString() ?? null,
      nextPaydayAt: account!.paydayDayOfMonth ? EnoughAccountsService.nextPaydayFrom(account!.paydayDayOfMonth, new Date()).toISOString() : null,
    };
  }

  /** Saves the free-text "describe yourself" input to EnoughPlanService.generatePlan. */
  async updateDescription(userId: string, description: string): Promise<void> {
    const account = await this.prisma.enoughAccount.findUnique({ where: { userId } });
    if (!account) throw new NotFoundException('Open your Enough account first.');
    await this.prisma.enoughAccount.update({ where: { id: account.id }, data: { description } });
  }

  /**
   * Structured payday + income (Screen 8's "Free to spend" / "X days of
   * sun left" countdown needs a real date and amount, not prose a plan
   * generator has to guess at — see EnoughAccount.paydayDayOfMonth's doc
   * comment). Both set together since the design always collects them as
   * one step; nothing stops a later call from changing either on its own.
   */
  async setIncome(userId: string, paydayDayOfMonth: number, incomeKobo: bigint): Promise<EnoughAccountView> {
    const account = await this.prisma.enoughAccount.findUnique({ where: { userId } });
    if (!account) throw new NotFoundException('Open your Enough account first.');
    await this.prisma.enoughAccount.update({ where: { id: account.id }, data: { paydayDayOfMonth, incomeKobo } });
    return this.getAccountView(userId);
  }

  private static daysInMonth(year: number, monthIndex: number): number {
    return new Date(year, monthIndex + 1, 0).getDate();
  }

  /**
   * The next occurrence of dayOfMonth strictly after `from` — clamped to
   * the last day of a month too short to have that day (e.g. 31 in
   * February becomes the 28th/29th). Exported as a static for
   * EnoughAccountsService.spec to exercise directly without a live account.
   */
  static nextPaydayFrom(dayOfMonth: number, from: Date): Date {
    const clampedDay = (year: number, monthIndex: number) => Math.min(dayOfMonth, EnoughAccountsService.daysInMonth(year, monthIndex));
    let year = from.getFullYear();
    let monthIndex = from.getMonth();
    let candidate = new Date(year, monthIndex, clampedDay(year, monthIndex));
    if (candidate <= from) {
      monthIndex += 1;
      if (monthIndex > 11) {
        monthIndex = 0;
        year += 1;
      }
      candidate = new Date(year, monthIndex, clampedDay(year, monthIndex));
    }
    return candidate;
  }

  /**
   * First-time setup (currentPin omitted) or a change (currentPin
   * required and checked). Gates money-movement-OUT actions once those
   * exist — setting it up doesn't need one itself, since nothing it
   * would protect can be done yet.
   */
  async setTransactionPin(userId: string, newPin: string, currentPin?: string): Promise<void> {
    const account = await this.prisma.enoughAccount.findUnique({ where: { userId } });
    if (!account) throw new NotFoundException('Open your Enough account first.');

    if (account.transactionPinHash) {
      if (!currentPin) throw new BadRequestException('currentPin is required to change an existing PIN.');
      const matches = await bcrypt.compare(currentPin, account.transactionPinHash);
      if (!matches) throw new UnauthorizedException('Current PIN is incorrect.');
    }

    const transactionPinHash = await bcrypt.hash(newPin, BCRYPT_ROUNDS);
    await this.prisma.enoughAccount.update({ where: { id: account.id }, data: { transactionPinHash } });
  }

  private static readonly STRICTNESS_LOCK_DAYS = 30;

  /**
   * "Financial discipline plans" — see EnoughStrictnessLevel's Prisma doc
   * comment for the lock rule this enforces. Re-selecting the level
   * already active is a no-op (never resets or extends the lock), so a
   * client doesn't need to special-case "already on this level" itself.
   */
  async setStrictnessLevel(userId: string, level: EnoughStrictnessLevel): Promise<EnoughAccountView> {
    const account = await this.prisma.enoughAccount.findUnique({ where: { userId } });
    if (!account) throw new NotFoundException('Open your Enough account first.');

    if (level === account.strictnessLevel) {
      return this.getAccountView(userId);
    }

    const locked = account.strictnessLockedUntil !== null && account.strictnessLockedUntil > new Date();
    if (locked) {
      // Date-only, not the full ISO timestamp — this message is shown
      // to the user as-is by the clients, not reformatted client-side.
      const until = account.strictnessLockedUntil!.toISOString().slice(0, 10);
      throw new ConflictException(`You're on ${account.strictnessLevel} until ${until} — you can switch plans again after that.`);
    }

    await this.prisma.enoughAccount.update({
      where: { id: account.id },
      data: {
        strictnessLevel: level,
        strictnessLockedUntil: level === 'beginner' ? null : new Date(Date.now() + EnoughAccountsService.STRICTNESS_LOCK_DAYS * 24 * 60 * 60 * 1000),
      },
    });

    return this.getAccountView(userId);
  }

  /**
   * PLAN.md "Enough: History tab" — four ways money moves in this module:
   * a deposit lands in the landing spot, gets pushed from there into a
   * purpose, moves between two purposes (a pocket transfer), or actually
   * leaves as a payment. Merged and sorted newest-first.
   */
  async getHistory(userId: string, page = 1, limit = 20): Promise<Paginated<HistoryEntry>> {
    const account = await this.prisma.enoughAccount.findUnique({ where: { userId } });
    if (!account) return paginate([], page, limit);

    const [deposits, allocations, payments, pocketTransfers, lockBreaks] = await Promise.all([
      this.prisma.enoughDepositEvent.findMany({ where: { enoughAccountId: account.id } }),
      this.prisma.enoughAllocationEvent.findMany({ where: { enoughAccountId: account.id }, include: { purpose: true } }),
      this.prisma.enoughPaymentEvent.findMany({ where: { enoughAccountId: account.id } }),
      this.prisma.enoughPocketTransferEvent.findMany({ where: { enoughAccountId: account.id }, include: { fromPurpose: true, toPurpose: true } }),
      this.prisma.enoughPurposeLockBreakEvent.findMany({ where: { enoughAccountId: account.id }, include: { purpose: true } }),
    ]);

    const entries: HistoryEntry[] = [
      ...deposits.map((d): HistoryEntry => ({
        id: d.id,
        type: 'deposit',
        amountKobo: d.amountKobo.toString(),
        occurredAt: d.receivedAt.toISOString(),
      })),
      ...allocations.map((a): HistoryEntry => ({
        id: a.id,
        type: 'allocation',
        amountKobo: a.amountKobo.toString(),
        occurredAt: a.createdAt.toISOString(),
        purposeName: a.purpose.name,
      })),
      ...pocketTransfers.map((t): HistoryEntry => ({
        id: t.id,
        type: 'pocket_transfer',
        amountKobo: t.amountKobo.toString(),
        occurredAt: t.createdAt.toISOString(),
        fromPurposeName: t.fromPurpose.name,
        toPurposeName: t.toPurpose.name,
        feeKobo: t.feeKobo.toString(),
      })),
      ...payments.map((p): HistoryEntry => ({
        id: p.id,
        type: 'payment',
        amountKobo: p.amountKobo.toString(),
        occurredAt: p.createdAt.toISOString(),
        paymentStatus: p.status as 'processing' | 'completed' | 'failed',
        recipientAccountName: p.recipientAccountName,
      })),
      ...lockBreaks.map((b): HistoryEntry => ({
        id: b.id,
        type: 'lock_break',
        amountKobo: b.amountKobo.toString(),
        occurredAt: b.createdAt.toISOString(),
        fromPurposeName: b.purpose.name,
        feeKobo: b.feeKobo.toString(),
      })),
    ];

    entries.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
    return paginate(entries, page, limit);
  }

  /** Called from the webhook handler on account.updated/capability.updated. */
  async handleCapabilityUpdated(bachsAccountId: string, status: string, detail: string | null): Promise<void> {
    const account = await this.prisma.enoughAccount.findUnique({ where: { bachsAccountId } });
    if (!account) {
      this.logger.warn(`capability.updated for unknown Bachs account ${bachsAccountId} — ignoring`);
      return;
    }
    await this.prisma.enoughAccount.update({
      where: { id: account.id },
      data: { capabilityStatus: status as EnoughAccountView['status'], capabilityStatusDetail: detail },
    });
    if (status === 'active' && !account.virtualAccountNumber) {
      await this.activateVirtualAccount(account.id, bachsAccountId);
    }
  }

  /**
   * Called from the webhook handler on capability.updated for "transfers"
   * (recipient persona — see BachsPayoutProvider/BachsConnectAccountProvider's
   * own doc comments on the Make Payment self-transfer step). Confirmed with
   * Bachs support: an empty requirements list never means this capability
   * is active — only this webhook (or a live call) does, after their own
   * manual review finishes. Stores the status so it's visible without
   * guessing from payment failures, and emails the user the FIRST time it
   * flips to active (idempotent against a redelivered webhook, same
   * updateMany-on-the-old-value pattern EscrowService/ConflictException
   * uses elsewhere for a concurrent-write race, not just a redelivery one).
   */
  async handleTransfersCapabilityUpdated(bachsAccountId: string, status: string): Promise<void> {
    const account = await this.prisma.enoughAccount.findUnique({ where: { bachsAccountId }, include: { user: true } });
    if (!account) {
      this.logger.warn(`capability.updated (transfers) for unknown Bachs account ${bachsAccountId} — ignoring`);
      return;
    }

    const becameActive = status === 'active' && account.transfersCapabilityStatus !== 'active';
    const updated = await this.prisma.enoughAccount.updateMany({
      where: { id: account.id, transfersCapabilityStatus: account.transfersCapabilityStatus },
      data: { transfersCapabilityStatus: status as EnoughAccountView['status'] },
    });
    if (updated.count === 0) return; // Lost a race with another delivery of the same event — the other one already recorded this.

    if (becameActive && account.user.email) {
      // Awaited, not fire-and-forget — a dangling promise here can lose
      // the race against this serverless function's response being sent
      // and the execution context freezing, the same real bug confirmed
      // earlier today in EnoughPaymentsService's own capability self-heal.
      try {
        await this.notifications.notify({ userId: account.userId, email: account.user.email }, { kind: 'enough_transfers_enabled' });
      } catch (err) {
        this.logger.warn(`Enough transfers-enabled email failed for user ${account.userId}: ${err instanceof Error ? err.message : err}`);
      }
    }
  }

  private async activateVirtualAccount(enoughAccountId: string, bachsAccountId: string): Promise<void> {
    const virtualAccount = await this.bachs.ensureVirtualAccount(bachsAccountId);
    if (!virtualAccount) return; // Logged by the provider already — not active yet, webhook will retry this path later.
    await this.prisma.enoughAccount.update({
      where: { id: enoughAccountId },
      data: {
        virtualAccountId: virtualAccount.id,
        virtualAccountNumber: virtualAccount.accountNumber,
        virtualAccountBankName: virtualAccount.bankName,
        virtualAccountBankCode: virtualAccount.bankCode,
      },
    });
  }

  /**
   * Admin-only recovery path for a TransactPay deposit whose webhook
   * never arrived (confirmed live 2026-12-03: TransactPay had no webhook
   * URL registered at all, so every funding event silently went
   * nowhere until it was set to this deployment's /webhooks/transactpay).
   * Exactly mirrors TransactPayWebhookController's own funding-event
   * handling: re-fetches the authoritative record via confirmFunding
   * before crediting anything (never trusts a bare sessionId on its own),
   * then calls the same idempotent handleDeposit below — so running this
   * twice for the same sessionId, or a late webhook later arriving for
   * it anyway, cannot double-credit.
   */
  async reconcileTransactPayDeposit(sessionId: string): Promise<{ credited: boolean; amountKobo?: string }> {
    const confirmed = await this.transactPay.confirmFunding(sessionId);
    if (!confirmed) return { credited: false };
    await this.handleDeposit(sessionId, confirmed.accountReference, confirmed.chargeId, confirmed.amountKobo);
    return { credited: true, amountKobo: confirmed.amountKobo.toString() };
  }

  /**
   * collection.succeeded for a deposit (checkout_id null) — idempotent on
   * Bachs' own event id, same discipline as LedgerEntry.eventId. amountKobo
   * is the SETTLEMENT amount (after Bachs' processing fee), matching what
   * actually lands in the account's usable balance.
   */
  async handleDeposit(eventId: string, bachsAccountId: string, chargeId: string, amountKobo: bigint): Promise<void> {
    const account = await this.prisma.enoughAccount.findUnique({ where: { bachsAccountId }, include: { user: true } });
    if (!account) {
      this.logger.warn(`collection.succeeded for unknown Bachs account ${bachsAccountId} — ignoring`);
      return;
    }
    let updated;
    try {
      [, updated] = await this.prisma.$transaction([
        this.prisma.enoughDepositEvent.create({ data: { id: eventId, enoughAccountId: account.id, chargeId, amountKobo } }),
        this.prisma.enoughAccount.update({
          where: { id: account.id },
          data: { availableBalanceKobo: { increment: amountKobo } },
        }),
      ]);
    } catch (err) {
      // Unique-constraint failure on eventId = a redelivered webhook —
      // exactly the idempotency this id-as-primary-key is for, not a real
      // error (and not a reason to re-send the email below). Anything else
      // rethrows.
      if (!(err instanceof Error) || !/Unique constraint/i.test(err.message)) throw err;
      this.logger.log(`Deposit event ${eventId} already recorded — ignoring redelivery`);
      return;
    }

    // Fire-and-log, not fire-and-fail — same discipline as the welcome
    // email above: a Resend outage shouldn't fail a deposit that already
    // landed.
    if (account.user.email) {
      this.notifications
        .notify(
          { userId: account.userId, email: account.user.email },
          { kind: 'enough_deposit_received', amountKobo: Number(amountKobo), availableBalanceKobo: updated.availableBalanceKobo.toString() },
        )
        .catch((err) => {
          this.logger.warn(`Enough deposit email failed for user ${account.userId}: ${err instanceof Error ? err.message : err}`);
        });
    }
  }

  /**
   * TEST-ONLY. Directly credits the landing spot (or a named pocket,
   * bypassing the landing-spot-then-allocate flow) with no real money
   * moving through any payment rail — for exercising payment/funding
   * flows against this deployment's real TransactPay-backed accounts
   * without needing a sandbox. Gated on ENOUGH_TEST_CREDIT_ENABLED here,
   * not only at the controller, so this can never fire just because a
   * route happens to call it — the flag must be explicitly 'true' in
   * this process's own config. NEVER set that flag where
   * ENOUGH_PROVIDER_KEY/SETTLEMENT_PAYOUT_PROVIDER_KEY point at a live
   * payout rail (which, as of this writing, is this deployment's only
   * configured rail — see those variables' own comments in .env.example).
   */
  async testCredit(userId: string, amountKobo: bigint, purposeId?: string): Promise<EnoughAccountView> {
    if (this.config.get<string>('ENOUGH_TEST_CREDIT_ENABLED') !== 'true') {
      throw new NotFoundException();
    }

    const account = await this.prisma.enoughAccount.findUnique({ where: { userId } });
    if (!account) throw new NotFoundException('Open your Enough account first.');

    if (purposeId) {
      const purpose = await this.prisma.enoughPurpose.findUnique({ where: { id: purposeId } });
      if (!purpose || purpose.enoughAccountId !== account.id) throw new NotFoundException('Pocket not found.');
      await this.prisma.enoughPurpose.update({ where: { id: purposeId }, data: { balanceKobo: { increment: amountKobo } } });
    } else {
      await this.prisma.enoughAccount.update({ where: { id: account.id }, data: { availableBalanceKobo: { increment: amountKobo } } });
    }

    return this.getAccountView(userId);
  }

  /**
   * One-off, admin-triggered migration for an EXISTING account onto Paga
   * — see EnoughController's admin route. Not something ENOUGH_PROVIDER_KEY
   * or any webhook does automatically: a real user's deposit account
   * number is changing (their OLD Bachs/Nomba virtual account stops being
   * the one to send to), which needs telling them, not silently flipping.
   *
   * firstName/lastName/BVN aren't stored anywhere after the original
   * submitIdentity call (BVN deliberately isn't duplicated in our own DB
   * — see EnoughAccount.bachsAccountId's doc comment on Bachs/Nomba
   * holding identity data, not us). Re-derives firstName/lastName from
   * the stored displayName ("First Last — Enough") instead of asking the
   * user to resubmit anything — Paga's financialIdentificationNumber
   * (BVN) is OPTIONAL per its own docs (hashIndex-3, Required: False),
   * so this doesn't need the BVN at all.
   *
   * Runs a full settlement sweep FIRST, before touching this account's
   * `provider` column — SettlementSweepService's query is keyed off the
   * CURRENT provider value, so anything still sitting un-swept in this
   * account's old Bachs/Nomba sub-ledger would be silently orphaned
   * (invisible to every future sweep) if the column flipped to 'paga'
   * first. Safe to run anytime; a no-op if nothing's pending, and it
   * sweeps every other account too, not just this one — that's fine,
   * the whole point of the sweep is to keep every provider's balance
   * consolidated into Paga regardless of which account triggered it.
   */
  async migrateToPaga(userId: string): Promise<EnoughAccountView> {
    const account = await this.prisma.enoughAccount.findUnique({ where: { userId }, include: { user: true } });
    if (!account) throw new NotFoundException('No Enough account for this user.');
    if (account.provider === 'paga') throw new ConflictException('This account is already on Paga.');
    if (!account.user.email) throw new BadRequestException('This account has no email on file — cannot register a Paga persistent payment account.');

    const nameMatch = account.displayName.match(/^(\S+)\s+(.+?)\s*—\s*Enough\s*$/);
    const firstName = nameMatch?.[1] ?? account.displayName;
    const lastName = nameMatch?.[2] ?? '';

    const oldAccountNumber = account.virtualAccountNumber;
    const oldBankName = account.virtualAccountBankName;

    await this.settlementSweep.runSweep();

    const newAccountNumber = await this.paga.createAccount({
      contactEmail: account.user.email,
      displayName: account.displayName,
      firstName,
      lastName,
      bvn: '',
    });

    await this.prisma.enoughAccount.update({
      where: { id: account.id },
      data: {
        provider: 'paga',
        bachsAccountId: newAccountNumber,
        capabilityStatus: 'active',
        capabilityStatusDetail: null,
        virtualAccountId: newAccountNumber,
        virtualAccountNumber: newAccountNumber,
        virtualAccountBankName: 'Paga',
        virtualAccountBankCode: null,
      },
    });

    this.logger.log(`Migrated Enough account ${account.id} (user ${userId}) from ${account.provider} to Paga (new account ${newAccountNumber})`);

    // Critical, not fire-and-log — the whole point is the user finds out
    // their deposit account number changed before they (or whoever pays
    // them) sends money to the old one.
    try {
      await this.notifications.notify(
        { userId, email: account.user.email },
        {
          kind: 'enough_deposit_account_changed',
          oldAccountNumber,
          oldBankName,
          newAccountNumber,
          newBankName: 'Paga',
        },
      );
    } catch (err) {
      this.logger.error(
        `Deposit-account-changed email FAILED for user ${userId} after migrating to Paga (new account ${newAccountNumber}) — tell them manually: ${err instanceof Error ? err.message : err}`,
      );
    }

    return this.getAccountView(userId);
  }

  /**
   * Loops migrateToPaga over every existing account not already on
   * Paga — the practical answer to "how do we move existing users
   * onto Paga" without hand-running the single-user admin route once
   * per userId. One account's failure (a missing email, a Paga API
   * error, whatever) doesn't stop the rest — each result is reported
   * individually so a partial run is still visible and actionable,
   * not an opaque 500 partway through a list of whatever length this
   * turns out to be.
   */
  async migrateAllToPaga(): Promise<{ userId: string; status: 'migrated' | 'already_paga' | 'failed'; detail?: string }[]> {
    const pending = await this.prisma.enoughAccount.findMany({
      where: { provider: { not: 'paga' } },
      select: { userId: true },
    });

    const results: { userId: string; status: 'migrated' | 'already_paga' | 'failed'; detail?: string }[] = [];
    for (const { userId } of pending) {
      try {
        await this.migrateToPaga(userId);
        results.push({ userId, status: 'migrated' });
      } catch (err) {
        if (err instanceof ConflictException) {
          results.push({ userId, status: 'already_paga' });
        } else {
          this.logger.error(`Bulk migrate-to-paga failed for user ${userId}: ${err instanceof Error ? err.message : err}`);
          results.push({ userId, status: 'failed', detail: err instanceof Error ? err.message : String(err) });
        }
      }
    }
    return results;
  }

  /**
   * One-off, admin-triggered migration for an EXISTING account onto
   * TransactPay — see EnoughController's admin route. Mirrors
   * migrateToPaga above exactly (see its doc comment for the general
   * reasoning: a real user's deposit account number is changing, which
   * needs telling them, not silently flipping; the settlement sweep runs
   * first for the same "don't orphan an un-swept sub-ledger" reason).
   *
   * One real difference from migrateToPaga: TransactPayConnectAccountProvider.
   * createAccount returns OUR generated alias/reference, not TransactPay's
   * real bank account number (see that class's doc comment on why) — so
   * this makes a second call, ensureVirtualAccount, to fetch the actual
   * accountNumber/bankName to store and show the user. If that second
   * call fails, this throws rather than silently storing a half-migrated
   * account (alias created at TransactPay but no known account number
   * locally) — retrying migrateToTransactPay for the same user afterward
   * would create a SECOND alias at TransactPay for them, so check
   * TransactPay's dashboard for the first one before retrying.
   */
  async migrateToTransactPay(userId: string): Promise<EnoughAccountView> {
    const account = await this.prisma.enoughAccount.findUnique({ where: { userId }, include: { user: true } });
    if (!account) throw new NotFoundException('No Enough account for this user.');
    if (account.provider === 'transactpay') throw new ConflictException('This account is already on TransactPay.');
    if (!account.user.email) throw new BadRequestException('This account has no email on file — cannot register a TransactPay virtual account.');

    const nameMatch = account.displayName.match(/^(\S+)\s+(.+?)\s*—\s*Enough\s*$/);
    const firstName = nameMatch?.[1] ?? account.displayName;
    const lastName = nameMatch?.[2] ?? '';

    const oldAccountNumber = account.virtualAccountNumber;
    const oldBankName = account.virtualAccountBankName;

    await this.settlementSweep.runSweep();

    const alias = await this.transactPay.createAccount({
      contactEmail: account.user.email,
      displayName: account.displayName,
      firstName,
      lastName,
      bvn: '',
    });
    const virtualAccount = await this.transactPay.ensureVirtualAccount(alias);
    if (!virtualAccount) {
      throw new Error(
        `TransactPay virtual account created (alias ${alias}) but its details could not be confirmed immediately — check TransactPay's dashboard before retrying this migration for user ${userId}, to avoid creating a duplicate alias.`,
      );
    }

    await this.prisma.enoughAccount.update({
      where: { id: account.id },
      data: {
        provider: 'transactpay',
        bachsAccountId: alias,
        capabilityStatus: 'active',
        capabilityStatusDetail: null,
        virtualAccountId: virtualAccount.id,
        virtualAccountNumber: virtualAccount.accountNumber,
        virtualAccountBankName: virtualAccount.bankName,
        virtualAccountBankCode: virtualAccount.bankCode,
      },
    });

    this.logger.log(
      `Migrated Enough account ${account.id} (user ${userId}) from ${account.provider} to TransactPay (alias ${alias}, account ${virtualAccount.accountNumber})`,
    );

    // Critical, not fire-and-log — the whole point is the user finds out
    // their deposit account number changed before they (or whoever pays
    // them) sends money to the old one.
    try {
      await this.notifications.notify(
        { userId, email: account.user.email },
        {
          kind: 'enough_deposit_account_changed',
          oldAccountNumber,
          oldBankName,
          newAccountNumber: virtualAccount.accountNumber,
          newBankName: virtualAccount.bankName,
        },
      );
    } catch (err) {
      this.logger.error(
        `Deposit-account-changed email FAILED for user ${userId} after migrating to TransactPay (new account ${virtualAccount.accountNumber}) — tell them manually: ${err instanceof Error ? err.message : err}`,
      );
    }

    return this.getAccountView(userId);
  }

  /**
   * Convenience wrapper over migrateToTransactPay for admin use when only
   * the user's Sorted email is on hand (e.g. support/ops lookups) rather
   * than their internal userId. Not a separate identity path — just a
   * lookup, then the same migration.
   */
  async migrateToTransactPayByEmail(email: string): Promise<EnoughAccountView> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) throw new NotFoundException(`No Sorted user found with email ${email}.`);
    return this.migrateToTransactPay(user.id);
  }

  /**
   * Loops migrateToTransactPay over every existing account not already on
   * TransactPay — mirrors migrateAllToPaga above exactly. One account's
   * failure doesn't stop the rest; each result is reported individually.
   */
  async migrateAllToTransactPay(): Promise<{ userId: string; status: 'migrated' | 'already_transactpay' | 'failed'; detail?: string }[]> {
    const pending = await this.prisma.enoughAccount.findMany({
      where: { provider: { not: 'transactpay' } },
      select: { userId: true },
    });

    const results: { userId: string; status: 'migrated' | 'already_transactpay' | 'failed'; detail?: string }[] = [];
    for (const { userId } of pending) {
      try {
        await this.migrateToTransactPay(userId);
        results.push({ userId, status: 'migrated' });
      } catch (err) {
        if (err instanceof ConflictException) {
          results.push({ userId, status: 'already_transactpay' });
        } else {
          this.logger.error(`Bulk migrate-to-transactpay failed for user ${userId}: ${err instanceof Error ? err.message : err}`);
          results.push({ userId, status: 'failed', detail: err instanceof Error ? err.message : String(err) });
        }
      }
    }
    return results;
  }

  /**
   * Admin-only (see EnoughController's admin route) read report: which
   * existing accounts have a working virtual account, under which
   * provider/bank — built so migrateAllToTransactPay's blast radius (and
   * any account that's stuck — capabilityStatus active but no virtual
   * account number ever came back) is visible before running it. Pure
   * read against this module's own table; makes no provider API calls,
   * so it works regardless of whether TRANSACTPAY_* is configured yet.
   */
  async getProviderAudit(page = 1, limit = 20): Promise<ProviderAuditResult> {
    const accounts = await this.prisma.enoughAccount.findMany({
      include: { user: true },
      orderBy: { createdAt: 'asc' },
    });

    const byProvider: Record<string, number> = {};
    let activeWithoutVirtualAccount = 0;
    let withoutVirtualAccount = 0;

    const rows: ProviderAuditRow[] = accounts.map((a) => {
      byProvider[a.provider] = (byProvider[a.provider] ?? 0) + 1;
      const hasVirtualAccount = a.capabilityStatus === 'active' && !!a.virtualAccountNumber;
      if (!a.virtualAccountNumber) withoutVirtualAccount += 1;
      if (a.capabilityStatus === 'active' && !a.virtualAccountNumber) activeWithoutVirtualAccount += 1;

      return {
        userId: a.userId,
        email: a.user.email,
        provider: a.provider,
        capabilityStatus: a.capabilityStatus,
        hasVirtualAccount,
        virtualAccountNumber: a.virtualAccountNumber,
        virtualAccountBankName: a.virtualAccountBankName,
        virtualAccountBankCode: a.virtualAccountBankCode,
        availableBalanceKobo: a.availableBalanceKobo.toString(),
        createdAt: a.createdAt.toISOString(),
      };
    });

    const paged = paginate(rows, page, limit);
    return {
      summary: {
        totalAccounts: accounts.length,
        byProvider,
        activeWithoutVirtualAccount,
        withoutVirtualAccount,
      },
      accounts: paged.items,
      page: paged.page,
      limit: paged.limit,
      hasMore: paged.hasMore,
    };
  }
}
