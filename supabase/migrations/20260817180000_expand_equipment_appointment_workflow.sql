alter table public.equipment_appointment_requests
  drop constraint equipment_appointment_duration,
  drop constraint equipment_appointment_hour_boundaries,
  drop constraint equipment_appointment_status_allowed;

alter table public.equipment_appointment_requests
  add column request_type text not null default 'instrument',
  add column request_source text not null default 'prototype',
  add column source_reference text,
  add column requester_first_name text,
  add column requester_last_name text,
  add column requester_phone text,
  add column organization text,
  add column user_type text not null default 'unknown',
  add column nau_id text,
  add column nau_email text,
  add column school text,
  add column billing_account text,
  add column supervisor text,
  add column job_title text,
  add column alternative_date date,
  add column preferred_time text not null default 'flexible',
  add column requested_duration text,
  add column sample_description text,
  add column technical_details jsonb not null default '{}'::jsonb,
  add column training_needed text not null default 'experienced',
  add column lab_assistance text not null default 'self_service',
  add column special_requirements text,
  add column course_details jsonb not null default '{}'::jsonb,
  add column billing_acknowledged_at timestamptz,
  add column estimated_cost numeric(12, 2),
  add column rate_unit text,
  add column priority text not null default 'normal',
  add column assigned_to uuid references public.profiles (id) on delete set null,
  add column safety_status text not null default 'unreviewed',
  add column training_status text not null default 'unreviewed',
  add column billing_status text not null default 'unreviewed',
  add column intake_payload jsonb not null default '{}'::jsonb;

alter table public.equipment_appointment_requests
  add constraint equipment_appointment_status_allowed
    check (status in ('pending', 'in_review', 'needs_information', 'approved', 'rejected', 'cancelled')),
  add constraint equipment_appointment_duration
    check (
      ends_at - starts_at between interval '30 minutes' and interval '9 hours'
      and mod(extract(epoch from ends_at - starts_at)::bigint, 1800) = 0
    ),
  add constraint equipment_appointment_hour_boundaries
    check (
      (starts_at at time zone 'America/Phoenix')::time >= time '08:00'
      and (starts_at at time zone 'America/Phoenix')::time < time '17:00'
      and (ends_at at time zone 'America/Phoenix')::time <= time '17:00'
      and extract(minute from starts_at at time zone 'America/Phoenix') in (0, 30)
      and extract(second from starts_at at time zone 'America/Phoenix') = 0
      and extract(minute from ends_at at time zone 'America/Phoenix') in (0, 30)
      and extract(second from ends_at at time zone 'America/Phoenix') = 0
    ),
  add constraint equipment_appointment_request_type_allowed
    check (request_type in ('instrument', 'course')),
  add constraint equipment_appointment_request_source_allowed
    check (request_source in ('prototype', 'nano.nau.edu', 'manager')),
  add constraint equipment_appointment_user_type_allowed
    check (user_type in ('unknown', 'nau_student', 'nau_faculty_staff', 'external_academic', 'industry')),
  add constraint equipment_appointment_training_needed_allowed
    check (training_needed in ('experienced', 'first_time', 'refresher')),
  add constraint equipment_appointment_assistance_allowed
    check (lab_assistance in ('self_service', 'staff_assisted', 'full_service')),
  add constraint equipment_appointment_priority_allowed
    check (priority in ('normal', 'high', 'urgent')),
  add constraint equipment_appointment_safety_status_allowed
    check (safety_status in ('unreviewed', 'cleared', 'action_required', 'not_applicable')),
  add constraint equipment_appointment_training_status_allowed
    check (training_status in ('unreviewed', 'required', 'scheduled', 'cleared', 'not_required')),
  add constraint equipment_appointment_billing_status_allowed
    check (billing_status in ('unreviewed', 'quote_required', 'verified', 'not_required')),
  add constraint equipment_appointment_intake_objects
    check (
      jsonb_typeof(technical_details) = 'object'
      and jsonb_typeof(course_details) = 'object'
      and jsonb_typeof(intake_payload) = 'object'
      and pg_column_size(intake_payload) <= 65536
    ),
  add constraint equipment_appointment_extended_field_lengths
    check (
      (source_reference is null or char_length(source_reference) <= 120)
      and (requester_first_name is null or char_length(requester_first_name) <= 60)
      and (requester_last_name is null or char_length(requester_last_name) <= 60)
      and (requester_phone is null or char_length(requester_phone) <= 30)
      and (organization is null or char_length(organization) <= 160)
      and (nau_id is null or char_length(nau_id) <= 32)
      and (nau_email is null or char_length(nau_email) <= 254)
      and (school is null or char_length(school) <= 160)
      and (billing_account is null or char_length(billing_account) <= 80)
      and (supervisor is null or char_length(supervisor) <= 120)
      and (job_title is null or char_length(job_title) <= 120)
      and char_length(preferred_time) <= 40
      and (requested_duration is null or char_length(requested_duration) <= 80)
      and (sample_description is null or char_length(sample_description) <= 2000)
      and (special_requirements is null or char_length(special_requirements) <= 3000)
      and (rate_unit is null or char_length(rate_unit) <= 80)
    ),
  add constraint equipment_appointment_estimated_cost_nonnegative
    check (estimated_cost is null or estimated_cost >= 0);

