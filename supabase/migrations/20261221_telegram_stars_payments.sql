create table if not exists public.strive_ai_paid_credits (
  telegram_user_id bigint primary key check (telegram_user_id > 0),
  balance integer not null default 0 check (balance >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.strive_ai_stars_orders (
  order_id uuid primary key,
  telegram_user_id bigint not null check (telegram_user_id > 0),
  credits integer not null check (credits > 0),
  currency text not null check (currency = 'XTR'),
  total_amount integer not null check (total_amount > 0),
  status text not null default 'pending' check (status in ('pending', 'checkout', 'paid')),
  pre_checkout_query_id text unique,
  telegram_payment_charge_id text unique,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

create table if not exists public.strive_ai_answer_reservations (
  reservation_id uuid primary key default gen_random_uuid(),
  telegram_user_id bigint not null check (telegram_user_id > 0),
  source text not null check (source in ('free', 'paid')),
  window_started_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.strive_ai_paid_credits enable row level security;
alter table public.strive_ai_stars_orders enable row level security;
alter table public.strive_ai_answer_reservations enable row level security;

revoke all on public.strive_ai_paid_credits from public, anon, authenticated;
revoke all on public.strive_ai_stars_orders from public, anon, authenticated;
revoke all on public.strive_ai_answer_reservations from public, anon, authenticated;

grant select, insert, update on public.strive_ai_paid_credits to service_role;
grant select, insert, update on public.strive_ai_stars_orders to service_role;
grant select, insert, update, delete on public.strive_ai_answer_reservations to service_role;

create or replace function public.reserve_strive_ai_answer_with_credits(p_telegram_user_id bigint)
returns table (
  allowed boolean,
  used integer,
  window_started_at timestamptz,
  paid_credits integer,
  reservation_id uuid,
  reservation_source text
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_used integer;
  v_window_started_at timestamptz;
  v_paid_credits integer;
  v_reservation_id uuid := gen_random_uuid();
begin
  if p_telegram_user_id is null or p_telegram_user_id <= 0 then
    raise exception 'Invalid Telegram user id';
  end if;

  insert into public.strive_ai_usage as usage_row (
    telegram_user_id,
    window_started_at,
    used,
    updated_at
  )
  values (p_telegram_user_id, now(), 1, now())
  on conflict (telegram_user_id) do update
  set window_started_at = case
        when usage_row.window_started_at is null
          or usage_row.window_started_at <= now() - interval '21 days'
        then now()
        else usage_row.window_started_at
      end,
      used = case
        when usage_row.window_started_at is null
          or usage_row.window_started_at <= now() - interval '21 days'
        then 1
        else usage_row.used + 1
      end,
      updated_at = now()
  where usage_row.window_started_at is null
    or usage_row.window_started_at <= now() - interval '21 days'
    or usage_row.used < 15
  returning usage_row.used, usage_row.window_started_at
  into v_used, v_window_started_at;

  if found then
    insert into public.strive_ai_answer_reservations (
      reservation_id,
      telegram_user_id,
      source,
      window_started_at
    )
    values (v_reservation_id, p_telegram_user_id, 'free', v_window_started_at);

    select coalesce(credits.balance, 0)
    into v_paid_credits
    from (select 1) as singleton
    left join public.strive_ai_paid_credits as credits
      on credits.telegram_user_id = p_telegram_user_id;

    return query select true, v_used, v_window_started_at, v_paid_credits, v_reservation_id, 'free'::text;
    return;
  end if;

  update public.strive_ai_paid_credits as credits
  set balance = credits.balance - 1,
      updated_at = now()
  where credits.telegram_user_id = p_telegram_user_id
    and credits.balance > 0
  returning credits.balance into v_paid_credits;

  if found then
    select usage_row.used, usage_row.window_started_at
    into v_used, v_window_started_at
    from public.strive_ai_usage as usage_row
    where usage_row.telegram_user_id = p_telegram_user_id;

    insert into public.strive_ai_answer_reservations (
      reservation_id,
      telegram_user_id,
      source
    )
    values (v_reservation_id, p_telegram_user_id, 'paid');

    return query select true, v_used, v_window_started_at, v_paid_credits, v_reservation_id, 'paid'::text;
    return;
  end if;

  select usage_row.used, usage_row.window_started_at
  into v_used, v_window_started_at
  from public.strive_ai_usage as usage_row
  where usage_row.telegram_user_id = p_telegram_user_id;

  select coalesce(credits.balance, 0)
  into v_paid_credits
  from (select 1) as singleton
  left join public.strive_ai_paid_credits as credits
    on credits.telegram_user_id = p_telegram_user_id;

  return query select false, v_used, v_window_started_at, v_paid_credits, null::uuid, 'none'::text;
end;
$$;

create or replace function public.release_strive_ai_answer_reservation(p_reservation_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_reservation public.strive_ai_answer_reservations%rowtype;
begin
  select *
  into v_reservation
  from public.strive_ai_answer_reservations
  where reservation_id = p_reservation_id
  for update;

  if not found then
    return false;
  end if;

  if v_reservation.source = 'free' then
    update public.strive_ai_usage as usage_row
    set used = usage_row.used - 1,
        window_started_at = case when usage_row.used = 1 then null else usage_row.window_started_at end,
        updated_at = now()
    where usage_row.telegram_user_id = v_reservation.telegram_user_id
      and usage_row.window_started_at = v_reservation.window_started_at
      and usage_row.used > 0;
  else
    insert into public.strive_ai_paid_credits as credits (
      telegram_user_id,
      balance,
      updated_at
    )
    values (v_reservation.telegram_user_id, 1, now())
    on conflict (telegram_user_id) do update
    set balance = credits.balance + 1,
        updated_at = now();
  end if;

  delete from public.strive_ai_answer_reservations
  where reservation_id = p_reservation_id;

  return true;
end;
$$;

create or replace function public.commit_strive_ai_answer_reservation(p_reservation_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  delete from public.strive_ai_answer_reservations
  where reservation_id = p_reservation_id;
  return found;
end;
$$;

create or replace function public.authorize_strive_ai_stars_checkout(
  p_order_id uuid,
  p_telegram_user_id bigint,
  p_currency text,
  p_total_amount integer,
  p_pre_checkout_query_id text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_order public.strive_ai_stars_orders%rowtype;
begin
  select *
  into v_order
  from public.strive_ai_stars_orders
  where order_id = p_order_id
  for update;

  if not found
    or v_order.telegram_user_id <> p_telegram_user_id
    or v_order.currency <> p_currency
    or v_order.total_amount <> p_total_amount
  then
    return false;
  end if;

  if v_order.status = 'checkout' then
    return v_order.pre_checkout_query_id = p_pre_checkout_query_id;
  end if;

  if v_order.status <> 'pending' then
    return false;
  end if;

  update public.strive_ai_stars_orders
  set status = 'checkout',
      pre_checkout_query_id = p_pre_checkout_query_id
  where order_id = p_order_id;

  return true;
end;
$$;

create or replace function public.complete_strive_ai_stars_order(
  p_order_id uuid,
  p_telegram_user_id bigint,
  p_currency text,
  p_total_amount integer,
  p_telegram_payment_charge_id text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_order public.strive_ai_stars_orders%rowtype;
begin
  select *
  into v_order
  from public.strive_ai_stars_orders
  where order_id = p_order_id
  for update;

  if not found
    or v_order.telegram_user_id <> p_telegram_user_id
    or v_order.currency <> p_currency
    or v_order.total_amount <> p_total_amount
  then
    raise exception 'Invalid Stars payment order';
  end if;

  if v_order.status = 'paid' then
    return v_order.telegram_payment_charge_id = p_telegram_payment_charge_id;
  end if;

  if v_order.status <> 'checkout' or p_telegram_payment_charge_id is null or p_telegram_payment_charge_id = '' then
    raise exception 'Stars payment order is not ready to complete';
  end if;

  update public.strive_ai_stars_orders
  set status = 'paid',
      telegram_payment_charge_id = p_telegram_payment_charge_id,
      paid_at = now()
  where order_id = p_order_id;

  insert into public.strive_ai_paid_credits as credits (
    telegram_user_id,
    balance,
    updated_at
  )
  values (p_telegram_user_id, v_order.credits, now())
  on conflict (telegram_user_id) do update
  set balance = credits.balance + excluded.balance,
      updated_at = now();

  return true;
end;
$$;

revoke all on function public.reserve_strive_ai_answer_with_credits(bigint) from public, anon, authenticated;
revoke all on function public.release_strive_ai_answer_reservation(uuid) from public, anon, authenticated;
revoke all on function public.commit_strive_ai_answer_reservation(uuid) from public, anon, authenticated;
revoke all on function public.authorize_strive_ai_stars_checkout(uuid, bigint, text, integer, text) from public, anon, authenticated;
revoke all on function public.complete_strive_ai_stars_order(uuid, bigint, text, integer, text) from public, anon, authenticated;

grant execute on function public.reserve_strive_ai_answer_with_credits(bigint) to service_role;
grant execute on function public.release_strive_ai_answer_reservation(uuid) to service_role;
grant execute on function public.commit_strive_ai_answer_reservation(uuid) to service_role;
grant execute on function public.authorize_strive_ai_stars_checkout(uuid, bigint, text, integer, text) to service_role;
grant execute on function public.complete_strive_ai_stars_order(uuid, bigint, text, integer, text) to service_role;
