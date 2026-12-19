import "server-only";
import type { createSupabaseServerClient } from "@/lib/supabase/server";
import { DEFAULT_ORDERING_RULES, PAYMENT_LABEL, deliveryFor, type DeliveryZone, type OrderingRules, type PaymentMethod } from "@/lib/orderRules";
import { isTelegramConfigured, notifyAdmin, splitForTelegram } from "@/lib/telegram";
import type { OrderLine, PipelineStage } from "@/lib/types";

type Db = ReturnType<typeof createSupabaseServerClient>;

// A client just ordered: stamp the order date, mark them active and set their
// funnel stage from how many orders they now have (1 → first order, 2+ → recurring). Used both when an order
// arrives through their personal link and when an admin attaches an order to a
// client by hand.
export async function markClientOrdered(db: Db, clientId: string, orderedAt: string = new Date().toISOString()) {
  const { count } = await db.from("orders").select("id", { count: "exact", head: true }).eq("client_id", clientId);
  // The order that triggered this is already saved, so one order = first order, two or more = recurring.
  const stage: PipelineStage = (count ?? 1) >= 2 ? "recurring" : "first_order";
  await db.from("clients").update({ last_order_at: orderedAt, status: "active", pipeline_stage: stage }).eq("id", clientId);
}

// ---------------------------------------------------------------------------
// Pricing and validation shared by the website and the Telegram agent, so the
// two can never disagree about prices or minimums. Prices are always re-read
// from menu_items — callers only ever supply item ids and quantities.


export async function getOrderingRules(db: Db): Promise<OrderingRules> {
  const { data } = await db.from("site_content").select("content_json").eq("key", "ordering_rules").maybeSingle();
  const raw = (data?.content_json ?? {}) as Partial<Record<keyof OrderingRules, unknown>>;
  const num = (v: unknown, fallback: number) => (Number.isFinite(Number(v)) && Number(v) >= 0 && v !== null && v !== "" ? Number(v) : fallback);
  return {
    min_order_total: num(raw.min_order_total, DEFAULT_ORDERING_RULES.min_order_total),
    free_delivery_from: num(raw.free_delivery_from, DEFAULT_ORDERING_RULES.free_delivery_from),
    delivery_fee: num(raw.delivery_fee, DEFAULT_ORDERING_RULES.delivery_fee),
    delivery_fee_left_bank: num(raw.delivery_fee_left_bank, DEFAULT_ORDERING_RULES.delivery_fee_left_bank),
    auto_confirm_minutes: num(raw.auto_confirm_minutes, DEFAULT_ORDERING_RULES.auto_confirm_minutes),
    reply_delay_seconds: num(raw.reply_delay_seconds, DEFAULT_ORDERING_RULES.reply_delay_seconds),
  };
}

export type PricedOrder =
  | { ok: true; lines: OrderLine[]; total: number; delivery_fee: number; grand_total: number; rules: OrderingRules }
  | { ok: false; error: "unavailable" | "minimums" | "min_total"; issues: string[] };

export async function priceOrderLines(db: Db, input: { item_id: string; qty: number }[], zone?: DeliveryZone): Promise<PricedOrder> {
  const itemIds = input.map((l) => l.item_id);
  const [{ data: items }, { data: categories }, rules] = await Promise.all([
    db.from("menu_items").select("id, name_uk, price, category_id, min_order_override, is_active").in("id", itemIds),
    db.from("menu_categories").select("id, name_uk, min_order"),
    getOrderingRules(db),
  ]);

  const itemById = new Map((items ?? []).map((i) => [i.id as string, i]));
  const categoryById = new Map((categories ?? []).map((c) => [c.id as string, c]));

  const lines: OrderLine[] = [];
  const groupQty = new Map<string, number>();
  const issues: string[] = [];

  for (const l of input) {
    const item = itemById.get(l.item_id);
    const category = item ? categoryById.get(item.category_id as string) : undefined;
    if (!item || !category || !item.is_active) {
      return { ok: false, error: "unavailable", issues: ["Одна з позицій недоступна в меню."] };
    }

    const unit = Number(item.price);
    lines.push({
      item_id: item.id as string,
      name: item.name_uk as string,
      category: category.name_uk as string,
      qty: l.qty,
      unit_price: unit,
      subtotal: unit * l.qty,
    });

    if (item.min_order_override) {
      if (l.qty < item.min_order_override) issues.push(`${item.name_uk} — мінімум ${item.min_order_override} шт.`);
    } else {
      groupQty.set(category.id as string, (groupQty.get(category.id as string) ?? 0) + l.qty);
    }
  }
  for (const [categoryId, qty] of groupQty) {
    const category = categoryById.get(categoryId)!;
    if (qty < (category.min_order as number)) {
      issues.push(`${category.name_uk} — мінімум ${category.min_order} шт. у групі (зараз ${qty})`);
    }
  }
  if (issues.length > 0) return { ok: false, error: "minimums", issues };

  const total = lines.reduce((s, l) => s + l.subtotal, 0);
  if (total < rules.min_order_total) {
    return {
      ok: false,
      error: "min_total",
      issues: [`Мінімальна сума замовлення — ${rules.min_order_total.toLocaleString("uk-UA")} грн (зараз ${total} грн)`],
    };
  }
  const delivery_fee = deliveryFor(total, rules, zone);
  return { ok: true, lines, total, delivery_fee, grand_total: total + delivery_fee, rules };
}

// Who a website order is from, when the client didn't come through their personal link:
// an existing client with the same phone number, or else a new client card made from the form,
// so the order, the client and their history are always together in the dashboard.
// A phone match only attaches the order — it is not proof of identity, so the saved details are
// not overwritten and the order still waits for a person's look.
const phoneKey = (p: string) => p.replace(/\D/g, "").slice(-9);

