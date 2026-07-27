-- Service records become evidence rather than free-form notes: a typed service
-- kind, a numeric downtime, an idempotency key, authorship, and void metadata.
--
-- The read model changes in the same migration because inventory_equipment_
-- records_v1 selects the columns being dropped, and because embedding every
-- service record in the workspace payload makes the initial response grow with
-- the lifetime of each equipment item. It carries a bounded summary instead and
-- the history loads on demand.
--
-- The new required columns cannot be backfilled honestly for rows that predate
-- them, so stop rather than invent an actor or a service type.
do $guard$
begin
  if exists (select 1 from public.equipment_service_logs) then
    raise exception
      'equipment_service_logs already holds rows; backfill authorship and service type before applying this migration';
  end if;
end
$guard$;

create table if not exists public.inventory_service_types (
  service_type_code text primary key,
  label text not null,
  display_order integer not null,
  is_active boolean not null default true
);

insert into public.inventory_service_types (service_type_code, label, display_order)
values
  ('preventive_maintenance', 'Preventive maintenance', 1),
  ('calibration', 'Calibration', 2),
  ('repair', 'Repair', 3),
  ('inspection', 'Inspection', 4),
  ('installation', 'Installation', 5),
  ('other', 'Other', 6)
on conflict (service_type_code) do nothing;

alter table public.inventory_service_types enable row level security;

drop policy if exists "Authenticated users read service types" on public.inventory_service_types;
create policy "Authenticated users read service types"
on public.inventory_service_types for select
to authenticated
using ((select private.inventory_has_capability('inventory.read')));

revoke all on public.inventory_service_types from public, anon, authenticated;
grant select on public.inventory_service_types to authenticated;

drop view if exists public.inventory_equipment_records_v1;

alter table public.equipment_maintenance
  add column if not exists last_pm_completed_date date;

alter table public.equipment_maintenance
  drop constraint if exists equipment_maintenance_calibration_order_check;
alter table public.equipment_maintenance
  add constraint equipment_maintenance_calibration_order_check check (
    last_calibration_date is null
    or next_calibration_due_date is null
    or next_calibration_due_date >= last_calibration_date
  );

alter table public.equipment_service_logs
  add column if not exists service_type_code text,
  add column if not exists downtime_minutes integer,
  add column if not exists performed_by_staff_id bigint references public.staff (staff_id) on delete set null,
  add column if not exists client_request_id uuid,
  add column if not exists created_by uuid references public.profiles (id),
  add column if not exists updated_by uuid references public.profiles (id),
  add column if not exists voided_at timestamptz,
  add column if not exists voided_by uuid references public.profiles (id),
  add column if not exists void_reason text;

alter table public.equipment_service_logs
  drop column if exists type_of_service,
  drop column if exists downtime_period;

alter table public.equipment_service_logs
  alter column service_type_code set not null,
  alter column date_service_performed set not null,
  alter column client_request_id set not null,
  alter column created_by set not null,
  alter column updated_by set not null;

alter table public.equipment_service_logs
  drop constraint if exists equipment_service_logs_service_type_code_fkey;
alter table public.equipment_service_logs
  add constraint equipment_service_logs_service_type_code_fkey
  foreign key (service_type_code)
  references public.inventory_service_types (service_type_code);

alter table public.equipment_service_logs
  drop constraint if exists equipment_service_logs_client_request_id_key;
alter table public.equipment_service_logs
  add constraint equipment_service_logs_client_request_id_key unique (client_request_id);

-- Archiving is the only removal path the application offers, so a physical
-- delete of equipment that still carries service evidence is a mistake.
alter table public.equipment_service_logs
  drop constraint if exists equipment_service_logs_equipment_id_fkey;
alter table public.equipment_service_logs
  add constraint equipment_service_logs_equipment_id_fkey
  foreign key (equipment_id)
  references public.equipment (equipment_id)
  on delete restrict;

alter table public.equipment_service_logs
  drop constraint if exists equipment_service_logs_cost_check;
alter table public.equipment_service_logs
  add constraint equipment_service_logs_cost_check check (
    cost_of_service is null or cost_of_service >= 0
  );

alter table public.equipment_service_logs
  drop constraint if exists equipment_service_logs_downtime_check;
alter table public.equipment_service_logs
  add constraint equipment_service_logs_downtime_check check (
    downtime_minutes is null or downtime_minutes >= 0
  );

alter table public.equipment_service_logs
  drop constraint if exists equipment_service_logs_void_state_check;
alter table public.equipment_service_logs
  add constraint equipment_service_logs_void_state_check check (
    (voided_at is null and voided_by is null and void_reason is null)
    or (
      voided_at is not null
      and voided_by is not null
      and btrim(coalesce(void_reason, '')) <> ''
    )
  );

alter table public.equipment_service_logs
  drop constraint if exists equipment_service_logs_length_check;
