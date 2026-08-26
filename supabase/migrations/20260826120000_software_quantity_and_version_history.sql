-- Adds software_inventory.quantity (licenses held, separate from seat_count)
-- and public.software_version_history with its read view and write functions.

alter table public.software_inventory
  add column if not exists quantity integer;

alter table public.software_inventory
  add constraint software_inventory_quantity_range check (
    quantity is null or (quantity >= 0 and quantity <= 100000)
  );

grant select (quantity) on public.software_inventory to authenticated;

insert into public.inventory_field_definitions (
  entity_type,
  field_key,
  label,
  data_type,
  storage_kind,
  column_name,
  show_on_home,
  display_order,
  options,
  is_system
) values
  (
    'software',
    'quantity',
    'Quantity',
    'number',
    'fixed',
    'quantity',
    true,
    24,
    null,
    true
  )
on conflict (entity_type, field_key) do nothing;

create table public.software_version_history (
  software_version_id bigint generated always as identity primary key,
  software_id bigint not null
    references public.software_inventory (software_id) on delete restrict,
  version_label text not null,
  release_date date,
  adopted_on date not null,
  retired_on date,
  is_current boolean not null default false,
  notes text,
  client_request_id uuid not null unique,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint software_version_history_lengths_check check (
    char_length(btrim(version_label)) between 1 and 100
    and coalesce(char_length(notes), 0) <= 2000
  ),
  constraint software_version_history_dates_check check (
    retired_on is null or retired_on >= adopted_on
  ),
  constraint software_version_history_current_check check (
    not (is_current and retired_on is not null)
  )
);

create index software_version_history_timeline_idx
  on public.software_version_history (
    software_id,
    adopted_on desc,
    software_version_id desc
  );

-- One row per version label per software, case-insensitive.
create unique index software_version_history_label_idx
  on public.software_version_history (software_id, lower(btrim(version_label)));

-- At most one current version per software.
create unique index software_version_history_current_idx
  on public.software_version_history (software_id)
  where is_current;

create trigger software_version_history_set_updated_at
before update on public.software_version_history
for each row execute function public.set_inventory_updated_at();

alter table public.software_version_history enable row level security;

create policy "Authorized users read software version history"
on public.software_version_history for select
to authenticated
using ((select private.inventory_has_capability('inventory.read')));

revoke all on public.software_version_history from public, anon, authenticated;
grant select on public.software_version_history to authenticated;
revoke all on sequence public.software_version_history_software_version_id_seq
  from public, anon, authenticated;

alter table public.inventory_change_log
  drop constraint if exists inventory_change_log_entity_type_check;
alter table public.inventory_change_log
  add constraint inventory_change_log_entity_type_check check (
    entity_type in (
      'equipment',
      'accessory',
      'consumable',
      'software',
      'equipment_service_record',
      'consumable_purchase',
      'software_version'
    )
  );

create view public.inventory_software_versions_v1
with (security_invoker = true) as
select
  v.software_version_id,
  v.software_id,
  v.version_label,
  v.release_date,
  v.adopted_on,
  v.retired_on,
  v.is_current,
  v.notes,
  private.profile_display_name(v.created_by) as created_by_name,
  v.created_at,
  private.profile_display_name(v.updated_by) as updated_by_name,
  v.updated_at
from public.software_version_history v;

revoke all on public.inventory_software_versions_v1 from public, anon;
grant select on public.inventory_software_versions_v1 to authenticated;

create or replace function private.software_version_json(
  p_software_version_id bigint
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select to_jsonb(v)
  from public.inventory_software_versions_v1 v
  where v.software_version_id = p_software_version_id;
$$;

revoke all on function private.software_version_json(bigint)
  from public, anon, authenticated;

-- Returns version_count, current_version, current_version_adopted_on, and
-- latest_adopted_on for one software record.
create or replace function private.software_version_summary(p_software_id bigint)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'version_count', count(*),
    'current_version', max(v.version_label) filter (where v.is_current),
    'current_version_adopted_on', max(v.adopted_on) filter (where v.is_current),
    'latest_adopted_on', max(v.adopted_on)
  )
  from public.software_version_history v
  where v.software_id = p_software_id;
