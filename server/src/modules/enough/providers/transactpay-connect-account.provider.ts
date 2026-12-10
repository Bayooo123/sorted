import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { BachsConnectAccountPort, CapabilityCheckResult, VirtualAccountResult } from '../enough.interface';
import { transactPayEncrypt } from './transactpay-rsa.util';

const TRANSACTPAY_BASE_URL_DEFAULT = 'https://payment-api-service.transactpay.ai';

/**
 * PLAN.md "TransactPay integration" — a fourth ENOUGH_PROVIDER_KEY option,
 * and (per an explicit product decision 2026-11-29) now the DEFAULT for
 * new signups, replacing Paga — see enough.module.ts's two DI factories
 * and SETTLEMENT_PAYOUT_PORT's own doc comment. Built from TransactPay's
 * real published docs (transactpay.readme.io, pasted into chat
 * 2026-11-29): Introduction, Virtual Account Generation (+ its "Get
 * Virtual Account Details with Alias" and "Funding Details" siblings),
 * Authentication, and Webhooks.
 *
 * Structurally like Paga/Nomba, not Bachs: one call both creates the
 * account and returns its real bank account number — no separate
 * "connected account, then verify identity" step, no capability-under-
 * review wait, and (unlike every other provider here) no BVN/
 * representative submission is documented at all for TransactPay's
 * Virtual Account Generation endpoint. createAccount does the real work;
 * submitRepresentative is the no-op, same reasoning as
 * PagaConnectAccountProvider's own doc comment.
 *
 * The id this returns (and stores as EnoughAccount.bachsAccountId) is a
 * `Reference`/`Alias` WE generate, not TransactPay's own accountNumber —
 * unlike Paga. Deliberate: Virtual Account Generation's own docs say the
 * `Reference` passed at creation "is to be returned as accountReference
 * on callbacks", and the Webhooks page's "Reserved Account Funding"
 * sample payload confirms it (its `accountReference` field). Using the
 * SAME string as both `Alias` and `Reference` means one stored value both
 * matches every future funding webhook AND can re-fetch the account's
 * live details any time via "Get Virtual Account Details with Alias"
 * (ensureVirtualAccount, below) — no second column needed.
 *
 * UNRESOLVED, flagged rather than guessed at: TransactPay's docs show NO
 * webhook signature/HMAC of any kind (contrast Paga's x-paga-hash-v3,
 * Nomba's own signature header) — verifyWebhook below can only confirm
 * the body is well-formed JSON, never that it genuinely came from
 * TransactPay. Because a forged "Reserved Account Funding" webhook would
 * otherwise manufacture free money, TransactPayWebhookController does NOT
 * trust this payload's own amount/account directly — it re-fetches the
 * authoritative record via confirmFunding (Secret Key, GET
 * /payment/transaction-details/{sessionId}) and only credits the account
 * based on THAT response. CONFIRM WITH TRANSACTPAY SUPPORT whether an
 * undocumented signature header actually exists before relying on this at
 * real volume — this reconciliation step is a compensating control, not a
 * substitute for one if TransactPay does have a signing mechanism.
 *
 * Never run against TransactPay's sandbox from this environment (no
 * network access here) — test end to end in sandbox before relying on
 * this with real money, same caveat as every first-pass provider
 * integration in this codebase. The RSA key-decoding scheme in
 * transactpay-rsa.util.ts is reverse-engineered from sample code, not
 * prose — double-check it decodes your account's real Encryption Key
 * before anything else.
 */
