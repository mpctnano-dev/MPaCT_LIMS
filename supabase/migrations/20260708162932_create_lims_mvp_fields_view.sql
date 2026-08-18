create view public.lims_mvp_fields
with (security_invoker = true) as
select
  e.equipment_id,

  -- Identification
  e.asset_tag,
  e.equipment_name,
  e.equipment_type,
  e.manufacturer,
  e.model,
  e.equipment_description,
  e.equipment_photo,
  e.status,
  e.installation_type,

  -- Location & Ownership
  e.current_physical_location,
  e.department_college_owner,
  lab_director.name as lab_director_name,
  current_owner.name as current_owner_name,
  custodian.name as custodian_name,

  -- Physical & Environmental Requirements
  e.required_utilities_power,
  e.physical_dimensions,
  e.equipment_weight,
  e.cleanroom_classification_required,
  e.temperature_range,
  e.vibration_table_needs,

  -- Financial
  f.equipment_price,
  f.purchase_order,
  f.payment_status,
  f.warranty_expiration_date,
  f.funding_source_type,
  f.associated_project_or_grant,

  -- Vendor Contact
  v.name as primary_vendor_name,
  v.support_phone as vendor_support_phone,
  v.support_email as vendor_support_email,

  -- Maintenance & Calibration
  m.next_pm_due_date,
  m.last_calibration_date,
  m.next_calibration_due_date,

  -- Compliance & Safety
  c.safety_inspection_date,
  c.next_inspection_due_date,
  c.required_operator_training,
  c.license_expiration_date,

  -- Documentation
  (
    select d.document_url
    from public.equipment_documents d
    where d.equipment_id = e.equipment_id
      and d.document_type = 'safety_data_sheet'
    limit 1
  ) as safety_data_sheet_url,
  (
    select d.document_url
    from public.equipment_documents d
    where d.equipment_id = e.equipment_id
      and d.document_type = 'manual'
    limit 1
  ) as manual_url,
  (
    select d.document_url
    from public.equipment_documents d
    where d.equipment_id = e.equipment_id
      and d.document_type = 'spec_sheet'
    limit 1
  ) as spec_sheet_url,

  -- Consumables
  (
    select count(*)::integer
    from public.equipment_consumables ec
    where ec.equipment_id = e.equipment_id
  ) as linked_consumables_count

from public.equipment e
left join public.equipment_financial f on f.equipment_id = e.equipment_id
left join public.equipment_maintenance m on m.equipment_id = e.equipment_id
left join public.equipment_compliance c on c.equipment_id = e.equipment_id
left join public.vendors v on v.vendor_id = f.primary_vendor_id
left join public.staff lab_director on lab_director.staff_id = e.lab_director_id
left join public.staff current_owner on current_owner.staff_id = e.current_owner_id
left join public.staff custodian on custodian.staff_id = e.custodian_id;

grant select on public.lims_mvp_fields to authenticated;
grant select on public.lims_mvp_fields to anon;
