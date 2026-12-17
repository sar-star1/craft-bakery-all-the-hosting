"use client";

import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { Info, Minus, Plus, Send, ShoppingCart, Snowflake, Tag, X } from "lucide-react";
import { submitWebsiteOrder } from "@/app/order-actions";
import { DELIVERY_ZONE_LABEL, deliveryFor, type DeliveryZone, type OrderingRules } from "@/lib/orderRules";
import { formatUAH, type StoreData, type StoreItem } from "@/lib/storefront";
import { toast } from "./use-toast";
import { Toaster } from "./ui/toaster";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { Label } from "./ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "./ui/sheet";

const LOGO_URL =
  "/menu/logo.jpg";

const slugify = (name: string) =>
  "cat-" +
  name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");

const checkoutSchema = z.object({
  customer_name: z.string().trim().min(1, "Вкажіть назву кав'ярні").max(120),
  fop: z.string().trim().min(2, "Вкажіть ФОП").max(200),
  payment_method: z.enum(["cash", "cashless"], { message: "Оберіть вид оплати" }),
  phone: z
    .string()
    .trim()
    .min(5, "Вкажіть телефон")
    .max(40)
    .regex(/^[+\d\s()-]+$/, "Некоректний телефон"),
  address: z.string().trim().min(3, "Вкажіть адресу доставки").max(500),
  delivery_zone: z.enum(["right", "left", "other"], { message: "Оберіть, куди доставляти" }),
  notes: z.string().trim().max(1000).optional(),
});

type CartMap = Record<string, number>;

function readStoredRef(): string | undefined {
  try {
    return localStorage.getItem("bakery_ref") ?? undefined;
  } catch {
    return undefined;
  }
}

