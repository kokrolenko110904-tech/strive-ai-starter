create table if not exists public.strive_ai_crypto_orders (
  order_id bigint primary key,
  telegram_user_id bigint not null check (telegram_user_id > 0),
  credits integer not null check (credits > 0),
  amount decimal not null check (amount > 0),
  status text not null default 'active' check (status in ('active', 'paid', 'cancelled')),
  created_at timestamptz not null default now()
);

alter table public.strive_ai_crypto_orders enable row level security;
grant select, insert, update on public.strive_ai_crypto_orders to service_role;

create or replace function public.complete_strive_ai_crypto_order(p_order_id bigint)
returns table (telegram_user_id bigint, credits integer)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_order public.strive_ai_crypto_orders%rowtype;
begin
  select * into v_order from public.strive_ai_crypto_orders where order_id = p_order_id for update;
  if not found or v_order.status <> 'active' then return; end if;

  update public.strive_ai_crypto_orders set status = 'paid' where order_id = p_order_id;

  insert into public.strive_ai_paid_credits as credits (telegram_user_id, balance, updated_at)
  values (v_order.telegram_user_id, v_order.credits, now())
  on conflict (telegram_user_id) do update set balance = credits.balance + excluded.balance, updated_at = now();

  return query select v_order.telegram_user_id, v_order.credits;
end;
$$;
grant execute on function public.complete_strive_ai_crypto_order(bigint) to service_role;
