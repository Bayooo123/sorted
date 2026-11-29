import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BachsPayoutPort, BankOption, ResolvedAccount } from '../enough.interface';
import { transactPayEncrypt } from './transactpay-rsa.util';

const TRANSACTPAY_BASE_URL_DEFAULT = 'https://payment-api-service.transactpay.ai';
const PAYSTACK_BANK_LIST_URL = 'https://api.paystack.co/bank?country=nigeria';

/**
 * PLAN.md "TransactPay integration" — Payouts API, confirmed against
 * TransactPay's real published docs (transactpay.readme.io, pasted into
 * chat 2026-11-29): the Payouts page (Name Enquiry / Initiate Payout /
 * Payload Status) and the Webhooks page's "Payout Webhook" sample.
 *
 * pullToPlatform is a no-op, same reasoning as Paga/Nomba's own: nothing
 * in TransactPay's docs describes a per-user connected-sub-account with
 * its own isolated balance — Payouts draws from the one main merchant
 * balance, the same balance Virtual Account Generation's deposits land
 * in, so there's nothing to pull up first.
 *
 * listBanks has NO confirmed TransactPay endpoint — the Payouts page's
 * NGN examples reference bank codes (e.g. "000033") inline but never
 * document a list-banks call the way Nomba/Paga each have one. Resolved
 * without guessing at a TransactPay URL: their own docs call bankCode a
 * "6 digit NIP Bank Code" — a NATIONALLY STANDARDIZED code (NIBSS),
 * confirmed not proprietary to TransactPay (unlike Paga's own opaque bank
 * UUIDs) — so this instead calls Paystack's public, unauthenticated List
 * Banks endpoint (https://api.paystack.co/bank?country=nigeria, confirmed
 * live with no API key needed 2026-11-29) purely as a NIP bank-code
 * reference lookup. No money is ever processed through Paystack. Codes
 * are left-zero-padded to 6 digits to match TransactPay's own documented
 * format exactly — confirmed against their own sample: "000033" is
 * United Bank For Africa's plain code "033" padded out.
 *
 * Same unresolved webhook-signature gap as
 * TransactPayConnectAccountProvider — see its doc comment. Specifically
 * for payouts, the highest-value forgery is a fake "payout failed"
 * webhook for a withdrawal that actually succeeded, since
 * EnoughPaymentsService.handlePayoutWebhook credits the user's balance
 * back on failure — a forged one would manufacture a double-spend (money
 * leaves via the real bank transfer AND gets refunded on our side).
 * confirmPayoutStatus below exists specifically so handlePayoutWebhook can
 * reconcile a claimed failure against TransactPay's own /payout/requery
 * record before crediting anything back — see that method's call site.
 */
@Injectable()
export class TransactPayPayoutProvider implements BachsPayoutPort {
  private readonly logger = new Logger(TransactPayPayoutProvider.name);
  private cachedBanks: { banks: BankOption[]; fetchedAt: number } | null = null;

  constructor(private readonly config: ConfigService) {}

  private credentials() {
    const baseUrl = (this.config.get<string>('TRANSACTPAY_API_BASE_URL') || TRANSACTPAY_BASE_URL_DEFAULT).replace(/\/+$/, '');
    const publicKey = this.config.get<string>('TRANSACTPAY_PUBLIC_KEY');
    const secretKey = this.config.get<string>('TRANSACTPAY_SECRET_KEY');
    const encryptionKey = this.config.get<string>('TRANSACTPAY_ENCRYPTION_KEY');
    if (!publicKey || !secretKey || !encryptionKey) return null;
    return { baseUrl, publicKey, secretKey, encryptionKey };
  }

