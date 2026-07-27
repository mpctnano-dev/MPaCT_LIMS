begin;

create or replace function pg_temp.assert_true(
  condition boolean,
  failure_message text
)
returns text
language plpgsql
as $$
begin
  if condition is not true then
    raise exception '%', failure_message;
  end if;
  return failure_message;
end;
$$;

insert into auth.users (
  instance_id, id, aud, role, email, created_at, updated_at
) values (
  '00000000-0000-0000-0000-000000000000',
  '50000000-0000-0000-0000-000000000001',
  'authenticated',
  'authenticated',
  'field-roundtrip-editor@example.invalid',
  now(),
  now()
);

update public.profiles
set role = 'editor'
where id = '50000000-0000-0000-0000-000000000001';

insert into public.inventory_field_definitions (
  entity_type, field_key, label, data_type, storage_kind, display_order, created_by
) values
  (
    'equipment', 'roundTripEquipment', 'Round trip equipment',
    'text', 'jsonb', 9001, '50000000-0000-0000-0000-000000000001'
  ),
  (
    'accessory', 'roundTripAccessory', 'Round trip accessory',
    'text', 'jsonb', 9002, '50000000-0000-0000-0000-000000000001'
  ),
  (
    'consumable', 'roundTripConsumable', 'Round trip consumable',
    'text', 'jsonb', 9003, '50000000-0000-0000-0000-000000000001'
  );

insert into public.staff (name) values ('Field roundtrip staff');
insert into public.vendors (name) values ('Field roundtrip vendor');

create temporary table inventory_field_roundtrip_context (
  staff_id bigint not null,
  vendor_id bigint not null,
  equipment_record jsonb,
  accessory_record jsonb,
  consumable_record jsonb
) on commit drop;

insert into inventory_field_roundtrip_context (staff_id, vendor_id)
select
  (select staff_id from public.staff where name = 'Field roundtrip staff'),
  (select vendor_id from public.vendors where name = 'Field roundtrip vendor');

grant select, update on inventory_field_roundtrip_context to authenticated;

set local role authenticated;

