create table public.software_inventory (
  software_id bigint generated always as identity primary key,
  software_name text not null,
  description text,
  status text,
  vendor_id bigint references public.vendors (vendor_id) on delete set null,
  license_term text,
  purchase_order text,
  price numeric(12, 2),
  custom_fields jsonb not null default '{}'::jsonb,
  archived_at timestamptz,
  archived_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint software_inventory_name_length check (
    software_name = btrim(software_name)
    and char_length(software_name) between 1 and 250
  ),
  constraint software_inventory_description_length check (
    description is null or char_length(description) <= 4000
  ),
  constraint software_inventory_status_length check (
    status is null or char_length(status) <= 80
  ),
  constraint software_inventory_license_term_length check (
    license_term is null or char_length(license_term) <= 120
  ),
  constraint software_inventory_purchase_order_length check (
    purchase_order is null or char_length(purchase_order) <= 100
  ),
  constraint software_inventory_price_nonnegative check (price is null or price >= 0),
  constraint software_inventory_custom_fields_object check (
    jsonb_typeof(custom_fields) = 'object' and pg_column_size(custom_fields) <= 65536
  )
);

create table public.software_equipment_links (
  software_id bigint not null
    references public.software_inventory (software_id) on delete cascade,
  equipment_id bigint not null
    references public.equipment (equipment_id) on delete cascade,
  primary key (software_id, equipment_id)
);

create table public.software_accessory_links (
  software_id bigint not null
    references public.software_inventory (software_id) on delete cascade,
  accessory_id bigint not null
    references public.accessories (accessory_id) on delete cascade,
  primary key (software_id, accessory_id)
);

create table public.software_consumable_links (
  software_id bigint not null
    references public.software_inventory (software_id) on delete cascade,
  consumable_id bigint not null
    references public.consumables (consumable_id) on delete cascade,
  primary key (software_id, consumable_id)
);

create index software_inventory_vendor_id_idx
  on public.software_inventory (vendor_id);
create index software_equipment_links_equipment_id_idx
  on public.software_equipment_links (equipment_id);
create index software_accessory_links_accessory_id_idx
  on public.software_accessory_links (accessory_id);
create index software_consumable_links_consumable_id_idx
  on public.software_consumable_links (consumable_id);

alter table public.software_inventory enable row level security;
alter table public.software_equipment_links enable row level security;
alter table public.software_accessory_links enable row level security;
alter table public.software_consumable_links enable row level security;

create policy "Authorized users read software"
on public.software_inventory for select
to authenticated
using (
  archived_at is null
  and (select private.inventory_has_capability('inventory.read'))
);

create policy "Authorized users read software equipment links"
on public.software_equipment_links for select
to authenticated
using ((select private.inventory_has_capability('inventory.read')));

create policy "Authorized users read software accessory links"
on public.software_accessory_links for select
to authenticated
using ((select private.inventory_has_capability('inventory.read')));

create policy "Authorized users read software consumable links"
on public.software_consumable_links for select
to authenticated
using ((select private.inventory_has_capability('inventory.read')));

revoke all on public.software_inventory from public, anon, authenticated;
revoke all on public.software_equipment_links from public, anon, authenticated;
revoke all on public.software_accessory_links from public, anon, authenticated;
revoke all on public.software_consumable_links from public, anon, authenticated;
revoke all on sequence public.software_inventory_software_id_seq
  from public, anon, authenticated;

grant select (
  software_id,
  software_name,
  description,
  status,
  license_term,
  custom_fields,
  archived_at,
  created_at,
  updated_at
) on public.software_inventory to authenticated;
grant select on public.software_equipment_links to authenticated;
grant select on public.software_accessory_links to authenticated;
grant select on public.software_consumable_links to authenticated;

create trigger software_inventory_set_updated_at
before update on public.software_inventory
for each row execute function public.set_inventory_updated_at();

create trigger software_inventory_prevent_archived_changes
before update on public.software_inventory
for each row execute function public.prevent_archived_inventory_changes();

create or replace function public.validate_software_custom_fields()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.custom_fields := public.validate_custom_fields_for_entity('software', new.custom_fields);
  return new;
end;
$$;

