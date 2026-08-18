insert into private.inventory_role_capabilities (role, capability)
values
  ('admin', 'financial.read'),
  ('editor', 'fields.manage'),
  ('editor', 'financial.read')
on conflict do nothing;

delete from private.inventory_role_capabilities
where role = 'viewer'
  and capability in ('inventory.write', 'fields.manage', 'financial.read', 'access.manage');

drop policy if exists "Authenticated users read equipment financial"
  on public.equipment_financial;
create policy "Authorized users read equipment financial"
on public.equipment_financial for select
to authenticated
using ((select private.inventory_has_capability('financial.read')));

-- Cost fields share rows with operational fields on these legacy tables.
-- Returning them through capability-checked helpers lets viewers keep seeing
-- quantities and service history without granting the raw financial columns.
create or replace function private.inventory_accessory_financial_v1(
  p_accessory_id bigint
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when private.inventory_has_capability('financial.read') then jsonb_build_object(
      'unit_cost', a.unit_cost,
      'total_cost', a.total_cost,
      'vendor_id', a.vendor_id,
      'funding_source', a.funding_source
    )
    else null
  end
  from public.accessories a
  where a.accessory_id = p_accessory_id;
$$;

create or replace function private.inventory_consumable_financial_v1(
  p_consumable_id bigint
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when private.inventory_has_capability('financial.read') then jsonb_build_object(
      'unit_cost', c.unit_cost,
      'total_cost', c.total_cost,
      'vendor_id', c.vendor_id,
      'funding_source', c.funding_source
    )
    else null
  end
  from public.consumables c
  where c.consumable_id = p_consumable_id;
$$;

create or replace function private.inventory_service_financial_v1(
  p_service_log_id bigint
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when private.inventory_has_capability('financial.read') then jsonb_build_object(
      'cost_of_service', s.cost_of_service
    )
    else null
  end
  from public.equipment_service_logs s
  where s.service_log_id = p_service_log_id;
$$;

revoke all on function private.inventory_accessory_financial_v1(bigint)
  from public, anon;
revoke all on function private.inventory_consumable_financial_v1(bigint)
  from public, anon;
revoke all on function private.inventory_service_financial_v1(bigint)
  from public, anon;
grant execute on function private.inventory_accessory_financial_v1(bigint)
  to authenticated;
grant execute on function private.inventory_consumable_financial_v1(bigint)
  to authenticated;
grant execute on function private.inventory_service_financial_v1(bigint)
  to authenticated;

create or replace view public.inventory_accessory_records_v1
with (security_invoker = true) as
select
  a.accessory_id,
  a.accessory_photo,
  a.accessory_name,
  a.equipment_id,
  equipment.equipment_name,
  a.asset_tag,
  a.status,
  a.manufacturer,
  a.model,
  a.accessory_type,
  a.serial_number,
  a.current_physical_location,
  a.department_college_owner,
  a.current_owner_id,
  current_owner.name as current_owner_name,
  a.custodian_id,
  custodian.name as custodian_name,
  a.team,
  a.campus,
  a.storage_location,
  (financial.value ->> 'unit_cost')::numeric(12, 2) as unit_cost,
  (financial.value ->> 'total_cost')::numeric(12, 2) as total_cost,
  a.quantity_on_hand,
  a.unit_of_measure,
  (financial.value ->> 'vendor_id')::bigint as vendor_id,
  vendor.name as vendor_name,
  financial.value ->> 'funding_source' as funding_source,
  a.item_link_url,
  a.description,
  a.remarks_notes,
  a.custom_fields,
  a.created_at,
  a.updated_at
from public.accessories a
left join public.equipment equipment on equipment.equipment_id = a.equipment_id
left join public.staff current_owner on current_owner.staff_id = a.current_owner_id
left join public.staff custodian on custodian.staff_id = a.custodian_id
left join lateral (
  select private.inventory_accessory_financial_v1(a.accessory_id) as value
) financial on true
left join public.vendors vendor
  on vendor.vendor_id = (financial.value ->> 'vendor_id')::bigint;

create or replace view public.inventory_consumable_records_v1
with (security_invoker = true) as
select
  c.consumable_id,
  c.consumable_photo,
  c.name,
  c.description,
  c.consumable_type,
  c.model_part_number,
  c.equipment_asset_id,
  c.team,
  (financial.value ->> 'unit_cost')::numeric(12, 2) as unit_cost,
  (financial.value ->> 'total_cost')::numeric(12, 2) as total_cost,
  (financial.value ->> 'vendor_id')::bigint as vendor_id,
  vendor.name as vendor_name,
  c.campus,
  c.storage_location,
  c.custodian_id,
  custodian.name as custodian_name,
  c.quantity_on_hand,
  c.minimum_required_quantity,
  c.unit_of_measure,
  c.expiry_date,
  c.seller,
  financial.value ->> 'funding_source' as funding_source,
  c.status,
  c.item_link_url,
  c.remarks_notes,
  c.custom_fields,
  c.created_at,
  c.updated_at,
  coalesce((
    select jsonb_agg(jsonb_build_object(
      'equipment_id', linked_equipment.equipment_id,
      'equipment_name', linked_equipment.equipment_name,
      'asset_tag', linked_equipment.asset_tag,
      'notes', ec.notes
    ) order by linked_equipment.equipment_name)
    from public.equipment_consumables ec
    join public.equipment linked_equipment
      on linked_equipment.equipment_id = ec.equipment_id
    where ec.consumable_id = c.consumable_id
  ), '[]'::jsonb) as equipment
from public.consumables c
left join lateral (
  select private.inventory_consumable_financial_v1(c.consumable_id) as value
) financial on true
left join public.vendors vendor
  on vendor.vendor_id = (financial.value ->> 'vendor_id')::bigint
left join public.staff custodian on custodian.staff_id = c.custodian_id;

create or replace view public.inventory_service_records_v1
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
  (financial.value ->> 'cost_of_service')::numeric(12, 2) as cost_of_service,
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
left join public.staff performed_by on performed_by.staff_id = s.performed_by_staff_id
left join lateral (
  select private.inventory_service_financial_v1(s.service_log_id) as value
) financial on true;

revoke select on public.accessories, public.consumables, public.equipment_service_logs
  from authenticated, anon, public;

grant select (
  accessory_id, accessory_photo, accessory_name, equipment_id, asset_tag, status,
  manufacturer, model, accessory_type, serial_number, current_physical_location,
  department_college_owner, current_owner_id, custodian_id, team, campus,
  storage_location, quantity_on_hand, unit_of_measure, item_link_url, description,
  remarks_notes, custom_fields, created_at, updated_at
) on public.accessories to authenticated;

grant select (
  consumable_id, consumable_photo, name, description, consumable_type,
  model_part_number, equipment_asset_id, team, campus, storage_location,
  custodian_id, quantity_on_hand, minimum_required_quantity, unit_of_measure,
  expiry_date, seller, status, item_link_url, remarks_notes, custom_fields,
  created_at, updated_at
) on public.consumables to authenticated;

grant select (
  service_log_id, equipment_id, work_order_id, date_service_performed,
  service_type_code, vendor_id, performed_by_staff_id, downtime_minutes,
  parts_used_replaced, notes_brief_resolution, link_to_full_service_report,
  client_request_id, created_by, updated_by, voided_at, voided_by, void_reason,
  created_at, updated_at
) on public.equipment_service_logs to authenticated;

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
      'access_manage', private.inventory_has_capability('access.manage'),
      'financial_read', private.inventory_has_capability('financial.read')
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

alter table public.equipment_financial
  add constraint equipment_financial_price_nonnegative_check
  check (equipment_price is null or equipment_price >= 0);

alter table public.accessories
  add constraint accessories_quantity_nonnegative_check
  check (quantity_on_hand is null or quantity_on_hand >= 0),
  add constraint accessories_costs_nonnegative_check
  check (
    (unit_cost is null or unit_cost >= 0)
    and (total_cost is null or total_cost >= 0)
  );

alter table public.consumables
  add constraint consumables_quantities_nonnegative_check
  check (
    (quantity_on_hand is null or quantity_on_hand >= 0)
    and (minimum_required_quantity is null or minimum_required_quantity >= 0)
  ),
  add constraint consumables_costs_nonnegative_check
  check (
    (unit_cost is null or unit_cost >= 0)
    and (total_cost is null or total_cost >= 0)
  );

alter table public.equipment_maintenance
  add constraint equipment_maintenance_pm_order_check
  check (
    last_pm_completed_date is null
    or next_pm_due_date is null
    or next_pm_due_date >= last_pm_completed_date
  );

alter table public.equipment_compliance
  add constraint equipment_compliance_inspection_order_check
  check (
    safety_inspection_date is null
    or next_inspection_due_date is null
    or next_inspection_due_date >= safety_inspection_date
  );

alter table public.equipment_financial
  add constraint equipment_financial_quotation_url_check
  check (
    quotation is null
    or (
      quotation = btrim(quotation)
      and char_length(quotation) <= 2048
      and quotation ~* '^https?://[^[:space:][:cntrl:]]+$'
    )
  );

alter table public.equipment_documents
  add constraint equipment_documents_url_check
  check (
    document_url is null
    or (
      document_url = btrim(document_url)
      and char_length(document_url) <= 2048
      and document_url ~* '^https?://[^[:space:][:cntrl:]]+$'
    )
  );

alter table public.accessories
  add constraint accessories_item_url_check
  check (
    item_link_url is null
    or (
      item_link_url = btrim(item_link_url)
      and char_length(item_link_url) <= 2048
      and item_link_url ~* '^https?://[^[:space:][:cntrl:]]+$'
    )
  );

alter table public.consumables
  add constraint consumables_item_url_check
  check (
    item_link_url is null
    or (
      item_link_url = btrim(item_link_url)
      and char_length(item_link_url) <= 2048
      and item_link_url ~* '^https?://[^[:space:][:cntrl:]]+$'
    )
  );

alter table public.equipment_service_logs
  add constraint equipment_service_logs_report_url_check
  check (
    link_to_full_service_report is null
    or (
      link_to_full_service_report = btrim(link_to_full_service_report)
      and char_length(link_to_full_service_report) <= 2048
      and link_to_full_service_report ~* '^https://[^[:space:][:cntrl:]]+$'
    )
  );
