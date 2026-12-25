/**
 * PLAN.md "Enough: Bachs Connect account per signup" — Enough's own account/
 * verification/deposit layer. Does NOT model "purposes" (Rent, Food, etc.)
 * — that's a separate, not-yet-designed feature; this is just "does this
 * user have a working Bachs virtual account, and what's arrived in it."
 */
import { KycDocumentTypeValue } from '../identity/kyc-document-type';

/** Mirrors Bachs' own capability.status values exactly — see /connect/capabilities. */
export type EnoughCapabilityStatus = 'unrequested' | 'restricted' | 'pending' | 'active' | 'unsupported';

/** See the Prisma enum's own doc comment — governs transferBetweenPurposes' fee/delay. */
export type EnoughStrictnessLevel = 'beginner' | 'intermediate' | 'hardcore';

export interface EnoughAccountView {
  status: EnoughCapabilityStatus;
  /** Human-readable reason when not active (Bachs' status_details[].message) — null once active. */
  statusDetail: string | null;
  /** The name senders see in their banking app — null until the account exists. */
  accountName: string | null;
  virtualAccountNumber: string | null;
  bankName: string | null;
  bankCode: string | null;
  /** Running total of confirmed deposits, in kobo — not a full ledger. */
  availableBalanceKobo: string;
  /** Whether a transaction PIN has been set — never the PIN or its hash. */
  hasTransactionPin: boolean;
  /** Free-text "describe yourself" — input to EnoughPlanService.generatePlan. Null until saved. */
  description: string | null;
  strictnessLevel: EnoughStrictnessLevel;
  /** Null when not locked (always true for beginner) — otherwise the level can't change again until this date. */
  strictnessLockedUntil: string | null;
  /** Day of the month (1-31) the user gets paid — null until set. */
  paydayDayOfMonth: number | null;
  /** Expected income per pay period, in kobo — null until set. */
  incomeKobo: string | null;
  /** Derived from paydayDayOfMonth relative to now — null whenever that is. See EnoughAccountsService.nextPaydayFrom. */
  nextPaydayAt: string | null;
}

/**
 * PLAN.md "TransactPay integration" — one row of
 * EnoughAccountsService.getProviderAudit's admin-only report: does this
 * account have a working virtual account, and with which provider/bank.
 * Built to answer "which existing accounts still need migrating onto
 * TransactPay" without guessing — read straight from this module's own
 * table, no provider API calls.
 */
export interface ProviderAuditRow {
  userId: string;
  email: string | null;
  provider: string;
  capabilityStatus: EnoughCapabilityStatus;
  /** True only once BOTH capabilityStatus is 'active' AND a real account number has been read back. */
  hasVirtualAccount: boolean;
  virtualAccountNumber: string | null;
  virtualAccountBankName: string | null;
  virtualAccountBankCode: string | null;
  availableBalanceKobo: string;
  createdAt: string;
}

export interface ProviderAuditSummary {
  totalAccounts: number;
  /** Count of accounts per `provider` value ('bachs' | 'nomba' | 'paga' | 'transactpay'). */
  byProvider: Record<string, number>;
  /** Accounts where capabilityStatus is 'active' but virtualAccountNumber is still null — stuck, not just pending. */
  activeWithoutVirtualAccount: number;
  withoutVirtualAccount: number;
}

export interface ProviderAuditResult {
  /** Always computed over every account, never just the current page below. */
  summary: ProviderAuditSummary;
  accounts: ProviderAuditRow[];
  page: number;
  limit: number;
  hasMore: boolean;
}

/** One suggested (or applied) purpose + its share of income — see EnoughPlanService. */
export interface PlanPurpose {
  name: string;
  targetPercent: number;
}

/** PLAN.md "Enough: History tab" — a single chronological feed over EnoughDepositEvent + EnoughAllocationEvent + EnoughPaymentEvent + EnoughPocketTransferEvent. */
export interface HistoryEntry {
  id: string;
  type: 'deposit' | 'allocation' | 'payment' | 'pocket_transfer' | 'lock_break';
  amountKobo: string;
  occurredAt: string;
  /** Only set for type 'allocation' — which purpose the money was pushed into. */
  purposeName?: string;
  /** Only set for type 'payment'. */
  paymentStatus?: 'processing' | 'completed' | 'failed';
  recipientAccountName?: string;
  /** Only set for type 'pocket_transfer'. */
  fromPurposeName?: string;
  toPurposeName?: string;
  /** Only set for type 'pocket_transfer' or 'lock_break' — kept by Enough, already excluded from amountKobo's twin netKobo (not shown separately; amountKobo IS what left the source). */
  feeKobo?: string;
}

