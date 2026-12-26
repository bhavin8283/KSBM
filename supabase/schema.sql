-- Boba On The Go — Delivery Docket Management Schema for Supabase
-- Run this script in your Supabase Project -> SQL Editor

create extension if not exists pgcrypto;

-- 1. Business Settings (single row 'default')
create table if not exists public.botg_settings (
  id text primary key default 'default',
  business_name text not null default 'Boba On The Go',
  address text not null default '',
  phone text not null default '',
  email text not null default '',
  account_email text not null default '',
  logo_url text,
  email_webhook_url text not null default '',
  email_webhook_secret text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.botg_settings
  add column if not exists email_webhook_url text not null default '';

alter table public.botg_settings
  add column if not exists email_webhook_secret text not null default '';

insert into public.botg_settings (id, business_name)
values ('default', 'Boba On The Go')
on conflict (id) do nothing;

-- 2. Customers
create table if not exists public.botg_customers (
  id uuid primary key default gen_random_uuid(),
  account_number text not null default '',
  name text not null,
  address text not null default '',
  email text not null default '',
  phone text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. Products
create table if not exists public.botg_products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  unit text not null default 'Cup',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 4. Delivery Dockets
create table if not exists public.botg_dockets (
  id uuid primary key default gen_random_uuid(),
  docket_number text not null unique,
  status text not null check (status in ('draft', 'delivered')),
  docket_date text not null,
  docket_time text not null,
  customer_id text,
  customer_account_number text not null default '',
  customer_name text not null,
  customer_address text not null default '',
  customer_phone text not null default '',
  customer_email text not null default '',
  items jsonb not null default '[]'::jsonb,
  total_quantity integer not null default 0,
  receiver_name text not null default '',
  signature_data_url text not null default '',
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_botg_dockets_status_updated
  on public.botg_dockets (status, updated_at desc);

create index if not exists idx_botg_dockets_date
  on public.botg_dockets (docket_date desc);

-- 5. Atomic Sequential Docket Number Generator (BOTG-1001, BOTG-1002, ...)
create sequence if not exists public.botg_docket_seq start with 1001;

create or replace function public.get_next_botg_docket_number()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  max_existing integer;
  next_val integer;
begin
  perform pg_advisory_xact_lock(982451);
  select coalesce(
    max((regexp_match(docket_number, '^BOTG-(\d+)$'))[1]::integer),
    1000
  )
    into max_existing
    from public.botg_dockets;

  perform setval('public.botg_docket_seq', greatest(max_existing, 1000), true);
  next_val := nextval('public.botg_docket_seq');
  return 'BOTG-' || next_val::text;
end;
$$;

grant execute on function public.get_next_botg_docket_number() to anon, authenticated;

-- 6. Storage Bucket for Business Logo (botg-assets)
insert into storage.buckets (id, name, public)
values ('botg-assets', 'botg-assets', true)
on conflict (id) do update set public = true;

drop policy if exists "botg_assets_public_read" on storage.objects;
create policy "botg_assets_public_read"
  on storage.objects for select
  using (bucket_id = 'botg-assets');

drop policy if exists "botg_assets_public_insert" on storage.objects;
create policy "botg_assets_public_insert"
  on storage.objects for insert
  with check (bucket_id = 'botg-assets');

drop policy if exists "botg_assets_public_update" on storage.objects;
create policy "botg_assets_public_update"
  on storage.objects for update
  using (bucket_id = 'botg-assets');

drop policy if exists "botg_assets_public_delete" on storage.objects;
create policy "botg_assets_public_delete"
  on storage.objects for delete
  using (bucket_id = 'botg-assets');

-- 7. Row Level Security (Open for store devices using anon key; tighten with Supabase Auth if desired)
alter table public.botg_settings enable row level security;
alter table public.botg_customers enable row level security;
alter table public.botg_products enable row level security;
alter table public.botg_dockets enable row level security;

drop policy if exists "botg_settings_all" on public.botg_settings;
create policy "botg_settings_all" on public.botg_settings for all using (true) with check (true);

drop policy if exists "botg_customers_all" on public.botg_customers;
create policy "botg_customers_all" on public.botg_customers for all using (true) with check (true);

drop policy if exists "botg_products_all" on public.botg_products;
create policy "botg_products_all" on public.botg_products for all using (true) with check (true);

drop policy if exists "botg_dockets_all" on public.botg_dockets;
create policy "botg_dockets_all" on public.botg_dockets for all using (true) with check (true);

-- 8. Enable Realtime Sync across phones, tablets, and desktops
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'botg_settings'
  ) then
    alter publication supabase_realtime add table public.botg_settings;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'botg_customers'
  ) then
    alter publication supabase_realtime add table public.botg_customers;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'botg_products'
  ) then
    alter publication supabase_realtime add table public.botg_products;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'botg_dockets'
  ) then
    alter publication supabase_realtime add table public.botg_dockets;
  end if;
end $$;
