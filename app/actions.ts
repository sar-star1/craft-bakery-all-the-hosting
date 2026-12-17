"use server";

import { after } from "next/server";
import { moveInNewSection, moveWithin, newSectionItems, nextSortOrder, type NewSectionRow, type Sortable } from "@/lib/menuOrder";
import { isNewSection } from "@/lib/storefront";
import { MAX_PHOTO_BYTES } from "@/lib/shrinkImage";
import { revalidatePath } from "next/cache";
import { createSeasonalOfferDrafts, type OfferSegment } from "@/lib/jobs";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { requireAdmin } from "@/lib/auth";
import { markClientOrdered } from "@/lib/orders";
import { rejectPendingReply as rejectReply, sendPendingReply } from "@/lib/replies";
import { deleteMessage, editMessage, sendAsTeam, setAgentPaused } from "@/lib/takeover";
import { tellClientViaAgent } from "@/lib/tellClient";
import { getBotDeepLink } from "@/lib/telegram";
import {
  type Attachment,
  nextStatus,
  prevStatus,
  type DepositStatus,
  type OrderStatus,
  type PipelineStage,
} from "@/lib/types";

const MENU_PHOTOS_BUCKET = "menu-photos";

export interface CreateOrderState {
  error?: string;
}

export async function createOrder(
  _prevState: CreateOrderState,
  formData: FormData
): Promise<CreateOrderState> {
  await requireAdmin();
  const customerName = String(formData.get("customer_name") ?? "").trim();
  const customerContact = String(formData.get("customer_contact") ?? "").trim();
  const itemSummary = String(formData.get("item_summary_uk") ?? "").trim();
  const notes = String(formData.get("notes") ?? "").trim();
  const dueDate = String(formData.get("due_date") ?? "").trim();
  const depositStatus = String(formData.get("deposit_status") ?? "n/a") as DepositStatus;
  const totalRaw = String(formData.get("total_amount") ?? "").trim();

  if (!customerName || !itemSummary) {
    return { error: "formError" };
  }

  const supabase = createSupabaseServerClient();
  const { error } = await supabase.from("orders").insert({
    source: "manual",
    customer_name: customerName,
    customer_contact: customerContact || null,
    item_summary_uk: itemSummary,
    item_details_uk: notes ? { notes } : null,
    status: "new",
    deposit_status: depositStatus,
    total_amount: totalRaw ? Number(totalRaw) : null,
    due_date: dueDate || null,
  });

  if (error) {
    return { error: error.message };
  }

  revalidatePath("/");
  return {};
}

export async function advanceOrderStatus(id: string, currentStatus: OrderStatus) {
  await requireAdmin();
  const supabase = createSupabaseServerClient();
  const { error } = await supabase
    .from("orders")
    .update({ status: nextStatus(currentStatus) })
    .eq("id", id);

  if (error) throw new Error(error.message);
  revalidatePath("/");
}

export async function revertOrderStatus(id: string, currentStatus: OrderStatus) {
  await requireAdmin();
  const supabase = createSupabaseServerClient();
  const { error } = await supabase
    .from("orders")
    .update({ status: prevStatus(currentStatus) })
    .eq("id", id);

  if (error) throw new Error(error.message);
  revalidatePath("/");
}

// Attaches an order that arrived without a personal link to a client, and
// moves that client up the funnel as if they had ordered through their link.
export async function linkOrderToClient(orderId: string, clientId: string) {
  await requireAdmin();
  const supabase = createSupabaseServerClient();
  const { data: order } = await supabase
    .from("orders")
    .update({ client_id: clientId })
    .eq("id", orderId)
    .is("client_id", null)
    .select("created_at")
    .maybeSingle();
  if (!order) throw new Error("Order not found or already linked.");
  await markClientOrdered(supabase, clientId, order.created_at as string);
  revalidatePath("/");
  revalidatePath("/clients");
  revalidatePath(`/clients/${clientId}`);
}

export interface PendingReplyActionState {
  error?: string;
}

export async function approvePendingReply(id: string): Promise<PendingReplyActionState> {
  await requireAdmin();
  const result = await sendPendingReply(id);
  return result.ok ? {} : { error: result.error };
}