drop index equipment_appointment_active_request_idx;

create unique index equipment_appointment_active_request_idx
  on public.equipment_appointment_requests (
    lower(requester_email),
    booking_equipment_id,
    starts_at,
    ends_at
  )
  where status in ('pending', 'in_review', 'needs_information', 'approved');

create index equipment_appointment_source_reference_idx
  on public.equipment_appointment_requests (request_source, source_reference)
  where source_reference is not null;

create index equipment_appointment_assigned_status_idx
  on public.equipment_appointment_requests (assigned_to, status, created_at desc);

create table public.equipment_appointment_events (
  appointment_event_id uuid primary key default gen_random_uuid(),
  appointment_request_id uuid not null
    references public.equipment_appointment_requests (appointment_request_id) on delete cascade,
  actor_id uuid references public.profiles (id) on delete set null,
  event_type text not null,
  summary text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint equipment_appointment_event_type_allowed
    check (event_type in (
      'submitted',
      'review_started',
      'review_updated',
      'information_requested',
      'approved',
      'rejected',
      'cancelled',
      'rescheduled'
    )),
  constraint equipment_appointment_event_summary_length
    check (summary = btrim(summary) and char_length(summary) between 1 and 240),
  constraint equipment_appointment_event_details_object
    check (jsonb_typeof(details) = 'object' and pg_column_size(details) <= 16384)
);

create index equipment_appointment_events_request_created_idx
  on public.equipment_appointment_events (appointment_request_id, created_at desc);

alter table public.equipment_appointment_events enable row level security;
revoke all on public.equipment_appointment_events from public, anon, authenticated;

create or replace function private.capture_equipment_appointment_event()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  next_type text;
  next_summary text;
  next_details jsonb := '{}'::jsonb;
begin
  if tg_op = 'INSERT' then
    next_type := 'submitted';
    next_summary := 'Request submitted';
    next_details := jsonb_build_object('source', new.request_source);
  elsif new.status is distinct from old.status then
    next_type := case new.status
      when 'in_review' then 'review_started'
      when 'needs_information' then 'information_requested'
      when 'approved' then 'approved'
      when 'rejected' then 'rejected'
      when 'cancelled' then 'cancelled'
      else 'review_updated'
    end;
    next_summary := case new.status
      when 'in_review' then 'Review started'
      when 'needs_information' then 'Additional information requested'
      when 'approved' then 'Appointment approved'
      when 'rejected' then 'Request rejected'
      when 'cancelled' then 'Appointment cancelled'
      else 'Request status updated'
    end;
    next_details := jsonb_build_object('from', old.status, 'to', new.status);
  elsif new.status = 'approved'
        and (new.starts_at is distinct from old.starts_at or new.ends_at is distinct from old.ends_at) then
    next_type := 'rescheduled';
    next_summary := 'Appointment rescheduled';
    next_details := jsonb_build_object(
      'previous_starts_at', old.starts_at,
      'previous_ends_at', old.ends_at,
      'starts_at', new.starts_at,
      'ends_at', new.ends_at
    );
  elsif new.manager_notes is distinct from old.manager_notes
        or new.priority is distinct from old.priority
        or new.assigned_to is distinct from old.assigned_to
        or new.safety_status is distinct from old.safety_status
        or new.training_status is distinct from old.training_status
        or new.billing_status is distinct from old.billing_status then
    next_type := 'review_updated';
    next_summary := 'Review details updated';
    next_details := jsonb_build_object(
      'priority', new.priority,
      'safety_status', new.safety_status,
      'training_status', new.training_status,
      'billing_status', new.billing_status
    );
  else
    return new;
  end if;

  insert into public.equipment_appointment_events (
    appointment_request_id,
    actor_id,
    event_type,
    summary,
    details
  )
  values (
    new.appointment_request_id,
    (select auth.uid()),
    next_type,
    next_summary,
    next_details
  );

  return new;
