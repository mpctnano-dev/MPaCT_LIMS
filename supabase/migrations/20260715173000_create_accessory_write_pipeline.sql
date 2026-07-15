create or replace function private.assert_inventory_patch(
  p_patch jsonb,
  p_allowed_keys text[],
  p_context text
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  unexpected_keys text[];
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception '% patch must be a JSON object', p_context using errcode = '22023';
  end if;

  if p_patch = '{}'::jsonb then
    raise exception '% patch must contain at least one field', p_context using errcode = '22023';
  end if;

  if octet_length(p_patch::text) > 131072 then
    raise exception '% patch exceeds the 128 KiB limit', p_context using errcode = '22023';
  end if;

  select array_agg(key order by key)
    into unexpected_keys
    from jsonb_object_keys(p_patch) key
   where not (key = any (p_allowed_keys));

  if unexpected_keys is not null then
    raise exception 'Unknown % fields: %', p_context, array_to_string(unexpected_keys, ', ')
      using errcode = '22023';
  end if;
end;
$$;

revoke all on function private.assert_inventory_patch(jsonb, text[], text)
  from public, anon, authenticated;

create or replace function public.save_accessory_record_v1(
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
  input public.accessories%rowtype;
  current_updated_at timestamptz;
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
      'accessory_photo', 'accessory_name', 'equipment_id', 'asset_tag', 'status',
      'manufacturer', 'model', 'accessory_type', 'serial_number',
      'current_physical_location', 'department_college_owner', 'current_owner_id',
      'custodian_id', 'team', 'campus', 'storage_location', 'unit_cost',
      'total_cost', 'quantity_on_hand', 'unit_of_measure', 'vendor_id',
      'funding_source', 'item_link_url', 'description', 'remarks_notes',
      'custom_fields'
    ],
    'accessory'
  );

  input := jsonb_populate_record(null::public.accessories, p_patch);

  if p_patch ? 'accessory_name' and nullif(btrim(input.accessory_name), '') is null then
    raise exception 'Accessory name is required' using errcode = '22023';
  end if;

  if p_patch ? 'accessory_name' and char_length(btrim(input.accessory_name)) > 250 then
    raise exception 'Accessory name must be 250 characters or fewer' using errcode = '22023';
  end if;

  if p_id is null then
    if not (p_patch ? 'accessory_name') then
      raise exception 'Accessory name is required' using errcode = '22023';
    end if;

    insert into public.accessories (
      accessory_photo, accessory_name, equipment_id, asset_tag, status,
      manufacturer, model, accessory_type, serial_number,
      current_physical_location, department_college_owner, current_owner_id,
      custodian_id, team, campus, storage_location, unit_cost, total_cost,
      quantity_on_hand, unit_of_measure, vendor_id, funding_source,
      item_link_url, description, remarks_notes, custom_fields
    ) values (
      input.accessory_photo, btrim(input.accessory_name), input.equipment_id,
      input.asset_tag, input.status, input.manufacturer, input.model,
      input.accessory_type, input.serial_number, input.current_physical_location,
      input.department_college_owner, input.current_owner_id, input.custodian_id,
      input.team, input.campus, input.storage_location, input.unit_cost,
      input.total_cost, input.quantity_on_hand, input.unit_of_measure,
      input.vendor_id, input.funding_source, input.item_link_url,
      input.description, input.remarks_notes, coalesce(input.custom_fields, '{}'::jsonb)
    )
    returning accessory_id into saved_id;

    change_action := 'create';
  else
    if p_expected_updated_at is null then
      raise exception 'Expected updated_at is required' using errcode = '22023';
    end if;

    select to_jsonb(a), a.updated_at
      into before_record, current_updated_at
      from public.accessories a
     where a.accessory_id = p_id
     for update;

    if not found then
      raise exception 'Accessory record not found' using errcode = 'P0002';
    end if;

    if current_updated_at is distinct from p_expected_updated_at then
      raise exception 'Accessory record changed since it was loaded' using errcode = '40001';
    end if;

    update public.accessories a
       set accessory_photo = case when p_patch ? 'accessory_photo' then input.accessory_photo else a.accessory_photo end,
           accessory_name = case when p_patch ? 'accessory_name' then btrim(input.accessory_name) else a.accessory_name end,
           equipment_id = case when p_patch ? 'equipment_id' then input.equipment_id else a.equipment_id end,
           asset_tag = case when p_patch ? 'asset_tag' then input.asset_tag else a.asset_tag end,
           status = case when p_patch ? 'status' then input.status else a.status end,
           manufacturer = case when p_patch ? 'manufacturer' then input.manufacturer else a.manufacturer end,
           model = case when p_patch ? 'model' then input.model else a.model end,
           accessory_type = case when p_patch ? 'accessory_type' then input.accessory_type else a.accessory_type end,
           serial_number = case when p_patch ? 'serial_number' then input.serial_number else a.serial_number end,
           current_physical_location = case when p_patch ? 'current_physical_location' then input.current_physical_location else a.current_physical_location end,
           department_college_owner = case when p_patch ? 'department_college_owner' then input.department_college_owner else a.department_college_owner end,
           current_owner_id = case when p_patch ? 'current_owner_id' then input.current_owner_id else a.current_owner_id end,
           custodian_id = case when p_patch ? 'custodian_id' then input.custodian_id else a.custodian_id end,
           team = case when p_patch ? 'team' then input.team else a.team end,
           campus = case when p_patch ? 'campus' then input.campus else a.campus end,
           storage_location = case when p_patch ? 'storage_location' then input.storage_location else a.storage_location end,
           unit_cost = case when p_patch ? 'unit_cost' then input.unit_cost else a.unit_cost end,
           total_cost = case when p_patch ? 'total_cost' then input.total_cost else a.total_cost end,
           quantity_on_hand = case when p_patch ? 'quantity_on_hand' then input.quantity_on_hand else a.quantity_on_hand end,
           unit_of_measure = case when p_patch ? 'unit_of_measure' then input.unit_of_measure else a.unit_of_measure end,
           vendor_id = case when p_patch ? 'vendor_id' then input.vendor_id else a.vendor_id end,
           funding_source = case when p_patch ? 'funding_source' then input.funding_source else a.funding_source end,
           item_link_url = case when p_patch ? 'item_link_url' then input.item_link_url else a.item_link_url end,
           description = case when p_patch ? 'description' then input.description else a.description end,
           remarks_notes = case when p_patch ? 'remarks_notes' then input.remarks_notes else a.remarks_notes end,
           custom_fields = case when p_patch ? 'custom_fields' then coalesce(input.custom_fields, '{}'::jsonb) else a.custom_fields end
     where a.accessory_id = p_id
    returning a.accessory_id into saved_id;

    change_action := 'update';
  end if;

  select to_jsonb(v)
    into after_record
    from public.inventory_accessory_records_v1 v
   where v.accessory_id = saved_id;

  insert into public.inventory_change_log (
    entity_type, entity_id, action, changed_by, before_record, after_record
  ) values (
    'accessory', saved_id, change_action, (select auth.uid()), before_record, after_record
  );

  return after_record;
end;
$$;

revoke all on function public.save_accessory_record_v1(bigint, timestamptz, jsonb)
  from public, anon;
grant execute on function public.save_accessory_record_v1(bigint, timestamptz, jsonb)
  to authenticated;