// The team answers a held reply with its own wording instead of the agent's draft.
export async function answerPendingReply(id: string, text: string): Promise<PendingReplyActionState> {
  await requireAdmin();
  if (!text.trim()) return { error: "Empty message." };
  const result = await sendPendingReply(id, { text });
  return result.ok ? {} : { error: result.error };
}

export async function rejectPendingReply(id: string): Promise<PendingReplyActionState> {
  await requireAdmin();
  const result = await rejectReply(id);
  return result.ok ? {} : { error: result.error };
}

export interface CreateClientState {
  error?: string;
  clientId?: string;
  deepLink?: string | null;
}

export async function createClient(
  _prevState: CreateClientState,
  formData: FormData
): Promise<CreateClientState> {
  await requireAdmin();
  const businessName = String(formData.get("business_name") ?? "").trim();
  const contactName = String(formData.get("contact_name") ?? "").trim();
  const standingOrderNotes = String(formData.get("standing_order_notes") ?? "").trim();

  if (!businessName) {
    return { error: "formError" };
  }

  const supabase = createSupabaseServerClient();
  const { data, error } = await supabase
    .from("clients")
    .insert({
      business_name: businessName,
      contact_name: contactName || null,
      standing_order_notes: standingOrderNotes || null,
      source: "manual_migration",
      status: "engaged",
      // Manual migration is for already-established relationships, not
      // cold leads — they start at the funnel stage they're actually at.
      pipeline_stage: "recurring",
    })
    .select("id")
    .single();

  if (error || !data) {
    return { error: error?.message ?? "Could not create client." };
  }

  revalidatePath("/clients");
  return { clientId: data.id, deepLink: getBotDeepLink(data.id) };
}

// Removes an order from the board for good (e.g. a test or duplicate order).
export async function deleteOrder(id: string) {
  await requireAdmin();
  const supabase = createSupabaseServerClient();
  const { error } = await supabase.from("orders").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/");
  revalidatePath("/clients");
}

// Deletes a client and everything that hangs off them (conversation, messages,
// drafts, flags). Their orders are kept but detached, unless `deleteOrders`.
// If the person writes to the bot again, a fresh lead is created.
export async function deleteClient(id: string, deleteOrders = false) {
  await requireAdmin();
  const supabase = createSupabaseServerClient();
  const step = async (label: string, q: PromiseLike<{ error: { message: string } | null }>) => {
    const { error } = await q;
    if (error) throw new Error(`${label}: ${error.message}`);
  };
  await step("orders", deleteOrders ? supabase.from("orders").delete().eq("client_id", id) : supabase.from("orders").update({ client_id: null }).eq("client_id", id));
  await step("drafts", supabase.from("pending_replies").delete().eq("client_id", id));
  await step("flags", supabase.from("mass_order_flags").delete().eq("client_id", id));
  await step("messages", supabase.from("messages").delete().eq("client_id", id));
  await step("conversations", supabase.from("conversations").delete().eq("client_id", id));
  await step("client", supabase.from("clients").delete().eq("id", id));
  revalidatePath("/");
  revalidatePath("/clients");
  revalidatePath("/pending-replies");
}

export async function updateClientPipelineStage(id: string, stage: PipelineStage) {
  await requireAdmin();
  const supabase = createSupabaseServerClient();
  const { error } = await supabase.from("clients").update({ pipeline_stage: stage }).eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/clients");
  revalidatePath(`/clients/${id}`);
}

export async function updateClientBlockerNote(id: string, note: string) {
  await requireAdmin();
  const supabase = createSupabaseServerClient();
  const { error } = await supabase
    .from("clients")
    .update({ blocker_note: note.trim().slice(0, 500) || null })
    .eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/clients");
  revalidatePath(`/clients/${id}`);
}

export interface SaveMenuItemState {
  error?: string;
}