select set_config(
  'request.jwt.claims',
  '{"sub":"50000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);

update inventory_field_roundtrip_context
set equipment_record = public.save_equipment_record_v1(
  null,
  null,
  '{"equipment_name":"Field roundtrip equipment","status":"Ordered"}'::jsonb
);

update inventory_field_roundtrip_context
set accessory_record = public.save_accessory_record_v1(
  null,
  null,
  jsonb_build_object(
    'accessory_name', 'Field roundtrip accessory',
    'equipment_id', (equipment_record ->> 'equipment_id')::bigint,
    'asset_tag', 'ACC-RT-01',
    'status', 'Available',
    'manufacturer', 'Accessory maker',
    'model', 'Accessory model',
    'accessory_type', 'Fixture',
    'serial_number', 'ACC-SERIAL-01',
    'description', 'Accessory description',
    'current_physical_location', 'Accessory room',
    'department_college_owner', 'MPaCT',
    'current_owner_id', staff_id,
    'custodian_id', staff_id,
    'team', 'Nano team',
    'campus', 'Mountain',
    'storage_location', 'Accessory cabinet',
    'quantity_on_hand', 7.25,
    'unit_of_measure', 'each',
    'unit_cost', 12.34,
    'total_cost', 98.76,
    'vendor_id', vendor_id,
    'funding_source', 'Accessory grant',
    'item_link_url', 'https://example.invalid/accessory',
    'remarks_notes', 'Accessory notes',
    'custom_fields', jsonb_build_object('roundTripAccessory', 'accessory custom')
  )
);

update inventory_field_roundtrip_context
set consumable_record = public.save_consumable_record_v1(
  null,
  null,
  jsonb_build_object(
    'name', 'Field roundtrip consumable',
    'consumable_type', 'Chemical',
    'model_part_number', 'CON-RT-01',
    'status', 'Available',
    'description', 'Consumable description',
    'equipment_asset_id', 'EQ-RT-01',
    'team', 'Nano team',
    'campus', 'Mountain',
    'storage_location', 'Consumable cabinet',
    'custodian_id', staff_id,
    'quantity_on_hand', 3.75,
    'minimum_required_quantity', 1.25,
    'unit_of_measure', 'liters',
    'expiry_date', '2028-06-30',
    'unit_cost', 23.45,
    'total_cost', 87.94,
    'vendor_id', vendor_id,
    'seller', 'Consumable seller',
    'funding_source', 'Consumable grant',
    'item_link_url', 'https://example.invalid/consumable',
    'remarks_notes', 'Consumable notes',
    'custom_fields', jsonb_build_object('roundTripConsumable', 'consumable custom'),
    'equipment_ids', jsonb_build_array((equipment_record ->> 'equipment_id')::bigint)
  )
);

update inventory_field_roundtrip_context
set equipment_record = public.save_equipment_record_v1(
  (equipment_record ->> 'equipment_id')::bigint,
  (equipment_record ->> 'updated_at')::timestamptz,
  jsonb_build_object(
    'equipment_name', 'Field roundtrip equipment',
    'asset_tag', 'EQ-RT-01',
    'status', 'Operational',
    'equipment_type', 'Microscope',
    'manufacturer', 'Equipment maker',
    'model', 'Equipment model',
    'serial_number', 'EQ-SERIAL-01',
    'equipment_description', 'Equipment description',
    'current_physical_location', 'Equipment room',
    'department_college_owner', 'MPaCT',
    'current_owner_id', staff_id,
    'custodian_id', staff_id,
    'lab_director_id', staff_id,
    'technician_id', staff_id,
    'physical_dimensions', '1 x 2 x 3 m',
    'specialized_tables_benches', 'Vibration-isolated bench',
    'equipment_weight', '120 kg',
    'power_type', jsonb_build_array('120V', '208V'),
    'ups_requirement', true,
    'cleanroom_classification_required', false,
    'humidity', '40-50%',
    'temperature_range', '20-24 C',
    'vibration_table_needs', 'Active isolation',
    'noise_level', '45 dBA',
    'samples_required', true,
    'installation_type', 'vendor',
    'installation_status', 'Complete',
    'installation_notes', 'Installation notes',
    'loan_status', 'Owned',
    'date_of_training_scheduled', '2027-09-15',
    'additional_requirements', 'Additional requirements',
    'custom_fields', jsonb_build_object('roundTripEquipment', 'equipment custom'),
    'financial', jsonb_build_object(
      'purchase_order', 'PO-RT-01',
      'date_po_placed', '2027-01-15',
      'actual_delivery_date', '2027-03-15',
      'equipment_price', 123456.78,
      'funding_source_type', 'Grant',
      'primary_vendor_id', vendor_id,
      'warranty_expiration_date', '2030-03-15',
      'quotation', 'https://example.invalid/quotation',
      'associated_project_or_grant', 'Project RT'
    ),
    'maintenance', jsonb_build_object(
      'pm_schedule_frequency', 'Quarterly',
      'last_pm_completed_date', '2027-04-01',
      'next_pm_due_date', '2027-07-01',
      'last_calibration_date', '2027-04-02',
      'next_calibration_due_date', '2028-04-02',
      'additional_notes', 'Maintenance notes'
    ),
    'compliance', jsonb_build_object(
      'required_regulatory_body', 'OSHA',
      'safety_inspection_date', '2027-04-03',
      'next_inspection_due_date', '2028-04-03',
      'license_expiration_date', '2029-04-03',
      'required_operator_training', true
    ),
    'documents', jsonb_build_object(
      'safety_data_sheet', 'https://example.invalid/safety',
      'manual', 'https://example.invalid/manual',
      'spec_sheet', 'https://example.invalid/specification',
      'installation_docs', 'https://example.invalid/installation'
    ),
    'consumable_ids', jsonb_build_array((consumable_record ->> 'consumable_id')::bigint),
    'accessory_ids', jsonb_build_array((accessory_record ->> 'accessory_id')::bigint)
  )
);

select pg_temp.assert_true(
  (select equipment_record from inventory_field_roundtrip_context) @> '{
    "equipment_name": "Field roundtrip equipment",
    "asset_tag": "EQ-RT-01",
    "status": "Operational",
    "equipment_type": "Microscope",
    "manufacturer": "Equipment maker",
    "model": "Equipment model",
    "serial_number": "EQ-SERIAL-01",
    "equipment_description": "Equipment description",
    "current_physical_location": "Equipment room",
    "department_college_owner": "MPaCT",
    "physical_dimensions": "1 x 2 x 3 m",
    "specialized_tables_benches": "Vibration-isolated bench",
    "equipment_weight": "120 kg",
    "power_type": ["120V", "208V"],
    "ups_requirement": true,
    "cleanroom_classification_required": false,
    "humidity": "40-50%",
    "temperature_range": "20-24 C",
    "vibration_table_needs": "Active isolation",
    "noise_level": "45 dBA",
    "samples_required": true,
    "installation_type": "vendor",
    "installation_status": "Complete",
    "installation_notes": "Installation notes",
    "loan_status": "Owned",
    "date_of_training_scheduled": "2027-09-15",
    "additional_requirements": "Additional requirements",
    "custom_fields": {"roundTripEquipment": "equipment custom"},
    "financial": {
      "purchase_order": "PO-RT-01",
      "date_po_placed": "2027-01-15",
      "actual_delivery_date": "2027-03-15",
      "equipment_price": 123456.78,
      "funding_source_type": "Grant",
      "warranty_expiration_date": "2030-03-15",
      "quotation": "https://example.invalid/quotation",
      "associated_project_or_grant": "Project RT"
    },
    "maintenance": {
      "pm_schedule_frequency": "Quarterly",
      "last_pm_completed_date": "2027-04-01",
      "next_pm_due_date": "2027-07-01",
      "last_calibration_date": "2027-04-02",
      "next_calibration_due_date": "2028-04-02",
      "additional_notes": "Maintenance notes"
    },
    "compliance": {
      "required_regulatory_body": "OSHA",
      "safety_inspection_date": "2027-04-03",
      "next_inspection_due_date": "2028-04-03",
      "license_expiration_date": "2029-04-03",
      "required_operator_training": true
    }
  }'::jsonb,
  'every editable equipment scalar and nested field survives a database roundtrip'
);

