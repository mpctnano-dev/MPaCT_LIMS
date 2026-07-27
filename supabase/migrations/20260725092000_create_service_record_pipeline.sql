-- The browser never touches equipment_service_logs directly; direct write
-- privileges stay revoked and these functions are the only entry point, which
-- is why the write functions are security definer with a strict patch
-- allowlist. The history read stays security invoker so RLS still applies to
-- the caller.
--
-- The maintenance plan is deliberately not writable here. save_equipment_record_v1
-- already owns equipment_maintenance through p_patch->'maintenance'; a second
-- write path for the same row would drift.

-- Definer so a reader can see who recorded a service entry without being able
-- to read the rest of that person's profile row.
create or replace function private.profile_display_name(p_profile_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''),
    p.email
  )
  from public.profiles p
  where p.id = p_profile_id;
$$;

revoke all on function private.profile_display_name(uuid) from public, anon;
grant execute on function private.profile_display_name(uuid) to authenticated;

create view public.inventory_service_records_v1
with (security_invoker = true) as
select
  s.service_log_id,
  s.equipment_id,
  s.work_order_id,
  s.date_service_performed,
  s.service_type_code,
  service_type.label as service_type_label,
  s.vendor_id,
  vendor.name as vendor_name,
  s.performed_by_staff_id,
  performed_by.name as performed_by_staff_name,
  s.downtime_minutes,
  s.cost_of_service,
  s.parts_used_replaced,
  s.notes_brief_resolution,
  s.link_to_full_service_report,
  (s.voided_at is not null) as is_voided,
  s.voided_at,
  s.void_reason,
  private.profile_display_name(s.voided_by) as voided_by_name,
  private.profile_display_name(s.created_by) as created_by_name,
  private.profile_display_name(s.updated_by) as updated_by_name,
  s.created_at,
  s.updated_at
from public.equipment_service_logs s
left join public.inventory_service_types service_type
  on service_type.service_type_code = s.service_type_code
left join public.vendors vendor on vendor.vendor_id = s.vendor_id
left join public.staff performed_by on performed_by.staff_id = s.performed_by_staff_id;

revoke all on public.inventory_service_records_v1 from public, anon;
grant select on public.inventory_service_records_v1 to authenticated;

create or replace function private.service_record_json(p_service_log_id bigint)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select to_jsonb(r)
  from public.inventory_service_records_v1 r
  where r.service_log_id = p_service_log_id;
$$;

revoke all on function private.service_record_json(bigint)
  from public, anon, authenticated;

-- Rules a check constraint cannot express: current_date is stable rather than
-- immutable, and the rest reach across tables.
create or replace function private.assert_service_record(
  p_record public.equipment_service_logs
)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_record.date_service_performed > current_date then
    raise exception 'Service date cannot be in the future' using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.inventory_service_types t
    where t.service_type_code = p_record.service_type_code
      and t.is_active
  ) then
    raise exception 'Unknown or retired service type' using errcode = '22023';
  end if;

  if p_record.vendor_id is not null and not exists (
    select 1 from public.vendors v where v.vendor_id = p_record.vendor_id
  ) then
    raise exception 'Unknown vendor' using errcode = '22023';
  end if;

  if p_record.performed_by_staff_id is not null and not exists (
    select 1 from public.staff st where st.staff_id = p_record.performed_by_staff_id
  ) then
    raise exception 'Unknown staff member' using errcode = '22023';
  end if;

  if p_record.link_to_full_service_report is not null
     and p_record.link_to_full_service_report !~* '^https://' then
    raise exception 'Full service report link must be an https URL'
      using errcode = '22023';
  end if;
end;
$$;

revoke all on function private.assert_service_record(public.equipment_service_logs)
  from public, anon, authenticated;

