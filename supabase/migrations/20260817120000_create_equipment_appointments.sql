create extension if not exists btree_gist with schema extensions;

create table public.booking_equipment (
  booking_equipment_id uuid primary key default gen_random_uuid(),
  source_equipment_id text not null unique,
  name text not null,
  category text not null,
  availability_status text not null,
  warning_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint booking_equipment_source_id_format
    check (source_equipment_id ~ '^EQ-[0-9]{3}$'),
  constraint booking_equipment_name_length
    check (name = btrim(name) and char_length(name) between 1 and 160),
  constraint booking_equipment_category_length
    check (category = btrim(category) and char_length(category) between 1 and 80),
  constraint booking_equipment_status_allowed
    check (availability_status in ('AVAILABLE', 'EXPECTED')),
  constraint booking_equipment_warning_length
    check (warning_message is null or char_length(warning_message) <= 1200)
);

create table public.equipment_appointment_requests (
  appointment_request_id uuid primary key default gen_random_uuid(),
  client_request_id uuid not null unique,
  booking_equipment_id uuid not null
    references public.booking_equipment (booking_equipment_id),
  requester_name text not null,
  requester_email text not null,
  requester_department text,
  purpose text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'pending',
  manager_notes text,
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint equipment_appointment_requester_name_length
    check (requester_name = btrim(requester_name) and char_length(requester_name) between 1 and 120),
  constraint equipment_appointment_requester_email_length
    check (requester_email = lower(btrim(requester_email)) and char_length(requester_email) between 3 and 254),
  constraint equipment_appointment_department_length
    check (
      requester_department is null
      or (requester_department = btrim(requester_department) and char_length(requester_department) between 1 and 120)
    ),
  constraint equipment_appointment_purpose_length
    check (purpose = btrim(purpose) and char_length(purpose) between 1 and 1000),
  constraint equipment_appointment_manager_notes_length
    check (manager_notes is null or char_length(manager_notes) <= 1000),
  constraint equipment_appointment_status_allowed
    check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  constraint equipment_appointment_range_order
    check (ends_at > starts_at),
  constraint equipment_appointment_duration
    check (
      ends_at - starts_at between interval '1 hour' and interval '9 hours'
      and mod(extract(epoch from ends_at - starts_at)::bigint, 3600) = 0
    ),
  constraint equipment_appointment_same_local_day
    check (
      (starts_at at time zone 'America/Phoenix')::date
      = (ends_at at time zone 'America/Phoenix')::date
    ),
  constraint equipment_appointment_hour_boundaries
    check (
      (starts_at at time zone 'America/Phoenix')::time >= time '08:00'
      and (starts_at at time zone 'America/Phoenix')::time < time '17:00'
      and (ends_at at time zone 'America/Phoenix')::time <= time '17:00'
      and extract(minute from starts_at at time zone 'America/Phoenix') = 0
      and extract(second from starts_at at time zone 'America/Phoenix') = 0
      and extract(minute from ends_at at time zone 'America/Phoenix') = 0
      and extract(second from ends_at at time zone 'America/Phoenix') = 0
    ),
  constraint equipment_appointment_approved_overlap
    exclude using gist (
      booking_equipment_id with =,
      tstzrange(starts_at, ends_at, '[)') with &&
    ) where (status = 'approved')
);

create index equipment_appointment_status_start_idx
  on public.equipment_appointment_requests (status, starts_at);

create index equipment_appointment_equipment_start_idx
  on public.equipment_appointment_requests (booking_equipment_id, starts_at);

create unique index equipment_appointment_active_request_idx
  on public.equipment_appointment_requests (
    lower(requester_email),
    booking_equipment_id,
    starts_at,
    ends_at
  )
  where status in ('pending', 'approved');

alter table public.booking_equipment enable row level security;
alter table public.equipment_appointment_requests enable row level security;

revoke all on public.booking_equipment from public, anon, authenticated;
revoke all on public.equipment_appointment_requests from public, anon, authenticated;

