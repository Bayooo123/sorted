import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { IdentityService } from '../identity/identity.service';
import { isValidImageDataUri } from '../../common/image-data-uri';
import {
  AdvanceDto, ComplaintDto, CreateOrderDto, DelayDto, ItemDto, PersonDto, ProfileDto, RegisterDto, ReviewDto, UpdateMeDto,
} from './dto/ojonya.dto';
import { complaintRef, CUSTOMER_CAN_CANCEL, DESIGNER_CLOSED, DESIGNER_PENDING, nextStatus, orderRef, toKobo, toNaira } from './ojonya.rules';

const MAX_PHOTO_BYTES = 1_500_000;

export const ORDER_INCLUDE = {
  designer: { select: { id: true, brandName: true, userId: true } },
  item: { select: { photoId: true } },
  events: { orderBy: { createdAt: 'asc' } },
  payments: { orderBy: { createdAt: 'asc' } },
  messages: { orderBy: { createdAt: 'asc' } },
  review: true,
  complaints: { orderBy: { createdAt: 'desc' } },
} satisfies Prisma.OjonyaOrderInclude;
export type FullOrder = Prisma.OjonyaOrderGetPayload<{ include: typeof ORDER_INCLUDE }>;

/**
 * PLAN.md "Ojonya" — everything a customer or a designer can do. Accounts
 * are Sorted's (IdentityService); every other row lives in Ojonya* tables.
 * Front-desk actions are in OjonyaDeskService.
 */
