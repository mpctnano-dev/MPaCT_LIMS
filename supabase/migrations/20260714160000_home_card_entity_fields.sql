pyenv: cannot rehash: /Users/akhilkinnera/.pyenv/shims isn't writable
-- Card-catalog home: field definitions for accessory + consumable, and
-- custom_fields validation on those tables. Equipment defs stay as tuned.

alter table public.inventory_field_definitions
  drop constraint if exists inventory_field_definitions_entity_type_check;

alter table public.inventory_field_definitions
  add constraint inventory_field_definitions_entity_type_check
  check (entity_type = any (array['equipment'::text, 'accessory'::text, 'consumable'::text]));

-- Shared typed validation for JSONB custom_fields on inventory entities.
create or replace function public.validate_custom_fields_for_entity(
  entity text,
  custom_fields jsonb
)
returns jsonb
language plpgsql
as $$
declare
  custom_key text;
  custom_value jsonb;
  expected_type text;
  fields jsonb := coalesce(custom_fields, '{}'::jsonb);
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
    select data_type
      into expected_type
      from public.inventory_field_definitions
     where entity_type = entity
       and field_key = custom_key
       and storage_kind = 'jsonb';

    if expected_type is null then
      raise exception 'Unknown % custom field: %', entity, custom_key;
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
as $$
begin
  new.custom_fields := public.validate_custom_fields_for_entity('accessory', new.custom_fields);
  return new;
end;
$$;

create or replace function public.validate_consumable_custom_fields()
returns trigger
language plpgsql
as $$
begin
  new.custom_fields := public.validate_custom_fields_for_entity('consumable', new.custom_fields);
  return new;
end;
$$;

drop trigger if exists accessories_validate_custom_fields on public.accessories;
create trigger accessories_validate_custom_fields
before insert or update of custom_fields on public.accessories
for each row execute function public.validate_accessory_custom_fields();

drop trigger if exists consumables_validate_custom_fields on public.consumables;
create trigger consumables_validate_custom_fields
before insert or update of custom_fields on public.consumables
for each row execute function public.validate_consumable_custom_fields();

insert into public.inventory_field_definitions
  (entity_type, field_key, label, data_type, storage_kind, column_name, show_on_home, display_order, is_system, options)
values
  ('accessory', 'photo', 'Photo', 'image', 'fixed', 'accessory_photo', true, 10, true, null),
  ('accessory', 'name', 'Accessory Name', 'text', 'fixed', 'accessory_name', true, 20, true, null),
  ('accessory', 'assetTag', 'Asset Tag', 'text', 'fixed', 'asset_tag', true, 30, true, null),
  ('accessory', 'status', 'Status', 'status', 'fixed', 'status', true, 40, true,
    '[{"value":"Available","color":"#007A33"},{"value":"In Use","color":"#0066B2"},{"value":"Operational","color":"#007A33"},{"value":"Stored in Crate","color":"#CF4527"},{"value":"Uncrated","color":"#00ADB5"},{"value":"Ordered","color":"#00ADB5"},{"value":"Unordered","color":"#CF4527"},{"value":"Out of Service","color":"#CF4527"}]'::jsonb),
  ('accessory', 'model', 'Model', 'text', 'fixed', 'model', true, 50, true, null),
  ('accessory', 'manufacturer', 'Manufacturer', 'text', 'fixed', 'manufacturer', true, 60, true, null),
  ('accessory', 'accessoryType', 'Accessory Type', 'text', 'fixed', 'accessory_type', false, 70, true, null),
  ('accessory', 'serialNumber', 'Serial Number', 'text', 'fixed', 'serial_number', false, 80, true, null),
  ('accessory', 'location', 'Current Physical Location', 'text', 'fixed', 'current_physical_location', false, 90, true, null),
  ('accessory', 'storageLocation', 'Storage Location', 'text', 'fixed', 'storage_location', false, 100, true, null),
  ('accessory', 'quantity', 'Quantity on Hand', 'number', 'fixed', 'quantity_on_hand', false, 110, true, null),
  ('accessory', 'unitOfMeasure', 'Unit of Measure', 'text', 'fixed', 'unit_of_measure', false, 120, true, null),
  ('accessory', 'description', 'Description', 'text', 'fixed', 'description', false, 130, true, null),
  ('accessory', 'remarks', 'Remarks / Notes', 'text', 'fixed', 'remarks_notes', false, 140, true, null),
  ('accessory', 'itemLink', 'Item Link', 'text', 'fixed', 'item_link_url', false, 150, true, null),

  ('consumable', 'photo', 'Photo', 'image', 'fixed', 'consumable_photo', true, 10, true, null),
  ('consumable', 'name', 'Name', 'text', 'fixed', 'name', true, 20, true, null),
  ('consumable', 'consumableType', 'Type', 'text', 'fixed', 'consumable_type', true, 30, true, null),
  ('consumable', 'status', 'Status', 'status', 'fixed', 'status', true, 40, true,
    '[{"value":"Available","color":"#007A33"},{"value":"In Use","color":"#0066B2"},{"value":"Low Stock","color":"#CF4527"},{"value":"Out of Stock","color":"#5B6770"},{"value":"Ordered","color":"#00ADB5"}]'::jsonb),
  ('consumable', 'quantity', 'Quantity on Hand', 'number', 'fixed', 'quantity_on_hand', true, 50, true, null),
  ('consumable', 'storageLocation', 'Storage Location', 'text', 'fixed', 'storage_location', true, 60, true, null),
  ('consumable', 'unitOfMeasure', 'Unit of Measure', 'text', 'fixed', 'unit_of_measure', false, 70, true, null),
  ('consumable', 'minimumQuantity', 'Minimum Required', 'number', 'fixed', 'minimum_required_quantity', false, 80, true, null),
  ('consumable', 'modelPartNumber', 'Model / Part Number', 'text', 'fixed', 'model_part_number', false, 90, true, null),
  ('consumable', 'description', 'Description', 'text', 'fixed', 'description', false, 100, true, null),
  ('consumable', 'expiryDate', 'Expiry Date', 'date', 'fixed', 'expiry_date', false, 110, true, null),
  ('consumable', 'seller', 'Seller', 'text', 'fixed', 'seller', false, 120, true, null),
  ('consumable', 'remarks', 'Remarks / Notes', 'text', 'fixed', 'remarks_notes', false, 130, true, null),
  ('consumable', 'itemLink', 'Item Link', 'text', 'fixed', 'item_link_url', false, 140, true, null)
on conflict (entity_type, field_key) do update
set label = excluded.label,
    data_type = excluded.data_type,
    storage_kind = excluded.storage_kind,
    column_name = excluded.column_name,
    is_system = excluded.is_system,
    options = coalesce(excluded.options, inventory_field_definitions.options),
    display_order = excluded.display_order;
-- show_on_home is not updated on conflict so editor card layouts stick
