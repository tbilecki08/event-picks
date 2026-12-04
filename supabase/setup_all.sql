-- ONE-STEP SETUP: copy ALL of this file into the Supabase SQL Editor and click Run.
-- (Same as running 001_schema.sql and then 002_seed.sql.)

-- Event Picks: schema, odds, locking and scoring.
-- Run this first in the Supabase SQL editor, then 002_seed.sql.
-- All access goes through the Cloudflare Worker using the database connection
-- string; the browser never talks to the database directly.


-- ---------------------------------------------------------------- tables
create table if not exists events (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  couple_names text not null,
  wedding_date date,
  timezone text not null default 'America/New_York',
  buy_in_cents int not null default 0,
  payment_note text not null default '',
  payout_mode text not null default 'winner_takes_all'
    check (payout_mode in ('winner_takes_all','split_ties','top3')),
  payout_split jsonb not null default '[60,30,10]',
  prize_paid_only boolean not null default true,
  couple_cut_pct numeric not null default 0 check (couple_cut_pct >= 0 and couple_cut_pct <= 100), -- retired: always treated as 0
  gifts_on boolean not null default false,  -- guest gifts to the honeymoon fund: off until an admin turns them on
  fund_note text not null default '',
  fun_only boolean not null default false,  -- no buy-in, pot or payouts; play for points (and an optional host prize)
  prize_note text not null default '',      -- e.g. 'A bottle of champagne' (shown in for-fun-only mode)
  theme text not null default 'speakeasy',  -- speakeasy | midnight | emerald | rose
  apple_pay_phone text not null default '',  -- Apple Cash: guests get a text to this number
  pay_message text not null default '',      -- pre-filled text; {name} and {amount} are filled in
  zelle_qr_at timestamptz,                   -- when the Zelle QR image was uploaded (null = none)
  allow_fun_play boolean not null default true, -- guests may play free, just for fun, next to buy-in players
  ready_at timestamptz,                      -- last time the admin tapped "Set event ready"
  lock_at timestamptz,
  tiebreaker_question_id uuid,
  reveal_at timestamptz,
  created_at timestamptz not null default now()
);