create or replace function public.save_equipment_service_record_v1(
  p_equipment_id bigint,
  p_service_log_id bigint,
  p_expected_updated_at timestamptz,
  p_client_request_id uuid,
  p_patch jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  service_input public.equipment_service_logs%rowtype;
  existing public.equipment_service_logs%rowtype;
  saved public.equipment_service_logs%rowtype;
  actor uuid;
  before_record jsonb;
  change_action text;
begin
  actor := (select auth.uid());

  if actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if not private.inventory_has_capability('inventory.write') then
    raise exception 'Editor access required' using errcode = '42501';
  end if;

  if p_client_request_id is null then
    raise exception 'Client request id is required' using errcode = '22023';
  end if;

  perform private.assert_inventory_patch(
    p_patch,
    array[
      'work_order_id', 'date_service_performed', 'service_type_code',
      'vendor_id', 'performed_by_staff_id', 'downtime_minutes',
      'cost_of_service', 'parts_used_replaced', 'notes_brief_resolution',
      'link_to_full_service_report'
    ],
    'service record'
  );

  if not exists (
    select 1
    from public.equipment e
    where e.equipment_id = p_equipment_id
      and e.archived_at is null
  ) then
    raise exception 'Equipment record not found' using errcode = 'P0002';
  end if;

  if p_service_log_id is null then
    -- A retry after a timeout presents the same request id. Returning the
    -- stored record keeps the create idempotent; a mismatch means the id was
    -- reused for different work, which the editor needs to see rather than
    -- have silently resolved.
    select * into existing
      from public.equipment_service_logs s
     where s.client_request_id = p_client_request_id;

    if found then
      if existing.equipment_id <> p_equipment_id or existing.created_by <> actor then
        raise exception 'Request id already used for a different service record'
          using errcode = 'PT409';
      end if;

      return jsonb_build_object(
        'service_record', private.service_record_json(existing.service_log_id),
        'service_summary', private.service_summary(existing.equipment_id)
      );
    end if;

    if not (p_patch ? 'date_service_performed') or not (p_patch ? 'service_type_code') then
      raise exception 'Service date and service type are required'
        using errcode = '22023';
    end if;

    service_input := jsonb_populate_record(null::public.equipment_service_logs, p_patch);
    change_action := 'create';
  else
    if p_expected_updated_at is null then
      raise exception 'Expected updated_at is required' using errcode = '22023';
    end if;

    select * into existing
      from public.equipment_service_logs s
     where s.service_log_id = p_service_log_id
       and s.equipment_id = p_equipment_id
     for update;

    if not found then
      raise exception 'Service record not found' using errcode = 'P0002';
    end if;

    if existing.voided_at is not null then
      raise exception 'A voided service record cannot be corrected'
        using errcode = '22023';
    end if;

    if existing.updated_at is distinct from p_expected_updated_at then
      raise exception 'Service record changed after it was opened'
        using errcode = 'PT409';
    end if;

    before_record := private.service_record_json(p_service_log_id);

    -- Keys absent from the patch keep their stored value; an explicit null
    -- clears the field.
    service_input := jsonb_populate_record(existing, p_patch);
    change_action := 'update';
  end if;

  service_input.work_order_id :=
    nullif(btrim(service_input.work_order_id), '');
  service_input.parts_used_replaced :=
    nullif(btrim(service_input.parts_used_replaced), '');
  service_input.notes_brief_resolution :=
    nullif(btrim(service_input.notes_brief_resolution), '');
  service_input.link_to_full_service_report :=
    nullif(btrim(service_input.link_to_full_service_report), '');

  perform private.assert_service_record(service_input);

  if change_action = 'create' then
    insert into public.equipment_service_logs (
      equipment_id, work_order_id, date_service_performed, service_type_code,
      vendor_id, performed_by_staff_id, downtime_minutes, cost_of_service,
      parts_used_replaced, notes_brief_resolution, link_to_full_service_report,
      client_request_id, created_by, updated_by
    ) values (
      p_equipment_id,
      service_input.work_order_id,
      service_input.date_service_performed,
      service_input.service_type_code,
      service_input.vendor_id,
      service_input.performed_by_staff_id,
      service_input.downtime_minutes,
      service_input.cost_of_service,
      service_input.parts_used_replaced,
      service_input.notes_brief_resolution,
      service_input.link_to_full_service_report,
      p_client_request_id,
      actor,
      actor
    )
    returning * into saved;
  else
    update public.equipment_service_logs s
       set work_order_id = service_input.work_order_id,
           date_service_performed = service_input.date_service_performed,
           service_type_code = service_input.service_type_code,
           vendor_id = service_input.vendor_id,
           performed_by_staff_id = service_input.performed_by_staff_id,
           downtime_minutes = service_input.downtime_minutes,
           cost_of_service = service_input.cost_of_service,
           parts_used_replaced = service_input.parts_used_replaced,
           notes_brief_resolution = service_input.notes_brief_resolution,
           link_to_full_service_report = service_input.link_to_full_service_report,
           updated_by = actor
     where s.service_log_id = p_service_log_id
    returning * into saved;
  end if;

  insert into public.inventory_change_log (
    entity_type, entity_id, action, changed_by, before_record, after_record
  ) values (
    'equipment_service_record', saved.service_log_id, change_action, actor,
    before_record,
    private.service_record_json(saved.service_log_id)
  );

  return jsonb_build_object(
    'service_record', private.service_record_json(saved.service_log_id),
    'service_summary', private.service_summary(p_equipment_id)
  );
end;
$$;

revoke all on function public.save_equipment_service_record_v1(
  bigint, bigint, timestamptz, uuid, jsonb
) from public, anon;
grant execute on function public.save_equipment_service_record_v1(
  bigint, bigint, timestamptz, uuid, jsonb
) to authenticated;

-- Voiding is gated on access.manage rather than inventory.write: a service
-- record is maintenance history, and striking one is an administrative
-- correction. Revisit if editors need to retract their own mistakes.
create or replace function public.void_equipment_service_record_v1(
  p_service_log_id bigint,
  p_expected_updated_at timestamptz,
  p_reason text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  existing public.equipment_service_logs%rowtype;
  saved public.equipment_service_logs%rowtype;
  actor uuid;
  reason text;
  before_record jsonb;
begin
  actor := (select auth.uid());

  if actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if not private.inventory_has_capability('access.manage') then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  reason := nullif(btrim(p_reason), '');
  if reason is null then
    raise exception 'A reason is required to void a service record'
      using errcode = '22023';
  end if;

  if p_expected_updated_at is null then
    raise exception 'Expected updated_at is required' using errcode = '22023';
  end if;

  select * into existing
    from public.equipment_service_logs s
   where s.service_log_id = p_service_log_id
   for update;

  if not found then
    raise exception 'Service record not found' using errcode = 'P0002';
  end if;

  if existing.voided_at is not null then
    raise exception 'This service record is already voided' using errcode = '22023';
  end if;

  if existing.updated_at is distinct from p_expected_updated_at then
    raise exception 'Service record changed after it was opened'
      using errcode = 'PT409';
  end if;

  before_record := private.service_record_json(p_service_log_id);

  update public.equipment_service_logs s
     set voided_at = now(),
         voided_by = actor,
         void_reason = reason,
         updated_by = actor
   where s.service_log_id = p_service_log_id
  returning * into saved;

  insert into public.inventory_change_log (
    entity_type, entity_id, action, changed_by, before_record, after_record
  ) values (
    'equipment_service_record', p_service_log_id, 'void', actor,
    before_record,
    private.service_record_json(p_service_log_id)
  );

  return jsonb_build_object(
    'service_record', private.service_record_json(p_service_log_id),
    'service_summary', private.service_summary(saved.equipment_id)
  );
end;
$$;

revoke all on function public.void_equipment_service_record_v1(
  bigint, timestamptz, text
) from public, anon;
grant execute on function public.void_equipment_service_record_v1(
  bigint, timestamptz, text
) to authenticated;

-- Invoker, so history reads answer to the same RLS as every other inventory
-- read instead of needing their own capability check.
create or replace function public.get_equipment_service_history_v1(
  p_equipment_id bigint,
  p_before_date date default null,
  p_before_id bigint default null,
  p_limit integer default 25
)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  page_size integer;
  records jsonb;
begin
  page_size := least(greatest(coalesce(p_limit, 25), 1), 100);

  select coalesce(jsonb_agg(to_jsonb(page)), '[]'::jsonb)
    into records
    from (
      select r.*
        from public.inventory_service_records_v1 r
       where r.equipment_id = p_equipment_id
         and (
           p_before_date is null
           or p_before_id is null
           or (r.date_service_performed, r.service_log_id) < (p_before_date, p_before_id)
         )
       order by r.date_service_performed desc, r.service_log_id desc
       limit page_size
    ) page;

  return jsonb_build_object(
    'records', records,
    'service_summary', private.service_summary(p_equipment_id),
    'voided_record_count', (
      select count(*)
      from public.inventory_service_records_v1 r
      where r.equipment_id = p_equipment_id
        and r.is_voided
    ),
    'next_cursor', case
      when jsonb_array_length(records) < page_size then null
      else jsonb_build_object(
        'before_date', records -> (jsonb_array_length(records) - 1) ->> 'date_service_performed',
        'before_id', (records -> (jsonb_array_length(records) - 1) ->> 'service_log_id')::bigint
      )
    end
  );
end;
$$;

revoke all on function public.get_equipment_service_history_v1(
  bigint, date, bigint, integer
) from public, anon;
grant execute on function public.get_equipment_service_history_v1(
  bigint, date, bigint, integer
) to authenticated;

-- last_pm_completed_date belongs to the maintenance plan that
-- save_equipment_record_v1 already writes. Patching the stored definition the
-- way 20260720235500 did leaves the rest of that function untouched instead of
-- restating four hundred lines to change four of them.
do $migration$
declare
  target constant regprocedure :=
    'public.save_equipment_record_v1(bigint,timestamptz,jsonb)';
  edit record;
  definition text;
  occurrences integer;
begin
  definition := pg_get_functiondef(target);

  for edit in
    select *
    from (
      values
        (
          $old$'pm_schedule_frequency', 'next_pm_due_date', 'last_calibration_date',$old$,
          $new$'pm_schedule_frequency', 'last_pm_completed_date', 'next_pm_due_date',
          'last_calibration_date',$new$
        ),
        (
          $old$equipment_id, pm_schedule_frequency, next_pm_due_date,$old$,
          $new$equipment_id, pm_schedule_frequency, last_pm_completed_date, next_pm_due_date,$new$
        ),
        (
          $old$saved_id, maintenance_input.pm_schedule_frequency,$old$,
          $new$saved_id, maintenance_input.pm_schedule_frequency,
        maintenance_input.last_pm_completed_date,$new$
        ),
        (
          $old$set pm_schedule_frequency = case when (p_patch->'maintenance') ? 'pm_schedule_frequency' then excluded.pm_schedule_frequency else maintenance.pm_schedule_frequency end,$old$,
          $new$set pm_schedule_frequency = case when (p_patch->'maintenance') ? 'pm_schedule_frequency' then excluded.pm_schedule_frequency else maintenance.pm_schedule_frequency end,
            last_pm_completed_date = case when (p_patch->'maintenance') ? 'last_pm_completed_date' then excluded.last_pm_completed_date else maintenance.last_pm_completed_date end,$new$
        )
    ) edits(old_text, new_text)
  loop
    occurrences := (
      char_length(definition) - char_length(replace(definition, edit.old_text, ''))
    ) / char_length(edit.old_text);

    if occurrences <> 1 then
      raise exception 'Expected one occurrence of "%" in %, found %',
        edit.old_text, target, occurrences;
    end if;

    definition := replace(definition, edit.old_text, edit.new_text);
  end loop;

  execute definition;

  definition := pg_get_functiondef(target);
  if (
    char_length(definition)
    - char_length(replace(definition, 'last_pm_completed_date', ''))
  ) / char_length('last_pm_completed_date') <> 7 then
    raise exception 'Failed to add last_pm_completed_date to %', target;
  end if;
end
$migration$;
