-- Remove technician / training personnel fields from equipment
drop index if exists public.equipment_technician_id_idx;

alter table public.equipment
  drop column if exists technician_id,
  drop column if exists date_of_training_scheduled,
  drop column if exists additional_requirements;

-- Lab Director and installation type (MVP)
alter table public.equipment
  add column lab_director_id bigint references public.staff (staff_id) on delete set null,
  add column installation_type text check (
    installation_type is null
    or installation_type in ('vendor', 'self')
  );

create index equipment_lab_director_id_idx on public.equipment (lab_director_id);

-- Financial MVP fields
alter table public.equipment_financial
  add column payment_status text check (
    payment_status is null
    or payment_status in ('partial', 'full', 'unpaid')
  ),
  add column associated_project_or_grant text;