alter table public.equipment_service_logs
  add constraint equipment_service_logs_length_check check (
    coalesce(char_length(work_order_id), 0) <= 100
    and coalesce(char_length(parts_used_replaced), 0) <= 2000
    and coalesce(char_length(notes_brief_resolution), 0) <= 4000
    and coalesce(char_length(link_to_full_service_report), 0) <= 2048
    and coalesce(char_length(void_reason), 0) <= 500
  );

-- There is no check constraint rejecting a future service date because
-- current_date is stable rather than immutable. That rule lives in
-- save_equipment_service_record_v1, which is the only writer.

create index if not exists equipment_service_logs_history_idx
  on public.equipment_service_logs (
    equipment_id,
    date_service_performed desc,
    service_log_id desc
  );

create index if not exists equipment_service_logs_performed_by_staff_id_idx
  on public.equipment_service_logs (performed_by_staff_id);

alter table public.inventory_change_log
  drop constraint if exists inventory_change_log_entity_type_check;
alter table public.inventory_change_log
  add constraint inventory_change_log_entity_type_check check (
    entity_type in ('equipment', 'accessory', 'consumable', 'equipment_service_record')
  );

alter table public.inventory_change_log
  drop constraint if exists inventory_change_log_action_check;
alter table public.inventory_change_log
  add constraint inventory_change_log_action_check check (
    action in ('create', 'update', 'archive', 'void')
  );

-- The equipment record view and the service-record write path both need this
-- rollup. Defining it once keeps a voided record from counting in one place and
-- not the other.
create or replace function private.service_summary(p_equipment_id bigint)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'valid_record_count', coalesce(stats.valid_record_count, 0),
    'last_service_date', latest.date_service_performed,
    'last_service_type_code', latest.service_type_code,
    'last_service_type_label', latest.label
  )
  from (select 1) anchor
  left join lateral (
    select count(*) as valid_record_count
    from public.equipment_service_logs s
    where s.equipment_id = p_equipment_id
      and s.voided_at is null
  ) stats on true
  left join lateral (
    select s.date_service_performed, s.service_type_code, t.label
    from public.equipment_service_logs s
    left join public.inventory_service_types t
      on t.service_type_code = s.service_type_code
    where s.equipment_id = p_equipment_id
      and s.voided_at is null
    order by s.date_service_performed desc, s.service_log_id desc
    limit 1
  ) latest on true;
$$;

revoke all on function private.service_summary(bigint) from public, anon;
grant execute on function private.service_summary(bigint) to authenticated;

create view public.inventory_equipment_records_v1
with (security_invoker = true) as
select
  e.equipment_id,
  e.equipment_photo,
  e.asset_tag,
  e.equipment_name,
  e.equipment_type,
  e.manufacturer,
  e.model,
  e.serial_number,
  e.equipment_description,
  e.status,
  e.current_physical_location,
  e.department_college_owner,
  e.current_owner_id,
  current_owner.name as current_owner_name,
  e.custodian_id,
  custodian.name as custodian_name,
  e.lab_director_id,
  lab_director.name as lab_director_name,
  e.technician_id,
  technician.name as technician_name,
  e.physical_dimensions,
  e.specialized_tables_benches,
  e.equipment_weight,
  e.power_type,
  e.ups_requirement,
  e.cleanroom_classification_required,
  e.humidity,
  e.temperature_range,
  e.vibration_table_needs,
  e.noise_level,
  e.samples_required,
  e.installation_type,
  e.installation_status,
  e.installation_notes,
  e.loan_status,
  e.date_of_training_scheduled,
  e.additional_requirements,
  e.custom_fields,
  e.created_at,
  e.updated_at,
  case when f.financial_id is null then null else jsonb_build_object(
    'purchase_order', f.purchase_order,
    'date_po_placed', f.date_po_placed,
    'actual_delivery_date', f.actual_delivery_date,
    'equipment_price', f.equipment_price,
    'funding_source_type', f.funding_source_type,
    'primary_vendor_id', f.primary_vendor_id,
    'primary_vendor_name', primary_vendor.name,
    'warranty_expiration_date', f.warranty_expiration_date,
    'quotation', f.quotation,
    'associated_project_or_grant', f.associated_project_or_grant,
    'updated_at', f.updated_at
  ) end as financial,
  case when m.maintenance_id is null then null else jsonb_build_object(
    'pm_schedule_frequency', m.pm_schedule_frequency,
    'last_pm_completed_date', m.last_pm_completed_date,
    'next_pm_due_date', m.next_pm_due_date,
    'last_calibration_date', m.last_calibration_date,
    'next_calibration_due_date', m.next_calibration_due_date,
    'additional_notes', m.additional_notes,
    'updated_at', m.updated_at
  ) end as maintenance,
  case when c.compliance_id is null then null else jsonb_build_object(
    'required_regulatory_body', c.required_regulatory_body,
    'safety_inspection_date', c.safety_inspection_date,
    'next_inspection_due_date', c.next_inspection_due_date,
    'license_expiration_date', c.license_expiration_date,
    'required_operator_training', c.required_operator_training,
    'updated_at', c.updated_at
  ) end as compliance,
  coalesce((
    select jsonb_agg(jsonb_build_object(
      'document_id', d.document_id,
      'document_type', d.document_type,
      'document_url', d.document_url,
      'updated_at', d.updated_at
    ) order by d.document_type)
    from public.equipment_documents d
    where d.equipment_id = e.equipment_id
  ), '[]'::jsonb) as documents,
  private.service_summary(e.equipment_id) as service_summary,
  coalesce((
    select jsonb_agg(jsonb_build_object(
      'consumable_id', linked_consumable.consumable_id,
      'name', linked_consumable.name,
      'status', linked_consumable.status,
      'quantity_on_hand', linked_consumable.quantity_on_hand,
      'unit_of_measure', linked_consumable.unit_of_measure,
      'notes', ec.notes
    ) order by linked_consumable.name)
    from public.equipment_consumables ec
    join public.consumables linked_consumable
      on linked_consumable.consumable_id = ec.consumable_id
    where ec.equipment_id = e.equipment_id
  ), '[]'::jsonb) as consumables,
  coalesce((
    select jsonb_agg(jsonb_build_object(
      'accessory_id', linked_accessory.accessory_id,
      'accessory_name', linked_accessory.accessory_name,
      'status', linked_accessory.status,
      'asset_tag', linked_accessory.asset_tag
    ) order by linked_accessory.accessory_name)
    from public.accessories linked_accessory
    where linked_accessory.equipment_id = e.equipment_id
  ), '[]'::jsonb) as accessories
