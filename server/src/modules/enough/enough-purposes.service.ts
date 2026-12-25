import { BadRequestException, ConflictException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../../prisma/prisma.service';
import { Paginated, paginate } from '../../common/pagination';
import { EnoughStrictnessLevel, LockBreakResult, PocketTransferResult, PurposeSchedule, PurposeView, TrancheView } from './enough.interface';

/**
 * "Financial discipline plans" — the fee and release delay a pocket
 * transfer gets, by the account's current EnoughStrictnessLevel. Beginner
 * moves instantly and free; intermediate/hardcore cost more and delay
 * when the receiving pocket's money is actually spendable, enforced via
 * the same EnoughPurposeTranche lock mechanism allocate()'s own schedule
 * uses — not a separate hold mechanism.
 */
const STRICTNESS_RULES: Record<EnoughStrictnessLevel, { feePercent: number; delayDays: number }> = {
  beginner: { feePercent: 0, delayDays: 0 },
  intermediate: { feePercent: 2, delayDays: 3 },
  hardcore: { feePercent: 3, delayDays: 5 },
};

/**
 * PLAN.md "Enough: landing spot + purposes" — not every deposit is salary
 * to auto-split (could be side income, a one-off transfer, anything), so
 * nothing is allocated automatically. Every deposit lands in
 * EnoughAccount.availableBalanceKobo (the "landing spot"); the user
 * explicitly pushes money from there into named purposes here. Purely
 * internal bookkeeping — never a separate Bachs account, never money
 * actually moving anywhere.
 *
 * PLAN.md "Enough: scheduled tranches" — a push into a purpose can
 * optionally specify a schedule (N tranches releasing every intervalDays),
 * locking part of that purpose's balance until each tranche's releaseAt
 * passes. Three decisions settled with the founder before building this:
 * (1) the schedule is set at push-time, not as a separate step, though
 * not-yet-released tranches can still be re-spaced afterward
 * (extendSchedule); (2) pushing MORE money into an already-scheduled
 * purpose starts its own independent tranche batch rather than merging
 * into the existing one; (3) early access is allowed, gated by the
 * transaction PIN (unlockTrancheEarly) rather than pretending the lock is
 * unbreakable — it isn't, this is a self-discipline tool, not a real
 * bank-enforced hold. "Locked" is informational only for now: there's no
 * spend-from-a-purpose action yet for it to actually block.
 */
@Injectable()
export class EnoughPurposesService {
  constructor(private readonly prisma: PrismaService) {}

  private async requireAccount(userId: string) {
    const account = await this.prisma.enoughAccount.findUnique({ where: { userId } });
    if (!account) throw new NotFoundException('Open your Enough account first.');
    return account;
  }

  private async requirePurpose(accountId: string, purposeId: string) {
    const purpose = await this.prisma.enoughPurpose.findUnique({ where: { id: purposeId } });
    if (!purpose || purpose.enoughAccountId !== accountId) throw new NotFoundException('Pocket not found.');
    return purpose;
  }

  /**
   * A term-locked purpose (lockedUntil in the future) reports its WHOLE
   * balance as locked — tranches are moot underneath a term lock, since
   * nothing in the purpose is spendable/transferable either way. Only
   * purposes NOT currently term-locked fall back to the tranche sum.
   */
  private async lockedKoboByPurpose(purposeIds: string[]): Promise<Record<string, bigint>> {
    if (!purposeIds.length) return {};
    const now = new Date();
    const purposes = await this.prisma.enoughPurpose.findMany({
      where: { id: { in: purposeIds } },
      select: { id: true, balanceKobo: true, lockedUntil: true },
    });

    const result: Record<string, bigint> = {};
    const trancheEligible: string[] = [];
    for (const p of purposes) {
      if (p.lockedUntil && p.lockedUntil > now) result[p.id] = p.balanceKobo;
      else trancheEligible.push(p.id);
    }

    if (trancheEligible.length) {
      const rows = await this.prisma.enoughPurposeTranche.groupBy({
        by: ['purposeId'],
        where: { purposeId: { in: trancheEligible }, releaseAt: { gt: now }, releasedEarlyAt: null },
        _sum: { amountKobo: true },
      });
      for (const row of rows) result[row.purposeId] = row._sum.amountKobo ?? BigInt(0);
    }
    return result;
  }

  private toView(
    purpose: { id: string; name: string; balanceKobo: bigint; targetPercent: number | null; lockedUntil?: Date | null; lockTermMonths?: number | null },
    lockedKobo: bigint,
  ): PurposeView {
    return {
      id: purpose.id,
      name: purpose.name,
      balanceKobo: purpose.balanceKobo.toString(),
      targetPercent: purpose.targetPercent,
      lockedKobo: lockedKobo.toString(),
      lockedUntil: purpose.lockedUntil?.toISOString() ?? null,
      lockTermMonths: purpose.lockTermMonths ?? null,
    };
  }

  async listPurposes(userId: string): Promise<PurposeView[]> {
    const account = await this.requireAccount(userId);
    const purposes = await this.prisma.enoughPurpose.findMany({
      where: { enoughAccountId: account.id },
      orderBy: { createdAt: 'asc' },
    });
    const locked = await this.lockedKoboByPurpose(purposes.map((p) => p.id));
    return purposes.map((p) => this.toView(p, locked[p.id] ?? BigInt(0)));
  }

  async createPurpose(userId: string, name: string): Promise<PurposeView> {
    const account = await this.requireAccount(userId);
    const trimmed = name.trim();
    if (!trimmed) throw new BadRequestException('Pocket name cannot be empty.');
    try {
      const purpose = await this.prisma.enoughPurpose.create({
        data: { enoughAccountId: account.id, name: trimmed },
      });
      return this.toView(purpose, BigInt(0));
    } catch (err) {
      if (err instanceof Error && /Unique constraint/i.test(err.message)) {
        throw new ConflictException(`You already have a pocket named "${trimmed}".`);
      }
      throw err;
    }
  }

  /**
   * Moves amountKobo from the landing spot into this purpose. Guarded
   * atomically against both insufficient balance and a concurrent
   * allocation racing it — the balance check and the decrement happen in
   * the same conditional update, not as a separate read-then-write.
   *
   * `schedule`, when given, splits amountKobo into schedule.tranches
   * roughly-equal tranche rows (any remainder lands on the last one) —
   * the first releases immediately, each next one intervalDays after the
   * last, as its own independent batch (decision 2 above).
   */
  async allocate(userId: string, purposeId: string, amountKobo: bigint, schedule?: PurposeSchedule): Promise<{ purpose: PurposeView; availableBalanceKobo: string }> {
    const account = await this.requireAccount(userId);
    await this.requirePurpose(account.id, purposeId);

    if (schedule && (schedule.tranches < 1 || schedule.tranches > 90 || schedule.intervalDays < 1 || schedule.intervalDays > 90)) {
      throw new BadRequestException('Schedule must be 1-90 tranches, 1-90 days apart.');
    }

    const updatedPurpose = await this.prisma.$transaction(async (tx) => {
      const debited = await tx.enoughAccount.updateMany({
        where: { id: account.id, availableBalanceKobo: { gte: amountKobo } },
        data: { availableBalanceKobo: { decrement: amountKobo } },
      });
      if (debited.count === 0) {
        throw new BadRequestException('Not enough in your landing spot to push that much.');
      }
      // Recorded in the same transaction as the balance move — see
      // EnoughAccountsService.getHistory, the History tab's only source
      // for "where did this push go."
      await tx.enoughAllocationEvent.create({
        data: { enoughAccountId: account.id, purposeId, amountKobo },
      });

      if (schedule) {
        const perTranche = amountKobo / BigInt(schedule.tranches);
        const remainder = amountKobo - perTranche * BigInt(schedule.tranches);
        const now = Date.now();
        const tranches = Array.from({ length: schedule.tranches }, (_, i) => ({
          purposeId,
          amountKobo: i === schedule.tranches - 1 ? perTranche + remainder : perTranche,
          releaseAt: new Date(now + i * schedule.intervalDays * 24 * 60 * 60 * 1000),
        }));
        await tx.enoughPurposeTranche.createMany({ data: tranches });
      }

      return tx.enoughPurpose.update({
        where: { id: purposeId },
        data: { balanceKobo: { increment: amountKobo } },
      });
    });

    const refreshedAccount = await this.prisma.enoughAccount.findUniqueOrThrow({ where: { id: account.id } });
    const locked = await this.lockedKoboByPurpose([purposeId]);
    return {
      purpose: this.toView(updatedPurpose, locked[purposeId] ?? BigInt(0)),
      availableBalanceKobo: refreshedAccount.availableBalanceKobo.toString(),
    };
  }

  /**
   * Moves money from one of the user's own purposes into another — see
   * design/enough-mobile-screens.html Screens 47-49 (the flow) and 36
   * (this failing). Unlike allocate() (landing spot -> purpose), this
   * debits a purpose's own UNLOCKED balance, same check
   * EnoughPaymentsService.initiatePayment already uses for
   * purpose-sourced payments. The fee is kept by Enough; the net amount
   * lands in toPurpose immediately but, for intermediate/hardcore, as a
   * locked EnoughPurposeTranche until the delay lifts — not available to
   * spend or transfer out again until then.
   */
  async transferBetweenPurposes(userId: string, fromPurposeId: string, toPurposeId: string, amountKobo: bigint): Promise<PocketTransferResult> {
    if (fromPurposeId === toPurposeId) {
      throw new BadRequestException('Pick two different pockets.');
    }

    const account = await this.requireAccount(userId);
    const fromPurpose = await this.requirePurpose(account.id, fromPurposeId);
    await this.requirePurpose(account.id, toPurposeId);

    const lockedFrom = (await this.lockedKoboByPurpose([fromPurposeId]))[fromPurposeId] ?? BigInt(0);
    const available = fromPurpose.balanceKobo - lockedFrom;
    if (available < amountKobo) {
      throw new BadRequestException(`Not enough unlocked money in ${fromPurpose.name} to move that much.`);
    }

    const rules = STRICTNESS_RULES[account.strictnessLevel];
    const feeKobo = (amountKobo * BigInt(rules.feePercent)) / BigInt(100);
    const netKobo = amountKobo - feeKobo;
    const availableAt = rules.delayDays > 0 ? new Date(Date.now() + rules.delayDays * 24 * 60 * 60 * 1000) : new Date();

    await this.prisma.$transaction(async (tx) => {
      // Belt-and-suspenders against a race between the lock check above and
      // this update — same pattern as allocate()'s own comment.
      const debited = await tx.enoughPurpose.updateMany({
        where: { id: fromPurposeId, balanceKobo: { gte: amountKobo } },
        data: { balanceKobo: { decrement: amountKobo } },
      });
      if (debited.count === 0) {
        throw new BadRequestException(`Not enough in ${fromPurpose.name} to move that much.`);
      }

      await tx.enoughPurpose.update({
        where: { id: toPurposeId },
        data: { balanceKobo: { increment: netKobo } },
      });

      if (rules.delayDays > 0) {
        await tx.enoughPurposeTranche.create({
          data: { purposeId: toPurposeId, amountKobo: netKobo, releaseAt: availableAt },
        });
      }

      await tx.enoughPocketTransferEvent.create({
        data: { enoughAccountId: account.id, fromPurposeId, toPurposeId, amountKobo, feeKobo, netKobo },
      });
    });

    const [refreshedFrom, refreshedTo] = await Promise.all([
      this.prisma.enoughPurpose.findUniqueOrThrow({ where: { id: fromPurposeId } }),
      this.prisma.enoughPurpose.findUniqueOrThrow({ where: { id: toPurposeId } }),
    ]);
    const locked = await this.lockedKoboByPurpose([fromPurposeId, toPurposeId]);

    return {
      fromPurpose: this.toView(refreshedFrom, locked[fromPurposeId] ?? BigInt(0)),
      toPurpose: this.toView(refreshedTo, locked[toPurposeId] ?? BigInt(0)),
      amountKobo: amountKobo.toString(),
      feeKobo: feeKobo.toString(),
      netKobo: netKobo.toString(),
      availableAt: availableAt.toISOString(),
    };
  }

  /** Called from EnoughPlanService.applyPlan — upserts a purpose's target share. Never moves money. */
  async upsertWithTarget(userId: string, name: string, targetPercent: number): Promise<PurposeView> {
    const account = await this.requireAccount(userId);
    const trimmed = name.trim();
    const purpose = await this.prisma.enoughPurpose.upsert({
      where: { enoughAccountId_name: { enoughAccountId: account.id, name: trimmed } },
      create: { enoughAccountId: account.id, name: trimmed, targetPercent },
      update: { targetPercent },
    });
    const locked = await this.lockedKoboByPurpose([purpose.id]);
    return this.toView(purpose, locked[purpose.id] ?? BigInt(0));
  }

  async listTranches(userId: string, purposeId: string, page = 1, limit = 20): Promise<Paginated<TrancheView>> {
    const account = await this.requireAccount(userId);
    await this.requirePurpose(account.id, purposeId);
    const views = await this.fetchTrancheViews(purposeId);
    return paginate(views, page, limit);
  }

  /** Shared by listTranches (paginated) and the two mutations below, which return the whole updated set unpaginated — the point of those responses is "here's everything, confirm the change took". */
  private async fetchTrancheViews(purposeId: string): Promise<TrancheView[]> {
    const tranches = await this.prisma.enoughPurposeTranche.findMany({
      where: { purposeId },
      orderBy: { releaseAt: 'asc' },
    });
    const now = new Date();
    return tranches.map((t) => ({
      id: t.id,
      amountKobo: t.amountKobo.toString(),
      releaseAt: t.releaseAt.toISOString(),
      released: t.releasedEarlyAt !== null || t.releaseAt <= now,
      releasedEarly: t.releasedEarlyAt !== null,
    }));
  }

  /**
   * Decision 1: re-spaces only tranches that haven't released yet, leaving
   * already-released ones untouched — this stretches or compresses what's
   * left, it never retroactively re-locks money already available.
   */
  async extendSchedule(userId: string, purposeId: string, newIntervalDays: number): Promise<TrancheView[]> {
    if (newIntervalDays < 1 || newIntervalDays > 90) throw new BadRequestException('intervalDays must be 1-90.');
    const account = await this.requireAccount(userId);
    await this.requirePurpose(account.id, purposeId);

    const pending = await this.prisma.enoughPurposeTranche.findMany({
      where: { purposeId, releasedEarlyAt: null, releaseAt: { gt: new Date() } },
      orderBy: { releaseAt: 'asc' },
    });
    if (!pending.length) throw new BadRequestException('No pending tranches to reschedule.');

    const now = Date.now();
    await this.prisma.$transaction(
      pending.map((t, i) =>
        this.prisma.enoughPurposeTranche.update({
          where: { id: t.id },
          data: { releaseAt: new Date(now + (i + 1) * newIntervalDays * 24 * 60 * 60 * 1000) },
        }),
      ),
    );
    return this.fetchTrancheViews(purposeId);
  }

  /** Decision 3: early access is allowed, but PIN-gated — never silent. */
  async unlockTrancheEarly(userId: string, purposeId: string, trancheId: string, pin: string): Promise<TrancheView[]> {
    const account = await this.requireAccount(userId);
    await this.requirePurpose(account.id, purposeId);

    if (!account.transactionPinHash) {
      throw new BadRequestException('Set a transaction PIN first (Profile tab) before unlocking a tranche early.');
    }
    const matches = await bcrypt.compare(pin, account.transactionPinHash);
    if (!matches) throw new UnauthorizedException('Incorrect PIN.');

    const tranche = await this.prisma.enoughPurposeTranche.findUnique({ where: { id: trancheId } });
    if (!tranche || tranche.purposeId !== purposeId) throw new NotFoundException('Tranche not found.');

    await this.prisma.enoughPurposeTranche.update({
      where: { id: trancheId },
      data: { releasedEarlyAt: new Date() },
    });
    return this.fetchTrancheViews(purposeId);
  }

  /** 3% — see EnoughPurposesService.breakLock's doc comment. */
  private static readonly BREAKAGE_FEE_PERCENT = 3;

  /**
   * Commits a pocket's ENTIRE balance for termMonths (6 or 12) — any
   * pocket, not just Housing, which is just the obvious first use case
   * (a rent/housing deposit someone wants to commit not to touch). While
   * locked, lockedKoboByPurpose reports the whole balance as locked, so
   * neither transferBetweenPurposes nor a purpose-sourced payment can
   * move any of it — only breakLock can, early, at a cost.
   */
  async lockPurpose(userId: string, purposeId: string, termMonths: 6 | 12): Promise<PurposeView> {
    const account = await this.requireAccount(userId);
    const purpose = await this.requirePurpose(account.id, purposeId);

    const now = new Date();
    if (purpose.lockedUntil && purpose.lockedUntil > now) {
      throw new ConflictException(`${purpose.name} is already locked until ${purpose.lockedUntil.toISOString().slice(0, 10)}.`);
    }

    const lockedUntil = new Date(now);
    lockedUntil.setMonth(lockedUntil.getMonth() + termMonths);
    const updated = await this.prisma.enoughPurpose.update({
      where: { id: purpose.id },
      data: { lockedUntil, lockTermMonths: termMonths },
    });
    const locked = await this.lockedKoboByPurpose([purpose.id]);
    return this.toView(updated, locked[purpose.id] ?? BigInt(0));
  }

  /**
   * Breaks part or all of a term lock early — PIN-gated, same as
   * unlockTrancheEarly. Unlike a pocket transfer, the net amount is
   * credited straight to the landing spot, ALWAYS immediately (never
   * delayed by EnoughStrictnessLevel — that delay only governs ordinary
   * pocket-to-pocket transfers, not an early exit from a commitment).
   * A partial break leaves the remainder locked under the original term;
   * breaking it down to zero clears the lock, since there's nothing left
   * for it to hold.
   */
  async breakLock(userId: string, purposeId: string, amountKobo: bigint, pin: string): Promise<LockBreakResult> {
    const account = await this.requireAccount(userId);
    const purpose = await this.requirePurpose(account.id, purposeId);

    if (!purpose.lockedUntil || purpose.lockedUntil <= new Date()) {
      throw new BadRequestException(`${purpose.name} is not locked.`);
    }
    if (!account.transactionPinHash) {
      throw new BadRequestException('Set a transaction PIN first (Profile tab) before breaking a lock.');
    }
    const matches = await bcrypt.compare(pin, account.transactionPinHash);
    if (!matches) throw new UnauthorizedException('Incorrect PIN.');

    if (amountKobo <= BigInt(0) || amountKobo > purpose.balanceKobo) {
      throw new BadRequestException(`Enter an amount up to ${purpose.name}'s balance.`);
    }

    const feeKobo = (amountKobo * BigInt(EnoughPurposesService.BREAKAGE_FEE_PERCENT)) / BigInt(100);
    const netKobo = amountKobo - feeKobo;
    const remaining = purpose.balanceKobo - amountKobo;

    await this.prisma.$transaction(async (tx) => {
      const debited = await tx.enoughPurpose.updateMany({
        where: { id: purposeId, balanceKobo: { gte: amountKobo } },
        data: { balanceKobo: { decrement: amountKobo }, ...(remaining <= BigInt(0) ? { lockedUntil: null, lockTermMonths: null } : {}) },
      });
      if (debited.count === 0) {
        throw new BadRequestException(`Not enough in ${purpose.name} to break that much out.`);
      }

      await tx.enoughAccount.update({
        where: { id: account.id },
        data: { availableBalanceKobo: { increment: netKobo } },
      });

      await tx.enoughPurposeLockBreakEvent.create({
        data: { enoughAccountId: account.id, purposeId, amountKobo, feeKobo, netKobo },
      });
    });

    const [refreshedPurpose, refreshedAccount] = await Promise.all([
      this.prisma.enoughPurpose.findUniqueOrThrow({ where: { id: purposeId } }),
      this.prisma.enoughAccount.findUniqueOrThrow({ where: { id: account.id } }),
    ]);
    const locked = await this.lockedKoboByPurpose([purposeId]);

    return {
      purpose: this.toView(refreshedPurpose, locked[purposeId] ?? BigInt(0)),
      availableBalanceKobo: refreshedAccount.availableBalanceKobo.toString(),
      amountKobo: amountKobo.toString(),
      feeKobo: feeKobo.toString(),
      netKobo: netKobo.toString(),
    };
  }
}