@Injectable()
export class OjonyaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: IdentityService,
  ) {}

  // --- accounts -----------------------------------------------------------

  async register(dto: RegisterDto) {
    const auth = await this.identity.signup({
      email: dto.email, phone: dto.phone, password: dto.password, name: `${dto.firstName.trim()} ${dto.surname.trim()}`, skipWelcome: true,
    });
    await this.createProfile(auth.user.id, dto);
    return { accessToken: auth.accessToken, me: await this.me(auth.user.id) };
  }

  /** Also the path for someone who already has a Sorted or Enough login. */
  async createProfile(userId: string, dto: ProfileDto) {
    if (await this.prisma.ojonyaProfile.findUnique({ where: { userId } })) throw new ConflictException('You already have an Ojonya profile');
    const user = await this.identity.getUser(userId);
    await this.prisma.$transaction(async (tx) => {
      await tx.ojonyaProfile.create({
        data: {
          userId, role: dto.role, firstName: dto.firstName.trim(), surname: dto.surname.trim(), phone: user.phone ?? '', email: user.email ?? '',
          age: dto.age, shopsFor: dto.role === 'customer' ? dto.shopsFor ?? null : null,
        },
      });
      if (dto.role === 'designer') {
        await tx.ojonyaDesigner.create({
          data: { userId, brandName: dto.brandName!.trim(), sews: dto.sews!, area: dto.area!.trim(), address: dto.address!.trim() },
        });
      }
    });
    return this.me(userId);
  }

  async me(userId: string) {
    const profile = await this.prisma.ojonyaProfile.findUnique({ where: { userId } });
    if (!profile) return { profile: null };
    const { id: _id, userId: _userId, ...safe } = profile;
    if (profile.role === 'designer') {
      const d = await this.designerOf(userId);
      const [received, pending, closed, rating] = await Promise.all([
        this.prisma.ojonyaOrder.count({ where: { designerId: d.id, status: { in: ['paid', ...DESIGNER_PENDING, ...DESIGNER_CLOSED] } } }),
        this.prisma.ojonyaOrder.count({ where: { designerId: d.id, status: { in: DESIGNER_PENDING } } }),
        this.prisma.ojonyaOrder.count({ where: { designerId: d.id, status: { in: DESIGNER_CLOSED } } }),
        this.rating(d.id),
      ]);
      const { userId: _u, ...designer } = d;
      return { profile: safe, designer: { ...designer, ...rating }, counts: { received, pending, closed } };
    }
    const [total, received, people] = await Promise.all([
      this.prisma.ojonyaOrder.count({ where: { userId } }),
      this.prisma.ojonyaOrder.count({ where: { userId, status: { in: DESIGNER_CLOSED } } }),
      this.people(userId),
    ]);
    const cancelled = await this.prisma.ojonyaOrder.count({ where: { userId, status: 'cancelled' } });
    return { profile: safe, counts: { total, active: total - received - cancelled, received }, people };
  }

  async updateMe(userId: string, dto: UpdateMeDto) {
    const { firstName, surname, age, ...forDesigner } = dto;
    await this.profileOf(userId);
    await this.prisma.ojonyaProfile.update({ where: { userId }, data: { firstName: firstName?.trim(), surname: surname?.trim(), age } });
    if (Object.keys(forDesigner).length) {
      await this.designerOf(userId);
      await this.prisma.ojonyaDesigner.update({ where: { userId }, data: forDesigner });
    }
    return this.me(userId);
  }

  // --- photos -------------------------------------------------------------

  async addPhoto(userId: string, dataUri: string) {
    if (!isValidImageDataUri(dataUri)) throw new BadRequestException('That photo could not be read. Use a JPG, PNG or WebP picture.');
    const [head, body] = dataUri.split(',', 2);
    const bytes = Buffer.from(body, 'base64');
    if (!bytes.length || bytes.length > MAX_PHOTO_BYTES) throw new BadRequestException('That photo is too large');
    const mime = head.slice(5).split(';')[0].toLowerCase().replace(/^image\/jpg$/, 'image/jpeg');
    const photo = await this.prisma.ojonyaPhoto.create({ data: { userId, mime, bytes }, select: { id: true } });
    return photo;
  }

  async photo(id: string) {
    const photo = await this.prisma.ojonyaPhoto.findUnique({ where: { id } });
    if (!photo) throw new NotFoundException('Photo not found');
    return photo;
  }

  private async assertOwnPhotos(userId: string, ids: (string | undefined)[]) {
    const wanted = [...new Set(ids.filter((i): i is string => !!i))];
    if (!wanted.length) return;
    const n = await this.prisma.ojonyaPhoto.count({ where: { id: { in: wanted }, userId } });
    if (n !== wanted.length) throw new BadRequestException('One of the photos could not be found. Add it again.');
  }

  // --- catalogue ----------------------------------------------------------

  async items(query: { wearer?: string; category?: string; q?: string }) {
    const q = query.q?.trim().slice(0, 60);
    const items = await this.prisma.ojonyaItem.findMany({
      where: {
        status: 'live',
        designer: { status: 'approved', paused: false },
        wearer: query.wearer || undefined,
        category: query.category || undefined,
        ...(q ? { OR: ['name', 'category', 'material'].map((f) => ({ [f]: { contains: q, mode: 'insensitive' } })) } : {}),
      },
      include: { designer: { select: { id: true, brandName: true, area: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const ratings = await this.ratings([...new Set(items.map((i) => i.designerId))]);
    return items.map((i) => this.itemView(i, ratings[i.designerId]));
  }

  async item(id: string) {
    const i = await this.prisma.ojonyaItem.findFirst({
      where: { id, status: 'live', designer: { status: 'approved' } },
      include: { designer: { select: { id: true, brandName: true, area: true, paused: true } } },
    });
    if (!i) throw new NotFoundException('This style is no longer listed');
    return { ...this.itemView(i, await this.rating(i.designerId)), paused: i.designer.paused };
  }

  private itemView(
    i: Prisma.OjonyaItemGetPayload<object> & { designer?: { id: string; brandName: string; area: string } },
    rating?: { stars: number | null; reviews: number },
  ) {
    return {
      id: i.id, name: i.name, category: i.category, wearer: i.wearer, photoId: i.photoId, material: i.material, yards: i.yards, days: i.days,
      sleeves: i.sleeves, colours: i.colours, status: i.status, statusNote: i.statusNote,
      sewing: toNaira(i.sewingKobo), materialCost: toNaira(i.materialKobo), cap: toNaira(i.capKobo), price: toNaira(i.sewingKobo + i.materialKobo),
      designer: i.designer ? { id: i.designer.id, brandName: i.designer.brandName, area: i.designer.area, ...rating } : undefined,
    };
  }

  /** What anyone may see of a designer: never the phone number, address, bank details or pending orders. */
  async designerPage(id: string) {
    const d = await this.prisma.ojonyaDesigner.findFirst({ where: { id, status: 'approved' } });
    if (!d) throw new NotFoundException('Designer not found');
    const [finished, rating, items, reviews] = await Promise.all([
      this.prisma.ojonyaOrder.count({ where: { designerId: id, status: { in: DESIGNER_CLOSED } } }),
      this.rating(id),
      this.prisma.ojonyaItem.findMany({ where: { designerId: id, status: 'live' }, orderBy: { createdAt: 'desc' } }),
      this.prisma.ojonyaReview.findMany({ where: { designerId: id }, orderBy: { createdAt: 'desc' }, take: 100 }),
    ]);
    return {
      id: d.id, brandName: d.brandName, area: d.area, sews: d.sews, paused: d.paused, finished, ...rating,
      items: items.map((i) => this.itemView(i)),
      reviews: reviews.map(({ id: rid, firstName, title, stars, body, reply, createdAt }) => ({ id: rid, firstName, title, stars, body, reply, createdAt })),
    };
  }

  private async rating(designerId: string) {
    return (await this.ratings([designerId]))[designerId] ?? { stars: null, reviews: 0 };
  }

  private async ratings(ids: string[]): Promise<Record<string, { stars: number | null; reviews: number }>> {
    if (!ids.length) return {};
    const rows = await this.prisma.ojonyaReview.groupBy({ by: ['designerId'], where: { designerId: { in: ids } }, _avg: { stars: true }, _count: { _all: true } });
    return Object.fromEntries(rows.map((r) => [r.designerId, { stars: r._avg.stars === null ? null : Math.round(r._avg.stars * 10) / 10, reviews: r._count._all }]));
  }

  // --- measurements -------------------------------------------------------

  people(userId: string) {
    return this.prisma.ojonyaPerson.findMany({ where: { userId }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true, wearer: true, measurements: true, updatedAt: true } });
  }

  async savePerson(userId: string, dto: PersonDto, id?: string) {
    const entries = Object.entries(dto.measurements);
    if (!entries.length || entries.length > 20 || entries.some(([k, v]) => !/^[a-zA-Z]{2,20}$/.test(k) || typeof v !== 'number' || !(v > 0 && v < 120))) {
      throw new BadRequestException('Check the measurements. Each one should be a number in inches.');
    }
    const data = { name: dto.name.trim(), wearer: dto.wearer, measurements: Object.fromEntries(entries) };
    if (!id) return this.prisma.ojonyaPerson.create({ data: { ...data, userId } });
    const own = await this.prisma.ojonyaPerson.findFirst({ where: { id, userId } });
    if (!own) throw new NotFoundException('Measurements not found');
    return this.prisma.ojonyaPerson.update({ where: { id }, data });
  }

  // --- customer orders ----------------------------------------------------

  async createOrder(userId: string, dto: CreateOrderDto) {
    await this.profileOf(userId);
    const person = await this.prisma.ojonyaPerson.findFirst({ where: { id: dto.personId, userId } });
    if (!person) throw new BadRequestException('Add the measurements first');
    await this.assertOwnPhotos(userId, dto.photoIds);
    const choices = Object.entries(dto.choices);
    if (choices.length > 15 || choices.some(([k, v]) => typeof v !== 'string' || k.length > 30 || v.length > 120)) throw new BadRequestException('Check your choices');

    let designerId: string | null = null;
    if (dto.itemId) {
      const item = await this.item(dto.itemId);
      if (item.paused) throw new ConflictException('This designer is not taking orders right now');
      designerId = item.designer!.id;
    }
    const order = await this.prisma.ojonyaOrder.create({
      data: {
        userId, designerId, itemId: dto.itemId ?? null, title: dto.title.trim(), wearer: dto.wearer, choices: dto.choices, notes: dto.notes?.trim() || null,
        photoIds: dto.photoIds, personName: person.name, measurements: person.measurements as Prisma.InputJsonValue, addressText: dto.addressText.trim(),
        area: dto.area.trim(), contactPhone: dto.contactPhone, neededBy: dto.neededBy ? new Date(dto.neededBy) : null,
        events: { create: { status: 'requested', actor: 'customer' } },
      },
    });
    return this.order(userId, order.id);
  }

  async orders(userId: string) {
    const orders = await this.prisma.ojonyaOrder.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, include: ORDER_INCLUDE, take: 100 });
    return orders.map((o) => this.customerView(o));
  }

  async order(userId: string, id: string) {
    return this.customerView(await this.ownOrder(userId, id));
  }

  async choosePlan(userId: string, id: string, plan: 'full' | 'part') {
    const o = await this.ownOrder(userId, id);
    if (!['quoted', 'awaiting_payment'].includes(o.status) || o.paidKobo > 0n) throw new ConflictException('This order has moved on. Refresh to see it.');
    await this.move(o.id, o.status, 'awaiting_payment', 'customer', plan === 'full' ? 'Paying in full' : 'Paying in part', undefined, { payPlan: plan });
    return this.order(userId, id);
  }

  async cancel(userId: string, id: string) {
    const o = await this.ownOrder(userId, id);
    if (!CUSTOMER_CAN_CANCEL.includes(o.status) || o.paidKobo > 0n) throw new ConflictException('Work has been paid for. Send a complaint or call the front desk to cancel.');
    await this.move(o.id, o.status, 'cancelled', 'customer');
    return this.order(userId, id);
  }

  async confirmFit(userId: string, id: string) {
    const o = await this.ownOrder(userId, id);
    if (o.status !== 'delivered') throw new ConflictException('This order has not been delivered yet');
    await this.move(o.id, 'delivered', 'completed', 'customer', 'It fits');
    return this.order(userId, id);
  }

  async review(userId: string, id: string, dto: ReviewDto) {
    const o = await this.ownOrder(userId, id);
    if (!DESIGNER_CLOSED.includes(o.status) || !o.designerId) throw new ConflictException('You can review an order once it is delivered');
    if (o.review) throw new ConflictException('You have already reviewed this order');
    const profile = await this.profileOf(userId);
    await this.prisma.ojonyaReview.create({ data: { orderId: id, designerId: o.designerId, firstName: profile.firstName, title: o.title, stars: dto.stars, body: dto.body.trim() } });
    return this.order(userId, id);
  }

  // --- messages (customer and designer share one thread) -------------------

  async message(userId: string, id: string, body: string) {
    const o = await this.prisma.ojonyaOrder.findUnique({ where: { id }, include: { designer: true } });
    const sender = o?.userId === userId ? 'customer' : o?.designer?.userId === userId && this.designerMaySee(o.status) ? 'designer' : null;
    if (!o || !sender) throw new NotFoundException('Order not found');
    if (['cancelled', 'completed'].includes(o.status)) throw new ConflictException('This order is closed');
    await this.prisma.ojonyaMessage.create({ data: { orderId: id, sender, body: body.trim() } });
    return { ok: true };
  }

  // --- complaints ---------------------------------------------------------

  async complain(userId: string, dto: ComplaintDto) {
    const profile = await this.profileOf(userId);
    if (dto.orderId) {
      if (profile.role === 'customer') await this.ownOrder(userId, dto.orderId);
      else await this.designerOrder(userId, dto.orderId);
    }
    await this.assertOwnPhotos(userId, [dto.photoId]);
    const c = await this.prisma.ojonyaComplaint.create({
      data: { userId, orderId: dto.orderId ?? null, reason: dto.reason, detail: dto.detail.trim(), wants: dto.wants, photoId: dto.photoId ?? null },
    });
    return { id: c.id, ref: complaintRef(c.number) };
  }

  async complaints(userId: string) {
    const rows = await this.prisma.ojonyaComplaint.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, include: { order: { select: { title: true, number: true } } } });
    return rows.map((c) => ({
      id: c.id, ref: complaintRef(c.number), reason: c.reason, detail: c.detail, wants: c.wants, status: c.status, decision: c.decision, createdAt: c.createdAt,
      designerReplied: !!c.designerReply, order: c.order ? { title: c.order.title, ref: orderRef(c.order.number) } : null,
    }));
  }

  // --- designer -----------------------------------------------------------

  async designerItems(userId: string) {
    const d = await this.designerOf(userId);
    return (await this.prisma.ojonyaItem.findMany({ where: { designerId: d.id }, orderBy: { createdAt: 'desc' } })).map((i) => this.itemView(i));
  }

  async saveItem(userId: string, dto: ItemDto, id?: string) {
    const d = await this.designerOf(userId);
    await this.assertOwnPhotos(userId, [dto.photoId]);
    const data = {
      name: dto.name.trim(), category: dto.category, wearer: dto.wearer, photoId: dto.photoId, sewingKobo: toKobo(dto.sewing), material: dto.material.trim(), yards: dto.yards,
      materialKobo: toKobo(dto.materialCost), days: dto.days, sleeves: dto.sleeves, colours: dto.colours, capKobo: dto.cap === undefined ? null : toKobo(dto.cap),
      status: 'pending', statusNote: null, // every new or edited listing is checked before it goes live
    };
    if (id) await this.ownItem(d.id, id);
    const item = id ? await this.prisma.ojonyaItem.update({ where: { id }, data }) : await this.prisma.ojonyaItem.create({ data: { ...data, designerId: d.id } });
    return this.itemView(item);
  }

  async setItemStatus(userId: string, id: string, status: 'live' | 'hidden') {
    const d = await this.designerOf(userId);
    const item = await this.ownItem(d.id, id);
    if (!['live', 'hidden'].includes(item.status)) throw new ConflictException('This is still being checked');
    return this.itemView(await this.prisma.ojonyaItem.update({ where: { id }, data: { status } }));
  }

  private async ownItem(designerId: string, id: string) {
    const item = await this.prisma.ojonyaItem.findFirst({ where: { id, designerId } });
    if (!item) throw new NotFoundException('Listing not found');
    return item;
  }

  async designerOrders(userId: string) {
    const d = await this.designerOf(userId);
    const orders = await this.prisma.ojonyaOrder.findMany({
      where: { designerId: d.id, status: { in: ['paid', ...DESIGNER_PENDING, ...DESIGNER_CLOSED] } },
      orderBy: { createdAt: 'desc' }, include: ORDER_INCLUDE, take: 200,
    });
    return orders.map((o) => this.designerView(o));
  }

  async designerAdvance(userId: string, id: string, dto: AdvanceDto) {
    const o = await this.designerOrder(userId, id);
    const to = nextStatus('designer', o.status);
    if (o.status !== dto.from || !to) throw new ConflictException('This order has moved on. Refresh to see it.');
    await this.assertOwnPhotos(userId, [dto.photoId]);
    await this.move(id, o.status, to, 'designer', dto.note, dto.photoId);
    return this.designerView(await this.designerOrder(userId, id));
  }

  async decline(userId: string, id: string, reason: string) {
    const o = await this.designerOrder(userId, id);
    if (o.status !== 'paid') throw new ConflictException('You have already accepted this order. Call the front desk.');
    // The reason is for the front desk only: it is stored as a desk-visible event, and the designer is taken off.
    await this.move(id, 'paid', 'needs_designer', 'designer', reason, undefined, { designerId: null });
    return { ok: true };
  }

  async delay(userId: string, id: string, dto: DelayDto) {
    const o = await this.designerOrder(userId, id);
    if (!['accepted', 'material_bought', 'cut'].includes(o.status)) throw new ConflictException('This order cannot be delayed now');
    const arriveBy = new Date(dto.arriveBy);
    if (o.arriveBy && arriveBy <= o.arriveBy) throw new BadRequestException('Pick a date after the current one');
    await this.prisma.$transaction([
      this.prisma.ojonyaOrder.update({ where: { id }, data: { arriveBy } }),
      this.prisma.ojonyaOrderEvent.create({ data: { orderId: id, status: 'delayed', actor: 'designer', note: dto.reason.trim() } }),
    ]);
    return this.designerView(await this.designerOrder(userId, id));
  }

  async replyComplaint(userId: string, complaintId: string, body: string) {
    const d = await this.designerOf(userId);
    const c = await this.prisma.ojonyaComplaint.findFirst({ where: { id: complaintId, order: { designerId: d.id } } });
    if (!c || c.userId === userId) throw new NotFoundException('Complaint not found');
    if (c.status !== 'open') throw new ConflictException('This complaint is settled');
    await this.prisma.ojonyaComplaint.update({ where: { id: complaintId }, data: { designerReply: body.trim() } });
    return { ok: true };
  }

  async replyReview(userId: string, reviewId: string, body: string) {
    const d = await this.designerOf(userId);
    const r = await this.prisma.ojonyaReview.findFirst({ where: { id: reviewId, designerId: d.id } });
    if (!r) throw new NotFoundException('Review not found');
    await this.prisma.ojonyaReview.update({ where: { id: reviewId }, data: { reply: body.trim() } });
    return { ok: true };
  }

  // --- shared -------------------------------------------------------------

  /**
   * Status change + event, atomically. The where clause includes the old
   * status, so two people acting at once can never both win.
   */
  async move(id: string, from: string, to: string, actor: 'customer' | 'designer' | 'desk', note?: string, photoId?: string, data: Prisma.OjonyaOrderUncheckedUpdateManyInput = {}) {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.ojonyaOrder.updateMany({ where: { id, status: from }, data: { ...data, status: to } });
      if (count !== 1) throw new ConflictException('This order has moved on. Refresh to see it.');
      await tx.ojonyaOrderEvent.create({ data: { orderId: id, status: to, actor, note: note?.trim() || null, photoId: photoId ?? null } });
    });
  }

  private designerMaySee(status: string) {
    return ['paid', ...DESIGNER_PENDING, ...DESIGNER_CLOSED].includes(status);
  }

  private async profileOf(userId: string) {
    const p = await this.prisma.ojonyaProfile.findUnique({ where: { userId } });
    if (!p) throw new ForbiddenException('Finish your Ojonya profile first');
    return p;
  }

  private async designerOf(userId: string) {
    const d = await this.prisma.ojonyaDesigner.findUnique({ where: { userId } });
    if (!d) throw new ForbiddenException('This is for designers only');
    return d;
  }

  private async ownOrder(userId: string, id: string): Promise<FullOrder> {
    const o = await this.prisma.ojonyaOrder.findFirst({ where: { id, userId }, include: ORDER_INCLUDE });
    if (!o) throw new NotFoundException('Order not found');
    return o;
  }

  private async designerOrder(userId: string, id: string): Promise<FullOrder> {
    const d = await this.designerOf(userId);
    const o = await this.prisma.ojonyaOrder.findFirst({ where: { id, designerId: d.id }, include: ORDER_INCLUDE });
    if (!o || !this.designerMaySee(o.status)) throw new NotFoundException('Order not found');
    return o;
  }

  private base(o: FullOrder) {
    return {
      id: o.id, ref: orderRef(o.number), title: o.title, wearer: o.wearer, choices: o.choices, notes: o.notes, photoIds: o.photoIds, itemPhotoId: o.item?.photoId ?? null,
      personName: o.personName, measurements: o.measurements, status: o.status, arriveBy: o.arriveBy, neededBy: o.neededBy, createdAt: o.createdAt,
      messages: o.messages.map(({ id, sender, body, createdAt }) => ({ id, sender, body, createdAt })),
    };
  }

  private customerView(o: FullOrder) {
    return {
      ...this.base(o),
      designer: o.designer ? { id: o.designer.id, brandName: o.designer.brandName } : null,
      addressText: o.addressText, area: o.area, contactPhone: o.contactPhone, quoteNote: o.quoteNote, payPlan: o.payPlan,
      material: toNaira(o.materialKobo), sewing: toNaira(o.sewingKobo), delivery: toNaira(o.deliveryKobo), total: toNaira(o.totalKobo), deposit: toNaira(o.depositKobo),
      paid: toNaira(o.paidKobo),
      payments: o.payments.map((p) => ({ amount: toNaira(p.amountKobo), method: p.method, createdAt: p.createdAt })),
      // A designer's reason for declining stays with the front desk.
      events: o.events.map((e) => ({ status: e.status, createdAt: e.createdAt, photoId: e.photoId, note: e.status === 'needs_designer' ? null : e.note })),
      review: o.review ? { stars: o.review.stars, body: o.review.body, reply: o.review.reply } : null,
      complaints: o.complaints.filter((c) => c.userId === o.userId).map((c) => ({ ref: complaintRef(c.number), status: c.status })),
    };
  }

  /** No surname, phone or street address: Ojonya's rider moves the clothes, so the designer never needs them. */
  private designerView(o: FullOrder) {
    return {
      ...this.base(o),
      area: o.area, earns: toNaira(o.designerKobo), paidOut: !!o.designerPaidAt,
      events: o.events.map((e) => ({ status: e.status, createdAt: e.createdAt, note: e.actor === 'customer' ? null : e.note, photoId: e.photoId })),
      review: o.review ? { id: o.review.id, stars: o.review.stars, body: o.review.body, firstName: o.review.firstName, reply: o.review.reply } : null,
      complaints: o.complaints
        .filter((c) => c.userId === o.userId)
        .map((c) => ({ id: c.id, ref: complaintRef(c.number), reason: c.reason, detail: c.detail, photoId: c.photoId, status: c.status, reply: c.designerReply, decision: c.decision })),
    };
  }
}
