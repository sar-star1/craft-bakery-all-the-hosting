"use client";

import { useState, useTransition } from "react";
import {
  addAgentFact,
  addAgentRule,
  clearGroupRouting,
  saveOrdersChat,
  setupGroupTopics,
  updateAgentFact,
  updateAgentRule,
  saveOrderingRules,
  teachAgentAction,
  deleteAgentExample,
  deleteAgentFact,
  deleteAgentRule,
  registerTelegramWebhook,
  sendAdminTestMessage,
  testAnthropic,
  type SetupActionResult,
} from "@/app/setup-actions";
import type { Lang } from "@/lib/i18n";
import type { OrderingRules } from "@/lib/orderRules";
import Sidebar from "./Sidebar";
import LangToggle from "./LangToggle";

export interface SetupStatus {
  env: { name: string; secret: boolean; needed: string; set: boolean }[];
  model: string;
  // The cheap model messages start on (null when routing is off and everything runs on `model`).
  fastModel: string | null;
  modelUse: { turns: number; cheapOnly: number; startedStrong: number; escalated: number } | null;
  siteUrl: string | null;
  supabase:
    | { ok: true; categories: number; items: number; clients: number; capacityRules: number }
    | { ok: false; error: string }
    | null;
  rules: { id: string; text: string; source: string; expires_at: string | null }[];
  ordering: OrderingRules;
  routing: { orders_thread_id?: number; messages_thread_id?: number; orders_chat_id?: string };
  facts: { id: string; text: string; expires_at: string | null }[];
  examples: { id: string; client_message: string; reply: string; quality: string }[];
  telegram:
    | { ok: true; username: string; webhookUrl: string | null; pending: number; lastError: string | null }
    | { ok: false; error: string }
    | null;
}

function Row({ ok, children }: { ok: boolean | null; children: React.ReactNode }) {
  return (
    <div className="flex gap-2 text-sm py-1">
      <span className="w-4 shrink-0">{ok === null ? "•" : ok ? "✅" : "❌"}</span>
      <div className="min-w-0 text-stone-700">{children}</div>
    </div>
  );
}

function ActionButton({ label, action }: { label: string; action: () => Promise<SetupActionResult> }) {
  const [result, setResult] = useState<SetupActionResult | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <div className="mt-2">
      <button
        disabled={pending}
        onClick={() => startTransition(async () => setResult(await action()))}
        className="text-[13px] bg-stone-900 text-white px-3 py-1.5 rounded hover:bg-stone-800 disabled:opacity-50"
      >
        {pending ? "…" : label}
      </button>
      {result && (
        <p className={`text-[12px] mt-1.5 break-words ${result.ok ? "text-emerald-700" : "text-rose-700"}`}>{result.message}</p>
      )}
    </div>
  );
}

function SecretGenerator() {
  const [value, setValue] = useState("");
  const generate = () => {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    setValue([...bytes].map((b) => b.toString(16).padStart(2, "0")).join(""));
  };
  return (
    <div className="mt-2">
      <button onClick={generate} className="text-[13px] border border-stone-300 px-3 py-1.5 rounded hover:bg-stone-100">
        Згенерувати випадковий секрет
      </button>
      {value && (
        <p className="mt-2 text-[12px]">
          <code className="break-all bg-stone-100 px-2 py-1 rounded select-all">{value}</code>
          <span className="block text-stone-500 mt-1">
            Створюється в браузері й нікуди не надсилається. Скопіюйте у Vercel і збережіть у менеджері паролів.
            Для кожної змінної (TELEGRAM_WEBHOOK_SECRET, CRON_SECRET) генеруйте окреме значення.
          </span>
        </p>
      )}
    </div>
  );
}

