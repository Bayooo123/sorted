import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { DeskDecisionDto, PaymentDto, QuoteDto } from './dto/ojonya.dto';
import { complaintRef, nextStatus, orderRef, toKobo, toNaira } from './ojonya.rules';
import { FullOrder, ORDER_INCLUDE, OjonyaService } from './ojonya.service';

/** The front desk: prices orders, records money, approves designers and listings, checks work and settles complaints. AdminGuard only. */
@Injectable()
export class OjonyaDeskService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ojonya: OjonyaService,
  ) {}

  async overview() {
    const [orders, designers, items, complaints, profiles] = await Promise.all([
      this.prisma.ojonyaOrder.findMany({ orderBy: { updatedAt: 'desc' }, include: ORDER_INCLUDE, take: 300 }),
      this.prisma.ojonyaDesigner.findMany({ orderBy: { createdAt: 'desc' } }),
      this.prisma.ojonyaItem.findMany({ orderBy: { createdAt: 'desc' }, include: { designer: { select: { brandName: true } } }, take: 300 }),
      this.prisma.ojonyaComplaint.findMany({ orderBy: { createdAt: 'desc' }, include: { order: { select: { id: true, title: true, number: true } } }, take: 200 }),
      this.prisma.ojonyaProfile.findMany({ select: { userId: true, firstName: true, surname: true, phone: true, email: true, role: true } }),
    ]);
    const who = new Map(profiles.map(({ userId, ...p }) => [userId, p]));
    return {
      orders: orders.map((o) => this.view(o, who.get(o.userId))),
      designers: designers.map((d) => ({ ...d, person: who.get(d.userId) ?? null })),
      items: items.map((i) => ({
        id: i.id, name: i.name, category: i.category, wearer: i.wearer, photoId: i.photoId, material: i.material, yards: i.yards, days: i.days, sleeves: i.sleeves,
        colours: i.colours, status: i.status, brandName: i.designer.brandName, sewing: toNaira(i.sewingKobo), materialCost: toNaira(i.materialKobo), cap: toNaira(i.capKobo),
      })),
      complaints: complaints.map((c) => ({
        id: c.id, ref: complaintRef(c.number), reason: c.reason, detail: c.detail, wants: c.wants, photoId: c.photoId, designerReply: c.designerReply, status: c.status,
        decision: c.decision, createdAt: c.createdAt, person: who.get(c.userId) ?? null, order: c.order ? { id: c.order.id, title: c.order.title, ref: orderRef(c.order.number) } : null,
      })),
      customers: profiles.filter((p) => p.role === 'customer').length,
    };
  }

  private view(o: FullOrder, person?: { firstName: string; surname: string; phone: string; email: string }) {
    return {
      id: o.id, ref: orderRef(o.number), title: o.title, wearer: o.wearer, choices: o.choices, notes: o.notes, photoIds: o.photoIds, itemPhotoId: o.item?.photoId ?? null,
      personName: o.personName, measurements: o.measurements, status: o.status, arriveBy: o.arriveBy, neededBy: o.neededBy, createdAt: o.createdAt, addressText: o.addressText,
      area: o.area, contactPhone: o.contactPhone, quoteNote: o.quoteNote, payPlan: o.payPlan, designer: o.designer ? { id: o.designer.id, brandName: o.designer.brandName } : null,
      material: toNaira(o.materialKobo), sewing: toNaira(o.sewingKobo), delivery: toNaira(o.deliveryKobo), total: toNaira(o.totalKobo), deposit: toNaira(o.depositKobo),
      designerPay: toNaira(o.designerKobo), designerPaidAt: o.designerPaidAt, paid: toNaira(o.paidKobo), customer: person ?? null,
      payments: o.payments.map((p) => ({ amount: toNaira(p.amountKobo), method: p.method, reference: p.reference, confirmedBy: p.confirmedBy, createdAt: p.createdAt })),
      events: o.events.map(({ status, actor, note, photoId, createdAt }) => ({ status, actor, note, photoId, createdAt })),
      messages: o.messages.map(({ sender, body, createdAt }) => ({ sender, body, createdAt })),
    };
  }

  private async find(id: string) {
    const o = await this.prisma.ojonyaOrder.findUnique({ where: { id } });
    if (!o) throw new NotFoundException('Order not found');
    return o;
  }

  private async approvedDesigner(id: string) {
    const d = await this.prisma.ojonyaDesigner.findUnique({ where: { id } });
    if (!d || d.status !== 'approved') throw new BadRequestException('Pick an approved designer');
    return d;
  }

  async decideDesigner(id: string, dto: DeskDecisionDto) {
    if (dto.status === 'live') throw new BadRequestException('Choose approved or rejected');
    await this.prisma.ojonyaDesigner.update({ where: { id }, data: { status: dto.status, statusNote: dto.note?.trim() || null } }).catch(() => {
      throw new NotFoundException('Designer not found');
    });
    return { ok: true };
  }

  async decideItem(id: string, dto: DeskDecisionDto) {
    if (dto.status === 'approved') throw new BadRequestException('Choose live or rejected');
    await this.prisma.ojonyaItem.update({ where: { id }, data: { status: dto.status, statusNote: dto.note?.trim() || null } }).catch(() => {
      throw new NotFoundException('Listing not found');
    });
    return { ok: true };
  }

  async quote(id: string, dto: QuoteDto) {
    const o = await this.find(id);
    if (!['requested', 'quoted', 'awaiting_payment'].includes(o.status) || o.paidKobo > 0n) throw new ConflictException('This order can no longer be priced');
    const total = dto.material + dto.sewing + dto.delivery;
    if (total <= 0) throw new BadRequestException('The total must be more than zero');
    if (dto.deposit > total) throw new BadRequestException('The first payment cannot be more than the total');
    if (dto.designerPay > total) throw new BadRequestException('The designer cannot be paid more than the customer pays');
    if (dto.designerId) await this.approvedDesigner(dto.designerId);
    await this.ojonya.move(id, o.status, 'quoted', 'desk', undefined, undefined, {
      materialKobo: toKobo(dto.material), sewingKobo: toKobo(dto.sewing), deliveryKobo: toKobo(dto.delivery), totalKobo: toKobo(total), depositKobo: toKobo(dto.deposit),
      designerKobo: toKobo(dto.designerPay), arriveBy: new Date(dto.arriveBy), quoteNote: dto.note?.trim() || null, payPlan: null, ...(dto.designerId ? { designerId: dto.designerId } : {}),
    });
    return { ok: true };
  }

  /** Money the desk has seen arrive. `reference` is unique, so recording the same transfer twice is refused. */
  async recordPayment(id: string, dto: PaymentDto, confirmedBy: string) {
    if (dto.amount === 0) throw new BadRequestException('Enter the amount');
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "OjonyaOrder" WHERE id = ${id} FOR UPDATE`;
      const o = await tx.ojonyaOrder.findUnique({ where: { id } });
      if (!o) throw new NotFoundException('Order not found');
      if (o.totalKobo === null || ['requested', 'quoted'].includes(o.status)) throw new ConflictException('The customer has not accepted a price yet');
      const paid = o.paidKobo + toKobo(dto.amount);
      if (paid < 0n) throw new BadRequestException('You cannot refund more than was paid');
      if (paid > o.totalKobo) throw new BadRequestException(`That is more than the total. ${toNaira(o.totalKobo - o.paidKobo)} is left to pay.`);
      if (await tx.ojonyaPayment.findUnique({ where: { reference: dto.reference.trim() } })) throw new ConflictException('That reference is already recorded');
      await tx.ojonyaPayment.create({ data: { orderId: id, amountKobo: toKobo(dto.amount), method: dto.method, reference: dto.reference.trim(), confirmedBy } });
      const due = o.payPlan === 'part' ? o.depositKobo! : o.totalKobo;
      const starts = o.status === 'awaiting_payment' && paid >= due;
      const status = starts ? (o.designerId ? 'paid' : 'needs_designer') : o.status;
      await tx.ojonyaOrder.update({ where: { id }, data: { paidKobo: paid, status } });
      if (starts) await tx.ojonyaOrderEvent.create({ data: { orderId: id, status: 'paid', actor: 'desk' } });
    });
    return { ok: true };
  }

  async assign(id: string, designerId: string) {
    const o = await this.find(id);
    if (!['needs_designer', 'paid'].includes(o.status)) throw new ConflictException('A designer is already working on this order');
    const d = await this.approvedDesigner(designerId);
    await this.ojonya.move(id, o.status, 'paid', 'desk', `Given to ${d.brandName}`, undefined, { designerId });
    return { ok: true };
  }

  async advance(id: string, from: string, note?: string) {
    const o = await this.find(id);
    const to = nextStatus('desk', o.status);
    if (o.status !== from || !to) throw new ConflictException('This order has moved on. Refresh to see it.');
    if (to === 'delivered' && o.paidKobo < (o.totalKobo ?? 0n)) throw new ConflictException(`Record the balance first: ₦${toNaira((o.totalKobo ?? 0n) - o.paidKobo)!.toLocaleString('en-NG')} is left to pay.`);
    await this.ojonya.move(id, o.status, to, 'desk', note);
    return { ok: true };
  }

  async cancel(id: string, reason: string) {
    const o = await this.find(id);
    if (['cancelled', 'completed'].includes(o.status)) throw new ConflictException('This order is closed');
    await this.ojonya.move(id, o.status, 'cancelled', 'desk', reason);
    return { ok: true };
  }

  async markDesignerPaid(id: string) {
    const o = await this.find(id);
    if (!o.designerId || !['delivered', 'completed'].includes(o.status)) throw new ConflictException('Pay the designer after delivery');
    if (await this.prisma.ojonyaComplaint.count({ where: { orderId: id, status: 'open' } })) throw new ConflictException('Settle the open complaint first');
    const { count } = await this.prisma.ojonyaOrder.updateMany({ where: { id, designerPaidAt: null }, data: { designerPaidAt: new Date() } });
    if (!count) throw new ConflictException('Already marked as paid');
    return { ok: true };
  }

  async message(id: string, body: string) {
    await this.find(id);
    await this.prisma.ojonyaMessage.create({ data: { orderId: id, sender: 'desk', body: body.trim() } });
    return { ok: true };
  }

  async settle(id: string, decision: string) {
    const { count } = await this.prisma.ojonyaComplaint.updateMany({ where: { id, status: 'open' }, data: { status: 'settled', decision: decision.trim() } });
    if (!count) throw new ConflictException('This complaint is already settled');
    return { ok: true };
  }
}