end;
$$;

revoke all on function private.capture_equipment_appointment_event()
  from public, anon, authenticated;

create trigger capture_equipment_appointment_event
after insert or update on public.equipment_appointment_requests
for each row execute function private.capture_equipment_appointment_event();

insert into public.equipment_appointment_events (
  appointment_request_id,
  event_type,
  summary,
  details,
  created_at
)
select
  r.appointment_request_id,
  'submitted',
  'Request submitted',
  jsonb_build_object('source', r.request_source),
  r.created_at
from public.equipment_appointment_requests r;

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
     or p_ends_at - p_starts_at < interval '30 minutes'
     or p_ends_at - p_starts_at > interval '9 hours'
     or mod(extract(epoch from p_ends_at - p_starts_at)::bigint, 1800) <> 0 then
    raise exception 'Appointments must use one or more consecutive 30-minute slots' using errcode = '22023';
  end if;

  if local_start::date <> local_end::date
     or local_start::time < time '08:00'
     or local_start::time >= time '17:00'
     or local_end::time > time '17:00'
     or extract(minute from local_start) not in (0, 30)
     or extract(second from local_start) <> 0
     or extract(minute from local_end) not in (0, 30)
     or extract(second from local_end) <> 0 then
    raise exception 'Appointments must be between 8:00 AM and 5:00 PM Arizona time in 30-minute increments'
      using errcode = '22023';
  end if;

  if p_require_future and p_starts_at <= statement_timestamp() then
    raise exception 'Choose a future appointment time' using errcode = '22023';
  end if;
end;
$$;

