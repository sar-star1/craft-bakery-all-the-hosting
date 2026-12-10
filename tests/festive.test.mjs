import "./harness/register.mjs";
import { makeChecker } from "./harness/check.mjs";

const { check, done } = makeChecker();
const { buildStoreData } = await import("../lib/storefront.ts");

const cat = (id, name, sort_order, min_order = 1) => ({ id, name_uk: name, name_en: null, min_order, note_uk: null, note_en: null, sort_order, created_at: "" });
const item = (id, category_id, name, extra = {}) => ({ id, category_id, name_uk: name, name_en: null, description_uk: null, description_en: null, price: 100, original_price: null, promo_label: null, weight: null, storage_note: null, badge: null, freezable: false, min_order_override: null, photo_url: null, is_active: true, sort_order: 0, created_at: "", updated_at: "", ...extra });

const cats = [cat("t", "Торти", 1), cat("s", "Святкові", 2)];
const items = [
  item("a", "t", "Наполеон", { festive_item_id: "af", price: 1000 }),
  item("af", "t", "Наполеон святковий", { price: 1200, sort_order: 1 }),
  item("b", "t", "Медовик", { sort_order: 2 }),
  item("c", "s", "Чізкейк святковий"),
  item("cc", "t", "Чізкейк", { festive_item_id: "c", sort_order: 3 }),
];
const data = buildStoreData(cats, items, []);
const torty = data.categories.find((c) => c.name === "Торти");
const byId = (id) => torty.items.find((i) => i.id === id);

check("the classic card carries its festive version, with its own price", byId("a").festive?.id === "af" && byId("a").festive.price === 1200 && byId("a").price === 1000);
check("the festive item is marked so it is not listed on its own", byId("af").variantOf === "a");
check("the festive item is still in the category (the cart and minimum count it)", Boolean(byId("af")));
check("items without a festive version are untouched", !byId("b").festive && !byId("b").variantOf);
check("a festive item can live in another category", data.categories.find((c) => c.name === "Святкові").items[0].variantOf === "cc" && byId("cc").festive?.id === "c");

const hidden = buildStoreData(cats, items.map((i) => (i.id === "af" ? { ...i, is_active: false } : i)), []);
check("a hidden festive item gives no choice", !hidden.categories.find((c) => c.name === "Торти").items.find((i) => i.id === "a").festive);
const noClassic = buildStoreData(cats, items.map((i) => (i.id === "a" ? { ...i, is_active: false } : i)), []);
check("if the classic item is hidden the festive one is simply listed on its own", !noClassic.categories.find((c) => c.name === "Торти").items.find((i) => i.id === "af").variantOf);
const self = buildStoreData(cats, [item("x", "t", "Сам", { festive_item_id: "x" })], []);
check("an item cannot be its own festive version", !self.categories[0].items[0].festive);

process.exit(done() ? 0 : 1);