create trigger software_inventory_validate_custom_fields
before insert or update of custom_fields on public.software_inventory
for each row execute function public.validate_software_custom_fields();

revoke all on function public.validate_software_custom_fields()
  from public, anon, authenticated;

alter table public.inventory_field_definitions
  drop constraint if exists inventory_field_definitions_entity_type_check;
alter table public.inventory_field_definitions
  add constraint inventory_field_definitions_entity_type_check check (
    entity_type in ('equipment', 'accessory', 'consumable', 'software')
  );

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
      'consumable_purchase'
    )
  );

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
) values (
  'software',
  'status',
  'Status',
  'status',
  'fixed',
  'status',
  true,
  20,
  '[{"value":"Active"},{"value":"Inactive"},{"value":"Expired"}]'::jsonb,
  true
)
on conflict (entity_type, field_key) do nothing;

create or replace function private.inventory_software_financial_v1(
  p_software_id bigint
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when private.inventory_has_capability('financial.read') then jsonb_build_object(
      'vendor_id', s.vendor_id,
      'purchase_order', s.purchase_order,
      'price', s.price
    )
    else null
  end
  from public.software_inventory s
  where s.software_id = p_software_id;
$$;

revoke all on function private.inventory_software_financial_v1(bigint)
  from public, anon;
grant execute on function private.inventory_software_financial_v1(bigint)
  to authenticated;

create view public.inventory_software_records_v1
with (security_invoker = true) as
select
  s.software_id,
  s.software_name,
  s.description,
  s.status,
  s.license_term,
  (financial.value ->> 'vendor_id')::bigint as vendor_id,
  vendor.name as vendor_name,
  financial.value ->> 'purchase_order' as purchase_order,
  (financial.value ->> 'price')::numeric(12, 2) as price,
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
  ), '[]'::jsonb) as equipment,
  coalesce((
    select jsonb_agg(jsonb_build_object(
      'accessory_id', a.accessory_id,
      'accessory_name', a.accessory_name,
      'asset_tag', a.asset_tag,
      'status', a.status
    ) order by a.accessory_name)
    from public.software_accessory_links link
    join public.inventory_accessory_records_v1 a
      on a.accessory_id = link.accessory_id
    where link.software_id = s.software_id
  ), '[]'::jsonb) as accessories,
  coalesce((
    select jsonb_agg(jsonb_build_object(
      'consumable_id', c.consumable_id,
      'name', c.name,
      'status', c.status
    ) order by c.name)
    from public.software_consumable_links link
    join public.inventory_consumable_records_v1 c
      on c.consumable_id = link.consumable_id
    where link.software_id = s.software_id
  ), '[]'::jsonb) as consumables
from public.software_inventory s
left join lateral (
  select private.inventory_software_financial_v1(s.software_id) as value
) financial on true
left join public.vendors vendor
  on vendor.vendor_id = (financial.value ->> 'vendor_id')::bigint
where s.archived_at is null;

revoke all on public.inventory_software_records_v1 from public, anon;
grant select on public.inventory_software_records_v1 to authenticated;

create or replace function private.inventory_patch_ids(
  p_patch jsonb,
  p_key text
)
returns bigint[]
language plpgsql
immutable
security invoker
set search_path = ''
as $$
declare
  ids bigint[];
begin
  if jsonb_typeof(p_patch -> p_key) <> 'array' then
    raise exception '% must be an array', p_key using errcode = '22023';
  end if;
  if jsonb_array_length(p_patch -> p_key) > 1000 then
    raise exception '% cannot contain more than 1000 values', p_key using errcode = '22023';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_patch -> p_key) value
    where jsonb_typeof(value) not in ('number', 'string')
       or trim(both '"' from value::text) !~ '^[1-9][0-9]*$'
  ) then
    raise exception '% must contain positive integer IDs', p_key using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct value::bigint order by value::bigint), '{}'::bigint[])
    into ids
    from jsonb_array_elements_text(p_patch -> p_key) value;
  return ids;
end;
$$;

