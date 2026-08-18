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
  coalesce((
    select jsonb_agg(jsonb_build_object(
      'service_log_id', s.service_log_id,
      'work_order_id', s.work_order_id,
      'date_service_performed', s.date_service_performed,
      'type_of_service', s.type_of_service,
      'vendor_id', s.vendor_id,
      'vendor_name', service_vendor.name,
      'downtime_period', s.downtime_period,
      'cost_of_service', s.cost_of_service,
      'parts_used_replaced', s.parts_used_replaced,
      'notes_brief_resolution', s.notes_brief_resolution,
      'link_to_full_service_report', s.link_to_full_service_report,
      'updated_at', s.updated_at
    ) order by s.date_service_performed desc nulls last, s.service_log_id desc)
    from public.equipment_service_logs s
    left join public.vendors service_vendor on service_vendor.vendor_id = s.vendor_id
    where s.equipment_id = e.equipment_id
  ), '[]'::jsonb) as service_logs,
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

create view public.inventory_accessory_records_v1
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
  a.unit_cost,
  a.total_cost,
  a.quantity_on_hand,
  a.unit_of_measure,
  a.vendor_id,
  vendor.name as vendor_name,
  a.funding_source,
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
left join public.vendors vendor on vendor.vendor_id = a.vendor_id;

create view public.inventory_consumable_records_v1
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
  c.unit_cost,
  c.total_cost,
  c.vendor_id,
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
  c.funding_source,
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
left join public.vendors vendor on vendor.vendor_id = c.vendor_id
left join public.staff custodian on custodian.staff_id = c.custodian_id;

revoke all on public.inventory_equipment_records_v1 from public, anon;
revoke all on public.inventory_accessory_records_v1 from public, anon;
revoke all on public.inventory_consumable_records_v1 from public, anon;
grant select on public.inventory_equipment_records_v1 to authenticated;
grant select on public.inventory_accessory_records_v1 to authenticated;
grant select on public.inventory_consumable_records_v1 to authenticated;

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

  if not found or not private.inventory_has_capability('inventory.read') then
    raise exception 'Inventory access required' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'contract_version', 1,
    'profile', jsonb_build_object(
      'id', current_profile.id,
      'role', current_profile.role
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