function TeachList({
  intro,
  empty,
  placeholder,
  items,
  onAdd,
  onEdit,
  onDelete,
  warnAbove,
}: {
  warnAbove?: number;
  intro: string;
  empty: string;
  placeholder: string;
  items: { id: string; text: string; tag?: string; expires?: string | null }[];
  onAdd: (text: string, expiresAt: string | null) => Promise<SetupActionResult>;
  onEdit: (id: string, text: string, expiresAt: string | null) => Promise<SetupActionResult>;
  onDelete: (id: string) => Promise<SetupActionResult>;
}) {
  const [text, setText] = useState("");
  const [until, setUntil] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [editUntil, setEditUntil] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const run = (fn: () => Promise<SetupActionResult>, after?: () => void) =>
    startTransition(async () => {
      const res = await fn();
      setMsg(res.message);
      if (res.ok) after?.();
    });
  return (
    <>
      <p className="text-[12px] text-stone-500 mb-3">{intro}</p>
      {warnAbove !== undefined && items.length > warnAbove && (
        <p className="text-[12px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2 mb-3">
          Тут уже {items.length} записів. Агент отримує їх усі, але чим їх більше, тим гірше він дотримується кожного, особливо якщо вони дублюються чи суперечать одне одному. Видаліть застарілі й повтори.
        </p>
      )}
      {items.length === 0 ? (
        <p className="text-sm text-stone-400 mb-3">{empty}</p>
      ) : (
        <ul className="space-y-1.5 mb-3">
          {items.map((r) =>
            editing === r.id ? (
              <li key={r.id} className="flex flex-wrap items-center gap-2 text-sm">
                <input
                  value={editText}
                  onChange={(e) => setEditText(e.target.value)}
                  maxLength={600}
                  className="flex-1 min-w-[12rem] border border-stone-300 rounded px-3 py-1.5 text-sm"
                />
                <input
                  type="date"
                  value={editUntil}
                  onChange={(e) => setEditUntil(e.target.value)}
                  title="Діє до (необов'язково)"
                  className="border border-stone-200 rounded px-2 py-1.5 text-sm w-[9.5rem]"
                />
                <button
                  disabled={pending || !editText.trim()}
                  onClick={() => run(() => onEdit(r.id, editText, editUntil || null), () => setEditing(null))}
                  className="text-[12px] bg-stone-900 text-white px-2.5 py-1.5 rounded disabled:opacity-50"
                >
                  Зберегти
                </button>
                <button onClick={() => setEditing(null)} className="text-[12px] text-stone-400">
                  Скасувати
                </button>
              </li>
            ) : (
              <li key={r.id} className="flex items-start gap-2 text-sm">
                <span className="flex-1 text-stone-700">
                  {r.text}
                  {r.tag && <span className="text-stone-400 text-[11px]"> · {r.tag}</span>}
                </span>
                <button
                  disabled={pending}
                  onClick={() => {
                    setEditing(r.id);
                    setEditText(r.text);
                    setEditUntil(r.expires ?? "");
                  }}
                  className="text-[12px] text-stone-400 hover:text-stone-800 shrink-0"
                >
                  Редагувати
                </button>
                <button
                  disabled={pending}
                  onClick={() => run(() => onDelete(r.id))}
                  className="text-[12px] text-stone-400 hover:text-rose-700 shrink-0"
                >
                  Видалити
                </button>
              </li>
            )
          )}
        </ul>
      )}
      <div className="flex gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={600}
          placeholder={placeholder}
          className="flex-1 min-w-0 border border-stone-200 rounded px-3 py-1.5 text-sm"
        />
        <input
          type="date"
          value={until}
          onChange={(e) => setUntil(e.target.value)}
          title="Діє до (необов'язково)"
          className="border border-stone-200 rounded px-2 py-1.5 text-sm w-[9.5rem]"
        />
        <button
          disabled={pending || !text.trim()}
          onClick={() =>
            run(
              () => onAdd(text, until || null),
              () => {
                setText("");
                setUntil("");
              }
            )
          }
          className="text-[13px] bg-stone-900 text-white px-3 py-1.5 rounded hover:bg-stone-800 disabled:opacity-50"
        >
          Додати
        </button>
      </div>
      {msg && <p className="text-[12px] mt-1.5 text-stone-600">{msg}</p>}
    </>
  );
}

