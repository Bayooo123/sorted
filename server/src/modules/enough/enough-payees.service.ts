import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { BACHS_PAYOUT_PORT, BachsPayoutPort, PayeeView, ResolvedAccount } from './enough.interface';

/**
 * Design's "Payees" screen — explicit, named, persistent saved recipients,
 * separate from the "recent recipients from real payment history" the web
 * clients derive instead (see enough-pwa.html's own doc comment on that
 * choice). A payee is created either explicitly (addPayee) or automatically
 * the moment a real payment actually succeeds (recordFromPayment, called by
 * EnoughPaymentsService) — never on mere initiation, matching the design's
 * own "X saved to your payees" copy on the success screen, not the
 * confirm-before-sending one.
 *
 * Uses BACHS_PAYOUT_PORT (the switchable per-account-provider port, same
 * one EnoughPaymentsService.resolveAccount/listBanks use for the
 * pre-payment confirm step) rather than SETTLEMENT_PAYOUT_PORT — resolving
 * a recipient's name is a read-only bank lookup, not a money movement, so
 * it doesn't need to go through the fixed settlement rail the way an
 * actual payout does.
 */
@Injectable()
export class EnoughPayeesService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(BACHS_PAYOUT_PORT) private readonly bachs: BachsPayoutPort,
  ) {}

  private async requireAccount(userId: string) {
    const account = await this.prisma.enoughAccount.findUnique({ where: { userId } });
    if (!account) throw new NotFoundException('Open your Enough account first.');
    return account;
  }

  private toView(p: { id: string; bankCode: string; bankName: string | null; accountNumber: string; accountName: string; lastUsedAt: Date }): PayeeView {
    return {
      id: p.id,
      bankCode: p.bankCode,
      bankName: p.bankName,
      accountNumber: p.accountNumber,
      accountName: p.accountName,
      lastUsedAt: p.lastUsedAt.toISOString(),
    };
  }

  async listPayees(userId: string): Promise<PayeeView[]> {
    const account = await this.requireAccount(userId);
    const payees = await this.prisma.enoughPayee.findMany({
      where: { enoughAccountId: account.id },
      orderBy: { lastUsedAt: 'desc' },
    });
    return payees.map((p) => this.toView(p));
  }

  async addPayee(userId: string, bankCode: string, accountNumber: string): Promise<PayeeView> {
    const account = await this.requireAccount(userId);

    // Resolved server-side, same as EnoughPaymentsService.resolveAccount —
    // never trusts a client-supplied name.
    let resolved: ResolvedAccount;
    try {
      resolved = await this.bachs.resolveAccount(bankCode, accountNumber);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Couldn't resolve that account — check the bank and account number.");
    }
    const bank = (await this.bachs.listBanks()).find((b) => b.code === bankCode);

    const payee = await this.prisma.enoughPayee.upsert({
      where: { enoughAccountId_bankCode_accountNumber: { enoughAccountId: account.id, bankCode, accountNumber } },
      create: { enoughAccountId: account.id, bankCode, bankName: bank?.name ?? null, accountNumber, accountName: resolved.accountName },
      update: { accountName: resolved.accountName, bankName: bank?.name ?? null, lastUsedAt: new Date() },
    });
    return this.toView(payee);
  }

  async removePayee(userId: string, payeeId: string): Promise<void> {
    const account = await this.requireAccount(userId);
    const payee = await this.prisma.enoughPayee.findUnique({ where: { id: payeeId } });
    if (!payee || payee.enoughAccountId !== account.id) throw new NotFoundException('Payee not found.');
    await this.prisma.enoughPayee.delete({ where: { id: payeeId } });
  }

  /** Called by EnoughPaymentsService only once a payment actually reaches 'completed' — see this class's own doc comment. */
  async recordFromPayment(enoughAccountId: string, bankCode: string, bankName: string | null, accountNumber: string, accountName: string): Promise<void> {
    await this.prisma.enoughPayee.upsert({
      where: { enoughAccountId_bankCode_accountNumber: { enoughAccountId, bankCode, accountNumber } },
      create: { enoughAccountId, bankCode, bankName, accountNumber, accountName },
      update: { accountName, bankName, lastUsedAt: new Date() },
    });
  }
}
