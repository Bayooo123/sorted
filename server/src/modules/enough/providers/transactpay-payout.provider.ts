import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ProxyAgent } from 'undici';
import { BachsPayoutPort, BankOption, ResolvedAccount } from '../enough.interface';
import { transactPayEncrypt } from './transactpay-rsa.util';
import { PaystackProvider } from '../../payments/providers/paystack.provider';

const TRANSACTPAY_BASE_URL_DEFAULT = 'https://payment-api-service.transactpay.ai';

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
 * listBanks AND resolveAccount both go through PaystackProvider rather
 * than TransactPay's own API, for two separate reasons:
 *
 * - listBanks: TransactPay's docs never document a list-banks endpoint
 *   the way Nomba/Paga each have one, but their own docs call bankCode a
 *   "6 digit NIP Bank Code" — a NATIONALLY STANDARDIZED code (NIBSS), not
 *   proprietary to TransactPay (unlike Paga's own opaque bank UUIDs) — so
 *   any reliable NIP bank-code source works, and PaystackProvider already
 *   has one. Codes are left-zero-padded to 6 digits to match TransactPay's
 *   documented format exactly — confirmed against their own sample:
 *   "000033" is United Bank For Africa's plain code "033" padded out.
 *   rawCodeByPadded (in the bank-list cache) keeps the original Paystack
 *   code recoverable, since resolveAccount needs to hand Paystack back
 *   its own native format, not the padded one.
 *
 * - resolveAccount: switched from TransactPay's own /payout/name-enquiry
 *   after confirming LIVE (not sandbox) that it rejects every bank code
 *   tried — a sentinel e-wallet code (OPay, "999992") AND a mainstream
 *   NIBSS bank's real code (Access Bank, padded "000044") both got back
 *   the identical `{"statusCode":"99","message":"RS:Invalid bank
 *   selected"}`. The same error regardless of a completely different,
 *   valid bank code points at a gate earlier in TransactPay's own
 *   pipeline (payouts not fully activated for this merchant, most likely)
 *   rather than a real per-bank validation failure — flagged for
 *   TransactPay support, not something guessed around here. This does NOT
 *   confirm /payout/initiate (createWithdrawal, below) will succeed even
 *   once an account resolves correctly via Paystack — that's a SEPARATE
 *   TransactPay call carrying the same bankCode, genuinely untested since
 *   resolveAccount has never gotten far enough to reach it.
 *
 * PaystackProvider (src/modules/payments/providers/paystack.provider.ts)
 * is the only place in this codebase permitted to call Paystack's API —
 * see that file's own top comment — so this class never calls Paystack
 * directly, only through it. No money is ever processed through
 * Paystack via this path; it's a read-only bank-code/account-name lookup.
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
 *
 * TRANSACTPAY_PROXY_URL (optional, falls back to FIXIE_URL): TransactPay's
 * Payouts API only allows calls from an allowlisted IP ("Allowable IPs
 * not found. Contact Support." — confirmed live, every /payout/initiate
 * call, regardless of amount/bank/account), and they only support a
 * single /32, never a domain or CIDR range. Vercel serverless functions
 * have no single fixed outbound IP without the paid Static IP add-on, so
 * instead this routes only the two Payouts calls below (createWithdrawal,
 * confirmPayoutStatus) through an external forward proxy with a stable
 * IP — that proxy's IP is what actually gets whitelisted with
 * TransactPay, not anything Vercel assigns. Falling back to FIXIE_URL
 * (set automatically by the Fixie add-on, whose static IP was whitelisted
 * with TransactPay 2026-12-03) means no secret has to be duplicated
 * across two env vars — TRANSACTPAY_PROXY_URL only needs setting
 * explicitly to point this at a different proxy than Fixie. Unset (and no
 * FIXIE_URL either), both calls go out directly exactly as before.
 * Virtual Account Generation (TransactPayConnectAccountProvider) is NOT
 * gated by this allowlist (confirmed working live without it) and
 * deliberately isn't proxied.
 */
@Injectable()
export class TransactPayPayoutProvider implements BachsPayoutPort {
  private readonly logger = new Logger(TransactPayPayoutProvider.name);
  private cachedBanks: { banks: BankOption[]; rawCodeByPadded: Map<string, string>; fetchedAt: number } | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly paystack: PaystackProvider,
  ) {}

  private credentials() {
    const baseUrl = (this.config.get<string>('TRANSACTPAY_API_BASE_URL') || TRANSACTPAY_BASE_URL_DEFAULT).replace(/\/+$/, '');
    const publicKey = this.config.get<string>('TRANSACTPAY_PUBLIC_KEY');
    const secretKey = this.config.get<string>('TRANSACTPAY_SECRET_KEY');
    const encryptionKey = this.config.get<string>('TRANSACTPAY_ENCRYPTION_KEY');
    if (!publicKey || !secretKey || !encryptionKey) return null;
    return { baseUrl, publicKey, secretKey, encryptionKey };
  }

  /**
   * See this class's doc comment on TRANSACTPAY_PROXY_URL. Expected form:
   * http://user:pass@host:port (Basic Auth baked into the URL — that's
   * how the proxy itself tells our traffic apart from random abuse of its
   * open port). Returns undefined (no dispatcher override, i.e. direct
   * connection) when neither env var is set, so this is a no-op until
   * one of them exists.
   */
  private proxyDispatcher(): ProxyAgent | undefined {
    const proxyUrl = this.config.get<string>('TRANSACTPAY_PROXY_URL') ?? this.config.get<string>('FIXIE_URL');
    if (!proxyUrl) return undefined;
    return new ProxyAgent(proxyUrl);
  }

  /**
   * Backs both listBanks and resolveAccount below with one shared cache —
   * see listBanks' doc comment. Never returns null: falls back to the
   * stale cache (or an empty map, if there's never been one) on a failed
   * Paystack call, same "degrade, don't throw" pattern as every other
   * provider's listBanks caching in this codebase.
   */
  private async ensureBankCache(forceRefresh = false): Promise<{ banks: BankOption[]; rawCodeByPadded: Map<string, string> }> {
    const ONE_HOUR_MS = 60 * 60 * 1000;
    const existing = this.cachedBanks;
    if (!forceRefresh && existing && Date.now() - existing.fetchedAt < ONE_HOUR_MS) {
      return existing;
    }
    let paystackBanks: { name: string; code: string }[];
    try {
      paystackBanks = await this.paystack.listBanks();
    } catch (err) {
      this.logger.warn(`Paystack bank-list lookup failed: ${err instanceof Error ? err.message : err}`);
      return existing ?? { banks: [], rawCodeByPadded: new Map() };
    }
    const rawCodeByPadded = new Map<string, string>();
    const banks: BankOption[] = paystackBanks.map((b) => {
      const padded = b.code.padStart(6, '0');
      rawCodeByPadded.set(padded, b.code);
      return { name: b.name, code: padded };
    });
    const fresh = { banks, rawCodeByPadded, fetchedAt: Date.now() };
    this.cachedBanks = fresh;
    return fresh;
  }

  /**
   * See this class's doc comment — goes through PaystackProvider.listBanks,
   * never Paystack's API directly. Codes come back zero-padded to 6
   * digits for TransactPay's own format; ensureBankCache's rawCodeByPadded
   * keeps the original Paystack code so resolveAccount can hand it back in
   * the form Paystack itself expects. Cached for an hour, same pattern as
   * every other provider's listBanks in this codebase.
   */
  async listBanks(): Promise<BankOption[]> {
    return (await this.ensureBankCache()).banks;
  }

  /**
   * See this class's doc comment on why this goes through
   * PaystackProvider.resolveAccount rather than TransactPay's own
   * /payout/name-enquiry (confirmed broken live). bankCode arrives here
   * in the TransactPay-padded 6-digit form this class itself handed out
   * via listBanks — translated back to Paystack's own native code via
   * ensureBankCache's map before calling Paystack, since Paystack doesn't
   * recognize the padded form. Forces a fresh cache fetch if the mapping
   * isn't found (e.g. it expired between listing banks and resolving
   * one), rather than guessing at how to un-pad it.
   */
  async resolveAccount(bankCode: string, accountNumber: string): Promise<ResolvedAccount> {
    let { rawCodeByPadded } = await this.ensureBankCache();
    let rawCode = rawCodeByPadded.get(bankCode);
    if (!rawCode) {
      ({ rawCodeByPadded } = await this.ensureBankCache(true));
      rawCode = rawCodeByPadded.get(bankCode);
    }
    if (!rawCode) {
      this.logger.warn(`No Paystack bank found for TransactPay-padded code ${bankCode} — passing it through as-is, which Paystack may not recognize.`);
    }
    try {
      const resolved = await this.paystack.resolveAccount(rawCode ?? bankCode, accountNumber);
      if (!resolved.accountName) {
        throw new Error("Couldn't resolve that account — check the bank and account number.");
      }
      return { accountName: resolved.accountName, accountNumber: resolved.accountNumber };
    } catch (err) {
      this.logger.warn(`Paystack account-resolve failed for bankCode=${bankCode} (raw ${rawCode ?? bankCode}): ${err instanceof Error ? err.message : err}`);
      throw new Error("Couldn't resolve that account — check the bank and account number.");
    }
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
        dispatcher: this.proxyDispatcher(),
      } as RequestInit);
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
        dispatcher: this.proxyDispatcher(),
      } as RequestInit);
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
