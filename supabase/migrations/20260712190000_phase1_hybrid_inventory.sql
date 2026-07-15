pyenv: cannot rehash: /Users/akhilkinnera/.pyenv/shims isn't writable
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role text not null default 'viewer' check (role in ('admin', 'editor', 'viewer')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles
  drop constraint if exists profiles_role_check;

alter table public.profiles
  add constraint profiles_role_check
  check (role in ('admin', 'editor', 'viewer'));

create table if not exists public.inventory_field_definitions (
  id uuid primary key default extensions.gen_random_uuid(),
  entity_type text not null check (entity_type in ('equipment')),
  field_key text not null check (field_key ~ '^[a-z][a-zA-Z0-9]{0,62}$'),
  label text not null check (char_length(btrim(label)) between 1 and 80),
  data_type text not null check (data_type in ('text', 'number', 'date', 'status', 'image', 'boolean')),
  storage_kind text not null check (storage_kind in ('fixed', 'jsonb')),
  column_name text,
  show_on_home boolean not null default false,
  display_order integer not null default 0 check (display_order >= 0),
  width_px integer check (width_px between 64 and 640),
  options jsonb,
  is_system boolean not null default false,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint inventory_field_definitions_entity_key_unique unique (entity_type, field_key),
  constraint inventory_field_definitions_storage_check check (
    (storage_kind = 'fixed' and column_name is not null and is_system)
    or (storage_kind = 'jsonb' and column_name is null and not is_system)
  ),
  constraint inventory_field_definitions_options_check check (
    options is null or jsonb_typeof(options) = 'array'
  )
);

alter table public.equipment
  add column if not exists custom_fields jsonb not null default '{}'::jsonb;

alter table public.equipment
  add constraint equipment_custom_fields_object_check
  check (jsonb_typeof(custom_fields) = 'object') not valid;

alter table public.equipment
  validate constraint equipment_custom_fields_object_check;

create index if not exists equipment_custom_fields_gin_idx
  on public.equipment using gin (custom_fields jsonb_path_ops);

create or replace function public.set_inventory_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.handle_inventory_user_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, role)
  values (new.id, 'viewer')
  on conflict (id) do nothing;
  return new;
end;
$$;

create or replace function public.is_inventory_editor()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and role in ('admin', 'editor')
  );
$$;

create or replace function public.is_inventory_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and role = 'admin'
  );
$$;

create or replace function public.protect_inventory_field_definition()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select auth.uid()) is not null then
    if tg_op = 'INSERT' and (
      new.storage_kind <> 'jsonb'
      or new.column_name is not null
      or new.is_system
      or new.created_by is distinct from (select auth.uid())
    ) then
      raise exception 'Browser users may only create JSONB custom fields for themselves';
    end if;

    if tg_op = 'UPDATE' and (
      new.entity_type is distinct from old.entity_type
      or new.field_key is distinct from old.field_key
      or new.data_type is distinct from old.data_type
      or new.storage_kind is distinct from old.storage_kind
      or new.column_name is distinct from old.column_name
      or new.is_system is distinct from old.is_system
      or new.created_by is distinct from old.created_by
    ) then
      raise exception 'Field storage mappings and types are immutable';
    end if;

    if tg_op = 'DELETE' and old.is_system then
      raise exception 'System field definitions cannot be deleted';
    end if;
  end if;

  if tg_op <> 'DELETE' then
    new.updated_at = now();
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create or replace function public.validate_equipment_custom_fields()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  custom_key text;
  custom_value jsonb;
  expected_type text;
begin
  if jsonb_typeof(new.custom_fields) <> 'object' then
    raise exception 'custom_fields must be a JSON object';
  end if;

  if octet_length(new.custom_fields::text) > 65536 then
    raise exception 'custom_fields exceeds the 64 KiB limit';
  end if;

  for custom_key, custom_value in
    select key, value from jsonb_each(new.custom_fields)
  loop
    select data_type
      into expected_type
      from public.inventory_field_definitions
     where entity_type = 'equipment'
       and field_key = custom_key
       and storage_kind = 'jsonb';

    if expected_type is null then
      raise exception 'Unknown equipment custom field: %', custom_key;
    end if;

    if custom_value = 'null'::jsonb then
      continue;
    end if;

    if expected_type in ('text', 'status', 'image') and jsonb_typeof(custom_value) <> 'string' then
      raise exception 'Custom field % must be a string', custom_key;
    elsif expected_type = 'date' and (
      jsonb_typeof(custom_value) <> 'string'
      or trim(both '"' from custom_value::text) !~ '^\d{4}-\d{2}-\d{2}$'
    ) then
      raise exception 'Custom field % must be an ISO date', custom_key;
    elsif expected_type = 'number' and jsonb_typeof(custom_value) <> 'number' then
      raise exception 'Custom field % must be a number', custom_key;
    elsif expected_type = 'boolean' and jsonb_typeof(custom_value) <> 'boolean' then
      raise exception 'Custom field % must be a boolean', custom_key;
    end if;
  end loop;

  return new;
end;
$$;

insert into public.inventory_field_definitions
  (entity_type, field_key, label, data_type, storage_kind, column_name, show_on_home, display_order, is_system, options)
