begin;

select plan(13);

insert into auth.users (
  instance_id, id, aud, role, email, created_at, updated_at
) values
  (
    '00000000-0000-0000-0000-000000000000',
    '10000000-0000-0000-0000-000000000001',
    'authenticated',
    'authenticated',
    'inventory-admin@example.invalid',
    now(),
    now()
  ),
  (
    '00000000-0000-0000-0000-000000000000',
    '10000000-0000-0000-0000-000000000002',
    'authenticated',
    'authenticated',
    'inventory-viewer@example.invalid',
    now(),
    now()
  );

update public.profiles
set role = case id
  when '10000000-0000-0000-0000-000000000001' then 'admin'
  else 'viewer'
end
where id in (
  '10000000-0000-0000-0000-000000000001',
  '10000000-0000-0000-0000-000000000002'
);

create temporary table consumable_write_context (
  consumable_id bigint not null,
  equipment_id bigint not null,
  original_updated_at timestamptz not null,
  saved_record jsonb
) on commit drop;

grant select, update on consumable_write_context to authenticated;

with inserted_equipment as (
  insert into public.equipment (equipment_name, status, custom_fields)
  values ('Consumable pipeline test equipment', 'Operational', '{}'::jsonb)
  returning equipment_id
), inserted_consumable as (
  insert into public.consumables (
    name, quantity_on_hand, minimum_required_quantity, unit_cost, total_cost,
    custom_fields, updated_at
  ) values (
    'Consumable pipeline test record', 1.00, 1.00, 1.00, 1.00, '{}'::jsonb,
    '2026-01-01 00:00:00+00'::timestamptz
  )
  returning consumable_id, updated_at
)
insert into consumable_write_context (
  consumable_id, equipment_id, original_updated_at
)
select c.consumable_id, e.equipment_id, c.updated_at
from inserted_consumable c
cross join inserted_equipment e;

set local role authenticated;

select set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated"}',
  true
);

select throws_ok(
  $$
    select public.save_consumable_record_v1(
      (select consumable_id from consumable_write_context),
      (select original_updated_at from consumable_write_context),
      '{"quantity_on_hand": 2.00}'::jsonb
    )
  $$,
  '42501',
  'Administrator access required',
  'viewer cannot update a consumable'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);

update consumable_write_context
set saved_record = public.save_consumable_record_v1(
  consumable_id,
  original_updated_at,
  jsonb_build_object(
    'quantity_on_hand', 7.25,
    'minimum_required_quantity', 3.50,
    'unit_cost', 12.50,
    'total_cost', 91.75,
    'equipment_ids', jsonb_build_array(equipment_id)
  )
);

select is(
  (select count(*) from consumable_write_context where saved_record is not null),
  1::bigint,
  'admin update returns a canonical record'
);

select is(
  (select saved_record->>'quantity_on_hand' from consumable_write_context),
  '7.25',
  'quantity keeps its exact numeric value'
);

select is(
  (select saved_record->>'minimum_required_quantity' from consumable_write_context),
  '3.50',
  'minimum quantity remains independent'
);

select is(
  (select saved_record->>'unit_cost' from consumable_write_context),
  '12.50',
  'unit cost keeps its exact numeric value'
);

select is(
  (select saved_record->>'total_cost' from consumable_write_context),
  '91.75',
  'total cost remains independent from quantity and unit cost'
);

select is(
  (select jsonb_array_length(saved_record->'equipment') from consumable_write_context),
  1,
  'equipment links are synchronized and returned'
);

select throws_ok(
  $$
    select public.save_consumable_record_v1(
      (select consumable_id from consumable_write_context),
      (select original_updated_at from consumable_write_context),
      '{"status": "Available"}'::jsonb
    )
  $$,
  '40001',
  'Consumable record changed since it was loaded',
  'stale updates are rejected'
);

select throws_ok(
  $$
    select public.save_consumable_record_v1(
      (select consumable_id from consumable_write_context),
      ((select saved_record->>'updated_at' from consumable_write_context))::timestamptz,
      '{"equipment_ids": [9223372036854775807]}'::jsonb
    )
  $$,
  '23503',
  'One or more linked equipment records do not exist',
  'unknown equipment links are rejected'
);

reset role;

select is(
  (
    select count(*)
    from public.inventory_change_log log
    join consumable_write_context test
      on test.consumable_id = log.entity_id
    where log.entity_type = 'consumable'
      and log.action = 'update'
  ),
  1::bigint,
  'successful updates are audited once'
);

select ok(
  not has_table_privilege('authenticated', 'public.inventory_change_log', 'SELECT'),
  'authenticated clients cannot read the audit table directly'
);

select ok(
  not has_function_privilege(
    'anon',
    'public.save_consumable_record_v1(bigint,timestamptz,jsonb)'::regprocedure,
    'EXECUTE'
  ),
  'anonymous clients cannot execute the write function'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.save_consumable_record_v1(bigint,timestamptz,jsonb)'::regprocedure,
    'EXECUTE'
  ),
  'authenticated clients can reach the capability-gated write function'
);

select * from finish();

rollback;
