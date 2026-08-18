drop view if exists public.lims_mvp_fields;

alter table public.equipment
  add column if not exists technician_id bigint references public.staff (staff_id) on delete set null,
  add column if not exists loan_status text,
  add column if not exists installation_notes text,
  add column if not exists installation_status text;

alter table public.equipment
  drop column if exists equipment_status_verified,
  drop column if exists date_of_last_inventory_check,
  drop column if exists required_utilities_power;

alter table public.equipment_financial
  drop column if exists total_capitalized_cost,
  drop column if exists payment_status;

alter table public.accessories
  alter column unit_cost type numeric(12, 2),
  alter column total_cost type numeric(12, 2),
  alter column quantity_on_hand type numeric(12, 2);

alter table public.consumables
  alter column unit_cost type numeric(12, 2),
  alter column total_cost type numeric(12, 2),
  alter column quantity_on_hand type numeric(12, 2),
  alter column minimum_required_quantity type numeric(12, 2);

create index if not exists equipment_technician_id_idx
  on public.equipment (technician_id);

create index if not exists accessories_equipment_id_idx
  on public.accessories (equipment_id);

create index if not exists accessories_vendor_id_idx
  on public.accessories (vendor_id);

create index if not exists consumables_vendor_id_idx
  on public.consumables (vendor_id);

create index if not exists consumables_custodian_id_idx
  on public.consumables (custodian_id);

create view public.lims_mvp_fields
with (security_invoker = true) as
select
  e.equipment_id,
  e.asset_tag,
  e.equipment_name,
  e.equipment_type,
  e.manufacturer,
  e.model,
  e.equipment_description,
  e.equipment_photo,
  e.status,
  e.installation_type,
  e.installation_status,
  e.installation_notes,
  e.loan_status,
  e.current_physical_location,
  e.department_college_owner,
  lab_director.name as lab_director_name,
  current_owner.name as current_owner_name,
  custodian.name as custodian_name,
  technician.name as technician_name,
  e.physical_dimensions,
  e.equipment_weight,
  e.cleanroom_classification_required,
  e.temperature_range,
  e.vibration_table_needs,
  f.equipment_price,
  f.purchase_order,
  f.warranty_expiration_date,
  f.funding_source_type,
  f.associated_project_or_grant,
  v.name as primary_vendor_name,
  v.support_phone as vendor_support_phone,
  v.support_email as vendor_support_email,
  m.next_pm_due_date,
  m.last_calibration_date,
  m.next_calibration_due_date,
  c.safety_inspection_date,
  c.next_inspection_due_date,
  c.required_operator_training,
  c.license_expiration_date,
  (select d.document_url from public.equipment_documents d
    where d.equipment_id = e.equipment_id and d.document_type = 'safety_data_sheet' limit 1)
    as safety_data_sheet_url,
  (select d.document_url from public.equipment_documents d
    where d.equipment_id = e.equipment_id and d.document_type = 'manual' limit 1)
    as manual_url,
  (select d.document_url from public.equipment_documents d
    where d.equipment_id = e.equipment_id and d.document_type = 'spec_sheet' limit 1)
    as spec_sheet_url,
  (select count(*)::integer from public.equipment_consumables ec
    where ec.equipment_id = e.equipment_id) as linked_consumables_count,
  (select count(*)::integer from public.accessories a
    where a.equipment_id = e.equipment_id) as linked_accessories_count
from public.equipment e
left join public.equipment_financial f on f.equipment_id = e.equipment_id
left join public.equipment_maintenance m on m.equipment_id = e.equipment_id
left join public.equipment_compliance c on c.equipment_id = e.equipment_id
left join public.vendors v on v.vendor_id = f.primary_vendor_id
left join public.staff lab_director on lab_director.staff_id = e.lab_director_id
left join public.staff current_owner on current_owner.staff_id = e.current_owner_id
left join public.staff custodian on custodian.staff_id = e.custodian_id
left join public.staff technician on technician.staff_id = e.technician_id;

revoke all on public.lims_mvp_fields from public, anon;
grant select on public.lims_mvp_fields to authenticated;