values
  ('equipment', 'photo', 'Photo', 'image', 'fixed', 'equipment_photo', true, 10, true, null),
  ('equipment', 'name', 'Equipment Name', 'text', 'fixed', 'equipment_name', true, 20, true, null),
  ('equipment', 'description', 'Description', 'text', 'fixed', 'equipment_description', false, 30, true, null),
  ('equipment', 'assetTag', 'Asset Tag', 'text', 'fixed', 'asset_tag', true, 40, true, null),
  ('equipment', 'status', 'Status', 'status', 'fixed', 'status', true, 50, true,
    '[{"value":"Operational","color":"#007A33"},{"value":"Stored in Crate","color":"#CF4527"},{"value":"Ordered / In Procurement","color":"#00ADB5"},{"value":"Out of Service","color":"#CF4527"},{"value":"Decommissioned","color":"#5B6770"}]'::jsonb),
  ('equipment', 'location', 'Current Physical Location', 'text', 'fixed', 'current_physical_location', true, 60, true, null),
  ('equipment', 'equipmentType', 'Equipment Type', 'text', 'fixed', 'equipment_type', true, 70, true, null),
  ('equipment', 'manufacturer', 'Manufacturer', 'text', 'fixed', 'manufacturer', true, 80, true, null),
  ('equipment', 'model', 'Model', 'text', 'fixed', 'model', true, 90, true, null),
  ('equipment', 'serialNumber', 'Serial Number', 'text', 'fixed', 'serial_number', false, 100, true, null)
on conflict (entity_type, field_key) do update
set label = excluded.label,
    data_type = excluded.data_type,
    storage_kind = excluded.storage_kind,
    column_name = excluded.column_name,
    is_system = excluded.is_system,
    options = excluded.options;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_inventory_updated_at();

drop trigger if exists inventory_field_definitions_protect on public.inventory_field_definitions;
create trigger inventory_field_definitions_protect
before insert or update or delete on public.inventory_field_definitions
for each row execute function public.protect_inventory_field_definition();

drop trigger if exists equipment_validate_custom_fields on public.equipment;
create trigger equipment_validate_custom_fields
before insert or update of custom_fields on public.equipment
for each row execute function public.validate_equipment_custom_fields();

drop trigger if exists inventory_user_created on auth.users;
create trigger inventory_user_created
after insert on auth.users
for each row execute function public.handle_inventory_user_created();

insert into public.profiles (id, role)
select id, 'viewer'
from auth.users
on conflict (id) do nothing;

update public.profiles
set role = 'admin'
where id = (
  select id
  from auth.users
  where lower(email) = 'mpct.nano@gmail.com'
);

alter table public.profiles enable row level security;
alter table public.inventory_field_definitions enable row level security;
alter table public.equipment enable row level security;

drop policy if exists "Users read their inventory profile" on public.profiles;
create policy "Users read their inventory profile"
on public.profiles for select
to authenticated
using ((select auth.uid()) = id);

drop policy if exists "Authenticated users read field definitions" on public.inventory_field_definitions;
create policy "Authenticated users read field definitions"
on public.inventory_field_definitions for select
to authenticated
using (true);

drop policy if exists "Editors create custom field definitions" on public.inventory_field_definitions;
create policy "Editors create custom field definitions"
on public.inventory_field_definitions for insert
to authenticated
with check ((select public.is_inventory_editor()));

drop policy if exists "Editors update field definitions" on public.inventory_field_definitions;
create policy "Editors update field definitions"
on public.inventory_field_definitions for update
to authenticated
using ((select public.is_inventory_editor()))
with check ((select public.is_inventory_editor()));

drop policy if exists "Editors delete custom field definitions" on public.inventory_field_definitions;
create policy "Editors delete custom field definitions"
on public.inventory_field_definitions for delete
to authenticated
using ((select public.is_inventory_editor()) and not is_system);

drop policy if exists "Authenticated users read equipment" on public.equipment;
create policy "Authenticated users read equipment"
on public.equipment for select
to authenticated
using (true);

drop policy if exists "Editors create equipment" on public.equipment;
create policy "Editors create equipment"
on public.equipment for insert
to authenticated
with check ((select public.is_inventory_editor()));

drop policy if exists "Editors update equipment" on public.equipment;
create policy "Editors update equipment"
on public.equipment for update
to authenticated
using ((select public.is_inventory_editor()))
with check ((select public.is_inventory_editor()));

drop policy if exists "Editors delete equipment" on public.equipment;
create policy "Editors delete equipment"
on public.equipment for delete
to authenticated
using ((select public.is_inventory_editor()));

revoke all on public.profiles from anon;
revoke all on public.inventory_field_definitions from anon;
revoke all on public.equipment from anon;

grant select on public.profiles to authenticated;
grant select, insert, update, delete on public.inventory_field_definitions to authenticated;
grant select, insert, update, delete on public.equipment to authenticated;
grant execute on function public.is_inventory_editor() to authenticated;
grant execute on function public.is_inventory_admin() to authenticated;

revoke all on function public.is_inventory_editor() from public;
revoke all on function public.is_inventory_admin() from public;

revoke all on function public.handle_inventory_user_created() from public;
revoke all on function public.protect_inventory_field_definition() from public;
revoke all on function public.validate_equipment_custom_fields() from public;
