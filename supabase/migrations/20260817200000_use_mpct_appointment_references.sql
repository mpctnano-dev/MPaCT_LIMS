create or replace function private.set_mpct_appointment_reference()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.request_source = 'prototype' then
    new.source_reference := 'MPCT-' || upper(new.client_request_id::text);
  end if;
  return new;
end;
$$;

drop trigger if exists equipment_appointments_set_mpct_reference
  on public.equipment_appointment_requests;
create trigger equipment_appointments_set_mpct_reference
before insert or update of client_request_id, request_source
on public.equipment_appointment_requests
for each row execute function private.set_mpct_appointment_reference();

update public.equipment_appointment_requests
   set source_reference = 'MPCT-' || upper(client_request_id::text)
 where request_source = 'prototype'
   and source_reference is distinct from 'MPCT-' || upper(client_request_id::text);

revoke all on function private.set_mpct_appointment_reference()
  from public, anon, authenticated;
