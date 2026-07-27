begin;

create or replace function pg_temp.expect_check_violation(
  statement text,
  assertion_label text
)
returns text
language plpgsql
as $$
begin
  execute statement;
  raise exception '% was accepted unexpectedly', assertion_label;
exception
  when check_violation then
    return assertion_label;
end;
$$;

insert into auth.users (
  instance_id, id, aud, role, email, created_at, updated_at
) values (
  '00000000-0000-0000-0000-000000000000',
  '60000000-0000-0000-0000-000000000001',
  'authenticated',
  'authenticated',
  'constraint-audit@example.invalid',
  now(),
  now()
);

insert into public.equipment (equipment_name, status, custom_fields)
values ('Constraint audit equipment', 'Operational', '{}'::jsonb);

select pg_temp.expect_check_violation(
  $sql$
    insert into public.equipment_financial (equipment_id, equipment_price)
    select equipment_id, -0.01
    from public.equipment
    where equipment_name = 'Constraint audit equipment'
  $sql$,
  'negative equipment price'
);

select pg_temp.expect_check_violation(
  $sql$
    insert into public.accessories (accessory_name, quantity_on_hand)
    values ('Invalid accessory quantity', -0.01)
  $sql$,
  'negative accessory quantity'
);

select pg_temp.expect_check_violation(
  $sql$
    insert into public.consumables (name, minimum_required_quantity)
    values ('Invalid consumable minimum', -0.01)
  $sql$,
  'negative consumable minimum'
);

select pg_temp.expect_check_violation(
  $sql$
    insert into public.equipment_maintenance (
      equipment_id, last_pm_completed_date, next_pm_due_date
    )
    select equipment_id, '2027-06-01', '2027-05-01'
    from public.equipment
    where equipment_name = 'Constraint audit equipment'
  $sql$,
  'reversed preventive maintenance dates'
);

select pg_temp.expect_check_violation(
  $sql$
    insert into public.equipment_compliance (
      equipment_id, safety_inspection_date, next_inspection_due_date
    )
    select equipment_id, '2027-06-01', '2027-05-01'
    from public.equipment
    where equipment_name = 'Constraint audit equipment'
  $sql$,
  'reversed inspection dates'
);

select pg_temp.expect_check_violation(
  $sql$
    insert into public.equipment_documents (
      equipment_id, document_type, document_url
    )
    select equipment_id, 'manual', 'javascript:alert(1)'
    from public.equipment
    where equipment_name = 'Constraint audit equipment'
  $sql$,
  'unsafe equipment document URL'
);

select pg_temp.expect_check_violation(
  $sql$
    insert into public.accessories (accessory_name, item_link_url)
    values ('Invalid accessory URL', 'https://example.invalid/item with-space')
  $sql$,
  'accessory URL containing whitespace'
);

select pg_temp.expect_check_violation(
  $sql$
    insert into public.consumables (name, item_link_url)
    values ('Invalid consumable URL', 'file:///tmp/item')
  $sql$,
  'unsupported consumable URL protocol'
);

select pg_temp.expect_check_violation(
  $sql$
    insert into public.equipment_service_logs (
      equipment_id, date_service_performed, service_type_code,
      link_to_full_service_report, client_request_id, created_by, updated_by
    )
    select
      equipment_id,
      current_date,
      'calibration',
      'https://example.invalid/report with-space',
      '60000000-0000-0000-0000-000000000002',
      '60000000-0000-0000-0000-000000000001',
      '60000000-0000-0000-0000-000000000001'
    from public.equipment
    where equipment_name = 'Constraint audit equipment'
  $sql$,
  'service report URL containing whitespace'
);

select jsonb_build_object(
  'status', 'passed',
  'assertions', 9,
  'scope', 'numeric, date-order, and URL database constraints'
) as audit_result;

rollback;
