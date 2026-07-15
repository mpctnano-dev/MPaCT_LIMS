alter table public.equipment
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by uuid references auth.users (id);

alter table public.accessories
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by uuid references auth.users (id);

alter table public.consumables
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by uuid references auth.users (id);

create index if not exists equipment_active_idx
  on public.equipment (equipment_id) where archived_at is null;

create index if not exists accessories_active_idx
  on public.accessories (accessory_id) where archived_at is null;

create index if not exists consumables_active_idx
  on public.consumables (consumable_id) where archived_at is null;

drop policy if exists "Authenticated users read equipment" on public.equipment;
create policy "Authenticated users read equipment"
on public.equipment for select
to authenticated
using (archived_at is null);

drop policy if exists "Authenticated users read accessories" on public.accessories;
create policy "Authenticated users read accessories"
on public.accessories for select
to authenticated
using (archived_at is null);

drop policy if exists "Authenticated users read consumables" on public.consumables;
create policy "Authenticated users read consumables"
on public.consumables for select
to authenticated
using (archived_at is null);

create or replace function public.prevent_archived_inventory_changes()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if old.archived_at is not null then
    raise exception 'Archived inventory records cannot be changed'
      using errcode = '55000';
  end if;

  return new;
end;
$$;

create or replace function public.validate_accessory_equipment_link()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.archived_at is null
     and new.equipment_id is not null
     and not exists (
       select 1
       from public.equipment e
       where e.equipment_id = new.equipment_id
         and e.archived_at is null
     ) then
    raise exception 'Accessories can only link to active equipment records'
      using errcode = '23503';
  end if;

  return new;
end;
$$;

create or replace function public.validate_active_equipment_consumable_link()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.equipment e
    where e.equipment_id = new.equipment_id
      and e.archived_at is null
  ) then
    raise exception 'Consumables can only link to active equipment records'
      using errcode = '23503';
  end if;

  if not exists (
    select 1
    from public.consumables c
    where c.consumable_id = new.consumable_id
      and c.archived_at is null
  ) then
    raise exception 'Equipment can only link to active consumable records'
      using errcode = '23503';
  end if;

  return new;
end;
$$;

revoke all on function public.prevent_archived_inventory_changes()
  from public, anon, authenticated;
revoke all on function public.validate_accessory_equipment_link()
  from public, anon, authenticated;
revoke all on function public.validate_active_equipment_consumable_link()
  from public, anon, authenticated;

drop trigger if exists equipment_prevent_archived_changes on public.equipment;
create trigger equipment_prevent_archived_changes
before update on public.equipment
for each row execute function public.prevent_archived_inventory_changes();

drop trigger if exists accessories_prevent_archived_changes on public.accessories;
create trigger accessories_prevent_archived_changes
before update on public.accessories
for each row execute function public.prevent_archived_inventory_changes();

drop trigger if exists consumables_prevent_archived_changes on public.consumables;
create trigger consumables_prevent_archived_changes
before update on public.consumables
for each row execute function public.prevent_archived_inventory_changes();

drop trigger if exists accessories_validate_equipment_link on public.accessories;
create trigger accessories_validate_equipment_link
before insert or update on public.accessories
for each row execute function public.validate_accessory_equipment_link();

drop trigger if exists equipment_consumables_validate_active_link
  on public.equipment_consumables;
create trigger equipment_consumables_validate_active_link
before insert or update on public.equipment_consumables
for each row execute function public.validate_active_equipment_consumable_link();

create or replace function public.archive_inventory_record_v1(
  p_entity_type text,
  p_id bigint,
  p_expected_updated_at timestamptz
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  current_updated_at timestamptz;
  current_archived_at timestamptz;
  saved_archived_at timestamptz;
  saved_updated_at timestamptz;
  before_record jsonb;
  archive_receipt jsonb;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if not private.inventory_has_capability('inventory.write') then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  if p_entity_type not in ('equipment', 'accessory', 'consumable') then
    raise exception 'Unknown inventory entity type' using errcode = '22023';
  end if;

  if p_id is null or p_expected_updated_at is null then
    raise exception 'Record ID and expected updated_at are required'
      using errcode = '22023';
  end if;

  if p_entity_type = 'equipment' then
    select e.updated_at, e.archived_at
      into current_updated_at, current_archived_at
      from public.equipment e
     where e.equipment_id = p_id
     for update;

    if not found then
      raise exception 'Equipment record not found' using errcode = 'P0002';
    end if;

    if current_archived_at is not null then
      raise exception 'Equipment record is already archived' using errcode = '55000';
    end if;

    if current_updated_at is distinct from p_expected_updated_at then
      raise exception 'Equipment record changed since it was loaded'
        using errcode = '40001';
    end if;

    select to_jsonb(v)
      into before_record
      from public.inventory_equipment_records_v1 v
     where v.equipment_id = p_id;

    update public.equipment
       set archived_at = clock_timestamp(),
           archived_by = (select auth.uid())
     where equipment_id = p_id
    returning archived_at, updated_at into saved_archived_at, saved_updated_at;
  elsif p_entity_type = 'accessory' then
    select a.updated_at, a.archived_at
      into current_updated_at, current_archived_at
      from public.accessories a
     where a.accessory_id = p_id
     for update;

    if not found then
      raise exception 'Accessory record not found' using errcode = 'P0002';
    end if;

    if current_archived_at is not null then
      raise exception 'Accessory record is already archived' using errcode = '55000';
    end if;

    if current_updated_at is distinct from p_expected_updated_at then
      raise exception 'Accessory record changed since it was loaded'
        using errcode = '40001';
    end if;

    select to_jsonb(v)
      into before_record
      from public.inventory_accessory_records_v1 v
     where v.accessory_id = p_id;

    update public.accessories
       set archived_at = clock_timestamp(),
           archived_by = (select auth.uid())
     where accessory_id = p_id
    returning archived_at, updated_at into saved_archived_at, saved_updated_at;
  else
    select c.updated_at, c.archived_at
      into current_updated_at, current_archived_at
      from public.consumables c
     where c.consumable_id = p_id
     for update;

    if not found then
      raise exception 'Consumable record not found' using errcode = 'P0002';
    end if;

    if current_archived_at is not null then
      raise exception 'Consumable record is already archived' using errcode = '55000';
    end if;

    if current_updated_at is distinct from p_expected_updated_at then
      raise exception 'Consumable record changed since it was loaded'
        using errcode = '40001';
    end if;

    select to_jsonb(v)
      into before_record
      from public.inventory_consumable_records_v1 v
     where v.consumable_id = p_id;

    update public.consumables
       set archived_at = clock_timestamp(),
           archived_by = (select auth.uid())
     where consumable_id = p_id
    returning archived_at, updated_at into saved_archived_at, saved_updated_at;
  end if;

  archive_receipt := jsonb_build_object(
    'entity_type', p_entity_type,
    'entity_id', p_id,
    'archived_at', saved_archived_at,
    'updated_at', saved_updated_at
  );

  insert into public.inventory_change_log (
    entity_type, entity_id, action, changed_by, before_record, after_record
  ) values (
    p_entity_type, p_id, 'archive', (select auth.uid()),
    before_record, archive_receipt
  );

  return archive_receipt;
end;
$$;

revoke all on function public.archive_inventory_record_v1(text, bigint, timestamptz)
  from public, anon;
grant execute on function public.archive_inventory_record_v1(text, bigint, timestamptz)
  to authenticated;