create or replace function public.submit_equipment_appointment_request_v2(
  p_client_request_id uuid,
  p_booking_equipment_id uuid,
  p_request jsonb,
  p_starts_at timestamptz,
  p_ends_at timestamptz
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  request_data jsonb := coalesce(p_request, '{}'::jsonb);
  normalized_first_name text;
  normalized_last_name text;
  normalized_name text;
  normalized_email text;
  normalized_department text;
  normalized_organization text;
  normalized_purpose text;
  normalized_sample text;
  normalized_phone text;
  request_type_value text;
  user_type_value text;
  training_needed_value text;
  assistance_value text;
  technical_value jsonb;
  course_value jsonb;
  billing_acknowledged boolean;
  equipment_status text;
  equipment_category text;
  saved public.equipment_appointment_requests%rowtype;
begin
  if p_client_request_id is null or p_booking_equipment_id is null then
    raise exception 'The request identifier and equipment are required' using errcode = '22023';
  end if;
  if jsonb_typeof(request_data) <> 'object' or pg_column_size(request_data) > 65536 then
    raise exception 'The booking request is invalid or too large' using errcode = '22023';
  end if;

  normalized_first_name := regexp_replace(btrim(coalesce(request_data ->> 'first_name', '')), '[[:space:]]+', ' ', 'g');
  normalized_last_name := regexp_replace(btrim(coalesce(request_data ->> 'last_name', '')), '[[:space:]]+', ' ', 'g');
  normalized_name := btrim(concat_ws(' ', normalized_first_name, normalized_last_name));
  normalized_email := lower(btrim(coalesce(request_data ->> 'email', '')));
  normalized_phone := nullif(btrim(coalesce(request_data ->> 'phone', '')), '');
  normalized_organization := regexp_replace(btrim(coalesce(request_data ->> 'organization', '')), '[[:space:]]+', ' ', 'g');
  normalized_department := nullif(regexp_replace(btrim(coalesce(request_data ->> 'department', '')), '[[:space:]]+', ' ', 'g'), '');
  normalized_purpose := btrim(coalesce(request_data ->> 'purpose_of_use', ''));
  normalized_sample := nullif(btrim(coalesce(request_data ->> 'sample_description', '')), '');
  request_type_value := lower(btrim(coalesce(request_data ->> 'request_type', 'instrument')));
  user_type_value := lower(btrim(coalesce(request_data ->> 'user_type', '')));
  training_needed_value := lower(btrim(coalesce(request_data ->> 'training_needed', 'experienced')));
  assistance_value := lower(btrim(coalesce(request_data ->> 'lab_assistance', 'self_service')));
  technical_value := coalesce(request_data -> 'technical_details', '{}'::jsonb);
  course_value := coalesce(request_data -> 'course_details', '{}'::jsonb);
  billing_acknowledged := lower(coalesce(request_data ->> 'billing_acknowledged', 'false')) = 'true';

  if char_length(normalized_first_name) not between 1 and 60
     or char_length(normalized_last_name) not between 1 and 60 then
    raise exception 'Enter a first and last name up to 60 characters each' using errcode = '22023';
  end if;
  if char_length(normalized_email) not between 3 and 254
     or normalized_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'Enter a valid email address' using errcode = '22023';
  end if;
  if char_length(normalized_organization) not between 1 and 160 then
    raise exception 'Enter an organization or affiliation up to 160 characters' using errcode = '22023';
  end if;
  if normalized_phone is not null and (char_length(normalized_phone) > 30 or normalized_phone !~ '^[0-9+(). -]+$') then
    raise exception 'Enter a valid phone number' using errcode = '22023';
  end if;
  if request_type_value not in ('instrument', 'course')
     or user_type_value not in ('nau_student', 'nau_faculty_staff', 'external_academic', 'industry')
     or training_needed_value not in ('experienced', 'first_time', 'refresher')
     or assistance_value not in ('self_service', 'staff_assisted', 'full_service') then
    raise exception 'The booking request contains an unsupported option' using errcode = '22023';
  end if;
  if char_length(normalized_purpose) not between 1 and 1000 then
    raise exception 'Enter a purpose up to 1000 characters' using errcode = '22023';
  end if;
  if request_type_value = 'instrument' and (normalized_sample is null or char_length(normalized_sample) > 2000) then
    raise exception 'Describe the sample or specimen' using errcode = '22023';
  end if;
  if jsonb_typeof(technical_value) <> 'object' or jsonb_typeof(course_value) <> 'object' then
    raise exception 'Technical and course details must be structured objects' using errcode = '22023';
  end if;
  if not billing_acknowledged then
    raise exception 'Acknowledge the billing notice before submitting' using errcode = '22023';
  end if;

  if user_type_value in ('nau_student', 'nau_faculty_staff') then
    if nullif(btrim(coalesce(request_data ->> 'nau_id', '')), '') is null
       or nullif(btrim(coalesce(request_data ->> 'nau_email', '')), '') is null
       or normalized_department is null
       or nullif(btrim(coalesce(request_data ->> 'school', '')), '') is null then
      raise exception 'Complete the required NAU affiliation details' using errcode = '22023';
    end if;
    if lower(btrim(request_data ->> 'nau_email')) !~ '^[^@[:space:]]+@nau\.edu$' then
      raise exception 'Enter a valid NAU email address' using errcode = '22023';
    end if;
  end if;

  perform private.validate_appointment_window(p_starts_at, p_ends_at, true);

  select e.availability_status, e.category
    into equipment_status, equipment_category
    from public.booking_equipment e
   where e.booking_equipment_id = p_booking_equipment_id;

  if not found then
    raise exception 'This equipment is no longer available for booking' using errcode = 'P0002';
  end if;
  if equipment_status <> 'AVAILABLE' then
    raise exception 'Only available equipment can be booked' using errcode = '22023';
  end if;
  if request_type_value = 'course'
     and (equipment_category <> 'Educational' or user_type_value <> 'nau_faculty_staff') then
    raise exception 'Course requests require educational equipment and an NAU faculty or staff requester'
      using errcode = '22023';
  end if;

  if (
    select count(*)
    from public.equipment_appointment_requests r
    where lower(r.requester_email) = normalized_email
      and r.created_at >= statement_timestamp() - interval '24 hours'
      and r.status in ('pending', 'in_review', 'needs_information', 'approved')
  ) >= 10 then
    raise exception 'Too many active requests were submitted for this email address. Contact the lab for assistance.'
      using errcode = '22023';
  end if;

  insert into public.equipment_appointment_requests (
    client_request_id,
    booking_equipment_id,
    requester_name,
    requester_email,
    requester_department,
    purpose,
    starts_at,
    ends_at,
    request_type,
    request_source,
    source_reference,
    requester_first_name,
    requester_last_name,
    requester_phone,
    organization,
    user_type,
    nau_id,
    nau_email,
    school,
    billing_account,
    supervisor,
    job_title,
    alternative_date,
    preferred_time,
    requested_duration,
    sample_description,
    technical_details,
    training_needed,
    lab_assistance,
    special_requirements,
    course_details,
    billing_acknowledged_at,
    intake_payload
  )
  values (
    p_client_request_id,
    p_booking_equipment_id,
    normalized_name,
    normalized_email,
    normalized_department,
    normalized_purpose,
    p_starts_at,
    p_ends_at,
    request_type_value,
    'prototype',
    'MPCT-' || upper(p_client_request_id::text),
    normalized_first_name,
    normalized_last_name,
    normalized_phone,
    normalized_organization,
    user_type_value,
    nullif(btrim(coalesce(request_data ->> 'nau_id', '')), ''),
    nullif(lower(btrim(coalesce(request_data ->> 'nau_email', ''))), ''),
    nullif(btrim(coalesce(request_data ->> 'school', '')), ''),
    nullif(btrim(coalesce(request_data ->> 'billing_account', '')), ''),
    nullif(btrim(coalesce(request_data ->> 'supervisor', '')), ''),
    nullif(btrim(coalesce(request_data ->> 'job_title', '')), ''),
    nullif(request_data ->> 'alternative_date', '')::date,
    coalesce(nullif(btrim(request_data ->> 'preferred_time'), ''), 'flexible'),
    nullif(btrim(coalesce(request_data ->> 'requested_duration', '')), ''),
    normalized_sample,
    technical_value,
    training_needed_value,
    assistance_value,
    nullif(btrim(coalesce(request_data ->> 'special_requirements', '')), ''),
    course_value,
    statement_timestamp(),
    request_data
  )
  on conflict (client_request_id) do nothing
  returning * into saved;

  if not found then
    select r.*
      into saved
      from public.equipment_appointment_requests r
     where r.client_request_id = p_client_request_id;

    if saved.booking_equipment_id is distinct from p_booking_equipment_id
       or saved.requester_email is distinct from normalized_email
       or saved.starts_at is distinct from p_starts_at
       or saved.ends_at is distinct from p_ends_at then
      raise exception 'This request identifier was already used for different appointment details'
        using errcode = 'PT409';
    end if;
  end if;

  return jsonb_build_object(
    'contract_version', 2,
    'appointment_request_id', saved.appointment_request_id,
    'source_reference', saved.source_reference,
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
) from anon, authenticated;
revoke all on function public.submit_equipment_appointment_request_v2(
  uuid, uuid, jsonb, timestamptz, timestamptz
) from public;
grant execute on function public.submit_equipment_appointment_request_v2(
  uuid, uuid, jsonb, timestamptz, timestamptz
) to anon, authenticated;

create or replace function public.get_appointment_manager_v2(
  p_window_start date,
  p_window_end date
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  window_start timestamptz;
  window_end timestamptz;
begin
  if not private.is_appointment_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  if p_window_start is null or p_window_end is null
     or p_window_end < p_window_start
     or p_window_end - p_window_start > 31 then
    raise exception 'Choose a calendar range of 31 days or fewer' using errcode = '22023';
  end if;

  window_start := p_window_start::timestamp at time zone 'America/Phoenix';
  window_end := (p_window_end + 1)::timestamp at time zone 'America/Phoenix';

  return jsonb_build_object(
    'contract_version', 2,
    'generated_at', statement_timestamp(),
    'window_start', p_window_start,
    'window_end', p_window_end,
    'summary', (
      select jsonb_build_object(
        'new', count(*) filter (where r.status = 'pending'),
        'in_review', count(*) filter (where r.status = 'in_review'),
        'needs_information', count(*) filter (where r.status = 'needs_information'),
        'approved_in_window', count(*) filter (
          where r.status = 'approved' and r.starts_at >= window_start and r.starts_at < window_end
        ),
        'readiness_attention', count(*) filter (
          where r.status in ('pending', 'in_review', 'needs_information')
            and (
              r.safety_status in ('unreviewed', 'action_required')
              or r.training_status in ('unreviewed', 'required')
              or r.billing_status in ('unreviewed', 'quote_required')
            )
        )
      )
      from public.equipment_appointment_requests r
    ),
    'requests', coalesce((
      select jsonb_agg(to_jsonb(row_data) - 'sort_priority' order by row_data.sort_priority, row_data.created_at desc)
      from (
        select
          r.appointment_request_id,
          r.request_type,
          r.request_source,
          r.source_reference,
          r.status,
          r.priority,
          r.booking_equipment_id,
          e.source_equipment_id,
          e.name as equipment_name,
          e.category,
          e.availability_status,
          r.requester_name,
          r.requester_email,
          r.organization,
          r.user_type,
          r.requester_department,
          r.purpose,
          r.sample_description,
          r.starts_at,
          r.ends_at,
          r.alternative_date,
          r.preferred_time,
          r.requested_duration,
          r.training_needed,
          r.lab_assistance,
          r.safety_status,
          r.training_status,
          r.billing_status,
          r.assigned_to,
          coalesce(nullif(btrim(concat_ws(' ', a.first_name, a.last_name)), ''), nullif(a.email, '')) as assigned_to_name,
          r.created_at,
          r.updated_at,
          case r.priority when 'urgent' then 0 when 'high' then 1 else 2 end as sort_priority
        from public.equipment_appointment_requests r
        join public.booking_equipment e
          on e.booking_equipment_id = r.booking_equipment_id
        left join public.profiles a
          on a.id = r.assigned_to
        where r.status in ('pending', 'in_review', 'needs_information', 'approved')
           or r.updated_at >= statement_timestamp() - interval '90 days'
        order by sort_priority, r.created_at desc
        limit 500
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
          e.category,
          r.requester_name,
          r.request_type,
          r.lab_assistance,
          r.starts_at,
          r.ends_at,
          r.status,
          r.priority,
          r.updated_at
        from public.equipment_appointment_requests r
        join public.booking_equipment e
          on e.booking_equipment_id = r.booking_equipment_id
        where r.status = 'approved'
          and r.starts_at >= window_start
          and r.starts_at < window_end
      ) row_data
    ), '[]'::jsonb),
    'equipment', coalesce((
      select jsonb_agg(jsonb_build_object(
        'booking_equipment_id', e.booking_equipment_id,
        'source_equipment_id', e.source_equipment_id,
        'name', e.name,
        'category', e.category,
        'availability_status', e.availability_status
      ) order by e.name)
      from public.booking_equipment e
    ), '[]'::jsonb),
    'managers', coalesce((
      select jsonb_agg(jsonb_build_object(
        'profile_id', p.id,
        'name', coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.email),
        'availability', p.availability
      ) order by p.first_name, p.last_name, p.email)
      from public.profiles p
      where p.role = 'admin' and p.is_active = true
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_appointment_manager_v2(date, date) from public, anon;
grant execute on function public.get_appointment_manager_v2(date, date) to authenticated;

create or replace function public.get_equipment_appointment_request_v2(
  p_appointment_request_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  request_payload jsonb;
begin
  if not private.is_appointment_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  if p_appointment_request_id is null then
    raise exception 'Choose an appointment request' using errcode = '22023';
  end if;

  select to_jsonb(row_data)
    into request_payload
    from (
      select
        r.*,
        e.source_equipment_id,
        e.name as equipment_name,
        e.category as equipment_category,
        e.availability_status as equipment_availability_status,
        e.warning_message as equipment_warning_message,
        coalesce(nullif(btrim(concat_ws(' ', a.first_name, a.last_name)), ''), nullif(a.email, '')) as assigned_to_name,
        coalesce(nullif(btrim(concat_ws(' ', reviewer.first_name, reviewer.last_name)), ''), nullif(reviewer.email, '')) as reviewed_by_name
      from public.equipment_appointment_requests r
      join public.booking_equipment e
        on e.booking_equipment_id = r.booking_equipment_id
      left join public.profiles a
        on a.id = r.assigned_to
      left join public.profiles reviewer
        on reviewer.id = r.reviewed_by
      where r.appointment_request_id = p_appointment_request_id
    ) row_data;

  if request_payload is null then
    raise exception 'This appointment request no longer exists' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'contract_version', 2,
    'request', request_payload - 'client_request_id',
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'appointment_event_id', ev.appointment_event_id,
        'event_type', ev.event_type,
        'summary', ev.summary,
        'details', ev.details,
        'created_at', ev.created_at,
        'actor_name', coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), nullif(p.email, ''), 'System')
      ) order by ev.created_at desc)
      from public.equipment_appointment_events ev
      left join public.profiles p
        on p.id = ev.actor_id
      where ev.appointment_request_id = p_appointment_request_id
    ), '[]'::jsonb),
    'conflicts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'appointment_request_id', conflict.appointment_request_id,
        'requester_name', conflict.requester_name,
        'starts_at', conflict.starts_at,
        'ends_at', conflict.ends_at
      ) order by conflict.starts_at)
      from public.equipment_appointment_requests conflict
      where conflict.booking_equipment_id = (request_payload ->> 'booking_equipment_id')::uuid
        and conflict.status = 'approved'
        and conflict.appointment_request_id <> p_appointment_request_id
        and tstzrange(conflict.starts_at, conflict.ends_at, '[)')
          && tstzrange(
            (request_payload ->> 'starts_at')::timestamptz,
            (request_payload ->> 'ends_at')::timestamptz,
            '[)'
          )
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_equipment_appointment_request_v2(uuid) from public, anon;
grant execute on function public.get_equipment_appointment_request_v2(uuid) to authenticated;

