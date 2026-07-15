begin;

select plan(25);

insert into auth.users (
  instance_id, id, aud, role, email, created_at, updated_at
) values
  (
    '00000000-0000-0000-0000-000000000000',
    '20000000-0000-0000-0000-000000000001',
    'authenticated',
    'authenticated',
    'equipment-admin@example.invalid',
    now(),
    now()
  ),
  (
    '00000000-0000-0000-0000-000000000000',
    '20000000-0000-0000-0000-000000000002',
    'authenticated',
    'authenticated',
    'equipment-viewer@example.invalid',
    now(),
    now()
  );

update public.profiles
set role = case id
  when '20000000-0000-0000-0000-000000000001' then 'admin'
  else 'viewer'
end
where id in (
  '20000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000002'
);

insert into public.staff (name)
values ('Equipment pipeline custodian');

insert into public.vendors (name)
values ('Equipment pipeline vendor');

insert into public.equipment (
  equipment_name, status, ups_requirement, samples_required, custom_fields,
  updated_at
) values (
  'Equipment pipeline test record', 'Stored', true, true, '{}'::jsonb,
  '2026-01-01 00:00:00+00'::timestamptz
), (
  'Equipment pipeline other record', 'Operational', false, false, '{}'::jsonb,
  '2026-01-01 00:00:00+00'::timestamptz
);

insert into public.equipment_financial (
  equipment_id, purchase_order, equipment_price, primary_vendor_id
)
select
  e.equipment_id,
  'PO-KEEP',
  100000.00,
  v.vendor_id
from public.equipment e
cross join public.vendors v
where e.equipment_name = 'Equipment pipeline test record'
  and v.name = 'Equipment pipeline vendor';

insert into public.equipment_maintenance (
  equipment_id, pm_schedule_frequency, additional_notes
)
select equipment_id, 'Annual', 'Keep this maintenance note'
from public.equipment
where equipment_name = 'Equipment pipeline test record';

insert into public.equipment_compliance (
  equipment_id, required_regulatory_body, required_operator_training
)
select equipment_id, 'OSHA', true
from public.equipment
where equipment_name = 'Equipment pipeline test record';

insert into public.equipment_documents (
  equipment_id, document_type, document_url
)
select equipment_id, document_type, document_url
from public.equipment
cross join (
  values
    ('safety_data_sheet', 'https://example.invalid/safety.pdf'),
    ('spec_sheet', 'https://example.invalid/spec.pdf')
) document(document_type, document_url)
where equipment_name = 'Equipment pipeline test record';

insert into public.consumables (name, custom_fields)
values
  ('Equipment pipeline consumable A', '{}'::jsonb),
  ('Equipment pipeline consumable B', '{}'::jsonb);

insert into public.accessories (accessory_name, equipment_id, custom_fields)
select accessory_name, equipment_id, '{}'::jsonb
from (
  values
    ('Equipment pipeline accessory A', null::bigint),
    ('Equipment pipeline accessory B', null::bigint),
    (
      'Equipment pipeline accessory owned elsewhere',
      (select equipment_id from public.equipment where equipment_name = 'Equipment pipeline other record')
    )
) accessory(accessory_name, equipment_id);

create temporary table equipment_write_context (
  equipment_id bigint not null,
  original_updated_at timestamptz not null,
  consumable_a_id bigint not null,
  consumable_b_id bigint not null,
  accessory_a_id bigint not null,
  accessory_b_id bigint not null,
  accessory_other_id bigint not null,
  saved_record jsonb,
  created_record jsonb
) on commit drop;

grant select, update on equipment_write_context to authenticated;

insert into equipment_write_context (
  equipment_id, original_updated_at, consumable_a_id, consumable_b_id,
  accessory_a_id, accessory_b_id, accessory_other_id
)
select
  e.equipment_id,
  e.updated_at,
  (select consumable_id from public.consumables where name = 'Equipment pipeline consumable A'),
  (select consumable_id from public.consumables where name = 'Equipment pipeline consumable B'),
  (select accessory_id from public.accessories where accessory_name = 'Equipment pipeline accessory A'),
  (select accessory_id from public.accessories where accessory_name = 'Equipment pipeline accessory B'),
  (select accessory_id from public.accessories where accessory_name = 'Equipment pipeline accessory owned elsewhere')
from public.equipment e
where e.equipment_name = 'Equipment pipeline test record';

set local role authenticated;

select set_config(
  'request.jwt.claims',
  '{"sub":"20000000-0000-0000-0000-000000000002","role":"authenticated"}',
  true
);

