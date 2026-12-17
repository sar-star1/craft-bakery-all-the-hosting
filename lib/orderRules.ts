// Ordering numbers. The defaults live here (safe for client code); the team can
// change the live values in Settings → they're stored in site_content under
// "ordering_rules" and read server-side with getOrderingRules (lib/orders.ts).
export interface OrderingRules {
  /** Smallest order (sum of the items, UAH) that is accepted at all. */
  min_order_total: number;
  /** Items total from which delivery is free. */
  free_delivery_from: number;
  /** Delivery fee below that total (Kyiv right bank and everywhere else). */
  delivery_fee: number;
  /** The same fee for the Kyiv left bank. */
  delivery_fee_left_bank: number;
  /**
   * Minutes after the order summary is sent with no answer at which the order is
   * placed anyway (Telegram doesn't tell a bot whether a message was read, so
   * silence after a delay stands in for "read, no objection"). 0 turns it off.
   */
  auto_confirm_minutes: number;
  /**
   * Seconds the agent waits after a client's message for more of them before it answers, so a
   * burst of two or three texts gets ONE reply. 0 answers at once.
   */
  reply_delay_seconds: number;
}

export const DEFAULT_ORDERING_RULES: OrderingRules = {
  min_order_total: 1000,
  free_delivery_from: 2200,
  delivery_fee: 250,
  delivery_fee_left_bank: 300,
  auto_confirm_minutes: 30,
  reply_delay_seconds: 30,
};

// Kept for existing imports.
export const MIN_ORDER_TOTAL_UAH = DEFAULT_ORDERING_RULES.min_order_total;

export type PaymentMethod = "cash" | "cashless";
export const PAYMENT_LABEL: Record<PaymentMethod, string> = {
  cash: "Готівка",
  cashless: "Безготівка",
};

// Where the order goes: the fee differs between the Kyiv banks. «other» = Irpin, Bucha, Bilohorodka, Troieshchyna.
export type DeliveryZone = "right" | "left" | "other";
export const DELIVERY_ZONE_LABEL: Record<DeliveryZone, string> = {
  right: "Правий берег Києва",
  left: "Лівий берег Києва",
  other: "Ірпінь, Буча, Білогородка, Троєщина",
};

export function deliveryFor(goodsTotal: number, rules: OrderingRules, zone?: DeliveryZone | ""): number {
  if (goodsTotal >= rules.free_delivery_from) return 0;
  return zone === "left" ? rules.delivery_fee_left_bank : rules.delivery_fee;
}