-- "Report a problem" messages from guests (shown in Admin -> Issues).
create table if not exists issues (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  guest_id uuid,                -- set when a signed-in guest reports (FK added below, after guests)
  name text not null default '',
  message text not null,
  page text not null default '',
  device text not null default '',
  status text not null default 'open' check (status in ('open', 'resolved')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists issues_event_idx on issues (event_id, created_at desc);

-- Uploaded images (the Zelle QR code from the bank app).
create table if not exists event_images (
  event_id uuid not null references events(id) on delete cascade,
  kind text not null,
  mime text not null,
  data text not null,           -- base64
  updated_at timestamptz not null default now(),
  primary key (event_id, kind)
);

create table if not exists guests (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  name text not null,
  name_key text not null,
  paid boolean not null default false,
  paid_at timestamptz,
  joined_at timestamptz not null default now(),
  pin_hash text,
  hidden_on_tv boolean not null default false,
  first_name text,                      -- as typed at sign-up
  for_fun boolean not null default false, -- chose to play free, just for fun (never wins money)
  fun_locked boolean not null default false, -- admin set "fun only" (e.g. the couple): can't buy in or win money
  last_name text,                       -- public name is "First L" unless two would match, then the full name
  paid_claimed_at timestamptz,          -- guest tapped "I've sent my buy-in" (awaiting the admin's check)
  paid_method text,                     -- zelle | apple_cash | other
  paid_note text,                       -- for "other": how they paid (e.g. cash)
  paid_claim_rejected_at timestamptz,   -- admin said "not received"
  unique (event_id, name_key)
);

-- One guest can be signed in on several phones ("Is this you?" resume),
-- so tokens live in their own table. Only a SHA-256 hash is stored.
create table if not exists guest_sessions (
  token_hash text primary key,
  guest_id uuid not null references guests(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists questions (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  category text not null default 'General',
  prompt text not null,
  type text not null check (type in ('yes_no','over_under','multiple_choice','numeric')),
  sort int not null default 0,
  weight numeric not null default 1 check (weight > 0),
  odds_override numeric check (odds_override is null or odds_override > 0),
  status text not null default 'open'
    check (status in ('draft','open','locked','resolved','void')),
  locks_at timestamptz,
  locked_at timestamptz,
  resolved_at timestamptz,
  correct_option_id uuid,
  numeric_actual numeric,
  created_at timestamptz not null default now()
);
create index if not exists questions_event_idx on questions(event_id, sort);

create table if not exists options (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references questions(id) on delete cascade,
  label text not null,
  sort int not null default 0,
  locked_count int,
  locked_points int
);
create index if not exists options_question_idx on options(question_id, sort);

alter table questions drop constraint if exists questions_correct_option_fk;
alter table questions add constraint questions_correct_option_fk
  foreign key (correct_option_id) references options(id) on delete set null;
alter table events drop constraint if exists events_tiebreaker_fk;
alter table events add constraint events_tiebreaker_fk
  foreign key (tiebreaker_question_id) references questions(id) on delete set null;

create table if not exists picks (
  id uuid primary key default gen_random_uuid(),
  guest_id uuid not null references guests(id) on delete cascade,
  question_id uuid not null references questions(id) on delete cascade,
  option_id uuid references options(id) on delete cascade,
  numeric_value numeric,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (guest_id, question_id)
);
create index if not exists picks_question_idx on picks(question_id);

create table if not exists reports (
  id uuid primary key default gen_random_uuid(),
  guest_id uuid not null references guests(id) on delete cascade,
  question_id uuid not null references questions(id) on delete cascade,
  option_id uuid not null references options(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (guest_id, question_id)
);

-- Extra gifts to the honeymoon fund (paid outside the app, confirmed by an admin).
create table if not exists gifts (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  guest_id uuid references guests(id) on delete cascade,
  name text not null,
  amount_cents int not null check (amount_cents > 0),
  status text not null default 'pledged' check (status in ('pledged','received')),
  kind text not null default 'gift' check (kind in ('gift','winnings')), -- 'winnings': a winner chose to give part of their prize
  received_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists gifts_event_idx on gifts(event_id);
alter table gifts enable row level security;

create table if not exists audit_log (
  id bigserial primary key,
  event_id uuid references events(id) on delete cascade,
  action text not null,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);

-- Simple rate limiting (joins, admin login, reports).
create table if not exists rate_hits (
  id bigserial primary key,
  key text not null,
  created_at timestamptz not null default now()
);
create index if not exists rate_hits_key_idx on rate_hits(key, created_at);

-- Lock the tables down: only the server's database role uses them.
alter table events enable row level security;
alter table guests enable row level security;
alter table event_images enable row level security;
alter table issues enable row level security;
do $$ begin
  alter table issues add constraint issues_guest_fk foreign key (guest_id) references guests(id) on delete cascade;
exception when duplicate_object then null;
end $$;
alter table guest_sessions enable row level security;
alter table questions enable row level security;
alter table options enable row level security;
alter table picks enable row level security;
alter table reports enable row level security;
alter table audit_log enable row level security;
alter table rate_hits enable row level security;

-- ---------------------------------------------------------------- odds
-- Smoothed crowd odds: p = (n+1)/(N+k); points = weight * clamp(round(10/p), 10, 100)
-- Fixed override: points = round(10 * multiplier * weight)
create or replace function compute_points(n int, total int, k int, w numeric, ovr numeric)
returns int language sql immutable as $$
  select case
    when ovr is not null then round(10 * ovr * w)::int
    else round(w * least(100, greatest(10, round(10.0 / ((n + 1)::numeric / (total + k))))))::int
  end
$$;

-- Lock one question and freeze its odds snapshot. Safe to call repeatedly.
create or replace function lock_question(p_q uuid) returns boolean
language plpgsql as $$
declare v_k int; v_n int; v_w numeric; v_ovr numeric;
begin
  update questions set status = 'locked', locked_at = now()
   where id = p_q and status = 'open'
   returning weight, odds_override into v_w, v_ovr;
  if not found then return false; end if;

  select count(*) into v_k from options where question_id = p_q;
  if v_k = 0 then return true; end if;  -- numeric (tiebreaker) questions

  select count(*) into v_n from picks where question_id = p_q and option_id is not null;

  update options o
     set locked_count = c.n,
         locked_points = compute_points(c.n, v_n, v_k, v_w, v_ovr)
    from (select o2.id, count(p.id)::int as n
            from options o2
            left join picks p on p.option_id = o2.id
           where o2.question_id = p_q
           group by o2.id) c
   where o.id = c.id;
  return true;
end $$;

-- Lock every open question whose effective lock time has passed.
create or replace function materialize_locks(p_e uuid) returns int
language plpgsql as $$
declare r record; v_count int := 0;
begin
  for r in
    select q.id from questions q join events e on e.id = q.event_id
     where q.event_id = p_e and q.status = 'open'
       and coalesce(q.locks_at, e.lock_at) is not null
       and coalesce(q.locks_at, e.lock_at) <= now()
     order by q.id
     for update of q skip locked
  loop
    if lock_question(r.id) then v_count := v_count + 1; end if;
  end loop;
  return v_count;
end $$;

-- Save (or change) a pick, refusing it once the question is locked.
-- Takes a share lock on the question row so a pick can't slip in while
-- lock_question is counting.
create or replace function save_pick(p_guest uuid, p_q uuid, p_option uuid, p_num numeric)
returns text language plpgsql as $$
declare v_type text; v_status text; v_eff timestamptz; v_event uuid; v_guest_event uuid;
begin
  select q.type, q.status, coalesce(q.locks_at, e.lock_at), q.event_id
    into v_type, v_status, v_eff, v_event
    from questions q join events e on e.id = q.event_id
   where q.id = p_q
   for share of q;
  if not found then return 'not_found'; end if;
  select event_id into v_guest_event from guests where id = p_guest;
  if v_guest_event is distinct from v_event then return 'not_found'; end if;
  if v_status <> 'open' or (v_eff is not null and v_eff <= now()) then return 'locked'; end if;

  if v_type = 'numeric' then
    if p_num is null then return 'invalid'; end if;
    p_option := null;
  else
    if p_option is null or not exists (select 1 from options where id = p_option and question_id = p_q)
      then return 'invalid'; end if;
    p_num := null;
  end if;

  insert into picks (guest_id, question_id, option_id, numeric_value)
  values (p_guest, p_q, p_option, p_num)
  on conflict (guest_id, question_id)
  do update set option_id = excluded.option_id,
                numeric_value = excluded.numeric_value,
                updated_at = now();
  return 'ok';
end $$;

-- Re-open an unresolved question until a new time; clears its snapshot.
create or replace function reopen_question(p_q uuid, p_until timestamptz) returns boolean
language plpgsql as $$
begin
  update questions set status = 'open', locks_at = p_until, locked_at = null,
         correct_option_id = null, resolved_at = null
   where id = p_q and status in ('locked','void','draft');
  if not found then return false; end if;
  update options set locked_count = null, locked_points = null where question_id = p_q;
  return true;
end $$;

-- ---------------------------------------------------------------- scoring
-- Scores are always derived from picks + frozen snapshots, never stored.
create or replace function leaderboard(p_e uuid)
returns table (guest_id uuid, name text, paid boolean, joined_at timestamptz,
               points int, correct int, tb_value numeric, tb_at timestamptz)
language sql stable as $$
  select g.id, g.name, g.paid, g.joined_at,
         coalesce(sum(o.locked_points) filter (where q.status = 'resolved' and p.option_id = q.correct_option_id), 0)::int,
         (count(*) filter (where q.status = 'resolved' and p.option_id = q.correct_option_id))::int,
         tb.numeric_value, tb.updated_at
    from guests g
    join events e on e.id = g.event_id
    left join picks p on p.guest_id = g.id
    left join questions q on q.id = p.question_id
    left join options o on o.id = p.option_id
    left join picks tb on tb.guest_id = g.id and tb.question_id = e.tiebreaker_question_id
   where g.event_id = p_e
   group by g.id, g.name, g.paid, g.joined_at, tb.numeric_value, tb.updated_at
$$;

-- Seed Christie & Jonathan's event and the 46-question starter bank.
-- Placeholders (buy-in, payment note, lock time) are edited in /admin/settings.
do $$
declare
  v_e uuid;
  v_q uuid;
  v_i int := 0;
  v_opt text;
  v_j int;
  r record;
begin
  if exists (select 1 from events where slug = 'christie-jonathan') then
    raise notice 'Event already seeded; skipping.';
    return;
  end if;

  insert into events (slug, couple_names, wedding_date, timezone, buy_in_cents, payment_note)
  values ('christie-jonathan', 'Christie & Jonathan', '2026-12-03', 'America/New_York',
          2000, 'Zelle (set the phone or email in admin settings)')
  returning id into v_e;

  for r in
    select * from (values
      ('Ceremony','Will Jonathan cry during the ceremony?','yes_no',null),
      ('Ceremony','Will Christie cry during the ceremony?','yes_no',null),
      ('Ceremony','Who cries first?','multiple_choice','Christie|Jonathan|Neither'),
      ('Ceremony','Will the ceremony start more than 10 minutes late?','yes_no',null),
      ('Ceremony','Will a phone ring during the ceremony?','yes_no',null),
      ('Ceremony','Will the first kiss last longer than 5 seconds?','yes_no',null),
      ('Ceremony','Will anyone stumble or flub a line?','yes_no',null),
      ('Ceremony','Will the officiant get a big laugh from the crowd?','yes_no',null),
      ('Ceremony','Will the father-of-the-bride cry?','yes_no',null),
      ('Toasts','Will any single toast run longer than 5 minutes?','yes_no',null),
      ('Toasts','Will a toast mention a bachelor or bachelorette party?','yes_no',null),
      ('Toasts','Will the maid of honor cry during her toast?','yes_no',null),
      ('Toasts','Will a toast include an embarrassing childhood story?','yes_no',null),
      ('Toasts','How many toasts will there be?','multiple_choice','4 or fewer|5-6|7 or more'),
      ('Toasts','Will a parent cry during their toast?','yes_no',null),
      ('Toasts','Will a joke land in total silence?','yes_no',null),
      ('Toasts','Will anyone sing during a toast?','yes_no',null),
      ('Toasts','How many speeches total?','multiple_choice','1–2|3–4|5+'),
      ('Reception','Will the first dance run longer than 3 minutes?','over_under',null),
      ('Reception','Will the first dance be choreographed?','yes_no',null),
      ('Reception','Who hits the floor first after the first dance?','multiple_choice','Bridal party|Parents|Grandparents|Whole crowd'),
      ('Reception','Will the bouquet hit the floor?','yes_no',null),
      ('Reception','Will the cake end up smashed in someone''s face?','yes_no',null),
      ('Reception','Who is rougher with the cake?','multiple_choice','Christie|Jonathan|Both gentle'),
      ('Reception','Will the floor be half full within 10 minutes of opening?','yes_no',null),
      ('Reception','Will the last song of the night be a slow song?','yes_no',null),
      ('Reception','Will the couple make a grand exit?','yes_no',null),
      ('Reception','Will the DJ or band play a swing or big-band song?','yes_no',null),
      ('Reception','Will the couple''s first dance song be a slow song or an upbeat song?','multiple_choice','Slow song|Upbeat song'),
      ('Reception','Will the DJ or emcee botch a name in the grand entrance?','yes_no',null),
      ('Reception','Will there be a bouquet or garter toss?','yes_no',null),
      ('Guests','Will someone take off their shoes by 9 PM?','yes_no',null),
      ('Guests','Will someone attempt a dance-floor stunt (dip, lift, splits)?','yes_no',null),
      ('Guests','Will a grandparent dance to a fast song?','yes_no',null),
      ('Guests','Will someone fall asleep at a table?','yes_no',null),
      ('Guests','Will anyone show up in white or ivory?','yes_no',null),
      ('Guests','Will a groomsman lose their tie or jacket by 9 PM?','yes_no',null),
      ('Guests','Will anyone fall or stumble on the dance floor?','yes_no',null),
      ('Guests','Will someone ask for ''one more song'' after the last song?','yes_no',null),
      ('Guests','Will a conga line or dance train start?','yes_no',null),
      ('Guests','Will someone not on the schedule grab the microphone?','yes_no',null),
      ('Numbers','How long will all toasts run combined?','multiple_choice','Under 15 min|15-25 min|Over 25 min'),
      ('Numbers','How many people are dancing during the last song?','multiple_choice','Under 30|30-60|60 or more'),
      ('Numbers','Will any drink run out?','yes_no',null),
      ('Numbers','Will the party run past its scheduled end?','yes_no',null),
      ('Tiebreaker','How many minutes will the ceremony last, first step of the processional to the kiss?','numeric',null)
    ) as t(category, prompt, type, opts)
  loop
    v_i := v_i + 1;
    insert into questions (event_id, category, prompt, type, sort)
    values (v_e, r.category, r.prompt, r.type, v_i * 10)
    returning id into v_q;

    if r.type = 'yes_no' then
      insert into options (question_id, label, sort) values (v_q, 'Yes', 1), (v_q, 'No', 2);
    elsif r.type = 'over_under' then
      insert into options (question_id, label, sort) values (v_q, 'Over', 1), (v_q, 'Under', 2);
    elsif r.type = 'multiple_choice' then
      v_j := 0;
      foreach v_opt in array string_to_array(r.opts, '|') loop
        v_j := v_j + 1;
        insert into options (question_id, label, sort) values (v_q, v_opt, v_j);
      end loop;
    elsif r.type = 'numeric' then
      update events set tiebreaker_question_id = v_q where id = v_e;
    end if;
  end loop;
end $$;
