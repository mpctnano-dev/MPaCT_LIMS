pyenv: cannot rehash: /Users/akhilkinnera/.pyenv/shims isn't writable
-- Align local/prod schema: accessories table + expanded consumables columns.
-- These landed on production ahead of the card-catalog work; version them here
-- so Docker and future environments can boot cleanly.

create table if not exists public.accessories (
  accessory_id bigint generated always as identity primary key,
  accessory_photo text,
  accessory_name text not null,
  equipment_id bigint references public.equipment (equipment_id) on delete set null,
  asset_tag text,
  status text,
  manufacturer text,
  model text,
  accessory_type text,
  serial_number text,
  current_physical_location text,
  department_college_owner text,
  current_owner_id bigint references public.staff (staff_id) on delete set null,
  custodian_id bigint references public.staff (staff_id) on delete set null,
  team text,
  campus text,
  storage_location text,
  unit_cost numeric,
  total_cost numeric,
  quantity_on_hand numeric,
  unit_of_measure text,
  vendor_id bigint references public.vendors (vendor_id) on delete set null,
  funding_source text,
  item_link_url text,
  description text,
  remarks_notes text,
  custom_fields jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.accessories enable row level security;

drop policy if exists "Authenticated users read accessories" on public.accessories;
create policy "Authenticated users read accessories"
on public.accessories for select
to authenticated
using (true);

drop policy if exists "Editors create accessories" on public.accessories;
create policy "Editors create accessories"
on public.accessories for insert
to authenticated
with check ((select public.is_inventory_editor()));

drop policy if exists "Editors update accessories" on public.accessories;
create policy "Editors update accessories"
on public.accessories for update
to authenticated
using ((select public.is_inventory_editor()))
with check ((select public.is_inventory_editor()));

drop policy if exists "Editors delete accessories" on public.accessories;
create policy "Editors delete accessories"
on public.accessories for delete
to authenticated
using ((select public.is_inventory_editor()));

grant select, insert, update, delete on public.accessories to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- Expand consumables beyond the thin Phase-0 shape.
alter table public.consumables add column if not exists consumable_photo text;
alter table public.consumables add column if not exists consumable_type text;
alter table public.consumables add column if not exists model_part_number text;
alter table public.consumables add column if not exists equipment_asset_id text;
alter table public.consumables add column if not exists team text;
alter table public.consumables add column if not exists unit_cost numeric;
alter table public.consumables add column if not exists total_cost numeric;
alter table public.consumables add column if not exists vendor_id bigint references public.vendors (vendor_id) on delete set null;
alter table public.consumables add column if not exists campus text;
alter table public.consumables add column if not exists storage_location text;
alter table public.consumables add column if not exists custodian_id bigint references public.staff (staff_id) on delete set null;
alter table public.consumables add column if not exists quantity_on_hand numeric;
alter table public.consumables add column if not exists minimum_required_quantity numeric;
alter table public.consumables add column if not exists unit_of_measure text;
alter table public.consumables add column if not exists expiry_date date;
alter table public.consumables add column if not exists seller text;
alter table public.consumables add column if not exists funding_source text;
alter table public.consumables add column if not exists status text;
alter table public.consumables add column if not exists item_link_url text;
alter table public.consumables add column if not exists remarks_notes text;
alter table public.consumables add column if not exists custom_fields jsonb not null default '{}'::jsonb;

-- Editor write policies for consumables (read policy may already exist).
drop policy if exists "Editors create consumables" on public.consumables;
create policy "Editors create consumables"
on public.consumables for insert
to authenticated
with check ((select public.is_inventory_editor()));

drop policy if exists "Editors update consumables" on public.consumables;
create policy "Editors update consumables"
on public.consumables for update
to authenticated
using ((select public.is_inventory_editor()))
with check ((select public.is_inventory_editor()));

drop policy if exists "Editors delete consumables" on public.consumables;
create policy "Editors delete consumables"
on public.consumables for delete
to authenticated
using ((select public.is_inventory_editor()));

grant select, insert, update, delete on public.consumables to authenticated;