$$;

-- Reached from the security_invoker record view and from
-- get_software_version_history_v1, so authenticated keeps execute.
revoke all on function private.software_version_summary(bigint)
  from public, anon;
grant execute on function private.software_version_summary(bigint)
  to authenticated;

drop view if exists public.inventory_software_records_v1;

create view public.inventory_software_records_v1
with (security_invoker = true) as
select
  s.software_id,
  s.software_name,
  s.software_photo,
  s.description,
  s.status,
  s.it_approval_status,
  s.seat_count,
  s.quantity,
  s.license_term,
  (financial.value ->> 'vendor_id')::bigint as vendor_id,
  vendor.name as vendor_name,
  financial.value ->> 'purchase_order' as purchase_order,
  (financial.value ->> 'price')::numeric(12, 2) as price,
  private.software_version_summary(s.software_id) as version_summary,
  s.custom_fields,
  s.created_at,
  s.updated_at,
  coalesce((
    select jsonb_agg(jsonb_build_object(
      'equipment_id', e.equipment_id,
      'equipment_name', e.equipment_name,
      'asset_tag', e.asset_tag,
      'status', e.status
    ) order by e.equipment_name)
    from public.software_equipment_links link
    join public.inventory_equipment_records_v1 e
      on e.equipment_id = link.equipment_id
    where link.software_id = s.software_id
  ), '[]'::jsonb) as equipment
from public.software_inventory s
left join lateral (
  select private.inventory_software_financial_v1(s.software_id) as value
) financial on true
left join public.vendors vendor
  on vendor.vendor_id = (financial.value ->> 'vendor_id')::bigint
where s.archived_at is null;

revoke all on public.inventory_software_records_v1 from public, anon;
grant select on public.inventory_software_records_v1 to authenticated;

