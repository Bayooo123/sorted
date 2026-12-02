# Sorted & Enough — Product Requirements Document

**Status:** Living document, written from the actual state of the
codebase and live product as of December 2026 — not from ideation notes.
Where something is designed but not yet built, or built but not yet
shipped, this document says so explicitly.

**Relationship to the documents already in this repo:** `PRD.md` (this
file) previously described, and `HANDOFF.md` still describes, an
escrow-mediated gig marketplace for informal work — Client/Professional
roles, Monnify-held escrow, staking, locked criteria, neutral disputes —
built against a React Native app under `mobile/`. That concept and that
codebase are **not what is live today**. The last commit touching
`mobile/` is 29 September 2026; the pivot to the product described below
starts with the first "Enough" build-slice commit on 19 October 2026.
Nothing in `HANDOFF.md`'s architecture (Monnify, the nine-module map, the
escrow state machine, `Client`/`Professional` terminology) matches the
current backend, which is TransactPay-based and has no escrow, staking,
or dispute mechanism at all. `HANDOFF.md` and `mobile/` are left in the
repo as history, not as a description of the current product; whether to
archive them is a separate decision for the team, not made here.

One genuine thread does connect the two: per the Founders' and
Shareholders' Agreement (Schedule 2), the "Sorted" brand and the
sorted.com.ng domain belong to **Sorted Innovations Limited**, a company
Adebayo Gbadebo also directs, described there as operating "a marketplace
for artisans and professionals and related merchant payment, settlement
and financing services" — i.e. the broader vision `HANDOFF.md` describes
may still be a live strategic direction for that separate company. The
dry-cleaning product below is **Enough Digital Solutions Limited**'s own
build, operating under a licence of the Sorted name. The two should not
be conflated: this PRD describes what Enough Digital Solutions has
actually built and shipped.

---

## 0. Company and product map

- **Enough Digital Solutions Limited** (in the course of incorporation) —
  owns and operates both products described in this PRD.
  - Co-founders: **Adebayo Gbadebo** (CEO; internal structure, engineering
    and product oversight, legal/regulatory/compliance, government and
    regulatory external relations) and **Faustina Akaeme Ugochukwu**
    (CMO; brand identity, marketing, publicity, external relations on
    marketing/brand/sponsorship).
  - **Jude Odey** — Technical Lead. Not a co-founder or shareholder.
  - Full role allocation, shared responsibilities and resolved open
    matters: `design/enough-mobile-screens.html` Schedule 5 equivalent
    lives in the Founders' and Shareholders' Agreement; see that document
    for the authoritative, binding version.
- **Sorted** (sorted.com.ng) — a dry-cleaning pickup-and-delivery
  marketplace, live now in Yaba, Lagos. The brand/domain are licensed
  from Sorted Innovations Limited (a separate company).
- **Enough** (enough.sorted.com.ng / the `/enough/app` PWA) — a personal
  and, imminently, business money-allocation product. Shares the Sorted
  brand but is its own product with its own backend module (`server/src/
  modules/enough`).

---

## 1. Sorted — dry-cleaning pickup and delivery

### 1.1 Problem

Getting clothes dry-cleaned in Lagos means physically carrying them to a
shop and back, with no visibility into what happens in between and no
record of what was dropped off versus what comes back.

### 1.2 Solution

Book a trusted dry cleaner through the app or WhatsApp; a rider collects
the clothes from the customer's door, the shop counts every item in,
cleans it, and a rider returns it. Every handover — door to shop, shop to
door — is counted and recorded, so it's always clear who has the
customer's clothes.

### 1.3 Users

- **Customer** — books pickups, pays on completion, tracks order status.
- **Dry cleaner (shop)** — receives orders through the app, counts items
  in/out, gets paid directly to their bank account, gets order/payment
  records for their own business.
- **Rider** — collects and delivers between customer and shop. Live
  product copy (`index.html`) says this role is "coming soon" — riders
  are not yet onboarded as a distinct in-app actor; pickup/delivery is
  currently fulfilled operationally, not through a built rider flow.

### 1.4 Core flow (customer)