// Handles both create and edit — presence of a hidden `id` field decides
// which. One source of truth (this table) for the storefront, the
// management screen, and the agent's pricing tool.
export async function saveMenuItem(
  _prevState: SaveMenuItemState,
  formData: FormData
): Promise<SaveMenuItemState> {
  await requireAdmin();
  const id = String(formData.get("id") ?? "").trim() || null;
  const categoryId = String(formData.get("category_id") ?? "").trim();
  const nameUk = String(formData.get("name_uk") ?? "").trim();
  const nameEn = String(formData.get("name_en") ?? "").trim();
  const descriptionUk = String(formData.get("description_uk") ?? "").trim();
  const descriptionEn = String(formData.get("description_en") ?? "").trim();
  const priceRaw = String(formData.get("price") ?? "").trim();
  const originalPriceRaw = String(formData.get("original_price") ?? "").trim();
  const promoLabel = String(formData.get("promo_label") ?? "").trim();
  const weight = String(formData.get("weight") ?? "").trim();
  const storageNote = String(formData.get("storage_note") ?? "").trim();
  const badge = String(formData.get("badge") ?? "").trim();
  const freezable = formData.get("freezable") === "on";
  const minOrderOverrideRaw = String(formData.get("min_order_override") ?? "").trim();
  const isActive = formData.get("is_active") === "on";
  const photoFile = formData.get("photo") as File | null;
  const existingPhotoUrl = String(formData.get("existing_photo_url") ?? "").trim() || null;

  const festiveId = String(formData.get("festive_item_id") ?? "").trim() || null;
  const price = Number(priceRaw);
  if (!nameUk || !categoryId || !priceRaw || Number.isNaN(price)) {
    return { error: "formError" };
  }

  const supabase = createSupabaseServerClient();

  let photoUrl = existingPhotoUrl;
  if (photoFile && photoFile.size > 0) {
    if (!photoFile.type.startsWith("image/")) return { error: "Файл має бути зображенням (JPG або PNG)." };
    if (photoFile.size > MAX_PHOTO_BYTES) return { error: "Фото завелике (понад 4 МБ). Оберіть менше або стисніть його." };
    const ext = photoFile.name.split(".").pop() || "jpg";
    const path = `${crypto.randomUUID()}.${ext}`;
    const { error: uploadError } = await supabase.storage
      .from(MENU_PHOTOS_BUCKET)
      .upload(path, photoFile, { contentType: photoFile.type });
    if (uploadError) return { error: uploadError.message };
    photoUrl = supabase.storage.from(MENU_PHOTOS_BUCKET).getPublicUrl(path).data.publicUrl;
  }

  const record = {
    category_id: categoryId,
    name_uk: nameUk,
    name_en: nameEn || null,
    description_uk: descriptionUk || null,
    description_en: descriptionEn || null,
    price,
    original_price: originalPriceRaw ? Number(originalPriceRaw) : null,
    promo_label: promoLabel || null,
    weight: weight || null,
    storage_note: storageNote || null,
    badge: badge || null,
    freezable,
    min_order_override: minOrderOverrideRaw ? Number(minOrderOverrideRaw) : null,
    photo_url: photoUrl,
    is_active: isActive,
    show_in_new: formData.get("show_in_new") === "on",
    festive_item_id: festiveId && festiveId !== id ? festiveId : null,
    // Un-flagging forgets the place in «Новинки»; a newly flagged item starts at the end.
    ...(formData.get("show_in_new") === "on" ? {} : { new_sort_order: null }),
  };

  // A new item (or one moved to another category) goes to the end of its category, not onto position 0.
  let sortOrder: number | undefined;
  const current = id ? (await supabase.from("menu_items").select("category_id").eq("id", id).maybeSingle()).data : null;
  if (!id || current?.category_id !== categoryId) {
    const { data: siblings } = await supabase.from("menu_items").select("sort_order").eq("category_id", categoryId);
    sortOrder = nextSortOrder((siblings ?? []) as { sort_order: number }[]);
  }

  const { error } = id
    ? await supabase.from("menu_items").update({ ...record, ...(sortOrder !== undefined ? { sort_order: sortOrder } : {}) }).eq("id", id)
    : await supabase.from("menu_items").insert({ ...record, sort_order: sortOrder ?? 0 });

  if (error) return { error: error.message };

  revalidatePath("/menu");
  return {};
}