create or replace function private.validate_appointment_window(
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_require_future boolean default true
)
returns void
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  local_start timestamp;
  local_end timestamp;
begin
  if p_starts_at is null or p_ends_at is null then
    raise exception 'Choose a date and at least one time slot' using errcode = '22023';
  end if;

  local_start := p_starts_at at time zone 'America/Phoenix';
  local_end := p_ends_at at time zone 'America/Phoenix';

  if p_ends_at <= p_starts_at
     or p_ends_at - p_starts_at < interval '1 hour'
     or p_ends_at - p_starts_at > interval '9 hours'
     or mod(extract(epoch from p_ends_at - p_starts_at)::bigint, 3600) <> 0 then
    raise exception 'Appointments must use one or more consecutive one-hour slots' using errcode = '22023';
  end if;

  if local_start::date <> local_end::date
     or local_start::time < time '08:00'
     or local_start::time >= time '17:00'
     or local_end::time > time '17:00'
     or extract(minute from local_start) <> 0
     or extract(second from local_start) <> 0
     or extract(minute from local_end) <> 0
     or extract(second from local_end) <> 0 then
    raise exception 'Appointments must be between 8:00 AM and 5:00 PM Arizona time' using errcode = '22023';
  end if;

  if p_require_future and p_starts_at <= statement_timestamp() then
    raise exception 'Choose a future appointment time' using errcode = '22023';
  end if;
end;
$$;

revoke all on function private.validate_appointment_window(timestamptz, timestamptz, boolean)
  from public, anon, authenticated;

create or replace function private.is_appointment_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and p.role = 'admin'
      and p.is_active = true
  );
$$;

revoke all on function private.is_appointment_admin() from public, anon, authenticated;

create or replace function public.set_equipment_appointment_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := statement_timestamp();
  return new;
end;
$$;

revoke all on function public.set_equipment_appointment_updated_at() from public, anon, authenticated;

create trigger set_booking_equipment_updated_at
before update on public.booking_equipment
for each row execute function public.set_equipment_appointment_updated_at();

create trigger set_equipment_appointment_request_updated_at
before update on public.equipment_appointment_requests
for each row execute function public.set_equipment_appointment_updated_at();