select throws_ok(
  $$
    select public.save_equipment_record_v1(
      (select equipment_id from equipment_write_context),
      (select original_updated_at from equipment_write_context),
      '{"status": "Operational"}'::jsonb
    )
  $$,
  '42501',
  'Administrator access required',
  'viewer cannot update equipment'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"20000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);

update equipment_write_context
set saved_record = public.save_equipment_record_v1(
  equipment_id,
  original_updated_at,
  jsonb_build_object(
    'status', 'Operational',
    'ups_requirement', false,
    'samples_required', false,
    'power_type', jsonb_build_array('120V', '208V'),
    'financial', jsonb_build_object('equipment_price', 250000.00),
    'maintenance', jsonb_build_object('next_pm_due_date', '2027-01-15'),
    'compliance', jsonb_build_object('required_operator_training', false),
    'documents', jsonb_build_object(
      'safety_data_sheet', null,
      'manual', 'https://example.invalid/manual.pdf'
    ),
    'consumable_ids', jsonb_build_array(consumable_a_id, consumable_b_id),
    'accessory_ids', jsonb_build_array(accessory_a_id, accessory_b_id)
  )
);

select is(
  (select count(*) from equipment_write_context where saved_record is not null),
  1::bigint,
  'admin update returns a canonical equipment record'
);

select is(
  (select saved_record->>'status' from equipment_write_context),
  'Operational',
  'base equipment fields are returned after save'
);

select is(
  (select saved_record->'ups_requirement' from equipment_write_context),
  'false'::jsonb,
  'false boolean values are preserved'
);

select is(
  (select saved_record->'power_type' from equipment_write_context),
  '["120V", "208V"]'::jsonb,
  'JSON equipment values keep their structure'
);

select is(
  (select (saved_record->'financial'->>'equipment_price')::numeric from equipment_write_context),
  250000.00::numeric,
  'financial numeric values are updated exactly'
);

select is(
  (select saved_record->'financial'->>'purchase_order' from equipment_write_context),
  'PO-KEEP',
  'partial financial patches preserve unchanged fields'
);

select is(
  (select saved_record->'maintenance'->>'next_pm_due_date' from equipment_write_context),
  '2027-01-15',
  'maintenance fields are updated atomically'
);

select is(
  (select saved_record->'maintenance'->>'additional_notes' from equipment_write_context),
  'Keep this maintenance note',
  'partial maintenance patches preserve unchanged fields'
);

select is(
  (select saved_record->'compliance'->'required_operator_training' from equipment_write_context),
  'false'::jsonb,
  'compliance boolean values are updated exactly'
);

select is(
  (select jsonb_array_length(saved_record->'documents') from equipment_write_context),
  2,
  'document patches can remove one URL and add another'
);

select is(
  (
    select count(*)
    from equipment_write_context test
    cross join lateral jsonb_array_elements(test.saved_record->'documents') document
    where document->>'document_type' = 'spec_sheet'
  ),
  1::bigint,
  'document patches preserve unmentioned document types'
);

select is(
  (select jsonb_array_length(saved_record->'consumables') from equipment_write_context),
  2,
  'consumable links are synchronized and returned'
);

select is(
  (select jsonb_array_length(saved_record->'accessories') from equipment_write_context),
  2,
  'accessory links are synchronized and returned'
);

select throws_ok(
  $$
    select public.save_equipment_record_v1(
      (select equipment_id from equipment_write_context),
      (select original_updated_at from equipment_write_context),
      '{"status": "Unavailable"}'::jsonb
    )
  $$,
  '40001',
  'Equipment record changed since it was loaded',
  'stale equipment updates are rejected'
);

select throws_ok(
  $$
    select public.save_equipment_record_v1(
      (select equipment_id from equipment_write_context),
      ((select saved_record->>'updated_at' from equipment_write_context))::timestamptz,
      '{"financial": {"unexpected": "value"}}'::jsonb
    )
  $$,
  '22023',
  'Unknown equipment financial fields: unexpected',
  'unknown nested fields are rejected'
);

select throws_ok(
  $$
    select public.save_equipment_record_v1(
      (select equipment_id from equipment_write_context),
      ((select saved_record->>'updated_at' from equipment_write_context))::timestamptz,
      '{"consumable_ids": [9223372036854775807]}'::jsonb
    )
  $$,
  '23503',
  'One or more linked consumable records do not exist',
  'unknown consumable links are rejected'
);

select throws_ok(
  $$
    select public.save_equipment_record_v1(
      (select equipment_id from equipment_write_context),
      ((select saved_record->>'updated_at' from equipment_write_context))::timestamptz,
      jsonb_build_object(
        'accessory_ids',
        jsonb_build_array((select accessory_other_id from equipment_write_context))
      )
    )
  $$,
  '23505',
  'One or more accessories belong to another equipment record',
  'equipment saves cannot silently reassign another record''s accessory'
);

update equipment_write_context
set created_record = public.save_equipment_record_v1(
  null,
  null,
  '{
    "equipment_name": "Equipment pipeline created record",
    "status": "Ordered",
    "financial": {"equipment_price": 1234.50},
    "documents": {"manual": "https://example.invalid/new-manual.pdf"}
  }'::jsonb
);

select ok(
  (select (created_record->>'equipment_id')::bigint > 0 from equipment_write_context),
  'admin can create an equipment record'
);

select is(
  (select (created_record->'financial'->>'equipment_price')::numeric from equipment_write_context),
  1234.50::numeric,
  'equipment creation includes nested financial data'
);

reset role;

select is(
  (
    select count(*)
    from public.inventory_change_log log
    join equipment_write_context test
      on test.equipment_id = log.entity_id
    where log.entity_type = 'equipment'
      and log.action = 'update'
  ),
  1::bigint,
  'successful equipment updates are audited once'
);

select is(
  (
    select count(*)
    from public.inventory_change_log log
    join equipment_write_context test
      on (test.created_record->>'equipment_id')::bigint = log.entity_id
    where log.entity_type = 'equipment'
      and log.action = 'create'
  ),
  1::bigint,
  'equipment creation is audited once'
);

select ok(
  not has_table_privilege('authenticated', 'public.inventory_change_log', 'SELECT'),
  'authenticated clients cannot read the audit table directly'
);

select ok(
  not has_function_privilege(
    'anon',
    'public.save_equipment_record_v1(bigint,timestamptz,jsonb)'::regprocedure,
    'EXECUTE'
  ),
  'anonymous clients cannot execute the equipment write function'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.save_equipment_record_v1(bigint,timestamptz,jsonb)'::regprocedure,
    'EXECUTE'
  ),
  'authenticated clients can reach the capability-gated equipment write function'
);

select * from finish();

rollback;
