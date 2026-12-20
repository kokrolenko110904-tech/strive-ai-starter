create table if not exists public.strive_ai_usage (
  telegram_user_id bigint primary key,
  window_started_at timestamptz,
  used integer not null default 0 check (used between 0 and 15),
  updated_at timestamptz not null default now()
);

alter table public.strive_ai_usage enable row level security;
revoke all on public.strive_ai_usage from anon, authenticated;
grant select, insert, update on public.strive_ai_usage to service_role;

create or replace function public.reserve_strive_ai_answer(p_telegram_user_id bigint)
returns table (allowed boolean, used integer, window_started_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_used integer;
  v_window_started_at timestamptz;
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
    return query select true, v_used, v_window_started_at;
    return;
  end if;

  select usage_row.used, usage_row.window_started_at
  into v_used, v_window_started_at
  from public.strive_ai_usage as usage_row
  where usage_row.telegram_user_id = p_telegram_user_id;

  return query select false, v_used, v_window_started_at;
end;
$$;

create or replace function public.release_strive_ai_answer(p_telegram_user_id bigint)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.strive_ai_usage as usage_row
  set used = usage_row.used - 1,
      window_started_at = case when usage_row.used = 1 then null else usage_row.window_started_at end,
      updated_at = now()
  where usage_row.telegram_user_id = p_telegram_user_id
    and usage_row.used > 0;

  return found;
end;
$$;

revoke all on function public.reserve_strive_ai_answer(bigint) from public, anon, authenticated;
revoke all on function public.release_strive_ai_answer(bigint) from public, anon, authenticated;
grant execute on function public.reserve_strive_ai_answer(bigint) to service_role;
grant execute on function public.release_strive_ai_answer(bigint) to service_role;
