import postgres from "postgres";
import { env } from "./env";
import { DEFAULT_CONFIG, normalizeConfig, type PilotConfig } from "./config";

declare global {
  // eslint-disable-next-line no-var
  var __anchorSql: ReturnType<typeof postgres> | undefined;
  // eslint-disable-next-line no-var
  var __anchorSchemaReady: Promise<void> | undefined;
}

export function sql() {
  if (!globalThis.__anchorSql) {
    globalThis.__anchorSql = postgres(env.databaseUrl(), { max: 3, idle_timeout: 20, connect_timeout: 15, prepare: false, onnotice: () => {} });
  }
  return globalThis.__anchorSql;
}

const SCHEMA = `
create table if not exists news_events (
  id text primary key,                -- canonical event id (hash)
  symbol text,
  headline text not null,
  summary text,
  url text not null,
  source_key text not null,           -- e.g. alpaca:benzinga, sec:8-K, fed:press
  published_at timestamptz not null,
  first_seen_at timestamptz not null default now(),
  corroborations jsonb not null default '[]',
  stage text not null default 'new',  -- new | scored | rejected | debated | traded | skipped
  score jsonb,
  debate jsonb,
  reject_reason text
);
alter table news_events add column if not exists content text;
create index if not exists news_events_seen on news_events(first_seen_at desc);
create index if not exists news_events_stage on news_events(stage);

create table if not exists trades (
  id text primary key,
  event_id text not null references news_events(id),
  symbol text not null,
  client_order_id text not null unique,
  alpaca_order_id text,
  status text not null,               -- submitted | open | closed | failed | cancelled
  headline text not null,
  url text not null,
  source_key text not null,
  news_published_at timestamptz not null,
  reason text not null,
  bull_case text,
  bear_case text,
  confidence real not null,
  expected_move_pct real,
  exit_plan text not null,
  sector text,
  qty real not null,
  entry_price real,
  entry_at timestamptz,
  entry_day_index int,
  entry_date date,
  stop_price real,
  take_profit_price real,
  exit_price real,
  exit_at timestamptz,
  exit_reason text,
  pnl real,
  return_pct real,
  spy_return_pct real,
  excess_return_pct real,
  gate_checks jsonb,
  created_at timestamptz not null default now()
);
create unique index if not exists trades_event_symbol on trades(event_id, symbol);
alter table trades add column if not exists evidence_quote text;
alter table trades add column if not exists catalyst_type text;
alter table trades add column if not exists news_snapshot text;

create table if not exists config_versions (
  version serial primary key,
  config jsonb not null,
  changed_by text not null,
  change_summary text not null,
  source_message_id text,
  created_at timestamptz not null default now()
);

create table if not exists source_trust (
  source_key text primary key,
  trust real not null,
  trades int not null default 0,
  wins int not null default 0,
  updated_at timestamptz not null default now()
);
create table if not exists trust_changes (
  id serial primary key,
  source_key text not null,
  trade_id text,
  old_trust real not null,
  new_trust real not null,
  why text not null,
  created_at timestamptz not null default now()
);

create table if not exists emails (
  message_id text primary key,
  from_addr text,
  subject text,
  received_at timestamptz,
  authenticated boolean not null,
  auth_detail text,
  classification text not null,       -- rule_change | ambiguous | ignored_untrusted | info | no_change
  action_taken text,
  body_excerpt text,
  processed_at timestamptz not null default now()
);

create table if not exists llm_usage (
  id serial primary key,
  day date not null,
  purpose text not null,
  model text not null,
  input_tokens int not null,
  output_tokens int not null,
  cost_usd real not null,
  created_at timestamptz not null default now()
);
create index if not exists llm_usage_day on llm_usage(day);

create table if not exists runs (
  id serial primary key,
  kind text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean,
  summary text,
  error text
);
create index if not exists runs_started on runs(started_at desc);

create table if not exists reports (
  report_date date primary key,
  sent_at timestamptz,
  subject text,
  body text
);
alter table reports add column if not exists attempts int not null default 0;
alter table reports add column if not exists claimed_at timestamptz not null default now();

-- Every news item the system looked at, the furthest stage it reached and why it stopped there.
create table if not exists decisions (
  id text primary key,                -- news event id, or dup:<hash> for a duplicate report
  event_id text,
  symbol text,
  headline text not null,
  url text not null,
  source_key text not null,
  published_at timestamptz not null,
  stage text not null,                -- ingested | deduped | screened | debated | risk_gate | executed
  outcome text not null,              -- waiting | skipped | blocked | bought
  category text not null,             -- short machine label for the funnel: stale, duplicate, not_specific, ...
  reason text not null,               -- one plain-English line
  trading_date date,                  -- US (ET) session the decision belongs to
  first_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists decisions_updated on decisions(updated_at desc);
create index if not exists decisions_date on decisions(trading_date);

alter table emails add column if not exists understood text;
alter table emails add column if not exists rules_before int;
alter table emails add column if not exists rules_after int;
alter table emails add column if not exists diff jsonb;
alter table emails add column if not exists reply_text text;
alter table emails add column if not exists reply_sent boolean;
alter table reports add column if not exists recipient text;
alter table reports add column if not exists last_error text;
alter table trades add column if not exists source_trust_at_entry real;

create table if not exists kv (
  k text primary key,
  v jsonb not null,
  updated_at timestamptz not null default now()
);
`;

export async function ensureSchema() {
  if (!globalThis.__anchorSchemaReady) {
    globalThis.__anchorSchemaReady = (async () => {
      await sql().unsafe(SCHEMA);
      const [{ n }] = await sql()`select count(*)::int as n from config_versions`;
      if (n === 0) {
        await sql()`insert into config_versions (config, changed_by, change_summary)
          values (${sql().json(DEFAULT_CONFIG as never)}, 'system', 'Initial pilot rules from the brief')`;
      }
    })().catch((e) => {
      globalThis.__anchorSchemaReady = undefined;
      throw e;
    });
  }
  return globalThis.__anchorSchemaReady;
}

export async function currentConfig(): Promise<{ version: number; config: PilotConfig }> {
  const [row] = await sql()`select version, config from config_versions order by version desc limit 1`;
  // A stored version that breaks today's limits must never stop the scheduler: clamp it instead.
  return { version: row.version, config: normalizeConfig(row.config, { clamp: true }) };
}

export async function kvGet<T>(k: string): Promise<T | null> {
  const [row] = await sql()`select v from kv where k = ${k}`;
  return row ? (row.v as T) : null;
}
export async function kvSet(k: string, v: unknown) {
  await sql()`insert into kv (k, v, updated_at) values (${k}, ${sql().json(v as never)}, now())
    on conflict (k) do update set v = excluded.v, updated_at = now()`;
}

/** Postgres advisory lock so two overlapping ticks never trade at once. */
export async function withLock<T>(name: string, fn: () => Promise<T>): Promise<{ ran: boolean; result?: T }> {
  const s = sql();
  return s.begin(async (tx) => {
    const [{ got }] = await tx`select pg_try_advisory_xact_lock(hashtext(${name})) as got`;
    if (!got) return { ran: false };
    // fn runs outside the tx connection on purpose; the xact lock holds until this tx ends.
    const result = await fn();
    return { ran: true, result };
  }) as Promise<{ ran: boolean; result?: T }>;
}
