-- A mistyped year ("0112" for "2012") passes every existing rule: it is not in
-- the future, and the date type accepts it. Two such rows already reached the
-- table through the UI. A floor catches the whole class.

alter table public.equipment_service_logs
  add constraint equipment_service_logs_date_floor
  check (date_service_performed >= date '1900-01-01')
  not valid;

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

  -- Duplicates the check constraint so the caller gets the same plain-English
  -- message as every other rule instead of a raw constraint violation.
  if p_record.date_service_performed < date '1900-01-01' then
    raise exception 'Service date must be on or after 1 January 1900'
      using errcode = '22023';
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
