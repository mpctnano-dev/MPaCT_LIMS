alter table public.equipment
  drop constraint if exists equipment_installation_type_check;

alter table public.equipment
  add constraint equipment_installation_type_check
  check (
    installation_type is null
    or installation_type in ('vendor', 'self')
  );