1. Choose a dry cleaner near them, list items, choose wash & iron or dry
   clean.
2. Choose a two-hour pickup window; clothes are collected from their
   door.
3. The shop counts every item in and confirms the order.
4. Customer is notified the moment the order is ready.
5. Pay when ready; clothes are delivered back.

### 1.5 Core flow (dry cleaner)

- Accept new orders from nearby customers with one tap.
- Every payment is tied to its order and paid into the shop's own bank
  account.
- Pickup and delivery are handled by Sorted, not the shop.
- Orders and payments are organised into business records the shop can
  refer back to.

### 1.6 Trust mechanic

The product's central trust claim is item-level accounting: an order is
listed as named items (e.g. "Shirt ×4, Trousers ×2, Agbada ×1"), and each
handover — placed, picked up, counted in at the shop, ready to return —
is tracked as a discrete, visible step, not a single opaque "in
progress" status.

### 1.7 Current live state

- Live now in Yaba, Lagos only.
- Contact and booking both route through WhatsApp
  (+234 903 181 2675) as well as the web app at sorted.com.ng/app.
- Installable as a PWA (service worker, manifest, "Add to Home Screen"
  flow for iOS, native install prompt for Android/Chrome).
- Rider role: named in the landing page copy as "coming soon," not yet a
  built flow.

---

## 2. Enough — personal money management

### 2.1 Problem

A salary or other income arrives as one lump sum with many competing
claims on it (rent, food, family, savings, discretionary spend), and
nothing stops a person from spending next month's rent on this month's
convenience.

### 2.2 Solution

Enough allocates income into named **purposes** ("pockets") the moment it
lands, and every payment is made from a specific purpose rather than from
one undifferentiated balance — paying from "Food" cannot touch "Rent
fund" or "Car savings." A **strictness level**, chosen at onboarding,
controls how easily money can move between purposes or be spent outside
them:

- **Flexible** — move money between purposes anytime, pay any account.
- **Balanced** (default) — short pauses before breaking your own plan; a
  payment over a purpose's usual limit can go through, but the excess is
  pulled transparently from "Free to spend," not silently from the
  purpose itself.
- **Strict** — saved payees only, a 24-hour wait to unlock anything
  outside the plan.

### 2.3 Registration and onboarding flow

1. **Sign up** — name, email/phone, password.
2. **Verify identity (BVN)** — Bank Verification Number + date of birth +
   a government-issued ID upload. This is what unlocks funding and
   payments; it happens immediately after signup, not deferred.