create or replace function public.save_software_record_v1(
  p_id bigint,
  p_expected_updated_at timestamptz,
  p_patch jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  software_input public.software_inventory%rowtype;
  current_updated_at timestamptz;
  linked_equipment_ids bigint[];
  saved_id bigint;
  before_record jsonb;
  after_record jsonb;
  change_action text;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if not private.inventory_has_capability('inventory.write') then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  perform private.assert_inventory_patch(
    p_patch,
    array[
      'software_name', 'description', 'status', 'it_approval_status',
      'seat_count', 'quantity', 'software_photo', 'vendor_id', 'license_term',
      'purchase_order', 'price', 'custom_fields', 'equipment_ids'
    ],
    'software'
  );

  if (p_patch ? 'vendor_id' or p_patch ? 'purchase_order' or p_patch ? 'price')
     and not private.inventory_has_capability('financial.read') then
    raise exception 'Financial access required' using errcode = '42501';
  end if;

  software_input := jsonb_populate_record(null::public.software_inventory, p_patch);

  if p_patch ? 'software_name'
     and nullif(btrim(software_input.software_name), '') is null then
    raise exception 'Software name is required' using errcode = '22023';
  end if;

  if p_patch ? 'software_name'
     and char_length(btrim(software_input.software_name)) > 250 then
    raise exception 'Software name must be 250 characters or fewer'
      using errcode = '22023';
  end if;

  if p_patch ? 'it_approval_status'
     and software_input.it_approval_status is not null
     and software_input.it_approval_status not in (
       'Not submitted', 'Under review', 'Approved', 'Denied'
     ) then
    raise exception 'IT approval must be Not submitted, Under review, Approved, or Denied'
      using errcode = '22023';
  end if;

  if p_patch ? 'seat_count'
     and p_patch -> 'seat_count' is not null
     and (
       jsonb_typeof(p_patch -> 'seat_count') <> 'number'
       or (p_patch ->> 'seat_count') !~ '^[0-9]+(\.0+)?$'
     ) then
    raise exception 'Seat count must be a whole number' using errcode = '22023';
  end if;

  if p_patch ? 'quantity'
     and p_patch -> 'quantity' is not null
     and (
       jsonb_typeof(p_patch -> 'quantity') <> 'number'
       or (p_patch ->> 'quantity') !~ '^[0-9]+(\.0+)?$'
     ) then
    raise exception 'Quantity must be a whole number' using errcode = '22023';
  end if;

  if p_patch ? 'vendor_id'
     and software_input.vendor_id is not null
     and not exists (
       select 1 from public.vendors v where v.vendor_id = software_input.vendor_id
     ) then
    raise exception 'Vendor record not found' using errcode = '23503';
  end if;

  if p_id is null then
    if not (p_patch ? 'software_name') then
      raise exception 'Software name is required' using errcode = '22023';
    end if;

    insert into public.software_inventory (
      software_name,
      description,
      status,
      it_approval_status,
      seat_count,
      quantity,
      software_photo,
      vendor_id,
      license_term,
      purchase_order,
      price,
      custom_fields
    ) values (
      btrim(software_input.software_name),
      software_input.description,
      software_input.status,
      coalesce(software_input.it_approval_status, 'Not submitted'),
      software_input.seat_count,
      software_input.quantity,
      software_input.software_photo,
      software_input.vendor_id,
      software_input.license_term,
      software_input.purchase_order,
      software_input.price,
      coalesce(software_input.custom_fields, '{}'::jsonb)
    )
    returning software_id into saved_id;

    change_action := 'create';
  else
    if p_expected_updated_at is null then
      raise exception 'Expected updated_at is required' using errcode = '22023';
    end if;

    select to_jsonb(v)
      into before_record
      from public.inventory_software_records_v1 v
     where v.software_id = p_id;

    if not found then
      raise exception 'Software record not found' using errcode = 'P0002';
    end if;

    select s.updated_at
      into current_updated_at
      from public.software_inventory s
     where s.software_id = p_id
       and s.archived_at is null
     for update;

    if not found then
      raise exception 'Software record not found' using errcode = 'P0002';
    end if;

    if current_updated_at is distinct from p_expected_updated_at then
      raise exception 'Software record changed since it was loaded'
        using errcode = '40001';
    end if;

    update public.software_inventory s
       set software_name = case when p_patch ? 'software_name' then btrim(software_input.software_name) else s.software_name end,
           description = case when p_patch ? 'description' then software_input.description else s.description end,
           status = case when p_patch ? 'status' then software_input.status else s.status end,
           it_approval_status = case when p_patch ? 'it_approval_status' then software_input.it_approval_status else s.it_approval_status end,
           seat_count = case when p_patch ? 'seat_count' then software_input.seat_count else s.seat_count end,
           quantity = case when p_patch ? 'quantity' then software_input.quantity else s.quantity end,
           software_photo = case when p_patch ? 'software_photo' then software_input.software_photo else s.software_photo end,
           vendor_id = case when p_patch ? 'vendor_id' then software_input.vendor_id else s.vendor_id end,
           license_term = case when p_patch ? 'license_term' then software_input.license_term else s.license_term end,
           purchase_order = case when p_patch ? 'purchase_order' then software_input.purchase_order else s.purchase_order end,
           price = case when p_patch ? 'price' then software_input.price else s.price end,
           custom_fields = case when p_patch ? 'custom_fields' then coalesce(software_input.custom_fields, '{}'::jsonb) else s.custom_fields end
     where s.software_id = p_id
    returning s.software_id into saved_id;

    change_action := 'update';
  end if;

  if p_patch ? 'equipment_ids' then
    linked_equipment_ids := private.inventory_patch_ids(p_patch, 'equipment_ids');
    if (
      select count(*) from public.equipment e
      where e.equipment_id = any (linked_equipment_ids)
        and e.archived_at is null
    ) <> cardinality(linked_equipment_ids) then
      raise exception 'One or more linked equipment records do not exist'
        using errcode = '23503';
    end if;

    delete from public.software_equipment_links link
     where link.software_id = saved_id
       and not (link.equipment_id = any (linked_equipment_ids));
    insert into public.software_equipment_links (software_id, equipment_id)
      select saved_id, equipment_id from unnest(linked_equipment_ids) equipment_id
      on conflict do nothing;
  end if;

  select to_jsonb(v)
    into after_record
    from public.inventory_software_records_v1 v
   where v.software_id = saved_id;

  insert into public.inventory_change_log (
    entity_type, entity_id, action, changed_by, before_record, after_record
  ) values (
    'software', saved_id, change_action, (select auth.uid()),
    before_record, after_record
  );

  return after_record;
end;
$$;

revoke all on function public.save_software_record_v1(bigint, timestamptz, jsonb)
  from public, anon;
grant execute on function public.save_software_record_v1(bigint, timestamptz, jsonb)
  to authenticated;

create or replace function private.assert_software_version_input(
  p_version public.software_version_history
)
returns void
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_version.version_label is null then
    raise exception 'Version is required' using errcode = '22023';
  end if;

  if p_version.adopted_on is null then
    raise exception 'Date put into service is required' using errcode = '22023';
  end if;

  if p_version.adopted_on > current_date
     or p_version.release_date > current_date
     or p_version.retired_on > current_date then
    raise exception 'Version dates cannot be in the future' using errcode = '22023';
  end if;

  if p_version.retired_on is not null
     and p_version.retired_on < p_version.adopted_on then
    raise exception 'Retired date cannot be before the date put into service'
      using errcode = '22023';
  end if;

  if p_version.release_date is not null
     and p_version.release_date > p_version.adopted_on then
    raise exception 'Release date cannot be after the date put into service'
      using errcode = '22023';
  end if;

  if coalesce(p_version.is_current, false) and p_version.retired_on is not null then
    raise exception 'A retired version cannot also be the present version'
      using errcode = '22023';
  end if;
end;
$$;

revoke all on function private.assert_software_version_input(
  public.software_version_history
) from public, anon, authenticated;

create or replace function private.normalize_software_version(p_record jsonb)
returns public.software_version_history
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  version_input public.software_version_history%rowtype;
begin
  version_input := jsonb_populate_record(
    null::public.software_version_history,
    p_record
  );
  version_input.version_label := nullif(btrim(version_input.version_label), '');
  version_input.notes := nullif(btrim(version_input.notes), '');
  version_input.is_current := coalesce(version_input.is_current, false);
  return version_input;
end;
$$;

revoke all on function private.normalize_software_version(jsonb)
  from public, anon, authenticated;

create or replace function public.save_software_version_v1(
  p_software_id bigint,
  p_client_request_id uuid,
  p_record jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  version_input public.software_version_history%rowtype;
  existing public.software_version_history%rowtype;
  saved public.software_version_history%rowtype;
  actor uuid;
begin
  actor := (select auth.uid());

  if actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if not private.inventory_has_capability('inventory.write') then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  if p_client_request_id is null then
    raise exception 'Client request id is required' using errcode = '22023';
  end if;

  perform private.assert_inventory_patch(
    p_record,
    array[
      'version_label', 'release_date', 'adopted_on', 'retired_on',
      'is_current', 'notes'
    ],
    'software version'
  );

  if not exists (
    select 1
    from public.software_inventory s
    where s.software_id = p_software_id
      and s.archived_at is null
  ) then
    raise exception 'Software record not found' using errcode = 'P0002';
  end if;

  version_input := private.normalize_software_version(p_record);
  perform private.assert_software_version_input(version_input);

  select * into existing
  from public.software_version_history v
  where v.client_request_id = p_client_request_id;

  if found then
    if existing.software_id <> p_software_id
       or existing.created_by is distinct from actor then
      raise exception 'Request id already used for a different version'
        using errcode = 'PT409';
    end if;
    return jsonb_build_object(
      'version', private.software_version_json(existing.software_version_id),
      'version_summary', private.software_version_summary(p_software_id)
    );
  end if;

  -- Clears the previous current version before the partial unique index sees
  -- the insert.
  if version_input.is_current then
    update public.software_version_history v
       set is_current = false,
           updated_by = actor
     where v.software_id = p_software_id
       and v.is_current;
  end if;

  insert into public.software_version_history (
    software_id,
    version_label,
    release_date,
    adopted_on,
    retired_on,
    is_current,
    notes,
    client_request_id,
    created_by,
    updated_by
  ) values (
    p_software_id,
    version_input.version_label,
    version_input.release_date,
    version_input.adopted_on,
    version_input.retired_on,
    version_input.is_current,
    version_input.notes,
    p_client_request_id,
    actor,
    actor
  )
  on conflict do nothing
  returning * into saved;

  if saved.software_version_id is null then
    raise exception 'This version is already recorded for this software'
      using errcode = '22023';
  end if;

  insert into public.inventory_change_log (
    entity_type, entity_id, action, changed_by, before_record, after_record
  ) values (
    'software_version',
    saved.software_version_id,
    'create',
    actor,
    null,
    private.software_version_json(saved.software_version_id)
  );

  return jsonb_build_object(
    'version', private.software_version_json(saved.software_version_id),
    'version_summary', private.software_version_summary(p_software_id)
  );
end;
$$;

revoke all on function public.save_software_version_v1(bigint, uuid, jsonb)
  from public, anon;
grant execute on function public.save_software_version_v1(bigint, uuid, jsonb)
  to authenticated;

create or replace function public.update_software_version_v1(
  p_software_version_id bigint,
  p_expected_updated_at timestamptz,
  p_record jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  existing public.software_version_history%rowtype;
  version_input public.software_version_history%rowtype;
  saved public.software_version_history%rowtype;
  actor uuid;
  before_record jsonb;
begin
  actor := (select auth.uid());

  if actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if not private.inventory_has_capability('inventory.write') then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  if p_expected_updated_at is null then
    raise exception 'Expected updated_at is required' using errcode = '22023';
  end if;

  perform private.assert_inventory_patch(
    p_record,
    array[
      'version_label', 'release_date', 'adopted_on', 'retired_on',
      'is_current', 'notes'
    ],
    'software version'
  );

  select * into existing
  from public.software_version_history v
  where v.software_version_id = p_software_version_id
  for update;

  if not found then
    raise exception 'Version record not found' using errcode = 'P0002';
  end if;

  if existing.updated_at is distinct from p_expected_updated_at then
    raise exception 'Version record changed since it was loaded'
      using errcode = 'PT409';
  end if;

  before_record := private.software_version_json(p_software_version_id);
  version_input := private.normalize_software_version(p_record);
  perform private.assert_software_version_input(version_input);

  if exists (
    select 1
    from public.software_version_history v
    where v.software_id = existing.software_id
      and v.software_version_id <> p_software_version_id
      and lower(btrim(v.version_label)) = lower(btrim(version_input.version_label))
  ) then
    raise exception 'This version is already recorded for this software'
      using errcode = '22023';
  end if;

  if version_input.is_current and not existing.is_current then
    update public.software_version_history v
       set is_current = false,
           updated_by = actor
     where v.software_id = existing.software_id
       and v.is_current;
  end if;

  update public.software_version_history v
     set version_label = version_input.version_label,
         release_date = version_input.release_date,
         adopted_on = version_input.adopted_on,
         retired_on = version_input.retired_on,
         is_current = version_input.is_current,
         notes = version_input.notes,
         updated_by = actor
   where v.software_version_id = p_software_version_id
  returning * into saved;

  insert into public.inventory_change_log (
    entity_type, entity_id, action, changed_by, before_record, after_record
  ) values (
    'software_version',
    saved.software_version_id,
    'update',
    actor,
    before_record,
    private.software_version_json(saved.software_version_id)
  );

  return jsonb_build_object(
    'version', private.software_version_json(saved.software_version_id),
    'version_summary', private.software_version_summary(saved.software_id)
  );
end;
$$;

revoke all on function public.update_software_version_v1(bigint, timestamptz, jsonb)
  from public, anon;
grant execute on function public.update_software_version_v1(bigint, timestamptz, jsonb)
  to authenticated;

create or replace function public.delete_software_version_v1(
  p_software_version_id bigint,
  p_expected_updated_at timestamptz
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  existing public.software_version_history%rowtype;
  actor uuid;
  before_record jsonb;
begin
  actor := (select auth.uid());

  if actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if not private.inventory_has_capability('inventory.write') then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  if p_expected_updated_at is null then
    raise exception 'Expected updated_at is required' using errcode = '22023';
  end if;

  select * into existing
  from public.software_version_history v
  where v.software_version_id = p_software_version_id
  for update;

  if not found then
    raise exception 'Version record not found' using errcode = 'P0002';
  end if;

  if existing.updated_at is distinct from p_expected_updated_at then
    raise exception 'Version record changed since it was loaded'
      using errcode = 'PT409';
  end if;

  before_record := private.software_version_json(p_software_version_id);

  delete from public.software_version_history v
   where v.software_version_id = p_software_version_id;

  insert into public.inventory_change_log (
    entity_type, entity_id, action, changed_by, before_record, after_record
  ) values (
    'software_version',
    p_software_version_id,
    'delete',
    actor,
    before_record,
    null
  );

  return jsonb_build_object(
    'version', null::jsonb,
    'software_id', existing.software_id,
    'version_summary', private.software_version_summary(existing.software_id)
  );
end;
$$;

revoke all on function public.delete_software_version_v1(bigint, timestamptz)
  from public, anon;
grant execute on function public.delete_software_version_v1(bigint, timestamptz)
  to authenticated;

create or replace function public.get_software_version_history_v1(
  p_software_id bigint,
  p_before_date date default null,
  p_before_id bigint default null,
  p_limit integer default 25
)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  page_size integer;
  records jsonb;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if not private.inventory_has_capability('inventory.read') then
    raise exception 'Inventory access required' using errcode = '42501';
  end if;

  page_size := least(greatest(coalesce(p_limit, 25), 1), 100);

  select coalesce(jsonb_agg(to_jsonb(page)), '[]'::jsonb)
  into records
  from (
    select v.*
    from public.inventory_software_versions_v1 v
    where v.software_id = p_software_id
      and (
        p_before_date is null
        or p_before_id is null
        or (v.adopted_on, v.software_version_id) < (p_before_date, p_before_id)
      )
    order by v.adopted_on desc, v.software_version_id desc
    limit page_size
  ) page;

  return jsonb_build_object(
    'records', records,
    'version_summary', private.software_version_summary(p_software_id),
    'next_cursor', case
      when jsonb_array_length(records) < page_size then null
      else jsonb_build_object(
        'before_date',
        records -> (jsonb_array_length(records) - 1) ->> 'adopted_on',
        'before_id',
        (
          records -> (jsonb_array_length(records) - 1)
          ->> 'software_version_id'
        )::bigint
      )
    end
  );
end;
$$;

revoke all on function public.get_software_version_history_v1(
  bigint, date, bigint, integer
) from public, anon;
grant execute on function public.get_software_version_history_v1(
  bigint, date, bigint, integer
) to authenticated;
