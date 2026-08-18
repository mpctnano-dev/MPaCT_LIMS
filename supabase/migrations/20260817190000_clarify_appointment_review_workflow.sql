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
      when 'in_review' then case
        when old.status = 'needs_information' then 'Review resumed'
        else 'Review started'
      end
      when 'needs_information' then 'Waiting for requester information'
      when 'approved' then 'Appointment approved'
      when 'rejected' then 'Request declined'
      when 'cancelled' then 'Appointment cancelled'
      else 'Request status updated'
    end;
    next_details := jsonb_build_object('from', old.status, 'to', new.status);
    if new.status = 'needs_information' then
      next_details := next_details || jsonb_build_object('notification_sent', false);
    end if;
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
    'resume_review',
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
  elsif normalized_action = 'resume_review' then
    if current_request.status <> 'needs_information' then
      raise exception 'Only requests waiting for information can resume review' using errcode = '22023';
    end if;
    next_status := 'in_review';
    next_assigned_to := coalesce(next_assigned_to, (select auth.uid()));
  elsif normalized_action = 'request_information' then
    if current_request.status <> 'in_review' then
      raise exception 'Start or resume review before waiting for requester information' using errcode = '22023';
    end if;
    if next_notes is null then
      raise exception 'Add an internal note explaining what information is needed' using errcode = '22023';
    end if;
    next_status := 'needs_information';
    next_assigned_to := coalesce(next_assigned_to, (select auth.uid()));
  elsif normalized_action = 'approve' then
    if current_request.status <> 'in_review' then
      raise exception 'Start or resume review before approval' using errcode = '22023';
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
      raise exception 'Only active requests can be declined' using errcode = '22023';
    end if;
    if next_notes is null then
      raise exception 'Add an internal note explaining why the request is being declined' using errcode = '22023';
    end if;
    next_status := 'rejected';
  elsif normalized_action = 'cancel' then
    if current_request.status <> 'approved' then
      raise exception 'Only approved reservations can be cancelled' using errcode = '22023';
    end if;
    if next_notes is null then
      raise exception 'Add an internal note explaining the cancellation' using errcode = '22023';
    end if;
    next_status := 'cancelled';
  elsif normalized_action = 'reschedule' then
    if current_request.status <> 'approved' then
      raise exception 'Only approved appointments can be rescheduled' using errcode = '22023';
    end if;
    perform private.validate_appointment_window(next_start, next_end, true);
  elsif normalized_action = 'save_review' then
    if current_request.status not in ('in_review', 'needs_information', 'approved') then
      raise exception 'Start review before saving review details' using errcode = '22023';
    end if;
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
