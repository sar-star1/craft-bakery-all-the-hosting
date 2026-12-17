-- Peremoga Bakery — CRM + AI agent schema
-- Run this in the Supabase SQL editor. Standard-Telegram-bot version —
-- replaces the earlier Business Connection-based schema.

create table clients (
  id uuid primary key default gen_random_uuid(),
  business_name text not null,
  contact_name text,
  telegram_chat_id text unique,
  status text not null default 'engaged'
    check (status in ('active', 'engaged', 'dormant')),
  -- Where they are on the path from stranger to repeat customer. Distinct
  -- from `status` above, which is about recency, not funnel position — a
  -- client can be 'recurring' and still show 'dormant' status if they've
  -- gone quiet. Drives the grouped Clients pipeline view.
  pipeline_stage text not null default 'new_lead'
    check (pipeline_stage in ('new_lead', 'in_conversation', 'dormant', 'first_order', 'recurring')),
  -- new_lead: just arrived · in_conversation: talking · dormant: talked, never ordered
  -- first_order: one order · recurring: two or more
  lead_temperature text check (lead_temperature in ('cold', 'warm')),  -- cold: has questions · warm: something blocks them
  agent_lock_until timestamptz,                 -- one agent run per client at a time
  agent_paused boolean not null default false,  -- the team has taken over: the agent stays silent
  agent_paused_at timestamptz,
  blocker_note text,
  fop text,                    -- remembered from orders, so repeat clients only confirm
  delivery_address text,
  payment_method text check (payment_method in ('cash', 'cashless')),
  phone text,   -- cold: their open questions/concerns; warm: what's holding them back
  standing_order_notes text,
  last_contact_at timestamptz,
  last_order_at timestamptz,
  source text check (source in ('instagram', 'website_form', 'manual_migration')),
  created_at timestamptz default now()
);

create table conversations (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references clients(id),
  captured_fields jsonb default '{}',
  status text not null default 'gathering'
    check (status in ('gathering', 'confirming', 'committed', 'abandoned')),
  last_message_at timestamptz default now()
);

