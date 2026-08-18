-- Software already exists in the live project. This amendment adds a photo
-- path (same record-photos bucket as the other categories), an IT-approval
-- status, a seat count, and drops accessory/consumable linking so software
-- can only attach to equipment.

alter table public.software_inventory
  add column if not exists software_photo text,
  add column if not exists it_approval_status text not null default 'Not submitted',
  add column if not exists seat_count integer;

alter table public.software_inventory
  add constraint software_inventory_photo_length check (
    software_photo is null or char_length(software_photo) <= 500
  ),
  add constraint software_inventory_it_approval_status_valid check (
    it_approval_status in (
      'Not submitted',
      'Under review',
      'Approved',
      'Denied'
    )
  ),
  add constraint software_inventory_seat_count_range check (
    seat_count is null or (seat_count >= 0 and seat_count <= 100000)
  );

grant select (software_photo, it_approval_status, seat_count)
  on public.software_inventory to authenticated;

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
    'photo',
    'Photo',
    'image',
    'fixed',
    'software_photo',
    true,
    10,
    null,
    true
  ),
  (
    'software',
    'itApprovalStatus',
    'IT approval',
    'status',
    'fixed',
    'it_approval_status',
    true,
    21,
    '[{"value":"Not submitted"},{"value":"Under review"},{"value":"Approved"},{"value":"Denied"}]'::jsonb,
    true
  ),
  (
    'software',
    'seatCount',
    'Seats',
    'number',
    'fixed',
    'seat_count',
    true,
    25,
    null,
    true
  )
on conflict (entity_type, field_key) do nothing;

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
      'seat_count', 'software_photo', 'vendor_id', 'license_term',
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
              and s.archived_at is null
          ), '[]'::jsonb)
        )
        order by e.equipment_name
      )
      from public.inventory_equipment_records_v1 e
    ), '[]'::jsonb),
    'accessories', coalesce((
      select jsonb_agg(to_jsonb(a) order by a.accessory_name)
      from public.inventory_accessory_records_v1 a
    ), '[]'::jsonb),
    'consumables', coalesce((
      select jsonb_agg(to_jsonb(c) order by c.name)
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

drop table if exists public.software_consumable_links;
drop table if exists public.software_accessory_links;
