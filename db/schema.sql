-- One row per TMS key. The key itself is encrypted (see src/crypto.js): the
-- outbox must be able to resend a write after a restart.
create table if not exists tenants (
  id          text primary key,
  key_enc     text not null,
  is_eval     boolean not null default false,
  sync_page   integer not null default 1,
  synced_at   timestamptz,
  created_at  timestamptz not null default now()
);

create table if not exists shipments (
  tenant_id      text not null references tenants(id),
  awb            text not null,
  ndr_id         text not null,
  brand          text not null,
  reason_code    text not null,
  courier_remark text,
  attempt_no     integer,
  attempted_at   timestamptz,
  payment_mode   text,
  cod_amount     integer,
  customer       jsonb not null default '{}',
  address        jsonb not null default '{}',
  items          jsonb not null default '[]',
  fetched_at     timestamptz not null default now(),
  primary key (tenant_id, awb)
);

create table if not exists conversations (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        text not null,
  awb              text not null,
  ndr_id           text,
  -- web: a real customer. demo: opened from the home page. eval: the test hooks.
  channel          text not null check (channel in ('web','demo','eval')),
  state            text not null default 'collecting'
                   check (state in ('collecting','awaiting_yes','writing','closed','handed_over')),
  language         text not null default 'en',
  draft            jsonb not null default '{}',
  version          integer not null default 0,
  outcome          text,
  resolved_version integer,
  handled_by       text not null default 'bot' check (handled_by in ('bot','human')),
  needs_attention  text,
  reminder_due_at  timestamptz,
  reminded_at      timestamptz,
  first_message_at timestamptz,
  resolved_at      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  foreign key (tenant_id, awb) references shipments(tenant_id, awb)
);
-- One chat per failed delivery, however often the poller sees it.
create unique index if not exists conversations_one_per_ndr on conversations(tenant_id, awb, ndr_id) where channel <> 'eval';
create index if not exists conversations_by_awb on conversations(tenant_id, awb);
create index if not exists conversations_reminders on conversations(reminder_due_at) where reminder_due_at is not null;

create table if not exists messages (
  id              integer generated always as identity primary key,
  conversation_id uuid not null references conversations(id),
  role            text not null check (role in ('bot','customer','human')),
  text            text not null,
  at              timestamptz not null default now()
);
create index if not exists messages_by_conversation on messages(conversation_id, id);

create table if not exists timeline (
  id              integer generated always as identity primary key,
  tenant_id       text not null,
  awb             text not null,
  conversation_id uuid,
  type            text not null,
  detail          jsonb not null default '{}',
  at              timestamptz not null default now()
);
create index if not exists timeline_by_awb on timeline(tenant_id, awb, id);

create or replace function timeline_is_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'timeline is append-only';
end $$;
drop trigger if exists timeline_append_only on timeline;
create trigger timeline_append_only before update or delete on timeline
  for each row execute function timeline_is_append_only();

create table if not exists opt_outs (
  tenant_id  text not null,
  phone_hash text not null,
  at         timestamptz not null default now(),
  primary key (tenant_id, phone_hash)
);

-- One row per TMS write. idempotency_key is created with the row, before
-- anything is sent, and never changes: every resend reuses it.
create table if not exists outbox (
  id              integer generated always as identity primary key,
  tenant_id       text not null references tenants(id),
  awb             text not null,
  conversation_id uuid references conversations(id),
  version         integer not null,
  step            integer not null default 1,
  kind            text not null check (kind in ('reattempt','address','payment-mode','rto','opt-out')),
  payload         jsonb not null,
  idempotency_key uuid not null default gen_random_uuid(),
  status          text not null default 'pending'
                  check (status in ('pending','sending','unknown','confirmed','rejected','needs_human')),
  attempts        integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  claimed_at      timestamptz,
  last_error      text,
  created_at      timestamptz not null default now(),
  confirmed_at    timestamptz,
  unique (conversation_id, version, step)
);
create index if not exists outbox_due on outbox(next_attempt_at) where status in ('pending','unknown','sending');

create table if not exists pincodes (
  pincode     text primary key,
  serviceable boolean not null,
  city        text,
  state       text,
  fetched_at  timestamptz not null default now()
);

create table if not exists llm_calls (
  id              integer generated always as identity primary key,
  conversation_id uuid,
  model           text not null,
  masked_prompt   text not null,
  tokens_in       integer not null default 0,
  tokens_out      integer not null default 0,
  ok              boolean not null,
  ms              integer,
  at              timestamptz not null default now()
);
