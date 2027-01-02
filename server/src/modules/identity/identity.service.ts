import * as bcrypt from 'bcryptjs';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  NotImplementedException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../prisma/prisma.service';
import { NIGERIAN_STATES } from '../../common/nigerian-states';
import { isValidImageDataUri, MAX_IMAGE_DATA_URI_LENGTH } from '../../common/image-data-uri';
import { NOTIFICATIONS_PORT, NotificationsPort } from '../reputation-notifications/notifications.interface';
import { PAYMENTS_PROVIDER, PaymentsProvider } from '../payments/payments.interface';
import { PostcodeService } from '../postcode/postcode.service';
import {
  AccountType,
  AdminCreateProfessionalInput,
  ApplyForKycInput,
  AuthResult,
  BusinessProfileInput,
  CompleteRoleProfileInput,
  ForgotPasswordInput,
  IdentityPort,
  IdentityUser,
  KycRequestAdminView,
  KycRequestView,
  KycStatus,
  LoginInput,
  PayoutDestination,
  ProfessionalDirectoryEntry,
  ResetPasswordInput,
  ReviewKycInput,
  Role,
  SignupInput,
  UpdateAvatarInput,
  UpdateProfileInput,
  UserAdminView,
} from './identity.interface';

const BCRYPT_ROUNDS = 12;
const RESET_CODE_TTL_MS = 15 * 60 * 1000;
const RESET_CODE_MAX_ATTEMPTS = 5;
const GENERIC_RESET_MESSAGE = { message: 'If an account exists for that email or phone, a reset code has been sent.' };

function generateResetCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function assertValidImageDataUri(value: string, fieldName: string): void {
  if (!isValidImageDataUri(value)) {
    throw new BadRequestException(
      `${fieldName} must be a base64 image data URI (png/jpeg/webp) under ${MAX_IMAGE_DATA_URI_LENGTH} chars`,
    );
  }
}

function toKycRequestView(request: {
  id: string;
  status: string;
  note: string | null;
  reviewNote: string | null;
  createdAt: Date;
  reviewedAt: Date | null;
  purpose: string;
  documentType: string | null;
  documentNumber: string | null;
}): KycRequestView {
  return {
    id: request.id,
    status: request.status as KycRequestView['status'],
    note: request.note,
    reviewNote: request.reviewNote,
    createdAt: request.createdAt,
    reviewedAt: request.reviewedAt,
    purpose: request.purpose as KycRequestView['purpose'],
    documentType: request.documentType as KycRequestView['documentType'],
    documentNumber: request.documentNumber,
  };
}

/**
 * Accepts Nigerian local format (0-prefixed, e.g. "09031812675") as well
 * as E.164 — SignupDto's own phone field requires strict E.164 already
 * (a picker/mask can enforce that at signup time), but a raw profile-edit
 * text field is exactly where someone types the number the way they'd say
 * it out loud. Same normalization the mobile app's phone sign-in used to
 * do client-side (deleted with the OTP flow) — done server-side here so
 * every caller gets it, not just one screen.
 */
function normalizeNigerianPhone(input: string): string {
  const trimmed = input.trim();
  if (trimmed.startsWith('+')) return trimmed;
  if (trimmed.startsWith('0')) return `+234${trimmed.slice(1)}`;
  return `+${trimmed}`;
}

/**
 * PLAN.md "Individual vs business accounts" — every field here is
 * required (not "fill in later"), same discipline as
 * CompleteRoleProfileInput's own category-picks rule: an incomplete
 * business profile isn't a business profile.
 */
function normalizeBusinessProfile(input: BusinessProfileInput): BusinessProfileInput {
  const companyRegistrationNumber = input.companyRegistrationNumber?.trim();
  if (!companyRegistrationNumber) {
    throw new BadRequestException('businessProfile.companyRegistrationNumber is required for a business account');
  }

  const directorNames = (input.directorNames ?? []).map((n) => n?.trim()).filter((n): n is string => !!n);
  if (directorNames.length === 0) {
    throw new BadRequestException('businessProfile.directorNames must include at least one director');
  }

  const businessEmail = input.businessEmail?.trim().toLowerCase();
  if (!businessEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(businessEmail)) {
    throw new BadRequestException('businessProfile.businessEmail must be a valid email address');
  }

  const businessPhone = normalizeNigerianPhone(input.businessPhone ?? '');
  if (!/^\+[1-9]\d{7,14}$/.test(businessPhone)) {
    throw new BadRequestException('businessProfile.businessPhone must be a valid Nigerian or E.164-style number');
  }

  const businessAddress = input.businessAddress?.trim();
  if (!businessAddress) {
    throw new BadRequestException('businessProfile.businessAddress is required for a business account');
  }

  return { companyRegistrationNumber, directorNames, businessEmail, businessPhone, businessAddress };
}