  /**
   * See this class's doc comment — no TransactPay endpoint needed here,
   * since the bankCode it wants is a standard NIP code. Pulled from
   * Paystack's public bank-list endpoint (no API key, no money ever
   * processed through Paystack), cached for an hour same as every other
   * provider's listBanks in this codebase. Filters to NGN, transfer-
   * capable entries only — this codebase's payouts are always NGN (see
   * createWithdrawal's hardcoded creditCurrency/debitCurrency below) and
   * a bank that can't receive NIP transfers is useless here regardless of
   * its code being listed.
   */
  async listBanks(): Promise<BankOption[]> {
    const ONE_HOUR_MS = 60 * 60 * 1000;
    if (this.cachedBanks && Date.now() - this.cachedBanks.fetchedAt < ONE_HOUR_MS) {
      return this.cachedBanks.banks;
    }
    let response: Response;
    try {
      response = await fetch(PAYSTACK_BANK_LIST_URL);
    } catch (err) {
      this.logger.warn(`Paystack bank-list request failed: ${err instanceof Error ? err.message : err}`);
      return this.cachedBanks?.banks ?? [];
    }
    const json = (await response.json().catch(() => null)) as {
      status?: boolean;
      data?: { name?: string; code?: string; currency?: string; supports_transfer?: boolean }[];
    } | null;
    if (!response.ok || !json?.status || !json.data) {
      this.logger.warn(`Paystack bank-list request failed: ${response.status} ${response.statusText}`);
      return this.cachedBanks?.banks ?? [];
    }
    const banks: BankOption[] = json.data
      .filter((b) => b.currency === 'NGN' && b.supports_transfer && b.code && b.name)
      .map((b) => ({ name: b.name as string, code: (b.code as string).padStart(6, '0') }));
    if (banks.length > 0) this.cachedBanks = { banks, fetchedAt: Date.now() };
    return banks;
  }

  async resolveAccount(bankCode: string, accountNumber: string): Promise<ResolvedAccount> {
    const creds = this.credentials();
    if (!creds) throw new Error('TransactPay not configured (missing TRANSACTPAY_PUBLIC_KEY/TRANSACTPAY_SECRET_KEY/TRANSACTPAY_ENCRYPTION_KEY)');
    const encrypted = transactPayEncrypt({ bankCode, accountNumber }, creds.encryptionKey);
    let response: Response;
    let rawText: string;
    try {
      response = await fetch(`${creds.baseUrl}/payout/name-enquiry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'api-key': creds.publicKey, encryption: 'RSA' },
        body: JSON.stringify(encrypted),
      });
      rawText = await response.text();
    } catch (err) {
      this.logger.warn(`TransactPay name-enquiry request failed before a response came back: ${err instanceof Error ? err.message : err}`);
      throw new Error(`TransactPay name-enquiry request failed: ${err instanceof Error ? err.message : err}`);
    }
    const json = (() => {
      try {
        return JSON.parse(rawText) as { accountName?: string; accountNumber?: string; message?: string; data?: { accountName?: string; accountNumber?: string } };
      } catch {
        return null;
      }
    })();
    // Doc sample shows a flat response, but every other TransactPay
    // endpoint wraps its payload in "data" — checking both rather than
    // assuming the sample is exhaustive, now that this is logged either
    // way if neither shape has what's needed.
    const accountName = json?.accountName ?? json?.data?.accountName;
    const resolvedAccountNumber = json?.accountNumber ?? json?.data?.accountNumber;
    if (!response.ok || !accountName) {
      this.logger.warn(
        `TransactPay name-enquiry did not resolve bankCode=${bankCode} — HTTP ${response.status}, body: ${rawText.slice(0, 500)}`,
      );
      throw new Error(
        json?.message ? `Couldn't resolve that account: ${json.message}` : "Couldn't resolve that account — check the bank and account number.",
      );
    }
    return { accountName, accountNumber: resolvedAccountNumber ?? accountNumber };
  }

  /** No-op — see this class's doc comment on why TransactPay needs no pull-to-platform step. */
  async pullToPlatform(): Promise<string> {
    return 'transactpay-no-pull-needed';
  }