export async function resolveWebsiteClient(
  db: Db,
  input: { customer_name: string; fop: string; address: string; payment_method: PaymentMethod; phone: string }
): Promise<{ id: string; how: "phone" | "created" } | null> {
  const key = phoneKey(input.phone);
  if (key.length >= 9) {
    const { data } = await db.from("clients").select("id, phone").limit(5000);
    const hits = (data ?? []).filter((c) => c.phone && phoneKey(String(c.phone)) === key);
    if (hits.length === 1) return { id: hits[0].id as string, how: "phone" };
    if (hits.length > 1) return null; // ambiguous: leave it to a person
  }
  const { data: created, error } = await db
    .from("clients")
    .insert({
      business_name: input.customer_name,
      fop: input.fop,
      delivery_address: input.address,
      payment_method: input.payment_method,
      phone: input.phone,
      status: "engaged",
      pipeline_stage: "new_lead",
      source: "website_form",
      last_contact_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (error || !created) return null;
  return { id: created.id as string, how: "created" };
}

// What we remember about a client between orders. Saved after every order and
// whenever the client gives us new details.
export interface ClientProfile {
  venue_name?: string;
  fop?: string;
  delivery_address?: string;
  payment_method?: PaymentMethod;
  phone?: string;
}

export async function getClientProfile(db: Db, clientId: string): Promise<ClientProfile & { business_name?: string }> {
  const { data } = await db
    .from("clients")
    .select("business_name, fop, delivery_address, payment_method, phone")
    .eq("id", clientId)
    .maybeSingle();
  if (!data) return {};
  return {
    business_name: data.business_name as string,
    fop: (data.fop as string | null) ?? undefined,
    delivery_address: (data.delivery_address as string | null) ?? undefined,
    payment_method: (data.payment_method as PaymentMethod | null) ?? undefined,
    phone: (data.phone as string | null) ?? undefined,
  };
}

export async function saveClientProfile(db: Db, clientId: string, p: ClientProfile) {
  const patch: Record<string, string> = {};
  if (p.venue_name) patch.business_name = p.venue_name;
  if (p.fop) patch.fop = p.fop;
  if (p.delivery_address) patch.delivery_address = p.delivery_address;
  if (p.payment_method) patch.payment_method = p.payment_method;
  if (p.phone) patch.phone = p.phone;
  if (Object.keys(patch).length) await db.from("clients").update(patch).eq("id", clientId);
}

// The group alert for a freshly saved order, with its one-tap button. It always
// states who the order is for and how it's paid — including for repeat clients
// whose details were remembered rather than typed again.
export async function announceNewOrder(input: {
  orderId: string;
  origin: "сайту" | "чату";
  venueName: string;
  fop?: string;
  address?: string;
  paymentMethod?: PaymentMethod;
  phone?: string;
  total: number; // what the client pays, delivery included (kept for callers; the team's chat doesn't show amounts)
  deliveryFee: number;
  summary: string;
  // The same items with their menu category, so the team sees what each one is: «Назва ×2 (Категорія)».
  items?: { name: string; qty: number; category?: string }[];
  needsReview: boolean;
  note?: string;
  // Why a person should look at it first (default: it is not attached to any client).
  reviewReason?: string;
  // How the order got into the system ("клієнт підтвердив текстом", "👍 на підсумок"…).
  approvalNote?: string;
  amended?: boolean;
}) {
  if (!isTelegramConfigured()) return;
  const base = process.env.SITE_URL?.replace(/\/$/, "");
  const status = input.needsReview ? "pending_review" : "new";
  // One item per line, the whole order — however long it is. (Items end in «×N»; a name may contain a comma.)
  const items = input.items?.length
    ? input.items.map((i) => `${i.name} ×${i.qty}${i.category ? ` (${i.category})` : ""}`)
    : input.summary.split(/(?<=×\d+),\s*/).map((s) => s.trim()).filter(Boolean);
  const text = [
      `${input.amended ? "✏️ ЗАМОВЛЕННЯ ЗМІНЕНО" : "📦 НОВЕ ЗАМОВЛЕННЯ"} з ${input.origin}`,
      `Назва: ${input.venueName}`,
      `ФОП: ${input.fop ?? "—"}`,
      `Адреса: ${input.address ?? "—"}`,
      `Оплата: ${input.paymentMethod ? PAYMENT_LABEL[input.paymentMethod] : "—"}`,
      input.phone ? `Телефон: ${input.phone}` : "",
      "",
      ...items.map((i) => `• ${i}`),
      input.note,
      input.approvalNote ? `Підтвердження: ${input.approvalNote}` : "",
      input.needsReview ? `Потребує перевірки: ${input.reviewReason ?? "замовлення не прив'язане до жодного клієнта."}` : "",
    ]
      .filter((l): l is string => typeof l === "string")
      .join("\n")
      .replace(/\n{3,}/g, "\n\n");
  // A very long order goes out in several messages (nothing is cut); the confirm button is on the last one.
  const parts = splitForTelegram(text);
  const buttons = [
    [{ text: input.needsReview ? "👍 Перевірено" : "✅ Підтвердити", callback_data: `os:${input.orderId}:${status}` }],
    ...(base ? [[{ text: "Відкрити в дашборді", url: `${base}/` }]] : []),
  ];
  for (let i = 0; i < parts.length; i++) {
    const last = i === parts.length - 1;
    const body = i === 0 ? parts[i] : `(продовження ${i + 1}/${parts.length})\n${parts[i]}`;
    await notifyAdmin(i === 0 && parts.length > 1 ? `${body}\n\n(1/${parts.length})` : body, { kind: "order", ...(last ? { buttons } : {}) });
  }
}