// Moves a menu item one place up or down inside its category.
export async function moveMenuItem(id: string, dir: -1 | 1) {
  await requireAdmin();
  const supabase = createSupabaseServerClient();
  const { data: item } = await supabase.from("menu_items").select("category_id").eq("id", id).maybeSingle();
  if (!item) return;
  const { data: rows } = await supabase.from("menu_items").select("id, sort_order, created_at").eq("category_id", item.category_id);
  await Promise.all(moveWithin((rows ?? []) as Sortable[], id, dir).map((u) => supabase.from("menu_items").update({ sort_order: u.sort_order }).eq("id", u.id)));
  revalidatePath("/menu");
  revalidatePath("/order");
}

// Moves an entry one place inside «Новинки», where an item's own and copied entries share one order.
export async function moveNewSectionItem(id: string, dir: -1 | 1) {
  await requireAdmin();
  const supabase = createSupabaseServerClient();
  const [{ data: cats }, { data: rows }] = await Promise.all([
    supabase.from("menu_categories").select("id, name_uk, sort_order"),
    supabase.from("menu_items").select("id, category_id, is_active, show_in_new, sort_order, new_sort_order, created_at"),
  ]);
  const newCat = (cats ?? []).find((c) => isNewSection(c.name_uk));
  const list = newSectionItems(cats ?? [], (rows ?? []) as NewSectionRow[], newCat?.id);
  const updates = moveInNewSection(list, newCat?.id, id, dir);
  await Promise.all(updates.map((u) => supabase.from("menu_items").update({ [u.field]: u.value }).eq("id", u.id)));
  revalidatePath("/menu");
  revalidatePath("/order");
}

// Moves a whole category one place up or down on the menu.
export async function moveMenuCategory(id: string, dir: -1 | 1) {
  await requireAdmin();
  const supabase = createSupabaseServerClient();
  const { data: rows } = await supabase.from("menu_categories").select("id, sort_order, created_at");
  await Promise.all(moveWithin((rows ?? []) as Sortable[], id, dir).map((u) => supabase.from("menu_categories").update({ sort_order: u.sort_order }).eq("id", u.id)));
  revalidatePath("/menu");
  revalidatePath("/order");
}

export async function deleteMenuItem(id: string) {
  await requireAdmin();
  const supabase = createSupabaseServerClient();
  const { error } = await supabase.from("menu_items").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/menu");
}

export interface SaveMenuCategoryState {
  error?: string;
}

export async function saveMenuCategory(
  _prevState: SaveMenuCategoryState,
  formData: FormData
): Promise<SaveMenuCategoryState> {
  await requireAdmin();
  const id = String(formData.get("id") ?? "").trim() || null;
  const nameUk = String(formData.get("name_uk") ?? "").trim();
  const nameEn = String(formData.get("name_en") ?? "").trim();
  const minOrderRaw = String(formData.get("min_order") ?? "").trim();
  const noteUk = String(formData.get("note_uk") ?? "").trim();
  const noteEn = String(formData.get("note_en") ?? "").trim();

  const minOrder = Number(minOrderRaw);
  if (!nameUk || !minOrderRaw || Number.isNaN(minOrder)) {
    return { error: "formError" };
  }

  const supabase = createSupabaseServerClient();
  const record = {
    name_uk: nameUk,
    name_en: nameEn || null,
    min_order: minOrder,
    note_uk: noteUk || null,
    note_en: noteEn || null,
  };

  const { data: others } = id ? { data: null } : await supabase.from("menu_categories").select("sort_order");
  const { error } = id
    ? await supabase.from("menu_categories").update(record).eq("id", id)
    : await supabase.from("menu_categories").insert({ ...record, sort_order: nextSortOrder((others ?? []) as { sort_order: number }[]) });

  if (error) return { error: error.message };

  revalidatePath("/menu");
  return {};
}

export async function deleteMenuCategory(id: string) {
  await requireAdmin();
  const supabase = createSupabaseServerClient();
  const { error } = await supabase.from("menu_categories").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/menu");
}

export interface SaveSiteContentState {
  error?: string;
}