create table orders (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references clients(id),
  source text not null check (source in ('website_form', 'telegram', 'manual')),
  customer_name text not null,
  customer_contact text,              -- phone, Telegram handle, or email
  item_summary_uk text not null,      -- short human-readable description (Ukrainian, primary)
  item_summary_en text,               -- English version; nullable, backfilled for demo orders only
  item_details_uk jsonb,              -- flexible structured fields per category
  item_details_en jsonb,
  status text not null default 'pending_review'
    check (status in ('pending_review', 'new', 'confirmed', 'in_progress', 'ready', 'completed')),
  deposit_status text default 'n/a'
    check (deposit_status in ('paid', 'pending', 'n/a')),
  total_amount numeric,
  due_date date,
  raw_message text,                   -- original Telegram message text, if applicable
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- Single source of truth for the B2B ordering site's menu AND what the
-- agent reads for pricing questions in chat — one unified project, so the
-- management screen, the live storefront, and the agent all see the same
-- row the instant it's edited. Replaces the earlier flat `pricing` table.
--
-- Shaped to match the real catalog (imported from the existing site's
-- hardcoded menuData.ts, ~90 items across 15 categories): each category
-- carries its own minimum-order quantity and note, each item can override
-- that minimum, and promo pricing (crossed-out original price + label) is
-- a first-class pair of columns rather than a side-table of overrides —
-- there's now exactly one place a price lives, not a base value plus a
-- separate overrides table like the old site had.
create table menu_categories (
  id uuid primary key default gen_random_uuid(),
  name_uk text not null,
  name_en text,
  min_order integer not null default 1,   -- min combined qty across this category's items
  note_uk text,                            -- e.g. shelf-life, shown under the category title
  note_en text,
  sort_order integer not null default 0,
  created_at timestamptz default now()
);

create table menu_items (
  id uuid primary key default gen_random_uuid(),
  category_id uuid references menu_categories(id) not null,
  name_uk text not null,
  name_en text,
  description_uk text,          -- ingredients, allergens, composition
  description_en text,
  price numeric not null,                 -- current price, UAH
  original_price numeric,                 -- shown crossed-out when on promo
  promo_label text,                       -- e.g. "-15%" or "Товар тижня"
  weight text,                             -- free text: units differ ("190 г", "1,7 кг")
  storage_note text,                       -- shelf-life / storage instructions
  badge text,                              -- highlight badge shown on the card
  freezable boolean not null default false,
  min_order_override integer,             -- overrides the category's min_order for this item
  photo_url text,                         -- public URL, either in `menu-photos` or hotlinked
  is_active boolean not null default true, -- hide without deleting
  show_in_new boolean not null default false, -- also shown in the «Новинки» section, while staying in its own category
  festive_item_id uuid references menu_items(id) on delete set null, -- the «святковий» version of this item (its own item with its own price and photo); the website offers Класичний/Святковий on this card
  new_sort_order integer,                  -- place among the «Новинки» entries when shown there as a copy (null = last)
  sort_order integer not null default 0,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- Freeform site copy that isn't tied to one menu item — delivery terms, the
-- promo banner, allergen disclaimers, etc. `key` is a short slug the
-- storefront looks up by. content_uk/content_en are for simple text; use
-- content_json for structured content (e.g. delivery_terms' list of
-- heading+lines blocks, or promo_banner's {active, title, subtitle}).
create table site_content (
  key text primary key,
  content_uk text,
  content_en text,
  content_json jsonb,
  updated_at timestamptz default now()
);

create table capacity_rules (
  id uuid primary key default gen_random_uuid(),
  rule_type text not null,
  value text not null,
  notes text
);

create table mass_order_flags (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references clients(id),
  conversation_id uuid references conversations(id),
  matched_text text,
  resolved boolean default false,
  created_at timestamptz default now()
);

-- The approval gate. Under the "middle ground" policy, routine order_flow
-- replies may be auto-sent by the agent without ever creating a row here —
-- see lib/agent/policy.ts for the exact rule. Every weekly_reminder,
-- remarketing, and seasonal_offer message, and anything tied to a
-- mass-order-flagged conversation, always lands here regardless of type.
-- Approving a row calls the Telegram bot's sendMessage immediately
-- (status goes straight to 'approved_sent') — there's no separate
-- "approved but not yet sent" state, matching the enum below.
create table pending_replies (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references clients(id),
  conversation_id uuid references conversations(id),
  draft_text text not null,
  reply_type text not null
    check (reply_type in ('order_flow', 'weekly_reminder', 'remarketing', 'seasonal_offer')),
  status text not null default 'awaiting_approval'
    check (status in ('awaiting_approval', 'approved_sent', 'rejected')),
  attachments jsonb not null default '[]'::jsonb,  -- files sent with a campaign message
  reaction text,                         -- emoji to put on the client's message together with this reply
  reaction_message_id bigint,
  shows_summary boolean not null default false,  -- carries an order summary (what a 👍 approves)
  team_question text,                            -- what the agent needs the team to answer
  reminded_at timestamptz,                       -- the group was nudged about an unanswered question
  edited boolean not null default false,   -- rewritten from admin feedback before approval
  admin_message_id bigint,   -- the alert in the admin Telegram group (buttons + reply-to-edit)
  created_at timestamptz default now()
);

-- Standing instructions for the agent, appended to every prompt it runs on.
-- Added from the dashboard (Settings) or learned from admin feedback in the group.
create table agent_guidelines (
  id uuid primary key default gen_random_uuid(),
  text text not null,
  active boolean not null default true,
  source text not null default 'manual' check (source in ('manual', 'admin_feedback', 'teach', 'history_import')),
  expires_at date,             -- temporary rules stop applying after this day
  created_at timestamptz default now()
);

-- Business facts the team has taught the agent (served via its get_business_info tool).
create table agent_knowledge (
  id uuid primary key default gen_random_uuid(),
  text text not null,
  source text not null default 'manual' check (source in ('manual', 'admin_group', 'teach', 'history_import')),
  expires_at date,             -- e.g. "no deliveries to X this week"
  created_at timestamptz default now()
);

-- Worked examples of how the bakery answers: every sent/edited/written reply
-- and every training-chat "good answer". The latest are shown to the agent.
create table agent_examples (
  id uuid primary key default gen_random_uuid(),
  client_message text not null,
  reply text not null,
  quality text not null check (quality in ('approved', 'edited', 'written')),
  created_at timestamptz default now()
);

-- Conversation log. Not in the original spec, but the agent is stateless
-- (Claude sees only what we send it), so every incoming/outgoing Telegram
-- message is stored here and replayed as history. Also what the client
-- detail page shows as the "conversation".
create table messages (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references clients(id),
  conversation_id uuid references conversations(id),
  direction text not null check (direction in ('in', 'out')),
  text text not null,
  telegram_message_id bigint,
  sent_by text check (sent_by in ('agent', 'team')),  -- who wrote an outgoing message
  edited_at timestamptz,                               -- the team edited it after it was sent
  deleted_at timestamptz,                              -- the team removed it from the client's chat
  created_at timestamptz default now()
);

create index orders_status_idx on orders(status);
create index orders_category_idx on orders(category);
create index clients_status_idx on clients(status);
create index clients_pipeline_stage_idx on clients(pipeline_stage);
create index conversations_client_idx on conversations(client_id);
create index mass_order_flags_resolved_idx on mass_order_flags(resolved);
create index pending_replies_status_idx on pending_replies(status);
create index pending_replies_admin_message_idx on pending_replies(admin_message_id) where admin_message_id is not null;
create index messages_client_idx on messages(client_id, created_at desc);
-- Telegram can redeliver an update; this makes replays a no-op.
create unique index messages_incoming_dedupe_idx
  on messages(client_id, telegram_message_id) where direction = 'in' and telegram_message_id is not null;
create index menu_items_category_idx on menu_items(category_id);

-- The dashboard and agent only ever talk to these tables through the
-- service-role key on the server (see lib/supabase/server.ts), which
-- bypasses RLS. Enabling RLS with no policies means an anon/public key
-- (should one ever leak into client code) gets zero access instead of each
-- table's implicit default. The public storefront, once migrated in, reads
-- menu_items/site_content through this same app's server code too — never
-- give the storefront its own direct anon-key access to this project.
alter table clients enable row level security;
alter table conversations enable row level security;
alter table orders enable row level security;
alter table menu_categories enable row level security;
alter table menu_items enable row level security;
alter table site_content enable row level security;
alter table capacity_rules enable row level security;
alter table mass_order_flags enable row level security;
alter table pending_replies enable row level security;
alter table messages enable row level security;
alter table agent_guidelines enable row level security;
alter table agent_knowledge enable row level security;
alter table agent_examples enable row level security;

-- Public bucket for menu photos — served directly by Supabase's CDN, no
-- signed URLs needed since these are just product photos, not sensitive.
insert into storage.buckets (id, name, public)
values ('menu-photos', 'menu-photos', true)
on conflict (id) do nothing;

-- Public bucket for files attached to campaign messages (price lists, photos).
insert into storage.buckets (id, name, public)
values ('campaign-files', 'campaign-files', true)
on conflict (id) do nothing;

-- Ordering numbers the team edits in Settings: smallest order, free-delivery
-- threshold and the fee below it (all UAH).
insert into site_content (key, content_json) values
  ('ordering_rules', '{"min_order_total": 1000, "free_delivery_from": 2200, "delivery_fee": 250, "delivery_fee_left_bank": 300, "auto_confirm_minutes": 30, "reply_delay_seconds": 30}'::jsonb),
  ('telegram_routing', '{}'::jsonb)   -- where staff alerts go: orders topic/chat (Settings)
on conflict (key) do nothing;

-- Public website (peremogabakery.com.ua) text and photos, edited under
-- "Публічний сайт" in the dashboard. Separate from site_content on purpose:
-- the AI agent and the /order storefront never read this table. The slot list
-- itself (keys, labels, defaults) lives in the website repo and is fetched
-- from <WEBSITE_URL>/content-manifest.json.
--   draft     = what the editor saved ('' = back to the website's default)
--   published = what the live website was last built with
-- The website reads published values through /api/website-content at build
-- time; "Опублікувати" copies draft → published and triggers a Vercel rebuild.
create table if not exists website_content (
  key text primary key,
  draft text,
  published text,
  updated_at timestamptz not null default now(),
  published_at timestamptz
);
alter table website_content enable row level security;

create table if not exists website_publishes (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  changed_keys text[] not null default '{}',
  deploy_triggered boolean not null default false,
  deploy_error text
);
alter table website_publishes enable row level security;

-- Photos uploaded for the public website (resized to WebP on upload).
insert into storage.buckets (id, name, public)
values ('website-images', 'website-images', true)
on conflict (id) do nothing;

-- What the agent did on each turn: tools used, reactions (and whether Telegram
-- accepted them), orders placed or amended, safety-net actions. Shown on the
-- client page as "Журнал агента".
create table agent_events (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references clients(id) on delete cascade,
  kind text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz default now()
);
create index agent_events_client_idx on agent_events(client_id, created_at desc);
alter table agent_events enable row level security;

-- Messages posted in the staff group while the team has taken over a client's
-- conversation: replying to one of them sends the reply to that client.
create table relayed_messages (
  admin_message_id bigint primary key,
  client_id uuid references clients(id) on delete cascade,
  kind text not null default 'relay',  -- 'relay': a reply goes to the client as is · 'tell': a reply is an instruction for the agent
  created_at timestamptz default now()
);
alter table relayed_messages enable row level security;

-- Dashboard sign-in attempts, for the guessing limits in app/auth-actions.ts.
-- Only the dashboard's server (service role) reads or writes it.
create table if not exists login_attempts (
  id bigserial primary key,
  ip text not null,
  ok boolean not null,
  at timestamptz not null default now()
);
create index if not exists login_attempts_at_idx on login_attempts (at);
create index if not exists login_attempts_ip_at_idx on login_attempts (ip, at);
alter table login_attempts enable row level security;
