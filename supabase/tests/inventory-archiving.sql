begin;

select plan(21);

insert into auth.users (
  instance_id, id, aud, role, email, created_at, updated_at
) values
  (
    '00000000-0000-0000-0000-000000000000',
    '30000000-0000-0000-0000-000000000001',
    'authenticated',
    'authenticated',
    'archive-admin@example.invalid',
    now(),
    now()
  ),
  (
    '00000000-0000-0000-0000-000000000000',
    '30000000-0000-0000-0000-000000000002',
    'authenticated',
    'authenticated',
    'archive-viewer@example.invalid',
    now(),
    now()
  );

update public.profiles
set role = case id
  when '30000000-0000-0000-0000-000000000001' then 'admin'
  else 'viewer'
end
where id in (
  '30000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000002'
);

insert into public.equipment (
  equipment_name, status, custom_fields, updated_at
) values (
  'Archive pipeline equipment', 'Operational', '{}'::jsonb,
  '2026-01-01 00:00:00+00'::timestamptz
);

insert into public.accessories (
  accessory_name, equipment_id, custom_fields, updated_at
)
select
  'Archive pipeline accessory', equipment_id, '{}'::jsonb,
  '2026-01-01 00:00:00+00'::timestamptz
from public.equipment
where equipment_name = 'Archive pipeline equipment';

insert into public.consumables (
  name, custom_fields, updated_at
) values (
  'Archive pipeline consumable', '{}'::jsonb,
  '2026-01-01 00:00:00+00'::timestamptz
);

insert into public.equipment_consumables (equipment_id, consumable_id)
select e.equipment_id, c.consumable_id
from public.equipment e
cross join public.consumables c
where e.equipment_name = 'Archive pipeline equipment'
  and c.name = 'Archive pipeline consumable';

create temporary table archive_context (
  equipment_id bigint not null,
  equipment_updated_at timestamptz not null,
  accessory_id bigint not null,
  accessory_updated_at timestamptz not null,
  consumable_id bigint not null,
  consumable_updated_at timestamptz not null,
  equipment_receipt jsonb,
  accessory_receipt jsonb,
  consumable_receipt jsonb
) on commit drop;

grant select, update on archive_context to authenticated;

insert into archive_context (
  equipment_id, equipment_updated_at, accessory_id, accessory_updated_at,
  consumable_id, consumable_updated_at
)
select
  e.equipment_id,
  e.updated_at,
  a.accessory_id,
  a.updated_at,
  c.consumable_id,
  c.updated_at
from public.equipment e
join public.accessories a on a.equipment_id = e.equipment_id
join public.equipment_consumables ec on ec.equipment_id = e.equipment_id
join public.consumables c on c.consumable_id = ec.consumable_id
where e.equipment_name = 'Archive pipeline equipment';

set local role authenticated;

select set_config(
  'request.jwt.claims',
  '{"sub":"30000000-0000-0000-0000-000000000002","role":"authenticated"}',
  true
);

