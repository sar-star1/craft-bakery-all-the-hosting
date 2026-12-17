"use client";

import { useState } from "react";
import { deleteMenuCategory, deleteMenuItem, moveMenuCategory, moveMenuItem, moveNewSectionItem } from "@/app/actions";
import { bySortOrder, moveInNewSection, moveWithin, newSectionItems } from "@/lib/menuOrder";
import { isNewSection } from "@/lib/storefront";
import type { Lang } from "@/lib/i18n";
import { STR } from "@/lib/i18n";
import type { MenuCategory, MenuItem, SiteContent } from "@/lib/types";
import { formatMoney } from "@/lib/utils";
import Sidebar from "./Sidebar";
import LangToggle from "./LangToggle";
import MenuItemForm from "./MenuItemForm";
import MenuCategoryForm from "./MenuCategoryForm";
import SiteContentEditor from "./SiteContentEditor";

export default function MenuManager({
  categories: initialCategories,
  menuItems: initialMenuItems,
  siteContent,
  sampleMode = false,
}: {
  categories: MenuCategory[];
  menuItems: MenuItem[];
  siteContent: SiteContent[];
  sampleMode?: boolean;
}) {
  const [lang, setLang] = useState<Lang>("uk");
  const [categories, setCategories] = useState(initialCategories);
  const [items, setItems] = useState(initialMenuItems);
  const [editingItem, setEditingItem] = useState<{ item: MenuItem | null; categoryId: string; copy?: boolean } | null>(
    null
  );
  const [editingCategory, setEditingCategory] = useState<MenuCategory | null | "new">(null);
  const t = STR[lang];

  const handleMockSaveItem = (item: MenuItem) => {
    setItems((prev) => {
      const exists = prev.some((i) => i.id === item.id);
      return exists ? prev.map((i) => (i.id === item.id ? item : i)) : [item, ...prev];
    });
  };

  const handleMockSaveCategory = (category: MenuCategory) => {
    setCategories((prev) => {
      const exists = prev.some((c) => c.id === category.id);
      return exists ? prev.map((c) => (c.id === category.id ? category : c)) : [...prev, category];
    });
  };

  // ▲▼: renumber locally right away, save in the background.
  const moveItem = (id: string, dir: -1 | 1, inNewSection = false) => {
    const item = items.find((i) => i.id === id);
    if (!item) return;
    // In «Новинки» an item's own and copied entries share one order.
    if (inNewSection) {
      const newCat = categories.find((c) => isNewSection(c.name_uk));
      const updates = moveInNewSection(newSectionItems(categories, items, newCat?.id), newCat?.id, id, dir);
      if (updates.length === 0) return;
      setItems((prev) => prev.map((i) => { const u = updates.find((x) => x.id === i.id); return u ? { ...i, [u.field]: u.value } : i; }));
      if (!sampleMode) moveNewSectionItem(id, dir);
      return;
    }
    const updates = moveWithin(items.filter((i) => i.category_id === item.category_id), id, dir);
    if (updates.length === 0) return;
    const next = new Map(updates.map((u) => [u.id, u.sort_order]));
    setItems((prev) => prev.map((i) => (next.has(i.id) ? { ...i, sort_order: next.get(i.id)! } : i)));
    if (!sampleMode) moveMenuItem(id, dir);
  };

  const moveCategory = (id: string, dir: -1 | 1) => {
    const updates = moveWithin(categories, id, dir);
    if (updates.length === 0) return;
    const next = new Map(updates.map((u) => [u.id, u.sort_order]));
    setCategories((prev) => prev.map((c) => (next.has(c.id) ? { ...c, sort_order: next.get(c.id)! } : c)));
    if (!sampleMode) moveMenuCategory(id, dir);
  };

  const handleDeleteItem = (id: string) => {
    if (!confirm(t.deleteItemConfirm)) return;
    setItems((prev) => prev.filter((i) => i.id !== id));
    if (!sampleMode) deleteMenuItem(id);
  };

  const handleDeleteCategory = (id: string) => {
    if (!confirm(t.deleteCategoryConfirm)) return;
    setCategories((prev) => prev.filter((c) => c.id !== id));
    setItems((prev) => prev.filter((i) => i.category_id !== id));
    if (!sampleMode) deleteMenuCategory(id);
  };

  return (
    <div className="min-h-screen bg-[#FAF6EF] flex text-stone-900">
      <Sidebar lang={lang} setLang={setLang} />

      <main className="flex-1 min-w-0 px-5 md:px-8 py-6 max-w-3xl">
        {sampleMode && (
          <div className="mb-5 text-[12px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2">
            Showing sample data — Supabase isn&apos;t configured yet.
          </div>
        )}

        <div className="flex items-center gap-3 md:hidden mb-4">
          <LangToggle lang={lang} setLang={setLang} />
        </div>

        <div className="flex items-start justify-between flex-wrap gap-4 mb-6">
          <div>
            <h1 className="font-serif text-2xl">{t.menuTitle}</h1>
            <p className="text-stone-500 text-sm mt-0.5">{t.menuSubtitle}</p>
          </div>
          <button
            onClick={() => setEditingCategory("new")}
            className="text-sm bg-stone-900 text-white px-4 py-2 rounded hover:bg-stone-800"
          >
            {t.newCategory}
          </button>
        </div>

        <div className="space-y-8 mb-10">
          {[...categories].sort(bySortOrder).map((category, catIndex, catList) => {
            const categoryName = lang === "en" ? category.name_en ?? category.name_uk : category.name_uk;
            const categoryNote = lang === "en" ? category.note_en : category.note_uk;
            const isNewCat = isNewSection(category.name_uk);
            // «Новинки» also lists the flagged items of other categories, among its own, in the shared order.
            const categoryItems = isNewCat
              ? newSectionItems(categories, items, category.id)
              : items.filter((i) => i.category_id === category.id).sort(bySortOrder);

            return (
              <section key={category.id}>
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 mb-2">
                  <div>
                    <h2 className="font-serif text-lg">{categoryName}</h2>
                    <p className="text-[12px] text-stone-400">
                      {t.minOrderLabel}: {category.min_order} {t.itemsUnit}
                      {categoryNote ? ` · ${categoryNote}` : ""}
                    </p>
                  </div>
                  <div className="flex gap-1 items-center flex-wrap">
                    <ArrowButtons
                      onUp={() => moveCategory(category.id, -1)}
                      onDown={() => moveCategory(category.id, 1)}
                      first={catIndex === 0}
                      last={catIndex === catList.length - 1}
                      lang={lang}
                    />
                    <button
                      onClick={() => setEditingCategory(category)}
                      className="text-[13px] sm:text-[12px] text-stone-500 hover:text-stone-900 px-1.5 py-2 sm:px-2 sm:py-1"
                    >
                      {t.editCategory}
                    </button>
                    <button
                      onClick={() => handleDeleteCategory(category.id)}
                      className="text-[13px] sm:text-[12px] text-red-500 hover:text-red-700 px-1.5 py-2 sm:px-2 sm:py-1"
                    >
                      {t.deleteCategory}
                    </button>
                  </div>
                </div>

                {categoryItems.length === 0 ? (
                  <p className="text-stone-400 text-sm mb-2">{t.menuEmpty}</p>
                ) : (
                  <div className="space-y-2 mb-2">
                    {categoryItems.map((item, itemIndex) => {
                      const name = lang === "en" ? item.name_en ?? item.name_uk : item.name_uk;
                      const description = lang === "en" ? item.description_en : item.description_uk;
                      const isCopy = item.category_id !== category.id;
                      const homeName = categories.find((c) => c.id === item.category_id)?.name_uk ?? "";
                      return (
                        <div
                          key={item.id}
                          className="bg-white rounded-md border border-stone-200 p-3 flex flex-wrap items-center gap-x-3 gap-y-2"
                        >
                          {item.photo_url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={item.photo_url}
                              alt=""
                              className="w-12 h-12 object-cover rounded shrink-0 border border-stone-100"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded shrink-0 bg-stone-100" />
                          )}
                          <div className="min-w-0 flex-1 basis-32">
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="text-sm text-stone-800 font-medium truncate">{name}</p>
                              {item.weight && (
                                <span className="text-[11px] text-stone-400 shrink-0">{item.weight}</span>
                              )}
                              {item.badge && (
                                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 shrink-0">
                                  {item.badge}
                                </span>
                              )}
                              {item.promo_label && (
                                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-rose-100 text-rose-900 shrink-0">
                                  {item.promo_label}
                                </span>
                              )}
                                              {isCopy ? (
                                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 shrink-0">
                                  {lang === "uk" ? `з категорії «${homeName}»` : `from “${homeName}”`}
                                </span>
                              ) : (
                                item.show_in_new && (
                                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 shrink-0">
                                    {lang === "uk" ? "★ у Новинках" : "★ in New"}
                                  </span>
                                )
                              )}
                              {item.festive_item_id && (
                                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-fuchsia-100 text-fuchsia-900 shrink-0">
                                  {lang === "uk"
                                    ? `🎉 святковий: ${items.find((x) => x.id === item.festive_item_id)?.name_uk ?? "?"}`
                                    : `🎉 festive: ${items.find((x) => x.id === item.festive_item_id)?.name_uk ?? "?"}`}
                                </span>
                              )}
                              {items.some((x) => x.festive_item_id === item.id) && (
                                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-fuchsia-50 text-fuchsia-800 shrink-0">
                                  {lang === "uk" ? "святковий варіант (на сайті — через класичний)" : "festive version (shown via the classic item)"}
                                </span>
                              )}
                              {!item.is_active && (
                                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-stone-200 text-stone-500 shrink-0">
                                  {t.inactiveLabel}
                                </span>
                              )}
                            </div>
                            {description && (
                              <p className="text-[12px] text-stone-400 truncate mt-0.5">{description}</p>
                            )}
                          </div>
                          <div className="text-right shrink-0">
                            {item.original_price && (
                              <p className="text-[11px] text-stone-400 line-through">
                                {formatMoney(item.original_price)}
                              </p>
                            )}
                            <p className="text-sm font-medium text-stone-700">{formatMoney(item.price)}</p>
                          </div>
                          <div className="flex gap-1 items-center flex-wrap w-full justify-end border-t border-stone-100 pt-2 sm:w-auto sm:border-0 sm:pt-0 sm:shrink-0">
                            <ArrowButtons
                              onUp={() => moveItem(item.id, -1, isNewCat)}
                              onDown={() => moveItem(item.id, 1, isNewCat)}
                              first={itemIndex === 0}
                              last={itemIndex === categoryItems.length - 1}
                              lang={lang}
                            />
                            {!isCopy && (
                              <button
                                onClick={() => setEditingItem({ item, categoryId: item.category_id, copy: true })}
                                title={lang === "uk" ? "Створити копію цього товару" : "Duplicate this item"}
                                className="text-[13px] sm:text-[12px] text-stone-500 hover:text-stone-900 px-1.5 py-2 sm:px-2 sm:py-1"
                              >
                                {lang === "uk" ? "Копіювати" : "Copy"}
                              </button>
                            )}
                            <button
                              onClick={() => setEditingItem({ item, categoryId: item.category_id })}
                              className="text-[13px] sm:text-[12px] text-stone-500 hover:text-stone-900 px-1.5 py-2 sm:px-2 sm:py-1"
                            >
                              {t.editItem}
                            </button>
                            {!isCopy && (
                              <button
                                onClick={() => handleDeleteItem(item.id)}
                                className="text-[13px] sm:text-[12px] text-red-500 hover:text-red-700 px-1.5 py-2 sm:px-2 sm:py-1"
                              >
                                {t.deleteItem}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <button
                  onClick={() => setEditingItem({ item: null, categoryId: category.id })}
                  className="text-[14px] sm:text-[13px] text-stone-500 hover:text-stone-900 py-2"
                >
                  {t.addItemToCategory}
                </button>
              </section>
            );
          })}
        </div>

        <SiteContentEditor lang={lang} initialContent={siteContent} sampleMode={sampleMode} />
      </main>

      {editingItem !== null && (
        <MenuItemForm
          lang={lang}
          item={editingItem.item}
          isCopy={editingItem.copy}
          items={items}
          categories={categories}
          defaultCategoryId={editingItem.categoryId}
          onClose={() => setEditingItem(null)}
          sampleMode={sampleMode}
          onMockSave={sampleMode ? handleMockSaveItem : undefined}
        />
      )}

      {editingCategory !== null && (
        <MenuCategoryForm
          lang={lang}
          category={editingCategory === "new" ? null : editingCategory}
          onClose={() => setEditingCategory(null)}
          sampleMode={sampleMode}
          onMockSave={sampleMode ? handleMockSaveCategory : undefined}
        />
      )}
    </div>
  );
}

// ▲▼ to change the order of an item in its category, or of a category on the menu.
function ArrowButtons({ onUp, onDown, first, last, lang }: { onUp: () => void; onDown: () => void; first: boolean; last: boolean; lang: Lang }) {
  const cls = "w-8 h-8 sm:w-6 sm:h-6 rounded border border-stone-200 text-stone-500 hover:bg-stone-50 disabled:opacity-25 disabled:cursor-default text-[11px] leading-none";
  return (
    <span className="flex gap-1 mr-1">
      <button type="button" onClick={onUp} disabled={first} className={cls} title={lang === "uk" ? "Вище" : "Move up"} aria-label={lang === "uk" ? "Перемістити вище" : "Move up"}>
        ▲
      </button>
      <button type="button" onClick={onDown} disabled={last} className={cls} title={lang === "uk" ? "Нижче" : "Move down"} aria-label={lang === "uk" ? "Перемістити нижче" : "Move down"}>
        ▼
      </button>
    </span>
  );
}