function ExampleList({ examples }: { examples: SetupStatus["examples"] }) {
  const [pending, startTransition] = useTransition();
  const label: Record<string, string> = { written: "написано командою", edited: "виправлено", approved: "схвалено" };
  return (
    <>
      <p className="text-[12px] text-stone-500 mb-3">
        Приклади збираються самі: кожна надіслана відповідь (схвалена, виправлена чи написана вами) і кожна «правильна
        відповідь» з тренування. Агент бачить останні з них і переймає манеру. Тут можна видалити невдалі.
      </p>
      {examples.length === 0 ? (
        <p className="text-sm text-stone-400">Прикладів поки немає.</p>
      ) : (
        <ul className="space-y-2.5">
          {examples.map((e) => (
            <li key={e.id} className="text-sm border-l-2 border-stone-200 pl-3">
              <p className="text-stone-500">Клієнт: {e.client_message}</p>
              <p className="text-stone-800">Ми: {e.reply}</p>
              <p className="text-[11px] text-stone-400">
                {label[e.quality] ?? e.quality} ·{" "}
                <button
                  disabled={pending}
                  onClick={() => startTransition(async () => void (await deleteAgentExample(e.id)))}
                  className="hover:text-rose-700"
                >
                  видалити
                </button>
              </p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function TellAgent() {
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<SetupActionResult | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <div className="mb-5 border border-stone-200 rounded p-3 bg-stone-50">
      <p className="text-sm font-medium mb-1">Просто скажіть агенту</p>
      <p className="text-[12px] text-stone-500 mb-2">
        Напишіть своїми словами — система сама зрозуміє, що це: правило, факт (у т.ч. тимчасовий) чи зміна умов замовлення.
        Напр.: «цього тижня не доставляємо на Троєщину», «з постійними клієнтами спілкуйся коротко і без вітань»,
        «безкоштовна доставка від 2500 грн».
      </p>
      <div className="flex gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && text.trim() && !pending && startTransition(async () => { const r = await teachAgentAction(text); setMsg(r); if (r.ok) setText(""); })}
          placeholder="Що агент має знати чи робити?"
          className="flex-1 min-w-0 border border-stone-200 rounded px-3 py-1.5 text-sm bg-white"
        />
        <button
          disabled={pending || !text.trim()}
          onClick={() => startTransition(async () => { const r = await teachAgentAction(text); setMsg(r); if (r.ok) setText(""); })}
          className="text-[13px] bg-stone-900 text-white px-3 py-1.5 rounded hover:bg-stone-800 disabled:opacity-50"
        >
          {pending ? "…" : "Навчити"}
        </button>
      </div>
      {msg && <p className={`text-[12px] mt-1.5 ${msg.ok ? "text-emerald-700" : "text-rose-700"}`}>{msg.message}</p>}
    </div>
  );
}

function OrderingRulesForm({ initial }: { initial: OrderingRules }) {
  const [v, setV] = useState(initial);
  const [msg, setMsg] = useState<SetupActionResult | null>(null);
  const [pending, startTransition] = useTransition();
  const field = (key: keyof OrderingRules, label: string) => (
    <label className="block text-[12px] text-stone-500">
      {label}
      <input
        type="number"
        min={0}
        value={v[key]}
        onChange={(e) => setV({ ...v, [key]: Number(e.target.value) })}
        className="block w-full border border-stone-200 rounded px-3 py-1.5 text-sm text-stone-900 mt-1"
      />
    </label>
  );
  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {field("min_order_total", "Мінімальна сума замовлення, ₴")}
        {field("free_delivery_from", "Безкоштовна доставка від, ₴")}
        {field("delivery_fee", "Доставка нижче порогу: правий берег і інші райони, ₴")}
        {field("delivery_fee_left_bank", "Доставка нижче порогу: лівий берег, ₴")}
        {field("auto_confirm_minutes", "Оформлювати замовлення, якщо клієнт мовчить, через (хв; 0 — вимкнути)")}
        {field("reply_delay_seconds", "Чекати нових повідомлень клієнта перед відповіддю (сек; 0 — відповідати одразу)")}
      </div>
      <button
        disabled={pending}
        onClick={() => startTransition(async () => setMsg(await saveOrderingRules(v)))}
        className="mt-3 text-[13px] bg-stone-900 text-white px-3 py-1.5 rounded hover:bg-stone-800 disabled:opacity-50"
      >
        Зберегти
      </button>
      {msg && <p className={`text-[12px] mt-1.5 ${msg.ok ? "text-emerald-700" : "text-rose-700"}`}>{msg.message}</p>}
    </>
  );
}

function GroupSorting({ routing }: { routing: SetupStatus["routing"] }) {
  const [chatId, setChatId] = useState("");
  const [msg, setMsg] = useState<SetupActionResult | null>(null);
  const [pending, startTransition] = useTransition();
  const run = (fn: () => Promise<SetupActionResult>) => startTransition(async () => setMsg(await fn()));
  const sorted = Boolean(routing.orders_thread_id || routing.orders_chat_id);
  return (
    <>
      <p className="text-[12px] text-stone-500 mb-2">
        Щоб замовлення не губилися серед чернеток і чату, їх можна відокремити: або в окрему <b>тему</b> цієї ж групи, або в окремий чат.
      </p>
      <Row ok={sorted}>
        {routing.orders_thread_id
          ? "Замовлення йдуть у тему «📦 Замовлення», решта сповіщень — у «💬 Повідомлення»."
          : routing.orders_chat_id
            ? `Замовлення йдуть в окремий чат (${routing.orders_chat_id}).`
            : "Усе сповіщення приходять в одну групу."}
      </Row>
      <div className="flex flex-wrap gap-2 mt-2">
        <button
          disabled={pending}
          onClick={() => run(setupGroupTopics)}
          className="text-[13px] bg-stone-900 text-white px-3 py-1.5 rounded hover:bg-stone-800 disabled:opacity-50"
        >
          Створити теми в групі
        </button>
        {sorted && (
          <button disabled={pending} onClick={() => run(clearGroupRouting)} className="text-[13px] border border-stone-300 px-3 py-1.5 rounded hover:bg-stone-50">
            Вимкнути розділення
          </button>
        )}
      </div>
      <p className="text-[11px] text-stone-400 mt-1">
        Для тем: у групі увімкніть «Теми» (⋯ → Керування групою → Теми) і зробіть бота адміністратором з правом керувати темами.
      </p>
      <div className="flex gap-2 mt-3">
        <input
          value={chatId}
          onChange={(e) => setChatId(e.target.value)}
          placeholder="Або ID окремого чату для замовлень (з команди /chatid)"
          className="flex-1 min-w-0 border border-stone-200 rounded px-3 py-1.5 text-sm"
        />
        <button
          disabled={pending || !chatId.trim()}
          onClick={() => run(() => saveOrdersChat(chatId))}
          className="text-[13px] border border-stone-300 px-3 py-1.5 rounded hover:bg-stone-50 disabled:opacity-50"
        >
          Зберегти
        </button>
      </div>
      {msg && <p className={`text-[12px] mt-1.5 ${msg.ok ? "text-emerald-700" : "text-rose-700"}`}>{msg.message}</p>}
    </>
  );
}

export default function SetupPanel({ status }: { status: SetupStatus }) {
  const [lang, setLang] = useState<Lang>("uk");
  const expectedHook = status.siteUrl ? `${status.siteUrl}/api/telegram/webhook` : null;
  const envSet = (name: string) => status.env.find((e) => e.name === name)?.set ?? false;

  return (
    <div className="min-h-screen bg-[#FAF6EF] flex text-stone-900">
      <Sidebar lang={lang} setLang={setLang} />
      <main className="flex-1 min-w-0 px-5 md:px-8 py-6 max-w-3xl">
        <div className="flex items-center gap-3 md:hidden mb-4">
          <LangToggle lang={lang} setLang={setLang} />
        </div>
        <h1 className="font-serif text-2xl">Налаштування та перевірка</h1>
        <p className="text-stone-500 text-sm mt-0.5 mb-6">
          Усе, що потрібно для роботи бота. Значення секретів тут ніколи не показуються — лише чи вони задані.
        </p>

        <section className="bg-white rounded-md border border-stone-200 p-4 mb-5">
          <h2 className="font-serif text-lg mb-2">1. Змінні середовища (Vercel)</h2>
          {status.env.map((e) => (
            <Row key={e.name} ok={e.set}>
              <code className="text-[12px]">{e.name}</code> <span className="text-stone-400">— {e.needed}</span>
            </Row>
          ))}
          <p className="text-[12px] text-stone-500 mt-2">
            Після зміни змінних у Vercel потрібен новий деплой (Deployments → Redeploy), інакше вони не діють.
          </p>
          <SecretGenerator />
        </section>

        <section className="bg-white rounded-md border border-stone-200 p-4 mb-5">
          <h2 className="font-serif text-lg mb-2">2. База даних</h2>
          {!status.supabase ? (
            <Row ok={false}>Supabase не підключено.</Row>
          ) : status.supabase.ok ? (
            <>
              <Row ok={true}>
                Підключено: {status.supabase.categories} категорій, {status.supabase.items} позицій меню,{" "}
                {status.supabase.clients} клієнтів.
              </Row>
              <Row ok={status.supabase.capacityRules > 0}>
                Правила потужності: {status.supabase.capacityRules}.{" "}
                {status.supabase.capacityRules === 0 &&
                  "Поки їх немає, агент не обіцятиме строки чи обсяги, а передаватиме питання команді."}
              </Row>
            </>
          ) : (
            <Row ok={false}>Помилка: {status.supabase.error}</Row>
          )}
        </section>

        <section className="bg-white rounded-md border border-stone-200 p-4 mb-5">
          <h2 className="font-serif text-lg mb-2">3. Telegram-бот</h2>
          {!status.telegram ? (
            <Row ok={false}>TELEGRAM_BOT_TOKEN не задано.</Row>
          ) : !status.telegram.ok ? (
            <Row ok={false}>Токен не працює: {status.telegram.error}</Row>
          ) : (
            <>
              <Row ok={true}>Бот знайдено: @{status.telegram.username}</Row>
              <Row ok={envSet("TELEGRAM_BOT_USERNAME")}>
                TELEGRAM_BOT_USERNAME має бути <code className="text-[12px]">{status.telegram.username}</code>
              </Row>
              <Row ok={Boolean(expectedHook) && status.telegram.webhookUrl === expectedHook}>
                Вебхук: {status.telegram.webhookUrl ?? "не зареєстровано"}
                {status.telegram.pending > 0 && ` · у черзі: ${status.telegram.pending}`}
              </Row>
              {status.telegram.lastError && <Row ok={false}>Остання помилка доставки: {status.telegram.lastError}</Row>}
              <ActionButton label="Зареєструвати вебхук" action={registerTelegramWebhook} />
            </>
          )}
        </section>

        <section className="bg-white rounded-md border border-stone-200 p-4 mb-5">
          <h2 className="font-serif text-lg mb-2">4. Адмін-група</h2>
          <Row ok={envSet("TELEGRAM_ADMIN_GROUP_ID")}>
            TELEGRAM_ADMIN_GROUP_ID {envSet("TELEGRAM_ADMIN_GROUP_ID") ? "задано" : "не задано"}
          </Row>
          <p className="text-[12px] text-stone-500 mt-1">
            Щоб дізнатися ID: додайте бота в групу (лише співробітники!), зареєструйте вебхук вище і напишіть у групі{" "}
            <code>/chatid</code> — бот відповість числом (від&apos;ємним). Додайте його у Vercel як TELEGRAM_ADMIN_GROUP_ID і
            перерозгорніть.
          </p>
          <ActionButton label="Надіслати тест в адмін-групу" action={sendAdminTestMessage} />
        </section>

        <section className="bg-white rounded-md border border-stone-200 p-4 mb-5">
          <h2 className="font-serif text-lg mb-2">4а. Сортування сповіщень у групі</h2>
          <GroupSorting routing={status.routing} />
        </section>

        <section className="bg-white rounded-md border border-stone-200 p-4 mb-5">
          <h2 className="font-serif text-lg mb-2">5. Чого навчаємо агента</h2>
          <p className="text-[12px] text-stone-500 mb-4">
            Три види пам&apos;яті. <b>Правила</b> — як поводитись і звучати. <b>Факти</b> — що агент знає про пекарню.
            <b> Приклади</b> — як ми реально відповідаємо. Все це можна додавати і з адмін-групи (
            <code>/rule …</code>, <code>/fact …</code>, відповідь із зауваженням на чернетку) та в розділі «Тренування».
          </p>
          <TellAgent />
          <h3 className="font-medium text-sm mb-1">Умови замовлення (діють у чаті й на сайті)</h3>
          <OrderingRulesForm initial={status.ordering} />
          <h3 className="font-medium text-sm mt-5 mb-1">Правила</h3>
          <TeachList
            warnAbove={60}
            intro="Діють у кожній відповіді агента та в чернетках нагадувань."
            empty="Правил поки немає."
            placeholder="Напр.: Звертайся на «ви». Не пропонуй знижок. Не став запитань у кінці, якщо не треба."
            items={status.rules.map((r) => ({
              id: r.id,
              text: r.text,
              tag: [r.source === "admin_feedback" || r.source === "teach" ? "з групи" : "", r.expires_at ? `діє до ${r.expires_at.split("-").reverse().join(".")}` : ""].filter(Boolean).join(" · ") || undefined,
              expires: r.expires_at,
            }))}
            onAdd={addAgentRule}
            onEdit={updateAgentRule}
            onDelete={deleteAgentRule}
          />
          <h3 className="font-medium text-sm mt-5 mb-1">Факти про пекарню</h3>
          <TeachList
            intro="Агент бере їх через інструмент і може цитувати (на відміну від цін, строків і доставки, які він бере з меню та правил потужності)."
            empty="Фактів поки немає."
            placeholder="Напр.: Ми не робимо торти за індивідуальним дизайном. Реквізити для оплати — …"
            items={status.facts.map((f) => ({
              id: f.id,
              text: f.text,
              tag: f.expires_at ? `діє до ${f.expires_at.split("-").reverse().join(".")}` : undefined,
              expires: f.expires_at,
            }))}
            onAdd={addAgentFact}
            onEdit={updateAgentFact}
            onDelete={deleteAgentFact}
          />
          <h3 className="font-medium text-sm mt-5 mb-1">Приклади відповідей</h3>
          <ExampleList examples={status.examples} />
        </section>

        <section className="bg-white rounded-md border border-stone-200 p-4 mb-5">
          <h2 className="font-serif text-lg mb-2">6. AI-агент</h2>
          <Row ok={envSet("ANTHROPIC_API_KEY")}>
            {status.fastModel ? (
              <>
                Дешева модель (більшість повідомлень): <code className="text-[12px]">{status.fastModel}</code> · сильна (складні випадки):{" "}
                <code className="text-[12px]">{status.model}</code>
              </>
            ) : (
              <>
                Модель: <code className="text-[12px]">{status.model}</code>
              </>
            )}
          </Row>
          {status.modelUse && (
            <p className="text-[12px] text-stone-500 mb-2">
              За 7 днів: {status.modelUse.turns} відповідей агента — {status.modelUse.cheapOnly} повністю на дешевій моделі,{" "}
              {status.modelUse.escalated} перейшли на сильну посеред відповіді, {status.modelUse.startedStrong} одразу на сильній (складне повідомлення).
            </p>
          )}
          <ActionButton label="Перевірити AI" action={testAnthropic} />
        </section>
      </main>
    </div>
  );
}