select pg_temp.assert_true(
  (
    select
      (equipment_record ->> 'current_owner_id')::bigint = staff_id
      and (equipment_record ->> 'custodian_id')::bigint = staff_id
      and (equipment_record ->> 'lab_director_id')::bigint = staff_id
      and (equipment_record ->> 'technician_id')::bigint = staff_id
      and (equipment_record -> 'financial' ->> 'primary_vendor_id')::bigint = vendor_id
    from inventory_field_roundtrip_context
  ),
  'all equipment staff and vendor relationships survive the database roundtrip'
);

select pg_temp.assert_true(
  (
    select jsonb_array_length(equipment_record -> 'documents')
      + jsonb_array_length(equipment_record -> 'consumables')
      + jsonb_array_length(equipment_record -> 'accessories')
    from inventory_field_roundtrip_context
  ) = 6,
  'all document and related inventory selections survive the database roundtrip'
);

select pg_temp.assert_true(
  (select accessory_record from inventory_field_roundtrip_context) @> '{
    "accessory_name": "Field roundtrip accessory",
    "asset_tag": "ACC-RT-01",
    "status": "Available",
    "manufacturer": "Accessory maker",
    "model": "Accessory model",
    "accessory_type": "Fixture",
    "serial_number": "ACC-SERIAL-01",
    "description": "Accessory description",
    "current_physical_location": "Accessory room",
    "department_college_owner": "MPaCT",
    "team": "Nano team",
    "campus": "Mountain",
    "storage_location": "Accessory cabinet",
    "quantity_on_hand": 7.25,
    "unit_of_measure": "each",
    "unit_cost": 12.34,
    "total_cost": 98.76,
    "funding_source": "Accessory grant",
    "item_link_url": "https://example.invalid/accessory",
    "remarks_notes": "Accessory notes",
    "custom_fields": {"roundTripAccessory": "accessory custom"}
  }'::jsonb,
  'every editable accessory field survives a database roundtrip'
);

select pg_temp.assert_true(
  (
    select
      (accessory_record ->> 'equipment_id')::bigint
        = (equipment_record ->> 'equipment_id')::bigint
      and (accessory_record ->> 'current_owner_id')::bigint = staff_id
      and (accessory_record ->> 'custodian_id')::bigint = staff_id
      and (accessory_record ->> 'vendor_id')::bigint = vendor_id
    from inventory_field_roundtrip_context
  ),
  'all accessory relationships survive the database roundtrip'
);

select pg_temp.assert_true(
  (select consumable_record from inventory_field_roundtrip_context) @> '{
    "name": "Field roundtrip consumable",
    "consumable_type": "Chemical",
    "model_part_number": "CON-RT-01",
    "status": "Available",
    "description": "Consumable description",
    "equipment_asset_id": "EQ-RT-01",
    "team": "Nano team",
    "campus": "Mountain",
    "storage_location": "Consumable cabinet",
    "quantity_on_hand": 3.75,
    "minimum_required_quantity": 1.25,
    "unit_of_measure": "liters",
    "expiry_date": "2028-06-30",
    "unit_cost": 23.45,
    "total_cost": 87.94,
    "seller": "Consumable seller",
    "funding_source": "Consumable grant",
    "item_link_url": "https://example.invalid/consumable",
    "remarks_notes": "Consumable notes",
    "custom_fields": {"roundTripConsumable": "consumable custom"}
  }'::jsonb,
  'every editable consumable field survives a database roundtrip'
);

select pg_temp.assert_true(
  (
    select
      (consumable_record ->> 'custodian_id')::bigint = staff_id
      and (consumable_record ->> 'vendor_id')::bigint = vendor_id
      and jsonb_array_length(consumable_record -> 'equipment') = 1
    from inventory_field_roundtrip_context
  ),
  'all consumable relationships survive the database roundtrip'
);

select jsonb_build_object(
  'status', 'passed',
  'assertions', 7,
  'scope', 'all editable inventory fields and relationships'
) as audit_result;

rollback;