revoke all on function private.inventory_patch_ids(jsonb, text)
  from public, anon, authenticated;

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
  linked_accessory_ids bigint[];
  linked_consumable_ids bigint[];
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
      'software_name', 'description', 'status', 'vendor_id', 'license_term',
      'purchase_order', 'price', 'custom_fields', 'equipment_ids',
      'accessory_ids', 'consumable_ids'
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
      vendor_id,
      license_term,
      purchase_order,
      price,
      custom_fields
    ) values (
      btrim(software_input.software_name),
      software_input.description,
      software_input.status,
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

  if p_patch ? 'accessory_ids' then
    linked_accessory_ids := private.inventory_patch_ids(p_patch, 'accessory_ids');
    if (
      select count(*) from public.accessories a
      where a.accessory_id = any (linked_accessory_ids)
        and a.archived_at is null
    ) <> cardinality(linked_accessory_ids) then
      raise exception 'One or more linked accessory records do not exist'
        using errcode = '23503';
    end if;

    delete from public.software_accessory_links link
     where link.software_id = saved_id
       and not (link.accessory_id = any (linked_accessory_ids));
    insert into public.software_accessory_links (software_id, accessory_id)
      select saved_id, accessory_id from unnest(linked_accessory_ids) accessory_id
      on conflict do nothing;
  end if;

  if p_patch ? 'consumable_ids' then
    linked_consumable_ids := private.inventory_patch_ids(p_patch, 'consumable_ids');
    if (
      select count(*) from public.consumables c
      where c.consumable_id = any (linked_consumable_ids)
        and c.archived_at is null
    ) <> cardinality(linked_consumable_ids) then
      raise exception 'One or more linked consumable records do not exist'
        using errcode = '23503';
    end if;

    delete from public.software_consumable_links link
     where link.software_id = saved_id
       and not (link.consumable_id = any (linked_consumable_ids));
    insert into public.software_consumable_links (software_id, consumable_id)
      select saved_id, consumable_id from unnest(linked_consumable_ids) consumable_id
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

create or replace function public.archive_software_record_v1(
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

  if p_id is null or p_expected_updated_at is null then
    raise exception 'Record ID and expected updated_at are required'
      using errcode = '22023';
  end if;

  select s.updated_at, s.archived_at
    into current_updated_at, current_archived_at
    from public.software_inventory s
   where s.software_id = p_id
   for update;

  if not found then
    raise exception 'Software record not found' using errcode = 'P0002';
  end if;

  if current_archived_at is not null then
    raise exception 'Software record is already archived' using errcode = '55000';
  end if;

  if current_updated_at is distinct from p_expected_updated_at then
    raise exception 'Software record changed since it was loaded'
      using errcode = '40001';
  end if;

  select to_jsonb(v)
    into before_record
    from public.inventory_software_records_v1 v
   where v.software_id = p_id;

  update public.software_inventory
     set archived_at = clock_timestamp(),
         archived_by = (select auth.uid())
   where software_id = p_id
  returning archived_at, updated_at into saved_archived_at, saved_updated_at;

  archive_receipt := jsonb_build_object(
    'entity_type', 'software',
    'entity_id', p_id,
    'archived_at', saved_archived_at,
    'updated_at', saved_updated_at
  );

  insert into public.inventory_change_log (
    entity_type, entity_id, action, changed_by, before_record, after_record
  ) values (
    'software', p_id, 'archive', (select auth.uid()),
    before_record, archive_receipt
  );

  return archive_receipt;
end;
$$;

revoke all on function public.archive_software_record_v1(bigint, timestamptz)
  from public, anon;
grant execute on function public.archive_software_record_v1(bigint, timestamptz)
  to authenticated;

create or replace function public.get_inventory_workspace_v1()
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  current_profile public.profiles%rowtype;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select p.*
    into current_profile
    from public.profiles p
   where p.id = (select auth.uid());

  if not found then
    raise exception 'Inventory access required' using errcode = '42501';
  end if;

  if current_profile.is_active is not true then
    raise exception 'Access revoked' using errcode = '42501';
  end if;

  if not private.inventory_has_capability('inventory.read') then
    raise exception 'Inventory access required' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'contract_version', 2,
    'profile', jsonb_build_object(
      'id', current_profile.id,
      'email', current_profile.email,
      'role', current_profile.role,
      'first_name', current_profile.first_name,
      'last_name', current_profile.last_name,
      'department', current_profile.department,
      'availability', current_profile.availability,
      'is_active', current_profile.is_active
    ),
    'capabilities', jsonb_build_object(
      'inventory_write', private.inventory_has_capability('inventory.write'),
      'fields_manage', private.inventory_has_capability('fields.manage'),
      'access_manage', private.inventory_has_capability('access.manage'),
      'financial_read', private.inventory_has_capability('financial.read')
    ),
    'field_definitions', coalesce((
      select jsonb_agg(to_jsonb(d) order by d.entity_type, d.display_order, d.created_at)
      from public.inventory_field_definitions d
    ), '[]'::jsonb),
    'service_types', coalesce((
      select jsonb_agg(jsonb_build_object(
        'service_type_code', t.service_type_code,
        'label', t.label,
        'is_active', t.is_active
      ) order by t.display_order)
      from public.inventory_service_types t
    ), '[]'::jsonb),
    'equipment', coalesce((
      select jsonb_agg(
        to_jsonb(e) || jsonb_build_object(
          'software', coalesce((
            select jsonb_agg(jsonb_build_object(
              'software_id', s.software_id,
              'software_name', s.software_name,
              'status', s.status
            ) order by s.software_name)
            from public.software_equipment_links link
            join public.software_inventory s on s.software_id = link.software_id
            where link.equipment_id = e.equipment_id
          ), '[]'::jsonb)
        )
        order by e.equipment_name
      )
      from public.inventory_equipment_records_v1 e
    ), '[]'::jsonb),
    'accessories', coalesce((
      select jsonb_agg(
        to_jsonb(a) || jsonb_build_object(
          'software', coalesce((
            select jsonb_agg(jsonb_build_object(
              'software_id', s.software_id,
              'software_name', s.software_name,
              'status', s.status
            ) order by s.software_name)
            from public.software_accessory_links link
            join public.software_inventory s on s.software_id = link.software_id
            where link.accessory_id = a.accessory_id
          ), '[]'::jsonb)
        )
        order by a.accessory_name
      )
      from public.inventory_accessory_records_v1 a
    ), '[]'::jsonb),
    'consumables', coalesce((
      select jsonb_agg(
        to_jsonb(c) || jsonb_build_object(
          'software', coalesce((
            select jsonb_agg(jsonb_build_object(
              'software_id', s.software_id,
              'software_name', s.software_name,
              'status', s.status
            ) order by s.software_name)
            from public.software_consumable_links link
            join public.software_inventory s on s.software_id = link.software_id
            where link.consumable_id = c.consumable_id
          ), '[]'::jsonb)
        )
        order by c.name
      )
      from public.inventory_consumable_records_v1 c
    ), '[]'::jsonb),
    'software', coalesce((
      select jsonb_agg(to_jsonb(s) order by s.software_name)
      from public.inventory_software_records_v1 s
    ), '[]'::jsonb),
    'staff', coalesce((
      select jsonb_agg(jsonb_build_object(
        'staff_id', s.staff_id,
        'name', s.name
      ) order by s.name)
      from public.staff s
    ), '[]'::jsonb),
    'vendors', coalesce((
      select jsonb_agg(jsonb_build_object(
        'vendor_id', v.vendor_id,
        'name', v.name,
        'support_phone', v.support_phone,
        'support_email', v.support_email
      ) order by v.name)
      from public.vendors v
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_inventory_workspace_v1() from public, anon;
grant execute on function public.get_inventory_workspace_v1() to authenticated;

do $$
declare
  test_vendor_id bigint;
begin
  select min(v.vendor_id)
    into test_vendor_id
    from public.vendors v
   where lower(btrim(v.name)) = 'test vendor';

  if test_vendor_id is null then
    insert into public.vendors (name)
    values ('Test Vendor')
    returning vendor_id into test_vendor_id;
  end if;

  if not exists (
    select 1
    from public.software_inventory s
    where lower(btrim(s.software_name)) = 'test software license'
  ) then
    insert into public.software_inventory (
      software_name,
      description,
      status,
      vendor_id,
      license_term,
      purchase_order,
      price
    ) values (
      'Test Software License',
      'Test record for validating software inventory.',
      'Active',
      test_vendor_id,
      'Annual',
      'TEST-PO-001',
      100.00
    );
  end if;
end;
$$;
