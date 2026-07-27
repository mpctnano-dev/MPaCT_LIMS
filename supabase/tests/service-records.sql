begin;

select plan(25);

insert into auth.users (
  instance_id, id, aud, role, email, created_at, updated_at
) values
  (
    '00000000-0000-0000-0000-000000000000',
    '50000000-0000-0000-0000-000000000001',
    'authenticated',
    'authenticated',
    'service-admin@example.invalid',
    now(),
    now()
  ),
  (
    '00000000-0000-0000-0000-000000000000',
    '50000000-0000-0000-0000-000000000002',
    'authenticated',
    'authenticated',
    'service-editor@example.invalid',
    now(),
    now()
  ),
  (
    '00000000-0000-0000-0000-000000000000',
    '50000000-0000-0000-0000-000000000003',
    'authenticated',
    'authenticated',
    'service-viewer@example.invalid',
    now(),
    now()
  );

update public.profiles
set role = case id
  when '50000000-0000-0000-0000-000000000001' then 'admin'
  when '50000000-0000-0000-0000-000000000002' then 'editor'
  else 'viewer'
end
where id in (
  '50000000-0000-0000-0000-000000000001',
  '50000000-0000-0000-0000-000000000002',
  '50000000-0000-0000-0000-000000000003'
);

-- Fixed ids so the assertions below can name equipment without a lookup.
insert into public.equipment (equipment_id, equipment_name, status, custom_fields)
overriding system value
values
  (900001, 'Service record equipment', 'Operational', '{}'::jsonb),
  (900002, 'Service record other equipment', 'Operational', '{}'::jsonb);

insert into public.vendors (name) values ('Service record vendor');

set local role authenticated;

select set_config(
  'request.jwt.claims',
  '{"sub":"50000000-0000-0000-0000-000000000003","role":"authenticated"}',
  true
);

select throws_ok(
  $$
    select public.save_equipment_service_record_v1(
      900001, null, null, '60000000-0000-0000-0000-00000000000a'::uuid,
      '{"date_service_performed": "2026-03-01", "service_type_code": "calibration"}'::jsonb
    )
  $$,
  '42501',
  'Editor access required',
  'a viewer cannot record service'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"50000000-0000-0000-0000-000000000002","role":"authenticated"}',
  true
);

select is(
  public.save_equipment_service_record_v1(
    900001, null, null, '60000000-0000-0000-0000-00000000000a'::uuid,
    jsonb_build_object(
      'work_order_id', 'WO-A',
      'date_service_performed', '2026-03-01',
      'service_type_code', 'calibration',
      'downtime_minutes', 90
    )
  ) -> 'service_record' ->> 'service_type_label',
  'Calibration',
  'a create returns the record with its service type resolved'
);

select is(
  (
    select (public.get_equipment_service_history_v1(900001) -> 'service_summary'
      ->> 'valid_record_count')::integer
  ),
  1,
  'the summary counts the new record'
);

select is(
  public.save_equipment_service_record_v1(
    900001, null, null, '60000000-0000-0000-0000-00000000000a'::uuid,
    jsonb_build_object(
      'work_order_id', 'WO-A-RETRY',
      'date_service_performed', '2026-03-01',
      'service_type_code', 'calibration'
    )
  ) -> 'service_record' ->> 'work_order_id',
  'WO-A',
  'a replayed request id returns the stored record rather than a second one'
);

select is(
  (select count(*) from public.equipment_service_logs where equipment_id = 900001),
  1::bigint,
  'a replayed request id does not insert a second record'
);

select throws_ok(
  $$
    select public.save_equipment_service_record_v1(
      900002, null, null, '60000000-0000-0000-0000-00000000000a'::uuid,
      '{"date_service_performed": "2026-03-01", "service_type_code": "repair"}'::jsonb
    )
  $$,
  'PT409',
  'Request id already used for a different service record',
  'reusing a request id for different work is a conflict'
);

select throws_ok(
  $$
    select public.save_equipment_service_record_v1(
      900001, null, null, gen_random_uuid(),
      '{"date_service_performed": "2099-01-01", "service_type_code": "repair"}'::jsonb
    )
  $$,
  '22023',
  'Service date cannot be in the future',
  'a future service date is rejected'
);

select throws_ok(
  $$
    select public.save_equipment_service_record_v1(
      900001, null, null, gen_random_uuid(),
      '{"date_service_performed": "2026-03-01", "service_type_code": "repair",
        "link_to_full_service_report": "http://example.invalid/report.pdf"}'::jsonb
    )
  $$,
  '22023',
  'Full service report link must be an https URL',
  'a plain http report link is rejected'
);

select throws_ok(
  $$
    select public.save_equipment_service_record_v1(
      900001, null, null, gen_random_uuid(),
      '{"date_service_performed": "2026-03-01", "service_type_code": "repair",
        "created_by": "50000000-0000-0000-0000-000000000002"}'::jsonb
    )
  $$,
  '22023',
  null,
  'a patch key outside the allowlist is rejected'
);