create or replace function public.manage_equipment_appointment_v2(
  p_appointment_request_id uuid,
  p_action text,
  p_expected_updated_at timestamptz,
  p_changes jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  changes jsonb := coalesce(p_changes, '{}'::jsonb);
  current_request public.equipment_appointment_requests%rowtype;
  updated_request public.equipment_appointment_requests%rowtype;
  normalized_action text;
  next_status text;
  next_notes text;
  next_priority text;
  next_assigned_to uuid;
  next_safety_status text;
  next_training_status text;
  next_billing_status text;
  next_start timestamptz;
  next_end timestamptz;
  equipment_status text;
begin
  if not private.is_appointment_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  if jsonb_typeof(changes) <> 'object' or pg_column_size(changes) > 16384 then
    raise exception 'The review update is invalid or too large' using errcode = '22023';
  end if;

  normalized_action := lower(btrim(coalesce(p_action, '')));
  if normalized_action not in (
    'start_review',
    'save_review',
    'request_information',
    'approve',
    'reject',
    'cancel',
    'reschedule'
  ) then
    raise exception 'Choose a valid appointment action' using errcode = '22023';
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

  next_status := current_request.status;
  next_notes := case when changes ? 'manager_notes'
    then nullif(btrim(coalesce(changes ->> 'manager_notes', '')), '')
    else current_request.manager_notes end;
  next_priority := case when changes ? 'priority'
    then lower(btrim(coalesce(changes ->> 'priority', '')))
    else current_request.priority end;
  next_assigned_to := case when changes ? 'assigned_to'
    then nullif(changes ->> 'assigned_to', '')::uuid
    else current_request.assigned_to end;
  next_safety_status := case when changes ? 'safety_status'
    then lower(btrim(coalesce(changes ->> 'safety_status', '')))
    else current_request.safety_status end;
  next_training_status := case when changes ? 'training_status'
    then lower(btrim(coalesce(changes ->> 'training_status', '')))
    else current_request.training_status end;
  next_billing_status := case when changes ? 'billing_status'
    then lower(btrim(coalesce(changes ->> 'billing_status', '')))
    else current_request.billing_status end;
  next_start := case when changes ? 'starts_at'
    then nullif(changes ->> 'starts_at', '')::timestamptz
    else current_request.starts_at end;
  next_end := case when changes ? 'ends_at'
    then nullif(changes ->> 'ends_at', '')::timestamptz
    else current_request.ends_at end;

  if next_notes is not null and char_length(next_notes) > 1000 then
    raise exception 'Manager notes must be 1000 characters or fewer' using errcode = '22023';
  end if;
  if next_priority not in ('normal', 'high', 'urgent')
     or next_safety_status not in ('unreviewed', 'cleared', 'action_required', 'not_applicable')
     or next_training_status not in ('unreviewed', 'required', 'scheduled', 'cleared', 'not_required')
     or next_billing_status not in ('unreviewed', 'quote_required', 'verified', 'not_required') then
    raise exception 'The review contains an unsupported readiness value' using errcode = '22023';
  end if;

  if next_assigned_to is not null and not exists (
    select 1
    from public.profiles p
    where p.id = next_assigned_to
      and p.role = 'admin'
      and p.is_active = true
  ) then
    raise exception 'The selected manager is not available for assignment' using errcode = '22023';
  end if;

  if (changes ? 'starts_at' or changes ? 'ends_at')
     and (next_start is distinct from current_request.starts_at
       or next_end is distinct from current_request.ends_at) then
    if current_request.status = 'approved' and normalized_action <> 'reschedule' then
      raise exception 'Use the reschedule action to change an approved appointment time'
        using errcode = '22023';
    end if;
    perform private.validate_appointment_window(next_start, next_end, true);
  end if;

  if normalized_action = 'start_review' then
    if current_request.status <> 'pending' then
      raise exception 'Only new requests can be moved into review' using errcode = '22023';
    end if;
    next_status := 'in_review';
    next_assigned_to := coalesce(next_assigned_to, (select auth.uid()));
  elsif normalized_action = 'request_information' then
    if current_request.status not in ('pending', 'in_review', 'needs_information') then
      raise exception 'This request can no longer ask for information' using errcode = '22023';
    end if;
    if next_notes is null then
      raise exception 'Add a manager note explaining what information is needed' using errcode = '22023';
    end if;
    next_status := 'needs_information';
    next_assigned_to := coalesce(next_assigned_to, (select auth.uid()));
  elsif normalized_action = 'approve' then
    if current_request.status not in ('pending', 'in_review', 'needs_information') then
      raise exception 'Only active requests can be approved' using errcode = '22023';
    end if;
    perform private.validate_appointment_window(next_start, next_end, true);
    if next_safety_status not in ('cleared', 'not_applicable') then
      raise exception 'Clear the sample and safety review before approval' using errcode = '22023';
    end if;
    if next_training_status not in ('scheduled', 'cleared', 'not_required') then
      raise exception 'Resolve the training requirement before approval' using errcode = '22023';
    end if;
    if next_billing_status not in ('verified', 'not_required') then
      raise exception 'Verify billing or mark it not required before approval' using errcode = '22023';
    end if;
    select e.availability_status
      into equipment_status
      from public.booking_equipment e
     where e.booking_equipment_id = current_request.booking_equipment_id;
    if equipment_status is distinct from 'AVAILABLE' then
      raise exception 'Only available equipment can be booked' using errcode = '22023';
    end if;
    next_status := 'approved';
    next_assigned_to := coalesce(next_assigned_to, (select auth.uid()));
  elsif normalized_action = 'reject' then
    if current_request.status not in ('pending', 'in_review', 'needs_information') then
      raise exception 'Only active requests can be rejected' using errcode = '22023';
    end if;
    if next_notes is null then
      raise exception 'Add a manager note explaining the rejection' using errcode = '22023';
    end if;
    next_status := 'rejected';
  elsif normalized_action = 'cancel' then
    if current_request.status <> 'approved' then
      raise exception 'Only approved reservations can be cancelled' using errcode = '22023';
    end if;
    if next_notes is null then
      raise exception 'Add a manager note explaining the cancellation' using errcode = '22023';
    end if;
    next_status := 'cancelled';
  elsif normalized_action = 'reschedule' then
    if current_request.status <> 'approved' then
      raise exception 'Only approved appointments can be rescheduled' using errcode = '22023';
    end if;
    perform private.validate_appointment_window(next_start, next_end, true);
  elsif current_request.status in ('rejected', 'cancelled') then
    raise exception 'Closed requests cannot be edited' using errcode = '22023';
  end if;

  update public.equipment_appointment_requests
     set status = next_status,
         manager_notes = next_notes,
         priority = next_priority,
         assigned_to = next_assigned_to,
         safety_status = next_safety_status,
         training_status = next_training_status,
         billing_status = next_billing_status,
         starts_at = next_start,
         ends_at = next_end,
         reviewed_by = case
           when normalized_action in ('approve', 'reject', 'cancel', 'reschedule') then (select auth.uid())
           else reviewed_by
         end,
         reviewed_at = case
           when normalized_action in ('approve', 'reject', 'cancel', 'reschedule') then statement_timestamp()
           else reviewed_at
         end
   where appointment_request_id = current_request.appointment_request_id
  returning * into updated_request;

  return jsonb_build_object(
    'contract_version', 2,
    'appointment_request_id', updated_request.appointment_request_id,
    'status', updated_request.status,
    'updated_at', updated_request.updated_at
  );
exception
  when exclusion_violation then
    raise exception 'The selected time overlaps an approved appointment'
      using errcode = 'PT409';
end;
$$;

revoke all on function public.manage_equipment_appointment_v2(
  uuid, text, timestamptz, jsonb
) from public, anon;
grant execute on function public.manage_equipment_appointment_v2(
  uuid, text, timestamptz, jsonb
) to authenticated;
