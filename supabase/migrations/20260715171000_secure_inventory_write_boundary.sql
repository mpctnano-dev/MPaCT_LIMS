create schema if not exists private;

revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

create table if not exists private.inventory_role_capabilities (
  role text not null,
  capability text not null,
  primary key (role, capability)
);

insert into private.inventory_role_capabilities (role, capability)
values
  ('admin', 'inventory.read'),
  ('admin', 'inventory.write'),
  ('admin', 'fields.manage'),
  ('admin', 'access.manage'),
  ('editor', 'inventory.read'),
  ('viewer', 'inventory.read')
on conflict do nothing;

create or replace function private.inventory_has_capability(p_capability text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    join private.inventory_role_capabilities c on c.role = p.role
    where p.id = (select auth.uid())
      and c.capability = p_capability
  );
$$;

revoke all on function private.inventory_has_capability(text) from public, anon;
grant execute on function private.inventory_has_capability(text) to authenticated;

create or replace function public.is_inventory_editor()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select private.inventory_has_capability('inventory.write');
$$;

create or replace function public.is_inventory_admin()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select private.inventory_has_capability('access.manage');
$$;

revoke all on function public.is_inventory_editor() from public, anon;
revoke all on function public.is_inventory_admin() from public, anon;
grant execute on function public.is_inventory_editor() to authenticated;
grant execute on function public.is_inventory_admin() to authenticated;

create table if not exists public.inventory_change_log (
  change_id bigint generated always as identity primary key,
  entity_type text not null check (entity_type in ('equipment', 'accessory', 'consumable')),
  entity_id bigint not null,
  action text not null check (action in ('create', 'update', 'archive')),
  changed_by uuid not null references auth.users (id),
  changed_at timestamptz not null default now(),
  before_record jsonb,
  after_record jsonb
);

create index if not exists inventory_change_log_entity_idx
  on public.inventory_change_log (entity_type, entity_id, changed_at desc);

alter table public.inventory_change_log enable row level security;
revoke all on public.inventory_change_log from public, anon, authenticated;
revoke all on sequence public.inventory_change_log_change_id_seq from public, anon, authenticated;

drop trigger if exists equipment_set_updated_at on public.equipment;
create trigger equipment_set_updated_at
before update on public.equipment
for each row execute function public.set_inventory_updated_at();

drop trigger if exists accessories_set_updated_at on public.accessories;
create trigger accessories_set_updated_at
before update on public.accessories
for each row execute function public.set_inventory_updated_at();

drop trigger if exists consumables_set_updated_at on public.consumables;
create trigger consumables_set_updated_at
before update on public.consumables
for each row execute function public.set_inventory_updated_at();

drop trigger if exists staff_set_updated_at on public.staff;
create trigger staff_set_updated_at
before update on public.staff
for each row execute function public.set_inventory_updated_at();

drop trigger if exists vendors_set_updated_at on public.vendors;
create trigger vendors_set_updated_at
before update on public.vendors
for each row execute function public.set_inventory_updated_at();

drop trigger if exists equipment_financial_set_updated_at on public.equipment_financial;
create trigger equipment_financial_set_updated_at
before update on public.equipment_financial
for each row execute function public.set_inventory_updated_at();

drop trigger if exists equipment_maintenance_set_updated_at on public.equipment_maintenance;
create trigger equipment_maintenance_set_updated_at
before update on public.equipment_maintenance
for each row execute function public.set_inventory_updated_at();

drop trigger if exists equipment_compliance_set_updated_at on public.equipment_compliance;
create trigger equipment_compliance_set_updated_at
before update on public.equipment_compliance
for each row execute function public.set_inventory_updated_at();

drop trigger if exists equipment_documents_set_updated_at on public.equipment_documents;
create trigger equipment_documents_set_updated_at
before update on public.equipment_documents
for each row execute function public.set_inventory_updated_at();

drop trigger if exists equipment_service_logs_set_updated_at on public.equipment_service_logs;
create trigger equipment_service_logs_set_updated_at
before update on public.equipment_service_logs
for each row execute function public.set_inventory_updated_at();

create or replace function public.validate_custom_fields_for_entity(
  entity text,
  custom_fields jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  custom_key text;
  custom_value jsonb;
  expected_type text;
  fields jsonb := coalesce($2, '{}'::jsonb);
begin
  if jsonb_typeof(fields) <> 'object' then
    raise exception 'custom_fields must be a JSON object';
  end if;

  if octet_length(fields::text) > 65536 then
    raise exception 'custom_fields exceeds the 64 KiB limit';
  end if;

  for custom_key, custom_value in
    select key, value from jsonb_each(fields)
  loop
    select d.data_type
      into expected_type
      from public.inventory_field_definitions d
     where d.entity_type = $1
       and d.field_key = custom_key
       and d.storage_kind = 'jsonb';

    if expected_type is null then
      raise exception 'Unknown % custom field: %', $1, custom_key;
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

  return fields;
end;
$$;

create or replace function public.validate_accessory_custom_fields()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.custom_fields := public.validate_custom_fields_for_entity('accessory', new.custom_fields);
  return new;
end;
$$;

create or replace function public.validate_consumable_custom_fields()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.custom_fields := public.validate_custom_fields_for_entity('consumable', new.custom_fields);
  return new;
end;
$$;

revoke all on function public.validate_custom_fields_for_entity(text, jsonb) from public, anon, authenticated;
revoke all on function public.validate_accessory_custom_fields() from public, anon, authenticated;
revoke all on function public.validate_consumable_custom_fields() from public, anon, authenticated;

revoke all on public.profiles from anon;
revoke all on public.inventory_field_definitions from anon;
revoke all on public.equipment from anon;
revoke all on public.accessories from anon;
revoke all on public.consumables from anon;
revoke all on public.staff from anon;
revoke all on public.vendors from anon;
revoke all on public.equipment_financial from anon;
revoke all on public.equipment_maintenance from anon;
revoke all on public.equipment_compliance from anon;
revoke all on public.equipment_service_logs from anon;
revoke all on public.equipment_documents from anon;
revoke all on public.equipment_consumables from anon;

revoke insert, update, delete, truncate, references, trigger
  on public.inventory_field_definitions, public.equipment, public.accessories,
     public.consumables, public.staff, public.vendors, public.equipment_financial,
     public.equipment_maintenance, public.equipment_compliance,
     public.equipment_service_logs, public.equipment_documents,
     public.equipment_consumables
  from authenticated;

grant select
  on public.profiles, public.inventory_field_definitions, public.equipment,
     public.accessories, public.consumables, public.staff, public.vendors,
     public.equipment_financial, public.equipment_maintenance,
     public.equipment_compliance, public.equipment_service_logs,
     public.equipment_documents, public.equipment_consumables
  to authenticated;

revoke all on all sequences in schema public from anon, authenticated;

alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke execute on functions from public, anon, authenticated;
