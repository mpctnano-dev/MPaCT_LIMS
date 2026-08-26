-- Reservation intake from nano.nau.edu.
--
-- Adds a first-class operating_modes column and a v3 submit function that
-- accepts the caller's request source and its own reference string, so records
-- from the public site and from manager entry stay distinguishable. v2 is left
-- in place, unchanged, for the existing prototype page.
--
-- v3 answers only to a caller that presents the intake secret. The secret is
-- held as a SHA-256 digest in the private schema, which PostgREST does not
-- expose, so it cannot be read back through the API. A browser cannot keep the
-- secret, so this closes the public write path without introducing any
-- credential that reaches past this one function.

create table if not exists private.appointment_intake_credentials (
  request_source text primary key,
  secret_sha256 text not null,
  rotated_at timestamptz not null default now(),
  constraint appointment_intake_source_allowed
    check (request_source in ('nano.nau.edu', 'manager')),
  constraint appointment_intake_secret_digest
    check (secret_sha256 ~ '^[a-f0-9]{64}$')
);

revoke all on table private.appointment_intake_credentials from public, anon, authenticated;

update public.booking_equipment
   set availability_status = 'AVAILABLE',
       warning_message = null
 where source_equipment_id in ('EQ-001', 'EQ-002', 'EQ-003', 'EQ-004', 'EQ-012', 'EQ-013');

alter table public.equipment_appointment_requests
  add column operating_modes jsonb not null default '[]'::jsonb;

alter table public.equipment_appointment_requests
  add constraint equipment_appointment_operating_modes_shape
    check (
      jsonb_typeof(operating_modes) = 'array'
      and jsonb_array_length(operating_modes) <= 24
      and pg_column_size(operating_modes) <= 4096
    );

create or replace function public.submit_equipment_appointment_request_v3(
  p_client_request_id uuid,
  p_source_equipment_id text,
  p_request jsonb,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_request_source text default 'nano.nau.edu',
  p_source_reference text default null,
  p_form_secret text default null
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
  modes_value jsonb;
  billing_acknowledged boolean;
  source_value text;
  reference_value text;
  expected_secret text;
  resolved_equipment_id uuid;
  equipment_status text;
  equipment_category text;
  saved public.equipment_appointment_requests%rowtype;
begin
  if p_client_request_id is null or nullif(btrim(coalesce(p_source_equipment_id, '')), '') is null then
    raise exception 'The request identifier and equipment are required' using errcode = '22023';
  end if;
  if jsonb_typeof(request_data) <> 'object' or pg_column_size(request_data) > 65536 then
    raise exception 'The booking request is invalid or too large' using errcode = '22023';
  end if;

  source_value := lower(btrim(coalesce(p_request_source, 'nano.nau.edu')));
  if source_value not in ('nano.nau.edu', 'manager') then
    raise exception 'Unknown request source' using errcode = '22023';
  end if;

  -- Server-side callers only. A browser cannot hold this secret, so a direct
  -- call from the public internet stops here.
  select c.secret_sha256
    into expected_secret
    from private.appointment_intake_credentials c
   where c.request_source = source_value;

  if not found
     or p_form_secret is null
     or encode(sha256(convert_to(p_form_secret, 'UTF8')), 'hex') is distinct from expected_secret then
    raise exception 'This request could not be authorised' using errcode = '42501';
  end if;

  reference_value := nullif(btrim(coalesce(p_source_reference, '')), '');
  if reference_value is null then
    reference_value := 'MPCT-' || upper(p_client_request_id::text);
  end if;
  if char_length(reference_value) > 64 or reference_value !~ '^[A-Za-z0-9._-]+$' then
    raise exception 'The request reference is invalid' using errcode = '22023';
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
  modes_value := coalesce(request_data -> 'operating_modes', '[]'::jsonb);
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
  if jsonb_typeof(modes_value) <> 'array' or jsonb_array_length(modes_value) > 24 then
    raise exception 'Operating modes must be a list of up to 24 entries' using errcode = '22023';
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

  select e.booking_equipment_id, e.availability_status, e.category
    into resolved_equipment_id, equipment_status, equipment_category
    from public.booking_equipment e
   where e.source_equipment_id = btrim(p_source_equipment_id);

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
    operating_modes,
    training_needed,
    lab_assistance,
    special_requirements,
    course_details,
    billing_acknowledged_at,
    intake_payload
  )
  values (
    p_client_request_id,
    resolved_equipment_id,
    normalized_name,
    normalized_email,
    normalized_department,
    normalized_purpose,
    p_starts_at,
    p_ends_at,
    request_type_value,
    source_value,
    reference_value,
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
    modes_value,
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

    if saved.booking_equipment_id is distinct from resolved_equipment_id
       or saved.requester_email is distinct from normalized_email
       or saved.starts_at is distinct from p_starts_at
       or saved.ends_at is distinct from p_ends_at then
      raise exception 'This request identifier was already used for different appointment details'
        using errcode = 'PT409';
    end if;
  end if;

  return jsonb_build_object(
    'contract_version', 3,
    'appointment_request_id', saved.appointment_request_id,
    'source_reference', saved.source_reference,
    'request_source', saved.request_source,
    'status', saved.status,
    'created_at', saved.created_at
  );
exception
  when unique_violation then
    raise exception 'An active request already exists for this equipment and time'
      using errcode = '23505';
end;
$$;

revoke all on function public.submit_equipment_appointment_request_v3(
  uuid, text, jsonb, timestamptz, timestamptz, text, text, text
) from public;

grant execute on function public.submit_equipment_appointment_request_v3(
  uuid, text, jsonb, timestamptz, timestamptz, text, text, text
) to anon, authenticated;