3. **Account issued** — a real account number and bank name are shown
   immediately (generated via TransactPay's Virtual Account Generation),
   before verification even clears; it activates for incoming transfers
   the moment verification finishes, usually a few minutes.
4. **Describe your life** — free text or voice: work, salary, rent,
   people you support, goals.
5. **Choose a strictness level** (§2.2), Balanced pre-selected.
6. **Plan is built** — the stated income is broken into named purposes
   matching what the user described.
7. **Approve the plan.**

### 2.4 Steady state (bottom navigation)

- **Home** — balance and purposes at a glance; the entry point to Fund
  and Pay.
- **Plan** — the ongoing, editable list of purposes and their balances
  (distinct from the one-time onboarding approval screen).
- **Payees** — saved accounts, reusable from any purpose.
- **Profile** — security settings (freeze account, instant alerts,
  device lock), strictness level, payday.
- **Fund** (reached from Home) — shows the account number from
  registration, now live for incoming transfers; recent funding history.

### 2.5 Paying from a purpose

Choose the purpose to pay from (its available balance is shown up
front), enter or resolve the destination account, enter an amount, review
and pay. A payment is debited from that purpose alone. Exceeding a
purpose's usual limit under Balanced surfaces the over-limit flow (§2.2)
rather than silently succeeding or hard-blocking. A successful payment
produces a receipt (purpose, new purpose balance, destination, bank
reference, date) and saves the payee for reuse.

### 2.6 Security

Freeze account (instant, from Profile, any time), instant alerts on every
deposit/payment/login, and device-lock (a new device requires full
re-verification). All three are user-facing toggles, not just backend
flags.

### 2.7 Payments infrastructure

- **TransactPay** is the live, default provider for both virtual account
  generation (deposits — confirmed working) and payouts. **Payouts are
  currently blocked**: `/payout/initiate` and `/payout/name-enquiry` both
  reject every call with an IP-allowlist error; this is an open support
  ticket with TransactPay (see the draft/sent support message in this
  session's record). Vercel serverless functions have no single fixed
  outbound IP by default, so unblocking this needs either Vercel's paid
  Static IP add-on or a self-hosted forward proxy with a stable IP — the
  latter is now wired in behind `TRANSACTPAY_PROXY_URL`
  (`TransactPayPayoutProvider`), unset by default, so payouts go out
  directly until a proxy IP is actually whitelisted with TransactPay.
- **Paystack** is used for exactly one thing — resolving a bank code and
  account number to an account name before a payout — as a stopgap while
  TransactPay's own name-enquiry endpoint is non-functional. No money is
  ever moved through Paystack. This is enforced in code:
  `PaystackProvider` is the only file in the codebase permitted to call
  Paystack's API. Note Sorted's current Paystack key is itself a
  test-mode key, capping real resolves at 3/day until a live key is
  provided.
- **Paga, Nomba, Bachs** — legacy/alternate providers, retained behind a
  provider-port abstraction (`BachsConnectAccountPort`/`BachsPayoutPort`,
  switchable via `ENOUGH_PROVIDER_KEY`) but no longer the default for
  either new accounts or settlement; TransactPay is. The settlement rail
  (which provider actually executes a payout) is a separately-switched
  concern (`SETTLEMENT_PAYOUT_PROVIDER_KEY`) from which provider a given
  account's deposits are tagged under, so changing one does not silently
  change the other.
- **Webhook trust gap:** TransactPay documents no webhook signature.
  Every webhook claim (deposit confirmed, payout failed) is reconciled
  against TransactPay's own authoritative GET endpoint before being
  trusted, rather than acted on directly — this is a compensating
  control, not a fix, and remains a structural gap.

### 2.8 Dark mode

Designed, not yet shipped. `design/enough-mobile-screens.html` now
includes a working dark-mode token set and demonstrates it on four
representative screens; the live app (`enough-pwa.html`) has not yet had
this implemented in its production CSS. Open questions captured in that
design pass: whether it should follow the OS setting by default with a
manual override (recommended), and that a few hand-drawn illustrations
(e.g. the onboarding "building your plan" sunrise graphic) need a genuine
dark-mode equivalent, not just a recoloured token.

### 2.9 What's real vs. designed

`design/enough-mobile-screens.html` is the living screen-by-screen
reference and marks each screen **New** (designed this pass) or
**Existing** (already live). Treat it, not this PRD, as the source for
exact screen copy and layout; this PRD describes the mechanics.

---

## 3. Enough for Businesses — grants (designed, not yet built)

### 3.1 Problem

An institution awarding a grant (a foundation, a company's CSR budget, a
cooperative's equipment fund) has no way to hand a recipient restricted,
trackable money without either wiring cash with no spending control at
all, or building its own bespoke disbursement system.

### 3.2 Solution

A grant-making institution ("grantor") creates a grant with a fixed
amount and named, purpose-locked pockets (e.g. Equipment, Staff stipend,
Operations), funds it, and receives a single-use signup link rather than
sending money directly. The institution being granted to ("awardee")
opens the link, sees who is granting, how much, and for what, then
signs up and verifies as a registered company. Once active, the
awardee's funds appear already split into those grantor-defined pockets,
spent with the same pay-from-a-pocket mechanic as an individual Enough
plan — except the awardee cannot resize pockets or move money between
them; the grantor set those amounts. The grantor gets a dashboard across
every awardee it has funded, plus a read-only view of each awardee's
pocket balances and recent spend (transparency without spending
control).

### 3.3 Core flow (grantor)

1. Create a grant — awardee name/contact, total amount, named
   purpose-locked pockets.
2. Fund the grant; a single-use, time-limited (14-day default) signup
   link is generated for the awardee, not a direct deposit.
3. Share the link; nothing moves until the awardee accepts through it.
4. Dashboard: total deposited/disbursed/remaining across all awardees,
   each awardee's status (invited / active / closed) and amount.
5. Per-awardee detail: pocket balances, recent spend by payee — read-only.

### 3.4 Core flow (awardee)

1. Open the link — see the granting institution, amount, and purpose
   before any signup starts.
2. Sign up as the awardee's admin — name, registered company name, **CAC
   registration number** (standing in for the individual flow's BVN,
   since the party being verified is a company, not a person), work
   email.
3. See the grant already split into the grantor's named, locked pockets.
4. Pay from a pocket — identical mechanic to an individual's "pay from a
   purpose," with an explicit notice that the grantor will see the
   payment on their side.

### 3.5 Open edge cases (not yet resolved)

- **Link security** — must stay single-use and expiring; a durable or
  guessable link would let anyone claim the grant.
- **Existing Enough users** — if an awardee's admin already has a
  personal Enough account, the grant should attach to a separate
  business account, not commingle with personal funds.
- **Team access** — a company is not one person. The awardee side's
  Profile tab becomes "Team," implying multiple logins and a role model
  (who can pay vs. who can only view), but the invite/roles flow itself
  is not yet designed.
- **Pocket rigidity** — currently modelled as permanently fixed for the
  grant's life; may be too rigid for a multi-year grant if the grantor
  can never approve a re-allocation.
- **Disbursement timing** — modelled as the full amount upfront; real
  grant programmes commonly release in tranches tied to milestones or
  reports, which would change the create-grant and dashboard screens.
- **Unused funds at grant close** — needs an explicit clawback/close-out
  flow; currently undefined what happens to money left in a pocket when
  a grant ends or is revoked.
- **Reporting obligations** — the grantor's dashboard is a live
  transaction view, but many real grants require a formal periodic
  narrative report from the awardee, which isn't modelled as a screen
  yet.
- **Multiple grants, one awardee** — a company could hold grants from
  several institutions at once; the Grants tab needs to scale to a list,
  not just one grant's pockets.

---

## 4. Current tech stack

- **Frontend:** static HTML/CSS/JS, not a framework SPA. `index.html`
  (Sorted marketing + booking), `enough-pwa.html` (the Enough app), each
  with its own service worker/manifest for PWA installability.
- **Backend:** NestJS + Prisma + PostgreSQL (hosted on Neon), the `enough`
  module (`server/src/modules/enough`) and `payments` module
  (`server/src/modules/payments`) are the live, actively-developed parts.
- **Hosting:** Vercel — two projects, `sorted` (static frontend) and
  `sorted-api` (the NestJS backend), both deployed from
  `github.com/Bayooo123/sorted`.
- **Payments:** TransactPay (primary), Paystack (bank-resolution only,
  code-enforced to a single file), Paga/Nomba/Bachs (legacy, switchable).
- Not current: `mobile/` (React Native/Expo), and the Monnify-based
  escrow architecture in `HANDOFF.md` — see the note at the top of this
  document.

---

## 5. Non-goals (current)

- A built rider flow for Sorted (operationally fulfilled today, not a
  distinct in-app actor yet).
- Escrow, staking, or dispute mechanisms of any kind — neither live
  product has them; money moves directly, not held pending sign-off.
- A native mobile app — both products are PWAs today.
- Enough for Businesses team/role management, tranche disbursement, or
  grant reporting — all flagged as open in §3.5, none built.

## 6. Open questions needing a decision

- TransactPay's IP-allowlist resolution for payouts (support ticket
  open) — blocks live payouts until resolved.
- A live (non-test-mode) Paystack key, to remove the 3/day bank-resolve
  cap on the stopgap account-verification path.
- Dark mode: OS-default-with-override vs. manual-only (§2.8).
- Every item in §3.5 for Enough for Businesses.
- Whether `HANDOFF.md`'s broader "marketplace for artisans and
  professionals" vision is still an active roadmap item — for Sorted
  Innovations Limited specifically, per the brand-ownership note at the
  top of this document — or should be considered retired.