select throws_ok(
  $$
    select public.archive_inventory_record_v1(
      'equipment',
      (select equipment_id from archive_context),
      (select equipment_updated_at from archive_context)
    )
  $$,
  '42501',
  'Administrator access required',
  'viewer cannot archive inventory'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"30000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);

select throws_ok(
  $$
    select public.save_accessory_record_v1(
      (select accessory_id from archive_context),
      (select accessory_updated_at - interval '1 second' from archive_context),
      '{"status": "Unavailable"}'::jsonb
    )
  $$,
  'PT409',
  'Accessory record changed since it was loaded',
  'stale accessory updates are rejected as conflicts'
);

select throws_ok(
  $$
    select public.archive_inventory_record_v1(
      'equipment',
      (select equipment_id from archive_context),
      (select equipment_updated_at - interval '1 second' from archive_context)
    )
  $$,
  'PT409',
  'Equipment record changed since it was loaded',
  'stale archive requests are rejected'
);

select throws_ok(
  $$
    select public.archive_inventory_record_v1(
      'accessory',
      (select accessory_id from archive_context),
      (select accessory_updated_at - interval '1 second' from archive_context)
    )
  $$,
  'PT409',
  'Accessory record changed since it was loaded',
  'stale accessory archive requests are rejected as conflicts'
);

select throws_ok(
  $$
    select public.archive_inventory_record_v1(
      'consumable',
      (select consumable_id from archive_context),
      (select consumable_updated_at - interval '1 second' from archive_context)
    )
  $$,
  'PT409',
  'Consumable record changed since it was loaded',
  'stale consumable archive requests are rejected as conflicts'
);

update archive_context
set equipment_receipt = public.archive_inventory_record_v1(
  'equipment', equipment_id, equipment_updated_at
);

select is(
  (select equipment_receipt->>'entity_type' from archive_context),
  'equipment',
  'equipment archive returns a receipt'
);

select is(
  (
    select count(*)
    from public.inventory_equipment_records_v1 view_record
    join archive_context test on test.equipment_id = view_record.equipment_id
  ),
  0::bigint,
  'archived equipment is hidden from authenticated reads'
);

select is(
  (
    select view_record.equipment_name
    from public.inventory_accessory_records_v1 view_record
    join archive_context test on test.accessory_id = view_record.accessory_id
  ),
  null::text,
  'active accessories do not expose an archived equipment record'
);

select throws_ok(
  $$
    select public.save_equipment_record_v1(
      (select equipment_id from archive_context),
      ((select equipment_receipt->>'updated_at' from archive_context))::timestamptz,
      '{"status": "Stored"}'::jsonb
    )
  $$,
  '55000',
  'Archived inventory records cannot be changed',
  'archived equipment cannot be edited'
);

select throws_ok(
  $$
    select public.save_accessory_record_v1(
      null,
      null,
      jsonb_build_object(
        'accessory_name', 'Invalid archived equipment link',
        'equipment_id', (select equipment_id from archive_context)
      )
    )
  $$,
  '23503',
  'Accessories can only link to active equipment records',
  'accessories cannot link to archived equipment'
);

select throws_ok(
  $$
    select public.save_consumable_record_v1(
      null,
      null,
      jsonb_build_object(
        'name', 'Invalid archived equipment consumable',
        'equipment_ids', jsonb_build_array((select equipment_id from archive_context))
      )
    )
  $$,
  '23503',
  'Consumables can only link to active equipment records',
  'consumables cannot link to archived equipment'
);

update archive_context
set accessory_receipt = public.archive_inventory_record_v1(
  'accessory', accessory_id, accessory_updated_at
);

select is(
  (select accessory_receipt->>'entity_type' from archive_context),
  'accessory',
  'accessory archive returns a receipt'
);

select is(
  (
    select count(*)
    from public.inventory_accessory_records_v1 view_record
    join archive_context test on test.accessory_id = view_record.accessory_id
  ),
  0::bigint,
  'archived accessories are hidden from authenticated reads'
);

update archive_context
set consumable_receipt = public.archive_inventory_record_v1(
  'consumable', consumable_id, consumable_updated_at
);

select is(
  (select consumable_receipt->>'entity_type' from archive_context),
  'consumable',
  'consumable archive returns a receipt'
);

select is(
  (
    select count(*)
    from public.inventory_consumable_records_v1 view_record
    join archive_context test on test.consumable_id = view_record.consumable_id
  ),
  0::bigint,
  'archived consumables are hidden from authenticated reads'
);

select throws_ok(
  $$
    select public.archive_inventory_record_v1(
      'unknown',
      (select equipment_id from archive_context),
      (select equipment_updated_at from archive_context)
    )
  $$,
  '22023',
  'Unknown inventory entity type',
  'unknown entity types are rejected'
);

reset role;

select is(
  (
    select count(*)
    from (
      select archived_by from public.equipment e
      join archive_context test on test.equipment_id = e.equipment_id
      union all
      select archived_by from public.accessories a
      join archive_context test on test.accessory_id = a.accessory_id
      union all
      select archived_by from public.consumables c
      join archive_context test on test.consumable_id = c.consumable_id
    ) archived
    where archived_by = '30000000-0000-0000-0000-000000000001'
  ),
  3::bigint,
  'archive records identify the administrator who performed the action'
);

select is(
  (
    select count(*)
    from public.equipment_consumables ec
    join archive_context test
      on test.equipment_id = ec.equipment_id
     and test.consumable_id = ec.consumable_id
  ),
  1::bigint,
  'archiving preserves relationship history'
);

select is(
  (
    select count(*)
    from public.inventory_change_log log
    join archive_context test
      on log.entity_id in (
        test.equipment_id, test.accessory_id, test.consumable_id
      )
    where log.action = 'archive'
  ),
  3::bigint,
  'each successful archive is audited once'
);

select ok(
  not has_function_privilege(
    'anon',
    'public.archive_inventory_record_v1(text,bigint,timestamptz)'::regprocedure,
    'EXECUTE'
  ),
  'anonymous clients cannot execute the archive function'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.archive_inventory_record_v1(text,bigint,timestamptz)'::regprocedure,
    'EXECUTE'
  ),
  'authenticated clients can reach the capability-gated archive function'
);

select * from finish();

rollback;