from public.equipment e
left join public.staff current_owner on current_owner.staff_id = e.current_owner_id
left join public.staff custodian on custodian.staff_id = e.custodian_id
left join public.staff lab_director on lab_director.staff_id = e.lab_director_id
left join public.staff technician on technician.staff_id = e.technician_id
left join public.equipment_financial f on f.equipment_id = e.equipment_id
left join public.vendors primary_vendor on primary_vendor.vendor_id = f.primary_vendor_id
left join public.equipment_maintenance m on m.equipment_id = e.equipment_id
left join public.equipment_compliance c on c.equipment_id = e.equipment_id;

revoke all on public.inventory_equipment_records_v1 from public, anon;
grant select on public.inventory_equipment_records_v1 to authenticated;

create or replace function public.get_inventory_workspace_v1()
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  current_profile public.profiles%rowtype;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select p.*
    into current_profile
    from public.profiles p
   where p.id = (select auth.uid());

  if not found then
    raise exception 'Inventory access required' using errcode = '42501';
  end if;

  if current_profile.is_active is not true then
    raise exception 'Access revoked' using errcode = '42501';
  end if;

  if not private.inventory_has_capability('inventory.read') then
    raise exception 'Inventory access required' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'contract_version', 2,
    'profile', jsonb_build_object(
      'id', current_profile.id,
      'email', current_profile.email,
      'role', current_profile.role,
      'first_name', current_profile.first_name,
      'last_name', current_profile.last_name,
      'department', current_profile.department,
      'availability', current_profile.availability,
      'is_active', current_profile.is_active
    ),
    'capabilities', jsonb_build_object(
      'inventory_write', private.inventory_has_capability('inventory.write'),
      'fields_manage', private.inventory_has_capability('fields.manage'),
      'access_manage', private.inventory_has_capability('access.manage')
    ),
    'field_definitions', coalesce((
      select jsonb_agg(to_jsonb(d) order by d.entity_type, d.display_order, d.created_at)
      from public.inventory_field_definitions d
    ), '[]'::jsonb),
    'service_types', coalesce((
      select jsonb_agg(jsonb_build_object(
        'service_type_code', t.service_type_code,
        'label', t.label,
        'is_active', t.is_active
      ) order by t.display_order)
      from public.inventory_service_types t
    ), '[]'::jsonb),
    'equipment', coalesce((
      select jsonb_agg(to_jsonb(e) order by e.equipment_name)
      from public.inventory_equipment_records_v1 e
    ), '[]'::jsonb),
    'accessories', coalesce((
      select jsonb_agg(to_jsonb(a) order by a.accessory_name)
      from public.inventory_accessory_records_v1 a
    ), '[]'::jsonb),
    'consumables', coalesce((
      select jsonb_agg(to_jsonb(c) order by c.name)
      from public.inventory_consumable_records_v1 c
    ), '[]'::jsonb),
    'staff', coalesce((
      select jsonb_agg(jsonb_build_object(
        'staff_id', s.staff_id,
        'name', s.name
      ) order by s.name)
      from public.staff s
    ), '[]'::jsonb),
    'vendors', coalesce((
      select jsonb_agg(jsonb_build_object(
        'vendor_id', v.vendor_id,
        'name', v.name,
        'support_phone', v.support_phone,
        'support_email', v.support_email
      ) order by v.name)
      from public.vendors v
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_inventory_workspace_v1() from public, anon;
grant execute on function public.get_inventory_workspace_v1() to authenticated;