  async createWithdrawal(input: {
    bankCode: string;
    accountNumber: string;
    accountName: string;
    amountKobo: bigint;
    reference: string;
    email: string;
  }): Promise<{ withdrawalId: string; status: string }> {
    const creds = this.credentials();
    if (!creds) throw new Error('TransactPay not configured (missing TRANSACTPAY_PUBLIC_KEY/TRANSACTPAY_SECRET_KEY/TRANSACTPAY_ENCRYPTION_KEY)');
    const amountNaira = Number(input.amountKobo) / 100;
    const encrypted = transactPayEncrypt(
      {
        payoutDetails: [
          {
            clientReference: input.reference,
            accountNumber: input.accountNumber,
            bankCode: input.bankCode,
            amount: amountNaira,
            description: 'Sorted Enough payout',
            accountName: input.accountName,
            creditCurrency: 'NGN',
            debitCurrency: 'NGN',
          },
        ],
      },
      creds.encryptionKey,
    );
    let response: Response;
    let rawText: string;
    try {
      response = await fetch(`${creds.baseUrl}/payout/initiate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'api-key': creds.publicKey, encryption: 'RSA' },
        body: JSON.stringify(encrypted),
      });
      rawText = await response.text();
    } catch (err) {
      this.logger.warn(`TransactPay payout/initiate request failed before a response came back: ${err instanceof Error ? err.message : err}`);
      throw new Error(`TransactPay payout/initiate request failed: ${err instanceof Error ? err.message : err}`);
    }
    const json = (() => {
      try {
        return JSON.parse(rawText) as { status?: string; statusCode?: string; message?: string; data?: { payoutReference?: string }[] };
      } catch {
        return null;
      }
    })();
    const payoutReference = json?.data?.[0]?.payoutReference;
    if (!response.ok || json?.statusCode !== '00' || !payoutReference) {
      this.logger.warn(`TransactPay payout/initiate failed for reference ${input.reference} — HTTP ${response.status}, body: ${rawText.slice(0, 500)}`);
      throw new Error(json?.message ? `TransactPay payout failed: ${json.message}` : 'TransactPay payout failed or TransactPay is not configured — see server logs');
    }
    // "has been logged for processing" per TransactPay's own sample
    // response — never 'completed' here, unlike Paga's synchronous
    // depositToBank. The Payout Webhook (see TransactPayWebhookController)
    // or /payout/requery resolves the final status; EnoughPaymentsService.
    // initiatePayment correctly leaves the row 'processing' for anything
    // other than a literal 'completed' status.
    return { withdrawalId: payoutReference, status: 'PENDING' };
  }

  /**
   * Confirms a payout's real status via /payout/requery before trusting a
   * webhook's claim — see this class's doc comment on why this matters
   * most for a claimed "failed" (which credits the user's balance back).
   * clientReference is OUR reference (EnoughPaymentEvent.id, the same
   * value passed as createWithdrawal's `reference`) — not the
   * payoutReference a webhook carries. Returns null if TransactPay's own
   * record doesn't corroborate a terminal state yet.
   */
  async confirmPayoutStatus(clientReference: string): Promise<{ succeeded: boolean; failureReason: string | null } | null> {
    const creds = this.credentials();
    if (!creds) return null;
    let response: Response;
    try {
      response = await fetch(`${creds.baseUrl}/payout/requery?clientReference=${encodeURIComponent(clientReference)}`, {
        method: 'GET',
        headers: { 'api-key': creds.secretKey },
      });
    } catch (err) {
      this.logger.warn(`TransactPay payout/requery request failed: ${err instanceof Error ? err.message : err}`);
      return null;
    }
    const json = (await response.json().catch(() => null)) as { status?: boolean; data?: { status?: string; responseMessage?: string } } | null;
    const status = json?.data?.status;
    if (!response.ok || !json?.status || !status) return null;
    if (status === 'Successful') return { succeeded: true, failureReason: null };
    if (status === 'Failed') return { succeeded: false, failureReason: json?.data?.responseMessage ?? 'Payout failed at the bank.' };
    return null; // Still pending/unknown — don't resolve either way yet.
  }

  /**
   * Same gap as TransactPayConnectAccountProvider.verifyWebhook — no
   * signature is documented, so this can only confirm the body is
   * well-formed JSON. See this class's doc comment.
   */
  verifyWebhook(rawBody: Buffer, _headers: Record<string, string>): { valid: boolean; payload: unknown } {
    try {
      return { valid: true, payload: JSON.parse(rawBody.toString('utf8')) };
    } catch {
      return { valid: false, payload: null };
    }
  }
}
