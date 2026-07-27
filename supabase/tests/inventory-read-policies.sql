begin;

select plan(23);

insert into auth.users (
  instance_id, id, aud, role, email, created_at, updated_at
) values
  (
    '00000000-0000-0000-0000-000000000000',
    '40000000-0000-0000-0000-000000000001',
    'authenticated',
    'authenticated',
    'read-policy-viewer@example.invalid',
    now(),
    now()
  ),
  (
    '00000000-0000-0000-0000-000000000000',
    '40000000-0000-0000-0000-000000000002',
    'authenticated',
    'authenticated',
    'read-policy-inactive@example.invalid',
    now(),
    now()
  ),
  (
    '00000000-0000-0000-0000-000000000000',
    '40000000-0000-0000-0000-000000000003',
    'authenticated',
    'authenticated',
    'read-policy-editor@example.invalid',
    now(),
    now()
  ),
  (
    '00000000-0000-0000-0000-000000000000',
    '40000000-0000-0000-0000-000000000004',
    'authenticated',
    'authenticated',
    'read-policy-admin@example.invalid',
    now(),
    now()
  );

update public.profiles
set role = case id
      when '40000000-0000-0000-0000-000000000003' then 'editor'
      when '40000000-0000-0000-0000-000000000004' then 'admin'
      else 'viewer'
    end,
    is_active = (id = '40000000-0000-0000-0000-000000000001')
      or id in (
        '40000000-0000-0000-0000-000000000003',
        '40000000-0000-0000-0000-000000000004'
      )
where id in (
  '40000000-0000-0000-0000-000000000001',
  '40000000-0000-0000-0000-000000000002',
  '40000000-0000-0000-0000-000000000003',
  '40000000-0000-0000-0000-000000000004'
);

insert into public.equipment (
  equipment_name, status, custom_fields
) values (
  'Read policy equipment', 'Operational', '{}'::jsonb
);

insert into public.equipment_maintenance (equipment_id, pm_schedule_frequency)
select equipment_id, 'Quarterly'
from public.equipment
where equipment_name = 'Read policy equipment';

insert into public.equipment_financial (equipment_id, equipment_price)
select equipment_id, 123.45
from public.equipment
where equipment_name = 'Read policy equipment';

insert into public.accessories (
  accessory_name, equipment_id, quantity_on_hand, unit_cost, total_cost, funding_source
)
select 'Read policy accessory', equipment_id, 4, 12.34, 49.36, 'Restricted funding'
from public.equipment
where equipment_name = 'Read policy equipment';

insert into public.consumables (
  name, quantity_on_hand, minimum_required_quantity, unit_cost, total_cost, funding_source
) values (
  'Read policy consumable', 5, 2, 23.45, 117.25, 'Restricted funding'
);

insert into public.equipment_service_logs (
  equipment_id, date_service_performed, service_type_code,
  cost_of_service, client_request_id, created_by, updated_by
)
select
  equipment_id,
  current_date - 1,
  'calibration',
  45.67,
  gen_random_uuid(),
  '40000000-0000-0000-0000-000000000001',
  '40000000-0000-0000-0000-000000000001'
from public.equipment
where equipment_name = 'Read policy equipment';

insert into public.vendors (name) values ('Read policy vendor');

set local role authenticated;

select set_config(
  'request.jwt.claims',
  '{"sub":"40000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);

select is(
  (select count(*) from public.equipment_maintenance),
  1::bigint,
  'active viewer reads maintenance plans'
);

select is(
  (select count(*) from public.inventory_service_records_v1),
  1::bigint,
  'active viewer reads service records'
);

select is(
  (select count(*) from public.vendors where name = 'Read policy vendor'),
  1::bigint,
  'active viewer reads vendors'
);

select is(
  (select count(*) from public.equipment_financial),
  0::bigint,
  'viewer cannot read equipment financial rows'
);

select is(
  (
    select unit_cost
    from public.inventory_accessory_records_v1
    where accessory_name = 'Read policy accessory'
  ),
  null::numeric,
  'viewer accessory records mask unit cost'
);

select is(
  (
    select quantity_on_hand
    from public.inventory_accessory_records_v1
    where accessory_name = 'Read policy accessory'
  ),
  4::numeric,
  'viewer accessory records retain operational quantity'
);

select is(
  (
    select total_cost
    from public.inventory_consumable_records_v1
    where name = 'Read policy consumable'
  ),
  null::numeric,
  'viewer consumable records mask total cost'
);

select is(
  (
    select cost_of_service
    from public.inventory_service_records_v1
  ),
  null::numeric,
  'viewer service records mask service cost'
);

select is(
  has_column_privilege('authenticated', 'public.accessories', 'unit_cost', 'SELECT'),
  false,
  'authenticated clients cannot select raw accessory costs'
);

select is(
  has_column_privilege('authenticated', 'public.consumables', 'total_cost', 'SELECT'),
  false,
  'authenticated clients cannot select raw consumable costs'
);

select is(
  has_column_privilege(
    'authenticated',
    'public.equipment_service_logs',
    'cost_of_service',
    'SELECT'
  ),
  false,
  'authenticated clients cannot select raw service costs'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"40000000-0000-0000-0000-000000000003","role":"authenticated"}',
  true
);

select is(
  (select equipment_price from public.equipment_financial),
  123.45::numeric,
  'editor can read equipment financial data'
);

select is(
  (
    select unit_cost
    from public.inventory_accessory_records_v1
    where accessory_name = 'Read policy accessory'
  ),
  12.34::numeric,
  'editor can read accessory cost data'
);

select is(
  (
    select total_cost
    from public.inventory_consumable_records_v1
    where name = 'Read policy consumable'
  ),
  117.25::numeric,
  'editor can read consumable cost data'
);

select is(
  (select cost_of_service from public.inventory_service_records_v1),
  45.67::numeric,
  'editor can read service cost data'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"40000000-0000-0000-0000-000000000004","role":"authenticated"}',
  true
);

select is(
  (select equipment_price from public.equipment_financial),
  123.45::numeric,
  'administrator can read equipment financial data'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"40000000-0000-0000-0000-000000000002","role":"authenticated"}',
  true
);

select is(
  (select count(*) from public.equipment_maintenance),
  0::bigint,
  'deactivated profile cannot read maintenance plans directly'
);

select is(
  (select count(*) from public.inventory_service_records_v1),
  0::bigint,
  'deactivated profile cannot read service records directly'
);

select is(
  (select count(*) from public.equipment),
  0::bigint,
  'deactivated profile cannot read equipment directly'
);

select is(
  (select count(*) from public.staff),
  0::bigint,
  'deactivated profile cannot read staff directly'
);

reset role;

select is(
  (
    select count(*)
    from pg_policies
    where schemaname = 'public'
      and cmd <> 'SELECT'
      and tablename in (
        'equipment', 'accessories', 'consumables', 'inventory_field_definitions',
        'staff', 'vendors', 'equipment_financial', 'equipment_maintenance',
        'equipment_compliance', 'equipment_service_logs', 'equipment_documents',
        'equipment_consumables'
      )
  ),
  0::bigint,
  'no write policies remain on inventory tables'
);

select ok(
  not has_table_privilege(
    'authenticated', 'public.equipment_service_logs', 'INSERT'
  ),
  'clients cannot insert service records directly'
);

select ok(
  not has_table_privilege(
    'authenticated', 'public.equipment_maintenance', 'UPDATE'
  ),
  'clients cannot update maintenance plans directly'
);

select * from finish();

rollback;
