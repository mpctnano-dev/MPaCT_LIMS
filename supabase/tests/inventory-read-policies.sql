begin;

select plan(10);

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
  );

update public.profiles
set role = 'viewer',
    is_active = (id = '40000000-0000-0000-0000-000000000001')
where id in (
  '40000000-0000-0000-0000-000000000001',
  '40000000-0000-0000-0000-000000000002'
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

insert into public.equipment_service_logs (
  equipment_id, date_service_performed, service_type_code,
  client_request_id, created_by, updated_by
)
select
  equipment_id,
  current_date - 1,
  'calibration',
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
  (select count(*) from public.equipment_service_logs),
  1::bigint,
  'active viewer reads service records'
);

select is(
  (select count(*) from public.vendors where name = 'Read policy vendor'),
  1::bigint,
  'active viewer reads vendors'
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
  (select count(*) from public.equipment_service_logs),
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