insert into public.booking_equipment (
  source_equipment_id,
  name,
  category,
  availability_status,
  warning_message
)
values
  ('EQ-001', 'Amatrol 87-MS1 Pick and Place', 'Educational', 'EXPECTED', null),
  ('EQ-002', 'Amatrol 87-MS2 Gauging Station', 'Educational', 'EXPECTED', null),
  ('EQ-003', 'Amatrol 87-MS7 Inventory Storage', 'Educational', 'EXPECTED', null),
  ('EQ-004', 'Amatrol Smart Robot Workcell', 'Educational', 'EXPECTED', null),
  ('EQ-005', 'B-2 Atomic Force Microscope (AFM)', 'Metrology', 'AVAILABLE', null),
  ('EQ-006', 'Bambu Lab H2D 3D Printer', 'Fabrication', 'AVAILABLE', null),
  ('EQ-007', 'BELPREP VAC Series', 'Metrology', 'AVAILABLE', null),
  ('EQ-008', 'BELSORP MAX X Surface and Pore Analyzer', 'Metrology', 'AVAILABLE', null),
  ('EQ-009', 'CSZ Environmental Chamber', 'Electrical', 'EXPECTED', null),
  ('EQ-010', 'Ellipsometer', 'Metrology', 'EXPECTED', null),
  ('EQ-011', 'Fluke P3114 Oil Deadweight Tester', 'Metrology', 'AVAILABLE', null),
  ('EQ-012', 'Haas Desktop Lathe', 'Educational', 'EXPECTED', null),
  ('EQ-013', 'Haas Desktop Mill', 'Educational', 'EXPECTED', null),
  ('EQ-014', 'Keithley 2110 5.5 Digit Multimeter', 'Electrical', 'AVAILABLE', null),
  ('EQ-015', 'Keyence VHX-7000 Digital Microscope', 'Metrology', 'AVAILABLE', null),
  ('EQ-016', 'Keyence VK-X3000 3D Surface Profiler', 'Metrology', 'AVAILABLE', null),
  ('EQ-017', 'Keyence WM-6000 Wide Area CMM', 'Metrology', 'EXPECTED', null),
  ('EQ-018', 'Keysight E4990A Impedance Analyzer', 'Electrical', 'EXPECTED', null),
  ('EQ-019', 'LN2 Storage and Dewars', 'Support Systems', 'EXPECTED', null),
  (
    'EQ-020',
    'LPKF ProtoLaser R4',
    'Fabrication',
    'AVAILABLE',
    'The LPKF ProtoLaser R4 is currently operating with reduced laser power due to a scheduled optics realignment. Throughput may be slower than usual. Expected to return to full power by April 15, 2026. Please plan your reservations accordingly and contact the tool owner if you have questions about specific material requirements.'
  ),
  ('EQ-021', 'Montana CryoAdvance 50', 'Electrical', 'EXPECTED', null),
  ('EQ-022', 'MPI TS200 Probe Station', 'Electrical', 'EXPECTED', null),
  ('EQ-023', 'NIL Technology CNI v3.0', 'Fabrication', 'EXPECTED', null),
  ('EQ-025', 'PELCO FlexScribe 300', 'Educational', 'AVAILABLE', null),
  ('EQ-026', 'Photoluminescence Spectrometer', 'Metrology', 'AVAILABLE', null),
  ('EQ-027', 'Scanning Electron Microscope (SEM)', 'Metrology', 'EXPECTED', null),
  ('EQ-028', 'Seebeck and Resistivity Instrument', 'Electrical', 'AVAILABLE', null),
  ('EQ-029', 'SIMS Workstation', 'Metrology', 'EXPECTED', null),
  ('EQ-030', 'Spatial Light Modulator', 'Metrology', 'EXPECTED', null),
  ('EQ-031', 'SUSS Mask Aligner', 'Fabrication', 'EXPECTED', null),
  ('EQ-032', 'Tektronix AFG1022 Function Generator', 'Electrical', 'AVAILABLE', null),
  ('EQ-033', 'Tektronix TBS1052C Digital Oscilloscope', 'Electrical', 'AVAILABLE', null),
  ('EQ-034', 'TEM Prep - Dimple Grinder', 'Sample Prep', 'EXPECTED', null),
  ('EQ-035', 'TEM Prep - Disk Grinder', 'Sample Prep', 'EXPECTED', null),
  ('EQ-036', 'TEM Prep - Ion Beam Mill', 'Sample Prep', 'EXPECTED', null),
  ('EQ-037', 'Transmission Electron Microscope (TEM)', 'Metrology', 'EXPECTED', null),
  ('EQ-038', 'Tresky T-4909 Die Bonder', 'Fabrication', 'AVAILABLE', null),
  ('EQ-039', 'Vector Network Analyzer (VNA)', 'Electrical', 'EXPECTED', null),
  ('EQ-040', 'Voltera V-One PCB Printer', 'Educational', 'AVAILABLE', null),
  ('EQ-041', 'West-Bond Wire Bonder', 'Fabrication', 'AVAILABLE', null),
  ('EQ-042', 'XRD (X-Ray Diffraction)', 'Metrology', 'EXPECTED', null)
on conflict (source_equipment_id) do update
set name = excluded.name,
    category = excluded.category,
    availability_status = excluded.availability_status,
    warning_message = excluded.warning_message;

create or replace function public.get_booking_equipment_v1()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'contract_version', 1,
    'equipment', coalesce(jsonb_agg(jsonb_build_object(
      'booking_equipment_id', e.booking_equipment_id,
      'source_equipment_id', e.source_equipment_id,
      'name', e.name,
      'category', e.category,
      'availability_status', e.availability_status,
      'warning_message', e.warning_message
    ) order by e.category, e.name), '[]'::jsonb)
  )
  from public.booking_equipment e;
$$;

revoke all on function public.get_booking_equipment_v1() from public;
grant execute on function public.get_booking_equipment_v1() to anon, authenticated;