@Injectable()
export class TransactPayConnectAccountProvider implements BachsConnectAccountPort {
  private readonly logger = new Logger(TransactPayConnectAccountProvider.name);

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
   * Real work happens here, not in submitRepresentative — see this
   * class's doc comment. The alias/reference is OUR organization-chosen
   * string, generated fresh and reused as both TransactPay's `Alias` and
   * `Reference` — see this class's doc comment on why.
   */
  async createAccount(input: { contactEmail: string; displayName: string; firstName: string; lastName: string; bvn: string }): Promise<string> {
    const creds = this.credentials();
    if (!creds) {
      throw new Error('TransactPay not configured (missing TRANSACTPAY_PUBLIC_KEY/TRANSACTPAY_SECRET_KEY/TRANSACTPAY_ENCRYPTION_KEY)');
    }
    const alias = `enough_${randomUUID()}`;
    const encrypted = transactPayEncrypt({ Alias: alias, Narration: 'Enough deposit account', Reference: alias }, creds.encryptionKey);

    let response: Response;
    try {
      response = await fetch(`${creds.baseUrl}/payment/virtual-account/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'api-key': creds.publicKey, encryption: 'RSA' },
        body: JSON.stringify(encrypted),
      });
    } catch (err) {
      throw new Error(`TransactPay virtual-account/generate request failed: ${err instanceof Error ? err.message : err}`);
    }
    const json = (await response.json().catch(() => null)) as { status?: boolean; message?: string; accountNumber?: string } | null;
    if (!response.ok || !json?.status || !json.accountNumber) {
      this.logger.warn(`TransactPay virtual-account/generate failed: ${response.status} ${json?.message ?? ''}`);
      throw new Error(
        json?.message ? `TransactPay account creation failed: ${json.message}` : 'TransactPay account creation failed or TransactPay is not configured — see server logs',
      );
    }
    return alias;
  }

  /** No-op — real creation already happened in createAccount, see this class's doc comment. */
  async submitRepresentative(): Promise<void> {
    return;
  }

  /** No separate capability to poll — creation is synchronous, same reasoning as Paga/Nomba's own checkCapability. */
  async checkCapability(): Promise<CapabilityCheckResult> {
    return { status: 'active', detail: null };
  }

  /**
   * Re-fetches via "Get Virtual Account Details with Alias" rather than
   * trusting createAccount's own response cached anywhere — matches this
   * port's existing self-heal pattern (EnoughAccountsService.getAccountView
   * retries this on read if capability is active but no virtual account
   * number is stored yet).
   */
  async ensureVirtualAccount(accountId: string): Promise<VirtualAccountResult | null> {
    const creds = this.credentials();
    if (!creds) return null;
    let response: Response;
    try {
      response = await fetch(`${creds.baseUrl}/payment/account-details?alias=${encodeURIComponent(accountId)}`, {
        method: 'GET',
        headers: { 'api-key': creds.secretKey },
      });
    } catch (err) {
      this.logger.warn(`TransactPay account-details request failed: ${err instanceof Error ? err.message : err}`);
      return null;
    }
    const json = (await response.json().catch(() => null)) as { status?: boolean; data?: { accountNumber?: string; bankName?: string } } | null;
    if (!response.ok || !json?.status || !json.data?.accountNumber) return null;
    return { id: accountId, accountNumber: json.data.accountNumber, bankName: json.data.bankName ?? 'TransactPay', bankCode: null };
  }

  /** No-op — no separate transfers capability to request; see this class's doc comment. */
  async requestTransfersCapability(): Promise<void> {
    return;
  }

  /**
   * Confirms a "Reserved Account Funding" webhook's sessionId against
   * TransactPay's own authoritative record before anything credits a
   * balance — see this class's doc comment on why (no webhook signature
   * is documented). Returns null for anything that isn't a confirmed,
   * successful funding tied to one of our own accountReferences —
   * TransactPayWebhookController treats that as "don't credit", not as an
   * error to retry differently.
   */
  async confirmFunding(sessionId: string): Promise<{ accountReference: string; amountKobo: bigint; chargeId: string } | null> {
    const creds = this.credentials();
    if (!creds) {
      this.logger.warn('TransactPay transaction-details skipped — TransactPay not configured (missing TRANSACTPAY_PUBLIC_KEY/TRANSACTPAY_SECRET_KEY/TRANSACTPAY_ENCRYPTION_KEY)');
      return null;
    }
    let response: Response;
    let rawText: string;
    try {
      // Confirmed live 2026-12-10: secretKey here returns HTTP 401
      // (PGW-ERRORCODE-E3D47BF1E63D4782B1E8607BD8F38EF2). TransactPay's own
      // "Get VA Funding Details" doc page doesn't list required headers for
      // this endpoint at all (empty parameters array, unlike every other
      // documented endpoint) — trying publicKey instead, since the rest of
      // this file's endpoints split roughly along "POST/create ->
      // publicKey" vs "GET/query -> secretKey" and this one broke that
      // pattern. CONFIRM WITH TRANSACTPAY SUPPORT if this also 401s.
      response = await fetch(`${creds.baseUrl}/payment/transaction-details/${encodeURIComponent(sessionId)}`, {
        method: 'GET',
        headers: { 'api-key': creds.publicKey },
      });
      rawText = await response.text();
    } catch (err) {
      this.logger.warn(`TransactPay transaction-details request failed: ${err instanceof Error ? err.message : err}`);
      return null;
    }
    const json = (() => {
      try {
        return JSON.parse(rawText) as {
          status?: boolean;
          data?: { status?: string; accountReference?: string; totalAmountCharged?: number; paymentReference?: string; sessionId?: string };
        };
      } catch {
        return null;
      }
    })();
    const data = json?.data;
    if (!response.ok || !json?.status || !data || data.status !== 'Successful' || !data.accountReference || data.totalAmountCharged == null) {
      // Previously a silent null — this is the one branch that was
      // genuinely unobservable from logs, confirmed live 2026-12-10
      // (manually reconciling a missed deposit via the admin endpoint
      // returned {credited:false} with no way to tell why).
      this.logger.warn(
        `TransactPay transaction-details did not reconcile for sessionId ${sessionId} — HTTP ${response.status}, body: ${rawText.slice(0, 500)}`,
      );
      return null;
    }
    return {
      accountReference: data.accountReference,
      amountKobo: BigInt(Math.round(data.totalAmountCharged * 100)),
      chargeId: data.paymentReference || data.sessionId || sessionId,
    };
  }

  /**
   * TransactPay documents no webhook signature at all (see this class's
   * doc comment) — this can only confirm the body parses as JSON, never
   * that it genuinely came from TransactPay. The real trust boundary for
   * deposits is confirmFunding, called from TransactPayWebhookController
   * before crediting anything; this method exists only to satisfy the
   * shared BachsConnectAccountPort shape.
   */
  verifyWebhook(rawBody: Buffer, _headers: Record<string, string>): { valid: boolean; payload: unknown } {
    try {
      return { valid: true, payload: JSON.parse(rawBody.toString('utf8')) };
    } catch {
      return { valid: false, payload: null };
    }
  }
}
