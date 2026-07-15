create or replace function public.save_consumable_record_v1(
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
  input public.consumables%rowtype;
  current_updated_at timestamptz;
  linked_equipment_ids bigint[];
  requested_equipment_count integer;
  existing_equipment_count integer;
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
      'consumable_photo', 'name', 'description', 'consumable_type',
      'model_part_number', 'equipment_asset_id', 'team', 'unit_cost',
      'total_cost', 'vendor_id', 'campus', 'storage_location', 'custodian_id',
      'quantity_on_hand', 'minimum_required_quantity', 'unit_of_measure',
      'expiry_date', 'seller', 'funding_source', 'status', 'item_link_url',
      'remarks_notes', 'custom_fields', 'equipment_ids'
    ],
    'consumable'
  );

  input := jsonb_populate_record(null::public.consumables, p_patch);

  if p_patch ? 'name' and nullif(btrim(input.name), '') is null then
    raise exception 'Consumable name is required' using errcode = '22023';
  end if;

  if p_patch ? 'name' and char_length(btrim(input.name)) > 250 then
    raise exception 'Consumable name must be 250 characters or fewer' using errcode = '22023';
  end if;

  if p_id is null then
    if not (p_patch ? 'name') then
      raise exception 'Consumable name is required' using errcode = '22023';
    end if;

    insert into public.consumables (
      consumable_photo, name, description, consumable_type, model_part_number,
      equipment_asset_id, team, unit_cost, total_cost, vendor_id, campus,
      storage_location, custodian_id, quantity_on_hand,
      minimum_required_quantity, unit_of_measure, expiry_date, seller,
      funding_source, status, item_link_url, remarks_notes, custom_fields
    ) values (
      input.consumable_photo, btrim(input.name), input.description,
      input.consumable_type, input.model_part_number, input.equipment_asset_id,
      input.team, input.unit_cost, input.total_cost, input.vendor_id, input.campus,
      input.storage_location, input.custodian_id, input.quantity_on_hand,
      input.minimum_required_quantity, input.unit_of_measure, input.expiry_date,
      input.seller, input.funding_source, input.status, input.item_link_url,
      input.remarks_notes, coalesce(input.custom_fields, '{}'::jsonb)
    )
    returning consumable_id into saved_id;

    change_action := 'create';
  else
    if p_expected_updated_at is null then
      raise exception 'Expected updated_at is required' using errcode = '22023';
    end if;

    select to_jsonb(c), c.updated_at
      into before_record, current_updated_at
      from public.consumables c
     where c.consumable_id = p_id
     for update;

    if not found then
      raise exception 'Consumable record not found' using errcode = 'P0002';
    end if;

    if current_updated_at is distinct from p_expected_updated_at then
      raise exception 'Consumable record changed since it was loaded' using errcode = '40001';
    end if;

    update public.consumables c
       set consumable_photo = case when p_patch ? 'consumable_photo' then input.consumable_photo else c.consumable_photo end,
           name = case when p_patch ? 'name' then btrim(input.name) else c.name end,
           description = case when p_patch ? 'description' then input.description else c.description end,
           consumable_type = case when p_patch ? 'consumable_type' then input.consumable_type else c.consumable_type end,
           model_part_number = case when p_patch ? 'model_part_number' then input.model_part_number else c.model_part_number end,
           equipment_asset_id = case when p_patch ? 'equipment_asset_id' then input.equipment_asset_id else c.equipment_asset_id end,
           team = case when p_patch ? 'team' then input.team else c.team end,
           unit_cost = case when p_patch ? 'unit_cost' then input.unit_cost else c.unit_cost end,
           total_cost = case when p_patch ? 'total_cost' then input.total_cost else c.total_cost end,
           vendor_id = case when p_patch ? 'vendor_id' then input.vendor_id else c.vendor_id end,
           campus = case when p_patch ? 'campus' then input.campus else c.campus end,
           storage_location = case when p_patch ? 'storage_location' then input.storage_location else c.storage_location end,
           custodian_id = case when p_patch ? 'custodian_id' then input.custodian_id else c.custodian_id end,
           quantity_on_hand = case when p_patch ? 'quantity_on_hand' then input.quantity_on_hand else c.quantity_on_hand end,
           minimum_required_quantity = case when p_patch ? 'minimum_required_quantity' then input.minimum_required_quantity else c.minimum_required_quantity end,
           unit_of_measure = case when p_patch ? 'unit_of_measure' then input.unit_of_measure else c.unit_of_measure end,
           expiry_date = case when p_patch ? 'expiry_date' then input.expiry_date else c.expiry_date end,
           seller = case when p_patch ? 'seller' then input.seller else c.seller end,
           funding_source = case when p_patch ? 'funding_source' then input.funding_source else c.funding_source end,
           status = case when p_patch ? 'status' then input.status else c.status end,
           item_link_url = case when p_patch ? 'item_link_url' then input.item_link_url else c.item_link_url end,
           remarks_notes = case when p_patch ? 'remarks_notes' then input.remarks_notes else c.remarks_notes end,
           custom_fields = case when p_patch ? 'custom_fields' then coalesce(input.custom_fields, '{}'::jsonb) else c.custom_fields end
     where c.consumable_id = p_id
    returning c.consumable_id into saved_id;

    change_action := 'update';
  end if;

  if p_patch ? 'equipment_ids' then
    if jsonb_typeof(p_patch->'equipment_ids') <> 'array' then
      raise exception 'equipment_ids must be an array' using errcode = '22023';
    end if;

    if jsonb_array_length(p_patch->'equipment_ids') > 1000 then
      raise exception 'equipment_ids cannot contain more than 1000 values' using errcode = '22023';
    end if;

    if exists (
      select 1
      from jsonb_array_elements(p_patch->'equipment_ids') value
      where jsonb_typeof(value) not in ('number', 'string')
         or trim(both '"' from value::text) !~ '^[1-9][0-9]*$'
    ) then
      raise exception 'equipment_ids must contain positive integer IDs' using errcode = '22023';
    end if;

    select coalesce(array_agg(distinct value::bigint), '{}'::bigint[]), count(distinct value::bigint)
      into linked_equipment_ids, requested_equipment_count
      from jsonb_array_elements_text(p_patch->'equipment_ids') value;

    select count(*)
      into existing_equipment_count
      from public.equipment e
     where e.equipment_id = any (linked_equipment_ids);

    if existing_equipment_count <> requested_equipment_count then
      raise exception 'One or more linked equipment records do not exist' using errcode = '23503';
    end if;

    delete from public.equipment_consumables ec
     where ec.consumable_id = saved_id
       and not (ec.equipment_id = any (linked_equipment_ids));

    insert into public.equipment_consumables (equipment_id, consumable_id)
    select equipment_id, saved_id
      from unnest(linked_equipment_ids) equipment_id
    on conflict (equipment_id, consumable_id) do nothing;
  end if;

  select to_jsonb(v)
    into after_record
    from public.inventory_consumable_records_v1 v
   where v.consumable_id = saved_id;

  insert into public.inventory_change_log (
    entity_type, entity_id, action, changed_by, before_record, after_record
  ) values (
    'consumable', saved_id, change_action, (select auth.uid()), before_record, after_record
  );

  return after_record;
end;
$$;

revoke all on function public.save_consumable_record_v1(bigint, timestamptz, jsonb)
  from public, anon;
grant execute on function public.save_consumable_record_v1(bigint, timestamptz, jsonb)
  to authenticated;
