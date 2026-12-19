import "./harness/register.mjs";
import { start, stubTelegram, tables } from "./harness/fake-postgrest.mjs";
import { makeChecker } from "./harness/check.mjs";

process.env.SUPABASE_URL = "http://localhost:54798";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fake";
process.env.TELEGRAM_BOT_TOKEN = "000:fake";
process.env.TELEGRAM_ADMIN_GROUP_ID = "-1001";
process.env.SITE_URL = "https://example.com";
delete process.env.ANTHROPIC_API_KEY;
const tg = stubTelegram();
const srv = await start(54798);
setTimeout(() => { console.log("TIMEOUT — test hung"); process.exit(2); }, 60000).unref();
const { check, done } = makeChecker();

const { classifyAddress, searchQueries, resolveDeliveryZone, clearZoneCache } = await import("../lib/deliveryZone.ts");

// What the real geocoder returned for real Kyiv addresses (see lib/deliveryZone.ts)
check("right bank: Shevchenkivskyi district", classifyAddress({ city: "Київ", borough: "Шевченківський район", suburb: "Центр", country_code: "ua" }) === "right");
check("left bank: Dniprovskyi district", classifyAddress({ city: "Київ", borough: "Дніпровський район", suburb: "Воскресенка", country_code: "ua" }) === "left");
check("left bank: Darnytskyi district", classifyAddress({ city: "Київ", borough: "Дарницький район", quarter: "село Позняки", country_code: "ua" }) === "left");
check("Troieshchyna (Desnianskyi) is delivered like the suburbs", classifyAddress({ city: "Київ", borough: "Деснянський район", suburb: "Вигурівщина-Троєщина", country_code: "ua" }) === "other");
check("the rest of Desnianskyi district is left bank", classifyAddress({ city: "Київ", borough: "Деснянський район", suburb: "Лісовий масив", country_code: "ua" }) === "left");
check("Obolon (Obolonskyi) is right bank", classifyAddress({ city: "Київ", borough: "Оболонський район", country_code: "ua" }) === "right");
check("Irpin is outside Kyiv", classifyAddress({ town: "Ірпінь", state: "Київська область", country_code: "ua" }) === "other");
check("Kyiv without a district → unclear, not guessed", classifyAddress({ city: "Київ", country_code: "ua" }) === null);
check("nothing found → unclear", classifyAddress(undefined) === null);

check("«Київ» is added when the address names no place", searchQueries("вул. Хрещатик 22")[0] === "вул. Хрещатик 22, Київ");
check("…but not when it names another town", searchQueries("Ірпінь, Соборна 1")[0] === "Ірпінь, Соборна 1");
check("flat details are dropped for the second try", searchQueries("вул. Хрещатик 22, кв. 5 (вхід з двору)").join("|") === "вул. Хрещатик 22, кв. 5, Київ|вул. Хрещатик 22, Київ", searchQueries("вул. Хрещатик 22, кв. 5 (вхід з двору)").join("|"));
check("too short → nothing to look up", searchQueries("а").length === 0);

// service behaviour with an injected fetch
const answer = (rows, ok = true) => async () => new Response(JSON.stringify(rows), { status: ok ? 200 : 500 });
clearZoneCache();
let calls = 0;
const counting = (rows) => async () => { calls++; return new Response(JSON.stringify(rows)); };
let r = await resolveDeliveryZone("бульвар Перова 10", counting([{ address: { city: "Київ", borough: "Дніпровський район", country_code: "ua" } }]));
check("an address is resolved to the left bank", r.zone === "left" && r.note === "Лівий берег Києва", JSON.stringify(r));
await resolveDeliveryZone("  Бульвар  Перова 10 ", counting([]));
check("the same address is remembered, not looked up again", calls === 1, String(calls));
clearZoneCache();
r = await resolveDeliveryZone("щось незрозуміле", answer([]));
check("an address the service doesn't know → zone unclear", r.zone === null);
clearZoneCache();
r = await resolveDeliveryZone("вул. Хрещатик 22", answer([], false));
check("service error → unclear (and not remembered as a miss)", r.zone === null);
r = await resolveDeliveryZone("вул. Хрещатик 22", answer([{ address: { city: "Київ", borough: "Шевченківський район", country_code: "ua" } }]));
check("…so the next try can succeed", r.zone === "right", JSON.stringify(r));
clearZoneCache();
r = await resolveDeliveryZone("вул. Хрещатик 22", async () => { throw new Error("offline"); });
check("network down → unclear, no crash", r.zone === null);

// ---- through a real website order
const { submitWebsiteOrder } = await import("../app/order-actions.ts");
const reset = () => {
  tables.clients = []; tables.conversations = []; tables.messages = []; tables.orders = []; tables.agent_events = []; tables.pending_replies = []; tables.relayed_messages = [];
  tables.site_content = [{ key: "ordering_rules", content_json: { min_order_total: 1000, free_delivery_from: 2200, delivery_fee: 250, delivery_fee_left_bank: 300 } }];
  tables.menu_categories = [{ id: "c1", name_uk: "Торти", min_order: 1 }];
  tables.menu_items = [{ id: "11111111-1111-4111-8111-111111111111", category_id: "c1", name_uk: "Наполеон", price: 1250, is_active: true }];
  clearZoneCache();
};
const order = (address, qty = 1) => ({ customer_name: "Кав'ярня", fop: "ФОП Лис Т. М.", payment_method: "cashless", phone: "+380501110000", address, lines: [{ item_id: "11111111-1111-4111-8111-111111111111", qty }] });

reset();
await submitWebsiteOrder(order("Лівий берег, вул. Тестова 1"));
check("a left-bank address is charged 300", tables.orders[0].item_details_uk.delivery_fee === 300 && tables.orders[0].total_amount === 1550 && tables.orders[0].item_details_uk.delivery_zone === "left", JSON.stringify(tables.orders[0].item_details_uk));
check("the team's alert names each item with its category", tg.some((c) => c.method === "sendMessage" && /• Наполеон ×1 \(Торти\)/.test(c.body.text)), JSON.stringify(tg.map((c) => c.body.text)));
reset();
await submitWebsiteOrder(order("вул. Садова 5"));
check("a right-bank address is charged 250", tables.orders[0].item_details_uk.delivery_fee === 250 && tables.orders[0].item_details_uk.delivery_zone === "right");
reset();
await submitWebsiteOrder(order("Ірпінь, Соборна 1"));
check("outside Kyiv is charged 250", tables.orders[0].item_details_uk.delivery_fee === 250 && tables.orders[0].item_details_uk.delivery_zone === "other");
reset();
await submitWebsiteOrder(order("Лівий берег, вул. Тестова 1", 2));
check("2 500 ≥ 2 200 → free delivery even on the left bank", tables.orders[0].item_details_uk.delivery_fee === 0 && tables.orders[0].total_amount === 2500);
reset();
await submitWebsiteOrder({ ...order("Нікуди 1"), });
const o = tables.orders[0];
check("an address that can't be placed: base fee, marked «район не визначено», held for a human look", o.item_details_uk.delivery_zone === "unknown" && o.item_details_uk.delivery_fee === 250 && o.status === "pending_review", JSON.stringify([o.status, o.item_details_uk.delivery_zone]));

srv.close();
process.exit(done() ? 0 : 1);