@Injectable()
export class IdentityService implements IdentityPort {
  private readonly logger = new Logger(IdentityService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    @Inject(NOTIFICATIONS_PORT) private readonly notifications: NotificationsPort,
    @Inject(PAYMENTS_PROVIDER) private readonly payments: PaymentsProvider,
    private readonly postcode: PostcodeService,
  ) {}

  // ---------------------------------------------------------------------
  // Password auth (not on IdentityPort — HTTP-triggered, see the note at
  // the bottom of identity.interface.ts)
  // ---------------------------------------------------------------------

  async signup(input: SignupInput): Promise<AuthResult> {
    const email = input.email.trim().toLowerCase();
    const phone = input.phone.trim();
    const name = input.name.trim();

    // Optional — see SignupInput's doc comment. Enough never collects it at
    // all, so this can't require a value; Sorted's clients keep sending it
    // and it's still validated when they do.
    const state = input.state?.trim();
    if (state !== undefined && !(NIGERIAN_STATES as readonly string[]).includes(state)) {
      throw new BadRequestException(`Unknown state "${state}"`);
    }

    const existing = await this.prisma.user.findFirst({ where: { OR: [{ email }, { phone }] } });
    if (existing) {
      throw new ConflictException(
        existing.email === email ? 'An account with this email already exists' : 'An account with this phone number already exists',
      );
    }

    const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
    const user = await this.prisma.user.create({
      data: { email, phone, name, state: state ?? null, passwordHash, roleFlags: [], lastLoginAt: new Date() },
    });

    // Fire-and-log, not fire-and-fail: a Resend outage is real, but it
    // must never turn an otherwise-successful signup into a 500 — the
    // account already exists in the DB by this point.
    if (!input.skipWelcome) {
      this.notifications.notify({ userId: user.id, email, phone }, { kind: 'user_signed_up', name }).catch((err) => {
        this.logger.warn(`Welcome notification failed for user ${user.id}: ${err instanceof Error ? err.message : err}`);
      });
    }

    const accessToken = await this.jwt.signAsync({ sub: user.id });
    return { accessToken, user: await this.getUser(user.id) };
  }

