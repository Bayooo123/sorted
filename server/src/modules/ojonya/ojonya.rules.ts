/**
 * The order lifecycle in one place. Nothing else may change
 * OjonyaOrder.status except through nextStatus()/the service methods that
 * check these maps, so an order can't skip a step or be moved by the
 * wrong party.
 *
 *   requested -> quoted -> awaiting_payment -> paid -> accepted ->
 *   material_bought -> cut -> sewn -> checked -> out_for_delivery ->
 *   delivered -> completed
 *
 * needs_designer: paid, but nobody is sewing it (a designer declined, or
 * none was picked yet). cancelled is terminal.
 */
export const STATUSES = [
  'requested', 'quoted', 'awaiting_payment', 'paid', 'needs_designer', 'accepted', 'material_bought', 'cut', 'sewn',
  'checked', 'out_for_delivery', 'delivered', 'completed', 'cancelled',
] as const;
export type OrderStatus = (typeof STATUSES)[number];

const DESIGNER_NEXT: Record<string, OrderStatus> = { paid: 'accepted', accepted: 'material_bought', material_bought: 'cut', cut: 'sewn' };
const DESK_NEXT: Record<string, OrderStatus> = { sewn: 'checked', checked: 'out_for_delivery', out_for_delivery: 'delivered' };

export function nextStatus(actor: 'designer' | 'desk', status: string): OrderStatus | null {
  return (actor === 'designer' ? DESIGNER_NEXT : DESK_NEXT)[status] ?? null;
}

/** A customer may walk away alone only while no money has been taken; after that the front desk handles it. */
export const CUSTOMER_CAN_CANCEL = ['requested', 'quoted', 'awaiting_payment'];
/** Statuses where a designer is, or was, working on the order. */
export const DESIGNER_PENDING = ['accepted', 'material_bought', 'cut', 'sewn', 'checked', 'out_for_delivery'];
export const DESIGNER_CLOSED = ['delivered', 'completed'];

export const toKobo = (naira: number): bigint => BigInt(Math.round(naira)) * 100n;
export const toNaira = (kobo: bigint | null | undefined): number | null => (kobo === null || kobo === undefined ? null : Number(kobo) / 100);
export const orderRef = (number: number): string => `OJ-${1000 + number}`;
export const complaintRef = (number: number): string => `C-${100 + number}`;