export default function Storefront({
  data,
  refToken,
  prefillName,
  telegram,
  rules,
  profile,
  sampleMode = false,
}: {
  data: StoreData;
  refToken?: string;
  prefillName?: string;
  // The way into the Telegram bot; `linked` = this client is already chatting with it.
  telegram?: { link: string; linked: boolean };
  rules: OrderingRules;
  // What we remember about this client (from earlier orders).
  profile?: { fop?: string; address?: string; payment_method?: "cash" | "cashless"; phone?: string };
  sampleMode?: boolean;
}) {
  const { categories, promo, terms } = data;
  const [cart, setCart] = useState<CartMap>({});
  // Items with a festive version: which one the visitor is looking at on the card (classic item id -> "festive").
  // Phone: descriptions are cut to two lines; tapping one opens the rest.
  const [openDesc, setOpenDesc] = useState<Record<string, boolean>>({});
  const [decor, setDecor] = useState<Record<string, "classic" | "festive">>({});
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [placedOpen, setPlacedOpen] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({
    customer_name: prefillName ?? "",
    fop: profile?.fop ?? "",
    payment_method: (profile?.payment_method ?? "") as "" | "cash" | "cashless",
    phone: profile?.phone ?? "",
    address: profile?.address ?? "",
    delivery_zone: "" as "" | DeliveryZone,
    notes: "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Radix portals (dialogs, sheets, toasts) render on <body>, outside the
  // page wrapper — the theme's CSS variables are scoped to `.storefront`,
  // so mark <body> too while this page is mounted.
  // Remember the personal-link token on this device, so an order placed after the
  // link's ?ref is lost (reload, opening /order directly) is still attributed.
  useEffect(() => {
    if (!refToken) return;
    try {
      localStorage.setItem("bakery_ref", refToken);
    } catch {}
  }, [refToken]);

  useEffect(() => {
    document.body.classList.add("storefront");
    return () => document.body.classList.remove("storefront");
  }, []);

  const promoItems = useMemo(
    () =>
      promo.active
        ? categories.flatMap((cat) => cat.items.filter((i) => i.promo && !i.copyFromOtherCategory && !i.variantOf).map((item) => ({ category: cat.name, item })))
        : [],
    [categories, promo]
  );

  // A category holding only festive versions (listed through their classic cards) has nothing of its own to show.
  const listedCategories = useMemo(() => categories.filter((c) => c.items.some((i) => !i.variantOf)), [categories]);

  const itemById = useMemo(() => {
    const map = new Map<string, { item: StoreItem; category: string }>();
    for (const cat of categories) for (const item of cat.items) if (!item.copyFromOtherCategory) map.set(item.id, { item, category: cat.name });
    return map;
  }, [categories]);

  const setQty = (id: string, qty: number) =>
    setCart((prev) => {
      const next = { ...prev };
      if (qty <= 0) delete next[id];
      else next[id] = qty;
      return next;
    });
  const inc = (id: string) => setQty(id, (cart[id] ?? 0) + 1);
  const dec = (id: string) => setQty(id, (cart[id] ?? 0) - 1);

  const cartLines = useMemo(
    () =>
      Object.entries(cart).flatMap(([id, qty]) => {
        const entry = itemById.get(id);
        if (!entry) return [];
        const unit = entry.item.price;
        return [{ id, name: entry.item.name, category: entry.category, qty, unit, subtotal: unit * qty }];
      }),
    [cart, itemById]
  );

  const totalUah = cartLines.reduce((s, l) => s + l.subtotal, 0);
  const totalUnits = cartLines.reduce((s, l) => s + l.qty, 0);
  const deliveryFee = cartLines.length > 0 ? deliveryFor(totalUah, rules, form.delivery_zone) : 0;
  const toFreeDelivery = deliveryFee > 0 ? rules.free_delivery_from - totalUah : 0;
  const payTotal = totalUah + deliveryFee;

  // Minimums are per group: the sum of all items in a category (excluding
  // items that carry their own individual minimum) must reach the category
  // minimum. The server re-checks this — this is just for instant feedback.
  const groupStatus = useMemo(() => {
    const map = new Map<string, { qty: number; min: number; ok: boolean }>();
    for (const cat of categories) {
      let qty = 0;
      for (const item of cat.items) {
        if (item.minOrder || item.copyFromOtherCategory) continue;
        qty += cart[item.id] ?? 0;
      }
      map.set(cat.id, { qty, min: cat.minOrder, ok: qty === 0 || qty >= cat.minOrder });
    }
    return map;
  }, [cart, categories]);

  const blockingIssues = [
    ...categories.flatMap((cat) => {
      const s = groupStatus.get(cat.id)!;
      return s.ok ? [] : [`${cat.name} — мінімум ${s.min} шт. у групі (зараз ${s.qty})`];
    }),
    ...cartLines.flatMap((l) => {
      const own = itemById.get(l.id)?.item.minOrder;
      return own && l.qty < own ? [`${l.name} — мінімум ${own} шт.`] : [];
    }),
    ...(cartLines.length > 0 && totalUah < rules.min_order_total
      ? [`Мінімальна сума замовлення — ${formatUAH(rules.min_order_total)} (зараз ${formatUAH(totalUah)})`]
      : []),
  ];
  const canCheckout = cartLines.length > 0 && blockingIssues.length === 0;

  const scrollToCategory = (id: string) => {
    setNavOpen(false);
    requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cartLines.length === 0) {
      toast({ title: "Кошик порожній", description: "Додайте позиції в замовлення." });
      return;
    }
    if (blockingIssues.length > 0) {
      toast({
        title: "Не дотримано мінімального замовлення",
        description: blockingIssues.join("; "),
        variant: "destructive",
      });
      return;
    }
    const parsed = checkoutSchema.safeParse(form);
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0])] = issue.message;
      setErrors(fieldErrors);
      return;
    }
    setErrors({});
    setSubmitting(true);

    let result: Awaited<ReturnType<typeof submitWebsiteOrder>>;
    try {
      result = sampleMode
        ? { ok: true }
        : await submitWebsiteOrder({
            ref: refToken ?? readStoredRef(),
            ...parsed.data,
            lines: cartLines.map((l) => ({ item_id: l.id, qty: l.qty })),
          });
    } catch {
      result = { ok: false, error: "network" };
    }
    setSubmitting(false);

    if (!result.ok) {
      toast({
        title: "Не вдалося оформити замовлення",
        description:
          result.issues?.join("; ") ||
          (result.error === "network"
            ? "Не вдалося підтвердити відповідь сервера. Оновіть сторінку й перевірте, чи замовлення не було прийнято, перш ніж надсилати ще раз."
            : "Спробуйте ще раз або звʼяжіться з нами напряму."),
        variant: "destructive",
      });
      return;
    }
    if (sampleMode) toast({ title: "Демо-режим", description: "Замовлення не збережено." });
    setCart({});
    setForm((f) => ({ ...f, notes: "" }));
    setCheckoutOpen(false);
    setPlacedOpen(true);
  };

  const renderItem = (base: StoreItem, keyPrefix = "") => {
    // «Класичний / Святковий»: the card shows either version, each its own item (price, photo, quantity).
    const festiveShown = Boolean(base.festive) && decor[base.id] === "festive";
    const item = festiveShown && base.festive ? base.festive : base;
    const other = base.festive ? (festiveShown ? base : base.festive) : null;
    const otherQty = other ? cart[other.id] ?? 0 : 0;
    const qty = cart[item.id] ?? 0;
    return (
      <li
        key={keyPrefix + base.id}
        className="flex flex-row sm:flex-col gap-3 sm:gap-0 border-b border-border pb-3 sm:border-0 sm:pb-0"
      >
        <div className="relative order-2 sm:order-none w-36 sm:w-full aspect-[4/3] self-start flex-shrink-0 bg-secondary/40 overflow-hidden flex items-center justify-center">
          {item.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={item.image} alt={item.name} loading="lazy" className="w-full h-full object-cover" />
          ) : (
            <span className="font-display-black uppercase text-xs text-muted-foreground">
              Peremoga
            </span>
          )}
          <div className="absolute top-1 left-1 sm:top-2 sm:left-2 flex flex-col items-start gap-1 max-w-[90%] sm:max-w-[calc(100%-1rem)]">
            {item.promo && (
              <span className="bg-destructive text-destructive-foreground font-body uppercase tracking-[0.05em] sm:tracking-[0.2em] text-[7px] sm:text-[9px] leading-tight px-1 py-0.5 sm:px-2 sm:py-1">
                {item.promo}
              </span>
            )}
            {item.badge && (
              <span
                className={`font-body uppercase tracking-[0.05em] sm:tracking-[0.2em] text-[7px] sm:text-[9px] leading-tight px-1 py-0.5 sm:px-2 sm:py-1 ${
                  item.badge === "NEW"
                    ? "bg-destructive text-destructive-foreground"
                    : "bg-primary text-primary-foreground"
                }`}
              >
                {item.badge}
              </span>
            )}
            {item.freezable && (
              <span className="hidden sm:flex items-center gap-1 bg-background/90 text-foreground font-body uppercase tracking-[0.2em] text-[9px] px-2 py-1">
                <Snowflake className="h-3 w-3" />
                Можна заморожувати
              </span>
            )}
          </div>
        </div>

        <div className="order-1 sm:order-none flex-1 min-w-0 flex flex-col">
          {base.festive && (
            <div className="mb-1 sm:mt-3 sm:mb-0">
              <div role="group" aria-label="Декор" className="inline-flex border border-border">
                {(["classic", "festive"] as const).map((v) => {
                  const active = (v === "festive") === festiveShown;
                  return (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setDecor((prev) => ({ ...prev, [base.id]: v }))}
                      className={`font-body uppercase tracking-[0.2em] text-[9px] px-2.5 py-1 transition-colors ${active ? "bg-foreground text-background" : "hover:bg-secondary"}`}
                    >
                      {v === "classic" ? "Класичний" : "Святковий"}
                    </button>
                  );
                })}
              </div>
              {other && otherQty > 0 && (
                <span className="ml-2 font-mono text-[10px] text-muted-foreground">
                  {festiveShown ? "Класичний" : "Святковий"} у кошику: {otherQty}
                </span>
              )}
            </div>
          )}
          <div className="sm:mt-3 flex flex-col sm:flex-row items-start sm:justify-between gap-0.5 sm:gap-3">
            <h3 className="font-display-black uppercase text-[13px] sm:text-sm leading-tight">{item.name}</h3>
            <span className="font-mono text-sm whitespace-nowrap">
              {item.originalPrice !== null && (
                <span className="line-through text-destructive font-medium bg-destructive/10 px-1.5 py-0.5 rounded mr-2 inline-block">
                  {formatUAH(item.originalPrice)}
                </span>
              )}
              {formatUAH(item.price)}
            </span>
          </div>
          {item.description && (
            <p
              onClick={() => setOpenDesc((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
              className={`text-[11px] text-muted-foreground mt-1 sm:mt-2 leading-relaxed font-light cursor-pointer sm:cursor-default sm:line-clamp-none ${openDesc[item.id] ? "" : "line-clamp-2"}`}
            >
              {item.description}
              {item.description.length > 60 && (
                <span className="sm:hidden font-body text-[10px] uppercase tracking-[0.15em] text-foreground underline ml-1">
                  {openDesc[item.id] ? "згорнути" : "ще"}
                </span>
              )}
            </p>
          )}
          <p className="font-body text-[10px] uppercase tracking-[0.25em] text-muted-foreground mt-1 sm:mt-2">
            {item.weight}
            {item.minOrder ? ` · мін. ${item.minOrder} шт.` : ""}
            {item.freezable ? " · можна заморожувати" : ""}
          </p>
          {item.storage && (
            <p className="hidden sm:block font-body text-[10px] text-muted-foreground/80 mt-1">{item.storage}</p>
          )}

          <div className="mt-auto pt-2 sm:pt-4 flex items-center justify-end sm:justify-between gap-3">
            <span className="hidden sm:inline font-mono text-[11px] text-muted-foreground tabular-nums">
              {qty > 0 ? `${qty} × ${formatUAH(item.price)} = ${formatUAH(qty * item.price)}` : ""}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => dec(item.id)}
                disabled={qty === 0}
                aria-label={`Зменшити ${item.name}`}
                className="w-8 h-8 border border-border flex items-center justify-center hover:bg-secondary disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="font-mono text-sm w-8 text-center tabular-nums">{qty}</span>
              <button
                type="button"
                onClick={() => inc(item.id)}
                aria-label={`Збільшити ${item.name}`}
                className="w-8 h-8 border border-border flex items-center justify-center hover:bg-secondary transition-colors"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </li>
    );
  };

  return (
    <div className="storefront min-h-screen bg-background text-foreground pb-44">
      <Toaster />

      <header className="border-b border-border bg-background/95 backdrop-blur sticky top-0 z-30">
        <div className="container mx-auto px-6 py-4 flex items-center justify-between gap-3">
          <Sheet open={navOpen} onOpenChange={setNavOpen}>
            <SheetTrigger asChild>
              <button
                type="button"
                aria-label="Категорії меню"
                className="flex items-center gap-3 min-w-0 text-left hover:opacity-80 transition-opacity"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={LOGO_URL}
                  alt="Peremoga Bakery"
                  className="h-10 w-10 sm:h-12 sm:w-12 object-contain flex-shrink-0"
                />
                <span className="min-w-0">
                  <span className="block font-display-black uppercase text-base sm:text-xl tracking-tight leading-none truncate">
                    Peremoga Bakery
                  </span>
                  <span className="block font-body uppercase tracking-[0.25em] text-[9px] text-muted-foreground mt-1">
                    Категорії
                  </span>
                </span>
              </button>
            </SheetTrigger>
            <SheetContent side="left" className="w-[85vw] max-w-sm overflow-y-auto">
              <SheetHeader>
                <SheetTitle className="font-display-black uppercase text-lg">Категорії</SheetTitle>
              </SheetHeader>
              <nav className="mt-6 flex flex-col">
                {promo.active && (
                  <button
                    type="button"
                    onClick={() => scrollToCategory("cat-akcii")}
                    className="text-left border-b border-border py-3 font-display-black uppercase text-sm hover:text-primary transition-colors"
                  >
                    Акції · {promo.title}
                  </button>
                )}
                {listedCategories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => scrollToCategory(slugify(cat.name))}
                    className="text-left border-b border-border py-3 font-display-black uppercase text-sm hover:text-primary transition-colors"
                  >
                    {cat.name}
                  </button>
                ))}
              </nav>
            </SheetContent>
          </Sheet>
          <div className="flex items-center gap-2">
            {promo.active && (
              <button
                type="button"
                onClick={() => scrollToCategory("cat-akcii")}
                className="hidden sm:flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-primary-foreground shadow-sm ring-2 ring-primary/30 hover:opacity-90 transition-opacity animate-pulse"
              >
                <Tag className="h-4 w-4" />
                <span className="font-body uppercase tracking-[0.2em] text-[11px]">{promo.title}</span>
              </button>
            )}
            {telegram && (
              <Button asChild variant="outline" className="gap-2">
                <a href={telegram.link} target="_blank" rel="noopener noreferrer" aria-label="Написати нам у Telegram">
                  <Send className="h-4 w-4" />
                  <span className="hidden sm:inline font-body uppercase tracking-[0.2em] text-[11px]">Написати в Telegram</span>
                </a>
              </Button>
            )}
            {terms && (
              <Button type="button" variant="outline" onClick={() => setTermsOpen(true)} className="gap-2">
                <Info className="h-4 w-4" />
                <span className="font-body uppercase tracking-[0.2em] text-[11px]">Умови</span>
              </Button>
            )}
            <Button
              type="button"
              onClick={() => setCheckoutOpen(true)}
              disabled={cartLines.length === 0}
              className="gap-2"
            >
              <ShoppingCart className="h-4 w-4" />
              <span className="font-mono text-xs">
                {totalUnits > 0 ? `${totalUnits} · ${formatUAH(totalUah)}` : "0"}
              </span>
            </Button>
          </div>
        </div>
      </header>

      {promo.active && (
        <button
          type="button"
          onClick={() => scrollToCategory("cat-akcii")}
          className="sm:hidden w-full bg-primary text-primary-foreground py-2.5 flex items-center justify-center gap-2"
        >
          <Tag className="h-4 w-4" />
          <span className="font-body uppercase tracking-[0.25em] text-[10px]">{promo.title} · Акції</span>
        </button>
      )}

      <main className="container mx-auto px-6 pt-6 sm:pt-10 space-y-8 sm:space-y-16">
        {promo.active && (
          <section id="cat-akcii" className="scroll-mt-24">
            <div className="border-b border-foreground pb-3 mb-4 sm:mb-8">
              <h2 className="font-display-black uppercase text-2xl sm:text-3xl tracking-tight leading-none flex items-center gap-2">
                <Tag className="h-5 w-5" />
                Акції · {promo.title}
              </h2>
              <p className="font-body text-[10px] uppercase tracking-[0.25em] text-muted-foreground mt-2">
                {promo.subtitle}
              </p>
            </div>
            {promoItems.length > 0 ? (
              <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-3 sm:gap-y-10">
                {promoItems.map(({ item }) => renderItem(item, "promo-"))}
              </ul>
            ) : (
              <p className="font-body text-sm text-muted-foreground">
                Зараз акційних позицій немає. Слідкуйте за оновленнями — тут зʼявиться «{promo.title}».
              </p>
            )}
          </section>
        )}
        {listedCategories.map((cat) => {
          const status = groupStatus.get(cat.id)!;
          return (
            <section key={cat.id} id={slugify(cat.name)} className="scroll-mt-24">
              <div className="border-b border-foreground pb-3 mb-4 sm:mb-8">
                <h2 className="font-display-black uppercase text-2xl sm:text-3xl tracking-tight leading-none">
                  {cat.name}
                </h2>
                {/* On a phone the grey note gives way to the red «У групі…» warning while the minimum is not met. */}
                <p
                  className={`font-body text-[10px] uppercase tracking-[0.25em] text-muted-foreground mt-2 ${
                    status.qty > 0 && !status.ok ? "max-sm:hidden" : ""
                  }`}
                >
                  {cat.note ?? `Мінімум ${cat.minOrder} шт. сумарно у групі`}
                </p>
                {status.qty > 0 && (
                  <p
                    className={`font-mono text-[11px] mt-1 ${
                      status.ok
                        ? "text-muted-foreground"
                        : "text-destructive max-sm:text-[13px] max-sm:font-semibold max-sm:bg-destructive/10 max-sm:inline-block max-sm:px-2 max-sm:py-1.5 max-sm:rounded"
                    }`}
                  >
                    У групі: {status.qty} шт.
                    {status.ok ? "" : ` — потрібно ще ${status.min - status.qty} шт.`}
                  </p>
                )}
              </div>
              <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-3 sm:gap-y-10">
                {cat.items.filter((i) => !i.variantOf).map((item) => renderItem(item))}
              </ul>
            </section>
          );
        })}
      </main>

      {cartLines.length > 0 && (
        <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-border bg-background/95 backdrop-blur">
          {blockingIssues.length > 0 && (
            // The minimums, in full and impossible to miss — on a phone this is what stops the order.
            <div
              role="alert"
              className="bg-destructive text-destructive-foreground sm:bg-destructive/10 sm:text-destructive px-6 py-2.5 sm:py-2 space-y-0.5 max-h-[35vh] overflow-y-auto"
            >
              {blockingIssues.map((msg) => (
                <p key={msg} className="font-body text-[13px] sm:text-[11px] font-semibold sm:font-medium leading-snug">
                  {msg}
                </p>
              ))}
            </div>
          )}
          <div className="container mx-auto px-6 py-3 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="font-body text-[10px] uppercase tracking-[0.3em] text-muted-foreground">Кошик</p>
              <p className="font-mono text-sm truncate">
                {totalUnits} шт · {formatUAH(totalUah)}
              </p>
            </div>
            <Button type="button" onClick={() => setCheckoutOpen(true)} disabled={!canCheckout}>
              Оформити замовлення
            </Button>
          </div>
        </div>
      )}

      {terms && (
        <Dialog open={termsOpen} onOpenChange={setTermsOpen}>
          <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="font-display-black uppercase text-xl">{terms.title}</DialogTitle>
              <DialogDescription className="font-body text-xs text-muted-foreground">
                Умови співпраці та доставки для партнерів Peremoga Bakery.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-5">
              {terms.blocks.map((block) => (
                <div key={block.heading}>
                  <h3 className="font-display-black uppercase text-xs tracking-[0.25em] border-b border-border pb-2">
                    {block.heading}
                  </h3>
                  <ul className="mt-3 space-y-1.5">
                    {block.lines.map((line) => (
                      <li key={line} className="text-xs text-muted-foreground leading-relaxed">
                        {line}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </DialogContent>
        </Dialog>
      )}

      <Dialog open={placedOpen} onOpenChange={setPlacedOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display-black uppercase text-lg">Дякуємо за замовлення!</DialogTitle>
            <DialogDescription className="font-body text-sm text-muted-foreground">
              Доставка буде здійснена згідно з графіком (9:00 - 14:00).
            </DialogDescription>
          </DialogHeader>
          <Button type="button" onClick={() => setPlacedOpen(false)}>
            Закрити
          </Button>
        </DialogContent>
      </Dialog>

      <Dialog open={checkoutOpen} onOpenChange={setCheckoutOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-display-black uppercase text-lg">Оформлення замовлення</DialogTitle>
            <DialogDescription className="font-body text-xs text-muted-foreground">
              Ми звʼяжемось з вами для підтвердження, узгодження оплати та доставки.
            </DialogDescription>
          </DialogHeader>

          <div className="border border-border p-3 space-y-2">
            <p className="font-body text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
              Ваше замовлення
            </p>
            {cartLines.length === 0 ? (
              <p className="text-sm text-muted-foreground">Кошик порожній.</p>
            ) : (
              <ul className="space-y-1.5">
                {cartLines.map((l) => (
                  <li
                    key={l.id}
                    className="grid grid-cols-[1rem_minmax(0,1fr)_auto_5.5rem] items-center gap-3 text-xs tabular-nums"
                  >
                    <button
                      type="button"
                      onClick={() => setQty(l.id, 0)}
                      className="text-muted-foreground hover:text-foreground"
                      aria-label={`Видалити ${l.name}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                    <span className="truncate">
                      {l.name}
                      <span className="text-muted-foreground"> · {l.category}</span>
                    </span>
                    <span className="font-mono text-muted-foreground whitespace-nowrap">
                      {l.qty} × {formatUAH(l.unit)}
                    </span>
                    <span className="font-mono whitespace-nowrap text-right">{formatUAH(l.subtotal)}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex items-center justify-between border-t border-border pt-2 font-mono text-xs text-muted-foreground">
              <span>Товари</span>
              <span>{formatUAH(totalUah)}</span>
            </div>
            {cartLines.length > 0 && (
              <div className="flex items-center justify-between font-mono text-xs text-muted-foreground">
                <span>Доставка</span>
                <span>{deliveryFee === 0 ? "безкоштовно" : formatUAH(deliveryFee)}</span>
              </div>
            )}
            {toFreeDelivery > 0 && (
              <p className="text-[11px] text-primary">
                Додайте товарів ще на {formatUAH(toFreeDelivery)} — і доставка буде безкоштовною.
              </p>
            )}
            <div className="flex items-center justify-between border-t border-border pt-2 font-mono text-sm">
              <span className="font-display-black uppercase tracking-[0.2em] text-xs">До сплати</span>
              <span>{formatUAH(payTotal)}</span>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3">
            {profile && (profile.fop || profile.address) && (
              <p className="text-[11px] text-muted-foreground border border-border p-2">
                Дані підставлено з вашого попереднього замовлення — перевірте, чи вони ті самі.
              </p>
            )}
            <div>
              <Label htmlFor="customer_name">Назва кав'ярні *</Label>
              <Input
                id="customer_name"
                value={form.customer_name}
                onChange={(e) => setForm({ ...form, customer_name: e.target.value })}
                maxLength={120}
                required
              />
              {errors.customer_name && <p className="text-xs text-destructive mt-1">{errors.customer_name}</p>}
            </div>
            <div>
              <Label htmlFor="fop">ФОП *</Label>
              <Input
                id="fop"
                value={form.fop}
                onChange={(e) => setForm({ ...form, fop: e.target.value })}
                maxLength={200}
                required
              />
              {errors.fop && <p className="text-xs text-destructive mt-1">{errors.fop}</p>}
            </div>
            <div>
              <Label htmlFor="phone">Телефон *</Label>
              <Input
                id="phone"
                type="tel"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                maxLength={40}
                required
              />
              {errors.phone && <p className="text-xs text-destructive mt-1">{errors.phone}</p>}
            </div>
            <div>
              <Label htmlFor="address">Адреса доставки *</Label>
              <Input
                id="address"
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                maxLength={500}
                required
              />
              {errors.address && <p className="text-xs text-destructive mt-1">{errors.address}</p>}
            </div>
            <div>
              <Label>Куди доставляти *</Label>
              <div className="flex flex-col gap-1.5 mt-1.5">
                {(["right", "left", "other"] as const).map((zone) => (
                  <label key={zone} className="flex items-center gap-2 text-sm cursor-pointer">
                    <input
                      type="radio"
                      name="delivery_zone"
                      value={zone}
                      checked={form.delivery_zone === zone}
                      onChange={() => setForm({ ...form, delivery_zone: zone })}
                    />
                    {DELIVERY_ZONE_LABEL[zone]}
                    <span className="text-muted-foreground font-mono text-xs">
                      · {formatUAH(deliveryFor(0, rules, zone))}
                    </span>
                  </label>
                ))}
              </div>
              {errors.delivery_zone && <p className="text-xs text-destructive mt-1">{errors.delivery_zone}</p>}
            </div>
            <div>
              <Label>Вид оплати *</Label>
              <div className="flex gap-5 mt-1.5">
                {(
                  [
                    ["cash", "Готівка"],
                    ["cashless", "Безготівка"],
                  ] as const
                ).map(([value, label]) => (
                  <label key={value} className="flex items-center gap-2 text-sm cursor-pointer">
                    <input
                      type="radio"
                      name="payment_method"
                      value={value}
                      checked={form.payment_method === value}
                      onChange={() => setForm({ ...form, payment_method: value })}
                    />
                    {label}
                  </label>
                ))}
              </div>
              {errors.payment_method && <p className="text-xs text-destructive mt-1">{errors.payment_method}</p>}
            </div>
            <div>
              <Label htmlFor="notes">Коментар (необовʼязково)</Label>
              <Textarea
                id="notes"
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                maxLength={1000}
                rows={3}
              />
            </div>
            {blockingIssues.length > 0 && (
              <ul className="border border-destructive/40 p-3 space-y-1">
                {blockingIssues.map((msg) => (
                  <li key={msg} className="text-[11px] text-destructive">
                    {msg}
                  </li>
                ))}
              </ul>
            )}
            <Button type="submit" disabled={submitting || !canCheckout} className="w-full">
              {submitting ? "Відправляємо…" : `Підтвердити замовлення · ${formatUAH(totalUah)}`}
            </Button>
            <p className="text-[10px] text-muted-foreground text-center">
              Натискаючи кнопку, ви погоджуєтесь, що менеджер звʼяжеться з вами для підтвердження. Оплата не
              стягується онлайн.
            </p>
          </form>
        </DialogContent>
      </Dialog>

      <footer className="border-t border-border mt-16">
        <div className="container mx-auto px-6 py-6 text-xs text-muted-foreground">© Peremoga Bakery</div>
      </footer>
    </div>
  );
}