/** EnoughPurposesService.transferBetweenPurposes' result — both purposes' new state plus the fee breakdown Screens 48/49 show before and after the move. */
export interface PocketTransferResult {
  fromPurpose: PurposeView;
  toPurpose: PurposeView;
  amountKobo: string;
  feeKobo: string;
  netKobo: string;
  /** ISO timestamp — now, for beginner; otherwise when the delay (intermediate/hardcore) lifts. */
  availableAt: string;
}

/** A named bucket money's been pushed into from the landing spot. See EnoughPurposesService. */
export interface PurposeView {
  id: string;
  name: string;
  balanceKobo: string;
  /** Suggested share of income, 1-100, from an applied plan — null for a hand-created purpose. */
  targetPercent: number | null;
  /** Sum of this purpose's not-yet-released tranches, OR its full balance while term-locked — see EnoughPurposesService's doc comment. */
  lockedKobo: string;
  /** ISO timestamp — set while this pocket is under a fixed-term lock (lockPurpose), null otherwise. */
  lockedUntil: string | null;
  /** 6 or 12 — the term lockPurpose was called with. Null once unlocked. */
  lockTermMonths: number | null;
}

export interface LockBreakResult {
  purpose: PurposeView;
  availableBalanceKobo: string;
  amountKobo: string;
  feeKobo: string;
  netKobo: string;
}

/** Splits an allocate() push into N tranches releasing every intervalDays — see EnoughPurposesService.allocate. */
export interface PurposeSchedule {
  tranches: number;
  intervalDays: number;
}

export interface TrancheView {
  id: string;
  amountKobo: string;
  releaseAt: string;
  released: boolean;
  releasedEarly: boolean;
}

export interface SubmitIdentityInput {
  firstName: string;
  lastName: string;
  /** 11-digit Nigerian Bank Verification Number. */
  bvn: string;
  /** ISO 8601 date (YYYY-MM-DD) — see SubmitIdentityDto's doc comment for why this exists. */
  dateOfBirth: string;
}

/** See AddIdentityDocumentDto's doc comment — the deferred, number-not-upload Tier-2 path. */
export interface AddIdentityDocumentInput {
  documentType: KycDocumentTypeValue;
  documentNumber: string;
  note?: string;
}

/**
 * The shape EnoughAccountsService reads back after creating/checking a
 * Bachs connected account's virtual_accounts capability.
 */
export interface CapabilityCheckResult {
  status: EnoughCapabilityStatus;
  detail: string | null;
}

export interface VirtualAccountResult {
  id: string;
  accountNumber: string;
  bankName: string;
  /** Not every bank Bachs issues against returns one (confirmed live — GLOBUS BANK omits it). */
  bankCode: string | null;
}

/**
 * The only surface EnoughAccountsService calls into Bachs through — kept
 * narrow and provider-agnostic the same way PaymentsProvider/
 * PostcodeProviderPort are, even though only one real implementation
 * (Bachs) exists today. NOT the same interface as PaymentsProvider:
 * that's Sorted's escrow/destination-charge concern (recipient-
 * configuration, professional payouts); this is merchant-configuration
 * virtual_accounts for consumer deposits — a different Bachs persona
 * entirely, even though it's the same vendor.
 */
export interface BachsConnectAccountPort {
  /**
   * Creates the connected account with virtual_accounts AND transfers
   * requested. Returns Bachs' acct_... id. firstName/lastName/bvn are
   * part of this call's input (not just submitRepresentative's) because
   * PagaConnectAccountProvider needs them here: Paga's
   * registerPersistentPaymentAccount is ONE call that both creates the
   * account AND returns its real, final bank account number — unlike
   * Bachs/Nomba, there's no separate "create, then verify identity"
   * step, so Paga does its real work in createAccount and leaves
   * submitRepresentative a no-op (the mirror image of
   * NombaConnectAccountProvider, which does its real work in
   * submitRepresentative and leaves createAccount a no-op). Bachs and
   * Nomba both ignore these three extra fields.
   */
  createAccount(input: { contactEmail: string; displayName: string; firstName: string; lastName: string; bvn: string }): Promise<string>;
  /** Submits the BVN representative — the actual identity-verification step. */
  submitRepresentative(accountId: string, input: SubmitIdentityInput): Promise<void>;
  /** Reads the virtual_accounts capability's current status straight from Bachs — never cached. */
  checkCapability(accountId: string): Promise<CapabilityCheckResult>;
  /** Idempotent — safe to call repeatedly. Null if the capability isn't active yet (403). */
  ensureVirtualAccount(accountId: string): Promise<VirtualAccountResult | null>;
  /**
   * Backfill for accounts created before transfers was requested at
   * signup (see createAccount) — EnoughPaymentsService calls this when
   * BachsPayoutPort.pullToPlatform reports the capability as unrequested,
   * the same self-heal-on-use pattern as ensureVirtualAccount.
   */
  requestTransfersCapability(accountId: string): Promise<void>;
  verifyWebhook(rawBody: Buffer, headers: Record<string, string>): { valid: boolean; payload: unknown };
}