create or replace function public.get_equipment_booking_availability_v1(
  p_booking_equipment_id uuid,
  p_date date
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  day_start timestamptz;
  day_end timestamptz;
  equipment_exists boolean;
begin
  if p_booking_equipment_id is null or p_date is null then
    raise exception 'Choose equipment and a date' using errcode = '22023';
  end if;

  select exists (
    select 1
    from public.booking_equipment e
    where e.booking_equipment_id = p_booking_equipment_id
  ) into equipment_exists;

  if not equipment_exists then
    raise exception 'This equipment is no longer available for booking' using errcode = 'P0002';
  end if;

  day_start := p_date::timestamp at time zone 'America/Phoenix';
  day_end := (p_date + 1)::timestamp at time zone 'America/Phoenix';

  return jsonb_build_object(
    'contract_version', 1,
    'booking_equipment_id', p_booking_equipment_id,
    'date', p_date,
    'approved', coalesce((
      select jsonb_agg(jsonb_build_object(
        'appointment_request_id', r.appointment_request_id,
        'starts_at', r.starts_at,
        'ends_at', r.ends_at
      ) order by r.starts_at)
      from public.equipment_appointment_requests r
      where r.booking_equipment_id = p_booking_equipment_id
        and r.status = 'approved'
        and r.starts_at >= day_start
        and r.starts_at < day_end
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_equipment_booking_availability_v1(uuid, date) from public;
grant execute on function public.get_equipment_booking_availability_v1(uuid, date)
  to anon, authenticated;

create or replace function public.submit_equipment_appointment_request_v1(
  p_client_request_id uuid,
  p_booking_equipment_id uuid,
  p_requester_name text,
  p_requester_email text,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_purpose text,
  p_requester_department text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  normalized_name text;
  normalized_email text;
  normalized_department text;
  normalized_purpose text;
  equipment_status text;
  saved public.equipment_appointment_requests%rowtype;
begin
  normalized_name := regexp_replace(btrim(coalesce(p_requester_name, '')), '[[:space:]]+', ' ', 'g');
  normalized_email := lower(btrim(coalesce(p_requester_email, '')));
  normalized_department := nullif(regexp_replace(btrim(coalesce(p_requester_department, '')), '[[:space:]]+', ' ', 'g'), '');
  normalized_purpose := btrim(coalesce(p_purpose, ''));

  if p_client_request_id is null then
    raise exception 'The request identifier is missing' using errcode = '22023';
  end if;
  if char_length(normalized_name) not between 1 and 120 then
    raise exception 'Enter a name up to 120 characters' using errcode = '22023';
  end if;
  if char_length(normalized_email) not between 3 and 254
     or normalized_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'Enter a valid email address' using errcode = '22023';
  end if;
  if normalized_department is not null and char_length(normalized_department) > 120 then
    raise exception 'Department must be 120 characters or fewer' using errcode = '22023';
  end if;
  if char_length(normalized_purpose) not between 1 and 1000 then
    raise exception 'Enter a purpose up to 1000 characters' using errcode = '22023';
  end if;

  perform private.validate_appointment_window(p_starts_at, p_ends_at, true);

  select e.availability_status
    into equipment_status
    from public.booking_equipment e
   where e.booking_equipment_id = p_booking_equipment_id;

  if not found then
    raise exception 'This equipment is no longer available for booking' using errcode = 'P0002';
  end if;
  if equipment_status <> 'AVAILABLE' then
    raise exception 'Only available equipment can be booked' using errcode = '22023';
  end if;

  insert into public.equipment_appointment_requests (
    client_request_id,
    booking_equipment_id,
    requester_name,
    requester_email,
    requester_department,
    purpose,
    starts_at,
    ends_at
  )
  values (
    p_client_request_id,
    p_booking_equipment_id,
    normalized_name,
    normalized_email,
    normalized_department,
    normalized_purpose,
    p_starts_at,
    p_ends_at
  )
  on conflict (client_request_id) do nothing
  returning * into saved;

  if not found then
    select r.*
      into saved
      from public.equipment_appointment_requests r
     where r.client_request_id = p_client_request_id;
  end if;

  return jsonb_build_object(
    'appointment_request_id', saved.appointment_request_id,
    'status', saved.status,
    'created_at', saved.created_at
  );
exception
  when unique_violation then
    raise exception 'An active request already exists for this equipment and time'
      using errcode = '23505';
end;
$$;

revoke all on function public.submit_equipment_appointment_request_v1(
  uuid, uuid, text, text, timestamptz, timestamptz, text, text
) from public;
grant execute on function public.submit_equipment_appointment_request_v1(
  uuid, uuid, text, text, timestamptz, timestamptz, text, text
) to anon, authenticated;

create or replace function public.get_appointment_manager_v1(p_calendar_date date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  day_start timestamptz;
  day_end timestamptz;
begin
  if not private.is_appointment_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  if p_calendar_date is null then
    raise exception 'Choose a calendar date' using errcode = '22023';
  end if;

  day_start := p_calendar_date::timestamp at time zone 'America/Phoenix';
  day_end := (p_calendar_date + 1)::timestamp at time zone 'America/Phoenix';

  return jsonb_build_object(
    'contract_version', 1,
    'calendar_date', p_calendar_date,
    'pending', coalesce((
      select jsonb_agg(to_jsonb(row_data) order by row_data.starts_at, row_data.created_at)
      from (
        select
          r.appointment_request_id,
          r.booking_equipment_id,
          e.source_equipment_id,
          e.name as equipment_name,
          e.category,
          e.availability_status,
          r.requester_name,
          r.requester_email,
          r.requester_department,
          r.purpose,
          r.starts_at,
          r.ends_at,
          r.status,
          r.manager_notes,
          r.created_at,
          r.updated_at
        from public.equipment_appointment_requests r
        join public.booking_equipment e
          on e.booking_equipment_id = r.booking_equipment_id
        where r.status = 'pending'
        order by r.starts_at, r.created_at
        limit 200
      ) row_data
    ), '[]'::jsonb),
    'schedule', coalesce((
      select jsonb_agg(to_jsonb(row_data) order by row_data.starts_at)
      from (
        select
          r.appointment_request_id,
          r.booking_equipment_id,
          e.source_equipment_id,
          e.name as equipment_name,
          r.requester_name,
          r.requester_email,
          r.requester_department,
          r.purpose,
          r.starts_at,
          r.ends_at,
          r.status,
          r.manager_notes,
          r.created_at,
          r.updated_at
        from public.equipment_appointment_requests r
        join public.booking_equipment e
          on e.booking_equipment_id = r.booking_equipment_id
        where r.status = 'approved'
          and r.starts_at >= day_start
          and r.starts_at < day_end
      ) row_data
    ), '[]'::jsonb),
    'recent', coalesce((
      select jsonb_agg(to_jsonb(row_data) order by row_data.updated_at desc)
      from (
        select
          r.appointment_request_id,
          e.source_equipment_id,
          e.name as equipment_name,
          r.requester_name,
          r.starts_at,
          r.ends_at,
          r.status,
          r.manager_notes,
          r.reviewed_at,
          r.updated_at
        from public.equipment_appointment_requests r
        join public.booking_equipment e
          on e.booking_equipment_id = r.booking_equipment_id
        where r.status in ('approved', 'rejected', 'cancelled')
        order by r.updated_at desc
        limit 40
      ) row_data
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_appointment_manager_v1(date) from public, anon;
grant execute on function public.get_appointment_manager_v1(date) to authenticated;

create or replace function public.manage_equipment_appointment_v1(
  p_appointment_request_id uuid,
  p_action text,
  p_expected_updated_at timestamptz,
  p_starts_at timestamptz default null,
  p_ends_at timestamptz default null,
  p_manager_notes text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  current_request public.equipment_appointment_requests%rowtype;
  updated_request public.equipment_appointment_requests%rowtype;
  normalized_action text;
  normalized_notes text;
  next_start timestamptz;
  next_end timestamptz;
  equipment_status text;
begin
  if not private.is_appointment_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  normalized_action := lower(btrim(coalesce(p_action, '')));
  normalized_notes := nullif(btrim(coalesce(p_manager_notes, '')), '');
  if normalized_action not in ('approve', 'reject', 'cancel', 'reschedule') then
    raise exception 'Choose a valid appointment action' using errcode = '22023';
  end if;
  if normalized_notes is not null and char_length(normalized_notes) > 1000 then
    raise exception 'Manager notes must be 1000 characters or fewer' using errcode = '22023';
  end if;

  select r.*
    into current_request
    from public.equipment_appointment_requests r
   where r.appointment_request_id = p_appointment_request_id
   for update;

  if not found then
    raise exception 'This appointment request no longer exists' using errcode = 'P0002';
  end if;
  if current_request.updated_at is distinct from p_expected_updated_at then
    raise exception 'This appointment changed after it was opened' using errcode = 'PT409';
  end if;

  if normalized_action = 'approve' then
    if current_request.status <> 'pending' then
      raise exception 'Only pending requests can be approved' using errcode = '22023';
    end if;
    next_start := coalesce(p_starts_at, current_request.starts_at);
    next_end := coalesce(p_ends_at, current_request.ends_at);
  elsif normalized_action = 'reschedule' then
    if current_request.status <> 'approved' then
      raise exception 'Only approved appointments can be rescheduled' using errcode = '22023';
    end if;
    next_start := p_starts_at;
    next_end := p_ends_at;
  end if;

  if normalized_action in ('approve', 'reschedule') then
    perform private.validate_appointment_window(next_start, next_end, true);
    select e.availability_status
      into equipment_status
      from public.booking_equipment e
     where e.booking_equipment_id = current_request.booking_equipment_id;
    if equipment_status is distinct from 'AVAILABLE' then
      raise exception 'Only available equipment can be booked' using errcode = '22023';
    end if;
  end if;

  if normalized_action = 'approve' then
    update public.equipment_appointment_requests
       set status = 'approved',
           starts_at = next_start,
           ends_at = next_end,
           manager_notes = normalized_notes,
           reviewed_by = (select auth.uid()),
           reviewed_at = statement_timestamp()
     where appointment_request_id = current_request.appointment_request_id
    returning * into updated_request;
  elsif normalized_action = 'reject' then
    if current_request.status <> 'pending' then
      raise exception 'Only pending requests can be rejected' using errcode = '22023';
    end if;
    update public.equipment_appointment_requests
       set status = 'rejected',
           manager_notes = normalized_notes,
           reviewed_by = (select auth.uid()),
           reviewed_at = statement_timestamp()
     where appointment_request_id = current_request.appointment_request_id
    returning * into updated_request;
  elsif normalized_action = 'cancel' then
    if current_request.status not in ('pending', 'approved') then
      raise exception 'This request can no longer be cancelled' using errcode = '22023';
    end if;
    update public.equipment_appointment_requests
       set status = 'cancelled',
           manager_notes = normalized_notes,
           reviewed_by = (select auth.uid()),
           reviewed_at = statement_timestamp()
     where appointment_request_id = current_request.appointment_request_id
    returning * into updated_request;
  else
    update public.equipment_appointment_requests
       set starts_at = next_start,
           ends_at = next_end,
           manager_notes = normalized_notes,
           reviewed_by = (select auth.uid()),
           reviewed_at = statement_timestamp()
     where appointment_request_id = current_request.appointment_request_id
    returning * into updated_request;
  end if;

  return to_jsonb(updated_request);
exception
  when exclusion_violation then
    raise exception 'The selected time overlaps an approved appointment'
      using errcode = 'PT409';
end;
$$;

revoke all on function public.manage_equipment_appointment_v1(
  uuid, text, timestamptz, timestamptz, timestamptz, text
) from public, anon;
grant execute on function public.manage_equipment_appointment_v1(
  uuid, text, timestamptz, timestamptz, timestamptz, text
) to authenticated;
