export type OrderSource = "website_form" | "telegram" | "manual";
export type OrderStatus =
  | "pending_review"
  | "new"
  | "confirmed"
  | "in_progress"
  | "ready"
  | "completed";
export type DepositStatus = "paid" | "pending" | "n/a";

export interface OrderLine {
  item_id?: string;
  name: string;
  category: string;
  qty: number;
  unit_price: number;
  subtotal: number;
}

// Free-form for manual entries ({ notes }); website orders also carry the
// itemised cart and delivery/contact details here.
export interface OrderDetails {
  notes?: string;
  items?: OrderLine[];
  address?: string;
  email?: string;
  phone?: string;
  // Whether the order form carried a personal-link token (diagnostic only).
  ref_received?: boolean;
  // Who the order is for / how it is paid (collected in chat or at checkout).
  venue_name?: string;
  fop?: string;
  payment_method?: "cash" | "cashless";
  delivery_fee?: number;
  goods_total?: number;
  requested_date?: string;
}

export interface Order {
  id: string;
  client_id: string | null;
  source: OrderSource;
  customer_name: string;
  customer_contact: string | null;
  item_summary_uk: string;
  item_summary_en: string | null;
  item_details_uk: OrderDetails | null;
  item_details_en: OrderDetails | null;
  status: OrderStatus;
  deposit_status: DepositStatus;
  total_amount: number | null;
  due_date: string | null;
  raw_message: string | null;
  created_at: string;
  updated_at: string;
}

export const STATUS_COLUMNS: OrderStatus[] = [
  "pending_review",
  "new",
  "confirmed",
  "in_progress",
  "ready",
  "completed",
];

export function nextStatus(status: OrderStatus): OrderStatus {
  const idx = STATUS_COLUMNS.indexOf(status);
  return idx < STATUS_COLUMNS.length - 1 ? STATUS_COLUMNS[idx + 1] : status;
}

export function prevStatus(status: OrderStatus): OrderStatus {
  const idx = STATUS_COLUMNS.indexOf(status);
  return idx > 0 ? STATUS_COLUMNS[idx - 1] : status;
}

export type ClientStatus = "active" | "engaged" | "dormant";
export type ClientSource = "instagram" | "website_form" | "manual_migration";
export type PipelineStage = "new_lead" | "in_conversation" | "dormant" | "first_order" | "recurring";
export type LeadTemperature = "cold" | "warm";

export const PIPELINE_STAGES: PipelineStage[] = ["new_lead", "in_conversation", "dormant", "first_order", "recurring"];

export interface Client {
  id: string;
  business_name: string;
  contact_name: string | null;
  telegram_chat_id: string | null;
  status: ClientStatus;
  pipeline_stage: PipelineStage;
  standing_order_notes: string | null;
  // What a not-yet-ordering lead is asking about (cold) or what is holding
  // them back (warm). Written by the agent, editable by admins.
  blocker_note: string | null;
  lead_temperature: LeadTemperature | null; // cold: has questions · warm: something is holding them back
  last_contact_at: string | null;
  last_order_at: string | null;
  source: ClientSource | null;
  // Remembered from earlier orders, so repeat clients only confirm them.
  fop: string | null;
  delivery_address: string | null;
  payment_method: "cash" | "cashless" | null;
  phone: string | null;
  // The team has taken over the conversation: the agent logs messages but stays silent.
  agent_paused?: boolean;
  created_at: string;
}

export interface AgentEvent {
  id: string;
  kind: string;
  detail: Record<string, unknown>;
  created_at: string;
}

export type ConversationStatus = "gathering" | "confirming" | "committed" | "abandoned";

export interface Conversation {
  id: string;
  client_id: string | null;
  captured_fields: Record<string, unknown>;
  status: ConversationStatus;
  last_message_at: string;
}

export interface MassOrderFlag {
  id: string;
  client_id: string | null;
  conversation_id: string | null;
  matched_text: string | null;
  resolved: boolean;
  created_at: string;
}

export type PendingReplyType = "order_flow" | "weekly_reminder" | "remarketing" | "seasonal_offer";
export type PendingReplyStatus = "awaiting_approval" | "approved_sent" | "rejected";

export const PENDING_REPLY_TYPES: PendingReplyType[] = [
  "order_flow",
  "weekly_reminder",
  "remarketing",
  "seasonal_offer",
];

// A file sent along with a campaign message (stored in the public campaign-files bucket).
export interface Attachment {
  url: string;
  name: string;
  type: string;
}

export interface PendingReply {
  id: string;
  client_id: string | null;
  conversation_id: string | null;
  draft_text: string;
  reply_type: PendingReplyType;
  status: PendingReplyStatus;
  attachments?: Attachment[];
  team_question?: string | null;
  created_at: string;
}

export interface MenuCategory {
  id: string;
  name_uk: string;
  name_en: string | null;
  min_order: number;
  note_uk: string | null;
  note_en: string | null;
  sort_order: number;
  created_at: string;
}

export interface MenuItem {
  id: string;
  category_id: string;
  name_uk: string;
  name_en: string | null;
  description_uk: string | null;
  description_en: string | null;
  price: number;
  original_price: number | null;
  promo_label: string | null;
  weight: string | null;
  storage_note: string | null;
  badge: string | null;
  freezable: boolean;
  min_order_override: number | null;
  photo_url: string | null;
  is_active: boolean;
  // Also listed in the «Новинки» section of the menu while staying in its own category.
  show_in_new?: boolean;
  // Position among the «Новинки» entries when this item is shown there as a copy (null = not placed yet, goes last).
  new_sort_order?: number | null;
  // The «святковий» (festive decor) version of this item: another menu item, offered on this card as a choice.
  festive_item_id?: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface SiteContent {
  key: string;
  content_uk: string | null;
  content_en: string | null;
  content_json: unknown;
  updated_at: string;
}

export interface DeliveryTermsBlock {
  heading: string;
  lines: string[];
}

export interface PromoBannerContent {
  active: boolean;
  title: string;
  subtitle: string;
}

export interface CapacityRule {
  id: string;
  rule_type: string;
  value: string;
  notes: string | null;
}

export interface Message {
  id: string;
  client_id: string | null;
  conversation_id: string | null;
  direction: "in" | "out";
  text: string;
  telegram_message_id: number | null;
  sent_by?: "agent" | "team" | null;
  edited_at?: string | null;
  deleted_at?: string | null;
  created_at: string;
}