export const BACHS_CONNECT_ACCOUNT_PORT = 'BACHS_CONNECT_ACCOUNT_PORT';

/**
 * PLAN.md "Enough: Make Payment" — real money leaving the account via
 * Bachs' payouts API. Built from a third-party SDK generated from Bachs'
 * OpenAPI spec (github.com/Daviduche03/bachs-io-sdk-python-4), NOT from
 * Bachs' own published docs — docs.bachs.io/api.bachs.io don't resolve
 * from this environment, unlike every other Bachs integration in this
 * codebase, which was confirmed against real pasted docs first. CONFIRM
 * WITH BACHS BEFORE RELYING ON THIS WITH REAL MONEY, especially the
 * two-step flow and the X-Connected-Account-ID header name — see
 * BachsPayoutProvider's doc comment for the full mechanism.
 */
export interface BankOption {
  code: string;
  name: string;
}

export interface ResolvedAccount {
  accountName: string;
  accountNumber: string;
}

/**
 * Thrown by BachsPayoutPort.pullToPlatform when Bachs reports the
 * connected account's transfers capability as not enabled (403) — a
 * distinct case from a generic failure, since EnoughPaymentsService can
 * self-heal it via BachsConnectAccountPort.requestTransfersCapability
 * rather than just failing the payment outright.
 */
export class TransfersNotEnabledError extends Error {}

export interface BachsPayoutPort {
  listBanks(): Promise<BankOption[]>;
  /** Resolved server-side, never trusted from the client — shown back for confirmation before send. */
  resolveAccount(bankCode: string, accountNumber: string): Promise<ResolvedAccount>;
  /** Step 1: pulls amountKobo from a connected account's own balance up to the platform's balance. Returns Bachs' transfer id. */
  pullToPlatform(connectedAccountId: string, amountKobo: bigint): Promise<string>;
  /** Step 2: pays out from the platform's own balance to the recipient's real bank account. */
  createWithdrawal(input: {
    bankCode: string;
    accountNumber: string;
    accountName: string;
    amountKobo: bigint;
    reference: string;
    email: string;
  }): Promise<{ withdrawalId: string; status: string }>;
  verifyWebhook(rawBody: Buffer, headers: Record<string, string>): { valid: boolean; payload: unknown };
}

export const BACHS_PAYOUT_PORT = 'BACHS_PAYOUT_PORT';

/**
 * PLAN.md "Settlement sweep" — the ONE rail every actual user payout
 * executes through, always, regardless of ENOUGH_PROVIDER_KEY (which only
 * controls which provider NEW accounts/deposits are created under). Fixed
 * to Paga in enough.module.ts, not switchable — chosen as the central
 * settlement balance over Bachs (no working transfers-out yet) and Nomba
 * (works, but Paga's the one both collecting and paying out already, so
 * consolidating onto it means fewer moving parts, not more). See
 * SettlementSweepService's doc comment for why: deposits collected on a
 * different provider (Bachs, or Nomba) are physically swept into Paga's
 * one business-account balance by that background job, so Paga is the
 * only rail that can ever be guaranteed to actually hold the funds a
 * payout needs. BACHS_PAYOUT_PORT stays switchable and is still used —
 * but only by SettlementSweepService, to pull+sweep money OUT of Bachs
 * or Nomba, never for a user-facing withdrawal.
 */
export const SETTLEMENT_PAYOUT_PORT = 'SETTLEMENT_PAYOUT_PORT';

/** Where a payment draws from — the landing spot, or a specific purpose's unlocked balance. */
export type PaymentSource = { type: 'landing_spot' } | { type: 'purpose'; purposeId: string };

export interface PaymentEventView {
  id: string;
  amountKobo: string;
  status: 'processing' | 'completed' | 'failed';
  failureReason: string | null;
  recipientBankName: string | null;
  recipientBankCode: string;
  recipientAccountNumber: string;
  recipientAccountName: string;
  createdAt: string;
}

/** Design's "Payees" screen — a saved recipient, explicit and persistent, separate from recent-payment history. */
export interface PayeeView {
  id: string;
  bankCode: string;
  bankName: string | null;
  accountNumber: string;
  accountName: string;
  lastUsedAt: string;
}