select throws_ok(
  $$
    select public.save_equipment_service_record_v1(
      900001,
      (select service_log_id from public.equipment_service_logs where work_order_id = 'WO-A'),
      '2026-01-01 00:00:00+00'::timestamptz,
      gen_random_uuid(),
      '{"notes_brief_resolution": "Stale edit"}'::jsonb
    )
  $$,
  'PT409',
  'Service record changed after it was opened',
  'an edit against a stale updated_at is a conflict'
);

select is(
  public.save_equipment_service_record_v1(
    900001,
    (select service_log_id from public.equipment_service_logs where work_order_id = 'WO-A'),
    (select updated_at from public.equipment_service_logs where work_order_id = 'WO-A'),
    gen_random_uuid(),
    '{"notes_brief_resolution": "Replaced the detector window"}'::jsonb
  ) -> 'service_record' ->> 'notes_brief_resolution',
  'Replaced the detector window',
  'an edit against the current updated_at is applied'
);

select is(
  public.save_equipment_service_record_v1(
    900001, null, null, '60000000-0000-0000-0000-00000000000b'::uuid,
    jsonb_build_object(
      'work_order_id', 'WO-B',
      'date_service_performed', '2026-05-01',
      'service_type_code', 'repair'
    )
  ) -> 'service_summary' ->> 'valid_record_count',
  '2',
  'a second record is counted in the summary'
);

select is(
  public.get_equipment_service_history_v1(900001) -> 'records' -> 0 ->> 'work_order_id',
  'WO-B',
  'history returns the most recent service first'
);

select isnt(
  public.get_equipment_service_history_v1(900001, null, null, 1) -> 'next_cursor',
  'null'::jsonb,
  'a full page hands back a cursor for the next one'
);

select throws_ok(
  $$
    select public.void_equipment_service_record_v1(
      (select service_log_id from public.equipment_service_logs where work_order_id = 'WO-A'),
      (select updated_at from public.equipment_service_logs where work_order_id = 'WO-A'),
      'Logged against the wrong instrument'
    )
  $$,
  '42501',
  'Administrator access required',
  'an editor cannot void a service record'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"50000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);

select throws_ok(
  $$
    select public.void_equipment_service_record_v1(
      (select service_log_id from public.equipment_service_logs where work_order_id = 'WO-A'),
      (select updated_at from public.equipment_service_logs where work_order_id = 'WO-A'),
      '   '
    )
  $$,
  '22023',
  'A reason is required to void a service record',
  'voiding without a reason is rejected'
);

select is(
  public.void_equipment_service_record_v1(
    (select service_log_id from public.equipment_service_logs where work_order_id = 'WO-A'),
    (select updated_at from public.equipment_service_logs where work_order_id = 'WO-A'),
    'Logged against the wrong instrument'
  ) -> 'service_record' ->> 'is_voided',
  'true',
  'an admin can void a service record'
);

select is(
  public.get_equipment_service_history_v1(900001) -> 'service_summary'
    ->> 'valid_record_count',
  '1',
  'a voided record stops counting toward the summary'
);

select is(
  public.get_equipment_service_history_v1(900001) -> 'service_summary'
    ->> 'last_service_date',
  '2026-05-01',
  'the summary reports the newest record that is still valid'
);

select throws_ok(
  $$
    select public.save_equipment_service_record_v1(
      900001,
      (select service_log_id from public.equipment_service_logs where work_order_id = 'WO-A'),
      (select updated_at from public.equipment_service_logs where work_order_id = 'WO-A'),
      gen_random_uuid(),
      '{"notes_brief_resolution": "Trying to rewrite history"}'::jsonb
    )
  $$,
  '22023',
  'A voided service record cannot be corrected',
  'a voided record cannot be edited'
);

select throws_ok(
  $$
    select public.void_equipment_service_record_v1(
      (select service_log_id from public.equipment_service_logs where work_order_id = 'WO-A'),
      (select updated_at from public.equipment_service_logs where work_order_id = 'WO-A'),
      'Voiding again'
    )
  $$,
  '22023',
  'This service record is already voided',
  'a record cannot be voided twice'
);

select is(
  public.get_equipment_service_history_v1(900001) ->> 'voided_record_count',
  '1',
  'history reports how many records were voided'
);

select is(
  public.save_equipment_record_v1(
    900001,
    (select updated_at from public.equipment where equipment_id = 900001),
    '{"maintenance": {"last_pm_completed_date": "2026-04-15"}}'::jsonb
  ) -> 'maintenance' ->> 'last_pm_completed_date',
  '2026-04-15',
  'the maintenance plan accepts the last completed PM date'
);

reset role;

select is(
  (
    select count(*)
    from public.inventory_change_log
    where entity_type = 'equipment_service_record'
      and action = 'void'
  ),
  1::bigint,
  'voiding is recorded in the change log'
);

select throws_ok(
  $$ delete from public.equipment where equipment_id = 900001 $$,
  '23503',
  null,
  'equipment holding service records cannot be deleted out from under them'
);

select * from finish();

rollback;