export async function saveSiteContent(
  _prevState: SaveSiteContentState,
  formData: FormData
): Promise<SaveSiteContentState> {
  await requireAdmin();
  const key = String(formData.get("key") ?? "").trim();
  const contentUk = String(formData.get("content_uk") ?? "").trim();
  const contentEn = String(formData.get("content_en") ?? "").trim();

  if (!key) return { error: "formError" };

  const supabase = createSupabaseServerClient();
  const { error } = await supabase
    .from("site_content")
    .upsert({ key, content_uk: contentUk || null, content_en: contentEn || null });

  if (error) return { error: error.message };
  revalidatePath("/menu");
  return {};
}

export async function deleteSiteContent(key: string) {
  await requireAdmin();
  const supabase = createSupabaseServerClient();
  const { error } = await supabase.from("site_content").delete().eq("key", key);
  if (error) throw new Error(error.message);
  revalidatePath("/menu");
}

export interface SeasonalOfferState {
  error?: string;
  message?: string;
}

// Drafts one personalised message per client in the chosen segment into
// pending_replies (type seasonal_offer). Runs in the background so the
// request returns immediately; drafts appear as they finish.
export async function startSeasonalOffer(
  _prev: SeasonalOfferState,
  formData: FormData
): Promise<SeasonalOfferState> {
  await requireAdmin();
  const offer = String(formData.get("offer") ?? "").trim();
  const segment = String(formData.get("segment") ?? "all") as OfferSegment;
  if (!offer) return { error: "offerRequired" };
  if (!["all", "active", "dormant"].includes(segment)) return { error: "invalid" };

  // Only files we stored ourselves in the campaign bucket may be attached.
  let attachments: Attachment[] = [];
  try {
    const raw = JSON.parse(String(formData.get("attachments") ?? "[]")) as Attachment[];
    const prefix = `${process.env.SUPABASE_URL}/storage/v1/object/public/campaign-files/`;
    attachments = raw
      .filter((a) => typeof a.url === "string" && a.url.startsWith(prefix) && typeof a.name === "string")
      .slice(0, 5)
      .map((a) => ({ url: a.url, name: a.name.slice(0, 120), type: String(a.type).slice(0, 100) }));
  } catch {
    attachments = [];
  }

  after(async () => {
    try {
      await createSeasonalOfferDrafts(offer, segment, attachments);
    } catch (err) {
      console.error("seasonal offer failed", err);
    }
  });
  revalidatePath("/pending-replies");
  return { message: "started" };
}

// ---- taking over a conversation --------------------------------------------

export interface TakeoverActionResult {
  error?: string;
}

const asResult = (r: { ok: true } | { ok: false; error: string }): TakeoverActionResult => (r.ok ? {} : { error: r.error });

export async function setClientAgentPaused(clientId: string, paused: boolean): Promise<TakeoverActionResult> {
  await requireAdmin();
  const r = asResult(await setAgentPaused(createSupabaseServerClient(), clientId, paused));
  revalidatePath("/clients");
  return r;
}

export async function sendTeamMessage(clientId: string, text: string): Promise<TakeoverActionResult> {
  await requireAdmin();
  return asResult(await sendAsTeam(createSupabaseServerClient(), clientId, text));
}

export async function editSentClientMessage(messageId: string, text: string): Promise<TakeoverActionResult> {
  await requireAdmin();
  return asResult(await editMessage(createSupabaseServerClient(), messageId, text));
}

export async function deleteSentClientMessage(messageId: string): Promise<TakeoverActionResult> {
  await requireAdmin();
  return asResult(await deleteMessage(createSupabaseServerClient(), messageId));
}

// "Tell the client this and that": the agent writes the message from the instruction; the team confirms it.
export async function tellClientViaAgentAction(clientId: string, instruction: string): Promise<TakeoverActionResult & { text?: string; sent?: boolean }> {
  await requireAdmin();
  const res = await tellClientViaAgent(createSupabaseServerClient(), { clientId, instruction, by: "дашборд" });
  revalidatePath(`/clients/${clientId}`);
  revalidatePath("/pending-replies");
  return res.ok ? { text: res.text, sent: res.sent } : { error: res.error };
}