  async login(input: LoginInput): Promise<AuthResult> {
    const user = await this.findUserByIdentifier(input.identifier);
    if (!user || !user.passwordHash) throw new UnauthorizedException('Incorrect email/phone or password');

    const isMatch = await bcrypt.compare(input.password, user.passwordHash);
    if (!isMatch) throw new UnauthorizedException('Incorrect email/phone or password');

    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });

    const accessToken = await this.jwt.signAsync({ sub: user.id });
    return { accessToken, user: await this.getUser(user.id) };
  }

  /**
   * Shared by login/forgot-password/reset-password — accepts a phone typed
   * either in local (0-prefixed) or E.164 form, same reasoning as
   * updateProfile's normalization, since all three are the same kind of
   * raw text field.
   */
  private findUserByIdentifier(identifier: string) {
    const trimmed = identifier.trim();
    return this.prisma.user.findFirst({
      where: { OR: [{ email: trimmed.toLowerCase() }, { phone: trimmed }, { phone: normalizeNigerianPhone(trimmed) }] },
    });
  }

  /**
   * Always returns the same generic message whether or not the identifier
   * matched an account — same account-enumeration defense login already
   * uses, just for this surface too. When it does match, invalidates any
   * outstanding codes and emails a fresh 6-digit one. This is exactly the
   * gap that locks out every pre-password-era account (no passwordHash at
   * all — login always fails, and there was previously no way back in):
   * see PLAN.md "Forgot password".
   */
  async requestPasswordReset(input: ForgotPasswordInput): Promise<{ message: string }> {
    const user = await this.findUserByIdentifier(input.identifier);
    if (!user || !user.email) return GENERIC_RESET_MESSAGE;

    const code = generateResetCode();
    const codeHash = await bcrypt.hash(code, BCRYPT_ROUNDS);

    await this.prisma.$transaction([
      this.prisma.passwordResetToken.updateMany({
        where: { userId: user.id, consumedAt: null },
        data: { consumedAt: new Date() },
      }),
      this.prisma.passwordResetToken.create({
        data: { userId: user.id, codeHash, expiresAt: new Date(Date.now() + RESET_CODE_TTL_MS) },
      }),
    ]);

    // Awaited (unlike signup's welcome email) — sending this email IS the
    // action the caller is waiting on, not a side effect of one that
    // already succeeded. A failure is only logged, never surfaced to the
    // caller, so the response stays identical to the no-such-account case.
    try {
      await this.notifications.notify(
        { userId: user.id, email: user.email },
        { kind: 'password_reset_requested', code },
      );
    } catch (err) {
      this.logger.warn(`Password reset email failed for user ${user.id}: ${err instanceof Error ? err.message : err}`);
    }

    return GENERIC_RESET_MESSAGE;
  }

  async resetPassword(input: ResetPasswordInput): Promise<{ message: string }> {
    const invalidCode = () => new BadRequestException('Invalid or expired code');
    const user = await this.findUserByIdentifier(input.identifier);
    if (!user) throw invalidCode();

    const token = await this.prisma.passwordResetToken.findFirst({
      where: { userId: user.id, consumedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    if (!token || token.attempts >= RESET_CODE_MAX_ATTEMPTS) {
      if (token) await this.prisma.passwordResetToken.update({ where: { id: token.id }, data: { consumedAt: new Date() } });
      throw invalidCode();
    }

    const isMatch = await bcrypt.compare(input.code.trim(), token.codeHash);
    if (!isMatch) {
      await this.prisma.passwordResetToken.update({ where: { id: token.id }, data: { attempts: { increment: 1 } } });
      throw invalidCode();
    }

    const passwordHash = await bcrypt.hash(input.newPassword, BCRYPT_ROUNDS);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: user.id }, data: { passwordHash } }),
      this.prisma.passwordResetToken.update({ where: { id: token.id }, data: { consumedAt: new Date() } }),
    ]);

    return { message: 'Password updated — you can now log in.' };
  }

  async updateProfile(userId: string, input: UpdateProfileInput): Promise<IdentityUser> {
    const data: {
      name?: string;
      phone?: string;
      state?: string;
      displayName?: string | null;
      professionalAddressText?: string;
      professionalAddressPostcode?: string | null;
      professionalAddressLat?: number | null;
      professionalAddressLng?: number | null;
    } = {};

    if (input.name !== undefined) {
      const name = input.name.trim();
      if (!name) throw new BadRequestException('name cannot be empty');
      data.name = name;
    }

    // Empty string clears it (falls back to `name` wherever displayed),
    // unlike `name` above which can never be blanked — see
    // UpdateProfileInput.displayName's doc comment.
    if (input.displayName !== undefined) {
      const displayName = input.displayName.trim();
      data.displayName = displayName || null;
    }

    if (input.state !== undefined) {
      const state = input.state.trim();
      if (!(NIGERIAN_STATES as readonly string[]).includes(state)) {
        throw new BadRequestException(`Unknown state "${state}"`);
      }
      data.state = state;
    }

    if (input.phone !== undefined) {
      const phone = normalizeNigerianPhone(input.phone);
      if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
        throw new BadRequestException('phone must be a valid Nigerian or E.164-style number');
      }
      const existing = await this.prisma.user.findUnique({ where: { phone } });
      if (existing && existing.id !== userId) {
        throw new ConflictException('An account with this phone number already exists');
      }
      data.phone = phone;
    }

    if (input.professionalAddressText !== undefined) {
      data.professionalAddressText = input.professionalAddressText.trim();
    }

    // PLAN.md "NIPOST digital postcode integration" — resolving fills
    // professionalAddressLat/Lng, which is all DeliveryService actually
    // reads; the postcode itself is stored too so it can be shown back
    // and re-resolved later if NIPOST's data improves. Best-effort: an
    // unresolvable or unconfigured postcode is still saved as text, just
    // without coordinates — same "never fail the real update" discipline
    // as every other best-effort call in this codebase.
    if (input.professionalAddressPostcode !== undefined) {
      const postcode = input.professionalAddressPostcode.trim();
      data.professionalAddressPostcode = postcode || null;
      if (postcode) {
        const resolved = await this.postcode.resolve(postcode);
        data.professionalAddressLat = resolved?.lat ?? null;
        data.professionalAddressLng = resolved?.lng ?? null;
      } else {
        data.professionalAddressLat = null;
        data.professionalAddressLng = null;
      }
    }

    if (Object.keys(data).length === 0) return this.getUser(userId);

    await this.prisma.user.update({ where: { id: userId }, data });
    return this.getUser(userId);
  }

  async updateAvatar(userId: string, input: UpdateAvatarInput): Promise<IdentityUser> {
    assertValidImageDataUri(input.avatarBase64, 'avatarBase64');
    await this.prisma.user.update({ where: { id: userId }, data: { avatarBase64: input.avatarBase64 } });
    return this.getUser(userId);
  }

  // ---------------------------------------------------------------------
  // KYC apply/review — manual pilot (see PLAN.md "Profile photo + KYC
  // apply flow"). Professional-only: this is about a professional's odds
  // of being picked for a gig, so a client applying wouldn't mean
  // anything yet — enforced here, not just in the UI.
  // ---------------------------------------------------------------------

  async applyForKyc(userId: string, input: ApplyForKycInput): Promise<KycRequestView> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    if (!user.roleFlags.includes('professional')) {
      throw new ForbiddenException('Verification is for professionals — it affects your odds of being picked for gigs');
    }
    assertValidImageDataUri(input.documentBase64, 'documentBase64');

    const [request] = await this.prisma.$transaction([
      this.prisma.kycRequest.create({
        data: { userId, documentBase64: input.documentBase64, note: input.note?.trim() || null },
      }),
      this.prisma.user.update({ where: { id: userId }, data: { kycStatus: 'pending' } }),
    ]);

    return toKycRequestView(request);
  }

  async getMyKycRequest(userId: string): Promise<KycRequestView | null> {
    const request = await this.prisma.kycRequest.findFirst({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    return request ? toKycRequestView(request) : null;
  }

  /** Admin-only — dashboard.html "All users". Newest first, matching every other admin listing in this codebase. */
  private toUserAdminView(u: {
    id: string;
    name: string | null;
    displayName: string | null;
    email: string | null;
    phone: string | null;
    state: string | null;
    roleFlags: string[];
    accountType: string;
    kycStatus: string;
    createdAt: Date;
    lastLoginAt: Date | null;
  }): UserAdminView {
    return {
      id: u.id,
      name: u.name,
      displayName: u.displayName,
      email: u.email,
      phone: u.phone,
      state: u.state,
      roles: u.roleFlags as Role[],
      accountType: u.accountType as AccountType,
      kycStatus: u.kycStatus as KycStatus,
      createdAt: u.createdAt,
      lastLoginAt: u.lastLoginAt,
    };
  }

  async listAllUsers(): Promise<UserAdminView[]> {
    const users = await this.prisma.user.findMany({ orderBy: { createdAt: 'desc' } });
    return users.map((u) => this.toUserAdminView(u));
  }

  /** Admin-only listing — see IdentityController's AdminGuard-gated route. */
  /** purpose narrows to one flow ('professional' or 'enough_identity'); omitted, both are mixed together in createdAt order same as before this field existed. */
  async listPendingKycRequests(purpose?: 'professional' | 'enough_identity'): Promise<KycRequestAdminView[]> {
    const requests = await this.prisma.kycRequest.findMany({
      where: { status: 'pending', ...(purpose ? { purpose } : {}) },
      orderBy: { createdAt: 'asc' },
      include: { user: true },
    });
    return requests.map((r) => ({
      ...toKycRequestView(r),
      userId: r.userId,
      userName: r.user.name,
      userEmail: r.user.email,
      userPhone: r.user.phone,
      documentBase64: r.documentBase64,
    }));
  }

  /** Admin-only — flips both the request status and the applicant's User.kycStatus in one transaction. */
  async reviewKyc(requestId: string, input: ReviewKycInput): Promise<KycRequestView> {
    const request = await this.prisma.kycRequest.findUnique({ where: { id: requestId } });
    if (!request) throw new NotFoundException('KYC request not found');

    const updated = await this.prisma.$transaction(async (tx) => {
      const updatedRequest = await tx.kycRequest.update({
        where: { id: requestId },
        data: { status: input.decision, reviewNote: input.reviewNote?.trim() || null, reviewedAt: new Date() },
      });
      await tx.user.update({
        where: { id: request.userId },
        data: { kycStatus: input.decision === 'approved' ? 'verified' : 'rejected' },
      });
      return updatedRequest;
    });

    return toKycRequestView(updated);
  }

  // ---------------------------------------------------------------------
  // IdentityPort — the cross-module interface
  // ---------------------------------------------------------------------

  async getUser(userId: string): Promise<IdentityUser> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { serviceOfferings: true, seekingCategories: true, businessProfile: true },
    });
    if (!user) throw new NotFoundException('User not found');

    return {
      id: user.id,
      phone: user.phone,
      email: user.email,
      name: user.name,
      displayName: user.displayName,
      state: user.state,
      avatarBase64: user.avatarBase64,
      roles: user.roleFlags as Role[],
      kycStatus: user.kycStatus as KycStatus,
      accountType: user.accountType as AccountType,
      businessProfile: user.businessProfile
        ? {
            companyRegistrationNumber: user.businessProfile.companyRegistrationNumber,
            directorNames: user.businessProfile.directorNames,
            businessEmail: user.businessProfile.businessEmail,
            businessPhone: user.businessProfile.businessPhone,
            businessAddress: user.businessProfile.businessAddress,
            updatedAt: user.businessProfile.updatedAt,
          }
        : null,
      serviceOfferingSubmarketIds: user.serviceOfferings.map((o) => o.submarketId),
      seekingCategorySubmarketIds: user.seekingCategories.map((c) => c.submarketId),
      professionalAddressText: user.professionalAddressText,
      professionalAddressPostcode: user.professionalAddressPostcode,
    };
  }

  verifyIdentity(_userId: string, _input: unknown): Promise<KycStatus> {
    throw new NotImplementedException('IdentityService.verifyIdentity — slice 9 (KYC gate)');
  }

  async findUserByPhone(phone: string): Promise<IdentityUser | null> {
    const trimmed = phone.trim();
    const user = await this.prisma.user.findFirst({
      where: { OR: [{ phone: trimmed }, { phone: normalizeNigerianPhone(trimmed) }] },
    });
    if (!user) return null;
    return this.getUser(user.id);
  }

  /**
   * PLAN.md "Professional directory" — public, unauthenticated (matches
   * GigsController's public browse). Not on IdentityPort: this is an HTTP
   * surface for clients browsing, not a cross-module call, same reasoning
   * as signup/login living outside the port.
   */
  async listProfessionalsBySubmarket(submarketKey: string): Promise<ProfessionalDirectoryEntry[]> {
    const submarket = await this.prisma.submarket.findUnique({ where: { key: submarketKey } });
    if (!submarket) throw new BadRequestException(`Unknown submarket "${submarketKey}"`);

    const users = await this.prisma.user.findMany({
      where: {
        roleFlags: { has: 'professional' },
        serviceOfferings: { some: { submarketId: submarket.id } },
      },
      include: { serviceOfferings: { where: { submarketId: submarket.id } } },
      orderBy: { createdAt: 'asc' },
    });

    return users.map((u) => ({
      id: u.id,
      displayName: u.displayName?.trim() || u.name?.trim() || 'Professional',
      avatarBase64: u.avatarBase64,
      kycStatus: u.kycStatus as KycStatus,
      accountType: u.accountType as AccountType,
      // The @@unique([userId, submarketId]) constraint guarantees at most one match.
      acceptingOrders: u.serviceOfferings[0]?.acceptingOrders ?? true,
    }));
  }

  /**
   * PLAN.md "Directory order-eligibility gate" — the one enforcement point
   * for every claim path (EscrowService.holdStake is the only caller, and
   * every claim — direct, WhatsApp conversation/broadcast/invite — already
   * funnels through it). A missing offering (professional listed under a
   * different submarket, or not listed at all) is treated the same as
   * acceptingOrders: false — fail closed, not open.
   */
  async assertAcceptingOrders(userId: string, submarketKey: string): Promise<void> {
    const submarket = await this.prisma.submarket.findUnique({ where: { key: submarketKey } });
    if (!submarket) throw new BadRequestException(`Unknown submarket "${submarketKey}"`);
    const offering = await this.prisma.professionalServiceOffering.findUnique({
      where: { userId_submarketId: { userId, submarketId: submarket.id } },
    });
    if (!offering?.acceptingOrders) {
      throw new ForbiddenException('This professional is not accepting orders in this category yet.');
    }
  }

  /**
   * PLAN.md "Directory order-eligibility gate" — a directory-only listing:
   * no phone/email/password, so it can never log in, be claimed by a client
   * off-platform, or receive a notification — purely a display row. Starts
   * closed (acceptingOrders defaults false here, the opposite of the
   * column's own schema default) unless the caller explicitly opts it in,
   * since every call site today is "add a dummy for look-and-feel."
   */
  async adminCreateDummyProfessional(input: AdminCreateProfessionalInput): Promise<UserAdminView> {
    const submarket = await this.prisma.submarket.findUnique({ where: { key: input.submarketKey } });
    if (!submarket) throw new BadRequestException(`Unknown submarket "${input.submarketKey}"`);

    const user = await this.prisma.user.create({
      data: {
        displayName: input.displayName,
        roleFlags: ['professional'],
        serviceOfferings: { create: { submarketId: submarket.id, acceptingOrders: input.acceptingOrders ?? false } },
      },
    });
    return this.toUserAdminView(user);
  }

  async adminRenameUser(userId: string, displayName: string): Promise<UserAdminView> {
    const user = await this.prisma.user.update({ where: { id: userId }, data: { displayName } });
    return this.toUserAdminView(user);
  }

  /**
   * "Delete from the list of X" — removes only the ONE submarket listing
   * (ProfessionalServiceOffering), not the account. Everything else about
   * the user (login, other roles, order history) stays intact; they just
   * stop appearing in this submarket's directory. Note completeRoleProfile
   * fully resyncs a user's offerings from scratch on every call, so if this
   * professional re-submits their role profile with this category still
   * checked, it comes back — that's existing, unrelated behavior, not a bug
   * introduced here.
   */
  /**
   * PLAN.md "Hybrid-account category persistence" — the admin-side fix-it
   * counterpart to adminRemoveServiceOffering, for a professional whose
   * listing got wiped by the completeRoleProfile bug this same change
   * fixes going forward. Idempotent (upsert, not create) so re-running it
   * is harmless. Also makes sure 'professional' is actually on roleFlags —
   * a listing with no role flag is invisible to listProfessionalsBySubmarket
   * regardless of having an offering row.
   */
  async adminAddServiceOffering(userId: string, submarketKey: string, acceptingOrders?: boolean): Promise<void> {
    const submarket = await this.prisma.submarket.findUnique({ where: { key: submarketKey } });
    if (!submarket) throw new BadRequestException(`Unknown submarket "${submarketKey}"`);
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    if (!user.roleFlags.includes('professional')) {
      await this.prisma.user.update({ where: { id: userId }, data: { roleFlags: { push: 'professional' } } });
    }
    await this.prisma.professionalServiceOffering.upsert({
      where: { userId_submarketId: { userId, submarketId: submarket.id } },
      create: { userId, submarketId: submarket.id, ...(acceptingOrders !== undefined ? { acceptingOrders } : {}) },
      update: acceptingOrders !== undefined ? { acceptingOrders } : {},
    });
  }

  async adminRemoveServiceOffering(userId: string, submarketKey: string): Promise<void> {
    const submarket = await this.prisma.submarket.findUnique({ where: { key: submarketKey } });
    if (!submarket) throw new BadRequestException(`Unknown submarket "${submarketKey}"`);
    await this.prisma.professionalServiceOffering.deleteMany({ where: { userId, submarketId: submarket.id } });
  }

  async adminSetAcceptingOrders(userId: string, submarketKey: string, acceptingOrders: boolean): Promise<void> {
    const submarket = await this.prisma.submarket.findUnique({ where: { key: submarketKey } });
    if (!submarket) throw new BadRequestException(`Unknown submarket "${submarketKey}"`);
    const updated = await this.prisma.professionalServiceOffering.updateMany({
      where: { userId, submarketId: submarket.id },
      data: { acceptingOrders },
    });
    if (updated.count === 0) throw new NotFoundException('That professional has no listing in that submarket.');
  }

  async getPayoutDestination(userId: string): Promise<PayoutDestination | null> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    if (!user.payoutBankCode || !user.payoutAccountNumber || !user.payoutAccountName) return null;
    return {
      bankCode: user.payoutBankCode,
      accountNumber: user.payoutAccountNumber,
      accountName: user.payoutAccountName,
    };
  }

  /**
   * PLAN.md "Account number verification" — resolves bankCode+accountNumber
   * against the provider before saving, catching a mistyped account
   * number here rather than deep inside a release/chargeWithSplit
   * failure later. Fails closed: any resolution error (account doesn't
   * exist, invalid bank code, or the provider's API being unreachable)
   * rejects the whole call rather than saving an unverified destination
   * — the trade-off being a real Paystack outage also blocks saving
   * payout details, accepted as the safer default for money-adjacent
   * data. When the provider can't verify at all (manual pilot,
   * accountName: null), the professional's own typed name is trusted,
   * same posture as everywhere else in that provider.
   */
  async setPayoutDestination(userId: string, dest: PayoutDestination): Promise<PayoutDestination> {
    const resolved = await this.payments.resolveAccount(dest.bankCode, dest.accountNumber).catch((err) => {
      throw new BadRequestException(
        `Could not verify this account number: ${err instanceof Error ? err.message : err}`,
      );
    });
    const accountName = resolved.accountName ?? dest.accountName;

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        payoutBankCode: dest.bankCode,
        payoutAccountNumber: dest.accountNumber,
        payoutAccountName: accountName,
      },
    });
    return { ...dest, accountName };
  }

  /**
   * PLAN.md "Split payment pivot". Deliberately NOT created here — doing
   * it eagerly on every payout-destination edit would call Paystack even
   * for a client with no gigs to be paid for. EscrowService creates it
   * lazily, once, the first time a gig of theirs actually reaches release.
   */
  async getPaystackSubaccountCode(userId: string): Promise<string | null> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    return user.paystackSubaccountCode;
  }

  async setPaystackSubaccountCode(userId: string, subaccountCode: string): Promise<void> {
    await this.prisma.user.update({ where: { id: userId }, data: { paystackSubaccountCode: subaccountCode } });
  }

  async assertRole(userId: string, role: Role): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    if (!user.roleFlags.includes(role)) {
      throw new ForbiddenException(`This action requires the '${role}' role`);
    }
  }

  /**
   * Enforces the registration rule from identity.interface.ts:
   * roles.includes('professional') requires serviceOfferingSubmarketIds.length >= 1;
   * roles.includes('client') requires seekingCategorySubmarketIds.length >= 1.
   * Hybrid (both roles) requires both — reject with 400 if either required
   * list is missing/empty, never silently skip it.
   */
  async completeRoleProfile(userId: string, input: CompleteRoleProfileInput): Promise<IdentityUser> {
    const roles = input.roles;
    if (!roles || roles.length === 0) {
      throw new BadRequestException('roles must include at least one of "client" or "professional"');
    }
    if (roles.some((r) => r !== 'client' && r !== 'professional')) {
      throw new BadRequestException('roles may only contain "client" and/or "professional"');
    }

    const wantsProfessional = roles.includes('professional');
    const wantsClient = roles.includes('client');

    // PLAN.md "Hybrid-account category persistence" — omitting one of
    // these arrays now means "leave that role's categories exactly as
    // they are," not "clear them." The old code always wiped and rebuilt
    // BOTH lists from whatever this one call happened to include, even for
    // a call that never meant to touch the other role's categories — e.g.
    // a screen that only edits client seeking-categories, submitting
    // roles without serviceOfferingSubmarketIds, would silently delete
    // every professional service offering. Real bug, confirmed against a
    // live account whose dry-cleaning listing vanished this exact way.
    const touchesServiceOfferings = input.serviceOfferingSubmarketIds !== undefined;
    const touchesSeekingCategories = input.seekingCategorySubmarketIds !== undefined;
    const serviceOfferingIds = input.serviceOfferingSubmarketIds ?? [];
    const seekingCategoryIds = input.seekingCategorySubmarketIds ?? [];

    if (wantsProfessional) {
      const willHaveOfferings = touchesServiceOfferings
        ? serviceOfferingIds.length > 0
        : (await this.prisma.professionalServiceOffering.count({ where: { userId } })) > 0;
      if (!willHaveOfferings) {
        throw new BadRequestException('serviceOfferingSubmarketIds must have at least one entry for the "professional" role');
      }
    }
    if (wantsClient) {
      const willHaveSeekingCategories = touchesSeekingCategories
        ? seekingCategoryIds.length > 0
        : (await this.prisma.clientSeekingCategory.count({ where: { userId } })) > 0;
      if (!willHaveSeekingCategories) {
        throw new BadRequestException('seekingCategorySubmarketIds must have at least one entry for the "client" role');
      }
    }

    const allSubmarketIds = [
      ...new Set([...(touchesServiceOfferings ? serviceOfferingIds : []), ...(touchesSeekingCategories ? seekingCategoryIds : [])]),
    ];
    if (allSubmarketIds.length > 0) {
      const found = await this.prisma.submarket.findMany({
        where: { id: { in: allSubmarketIds } },
        select: { id: true },
      });
      if (found.length !== allSubmarketIds.length) {
        throw new BadRequestException('One or more submarket IDs do not exist');
      }
    }

    // PLAN.md "Individual vs business accounts" — omitting accountType
    // leaves it as whatever the account already had, so a plain
    // submarket-picks edit can never silently downgrade/reset business
    // status. Passing 'business' here is ALSO how an existing individual
    // account converts — there's no separate conversion endpoint.
    let accountType: AccountType | undefined;
    let normalizedBusinessProfile: BusinessProfileInput | undefined;
    if (input.accountType !== undefined) {
      if (input.accountType !== 'individual' && input.accountType !== 'business') {
        throw new BadRequestException('accountType must be "individual" or "business"');
      }
      accountType = input.accountType;
      if (accountType === 'business') {
        if (!wantsProfessional) {
          throw new BadRequestException('A business account requires the "professional" role — individual clients don\'t register a company');
        }
        if (!input.businessProfile) {
          throw new BadRequestException('businessProfile is required when accountType is "business"');
        }
        normalizedBusinessProfile = normalizeBusinessProfile(input.businessProfile);
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { roleFlags: roles, ...(accountType !== undefined ? { accountType } : {}) },
      });

      if (accountType === 'business' && normalizedBusinessProfile) {
        await tx.businessProfile.upsert({
          where: { userId },
          create: { userId, ...normalizedBusinessProfile },
          update: { ...normalizedBusinessProfile },
        });
      }

      // Replace-in-full, but ONLY for a list the caller actually sent —
      // see touchesServiceOfferings/touchesSeekingCategories above. A call
      // that never mentions a given array leaves those existing rows
      // completely untouched, which is what makes "set up as a dry
      // cleaner once, it persists" actually true for a hybrid account.
      if (touchesServiceOfferings) {
        await tx.professionalServiceOffering.deleteMany({ where: { userId } });
        if (serviceOfferingIds.length > 0) {
          await tx.professionalServiceOffering.createMany({
            data: serviceOfferingIds.map((submarketId) => ({ userId, submarketId })),
          });
        }
      }

      if (touchesSeekingCategories) {
        await tx.clientSeekingCategory.deleteMany({ where: { userId } });
        if (seekingCategoryIds.length > 0) {
          await tx.clientSeekingCategory.createMany({
            data: seekingCategoryIds.map((submarketId) => ({ userId, submarketId })),
          });
        }
      }
    });

    return this.getUser(userId);
  }
}
