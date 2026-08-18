-- Removing a member from access management deletes the auth user, which
-- cascades to public.profiles. Audit rows have to outlive the account they
-- name, so every column recording who did something releases to null on that
-- delete rather than blocking it under the default NO ACTION. The row stays
-- and its author becomes unattributed.
--
-- inventory_field_definitions.created_by already releases on delete.

-- ---------------------------------------------------------------------------
-- 1) Inventory change log
-- ---------------------------------------------------------------------------

alter table public.inventory_change_log
  alter column changed_by drop not null;

alter table public.inventory_change_log
  drop constraint if exists inventory_change_log_changed_by_fkey;
alter table public.inventory_change_log
  add constraint inventory_change_log_changed_by_fkey
  foreign key (changed_by)
  references auth.users (id)
  on delete set null;

-- ---------------------------------------------------------------------------
-- 2) Service log authorship
-- ---------------------------------------------------------------------------

alter table public.equipment_service_logs
  alter column created_by drop not null,
  alter column updated_by drop not null;

alter table public.equipment_service_logs
  drop constraint if exists equipment_service_logs_created_by_fkey,
  drop constraint if exists equipment_service_logs_updated_by_fkey,
  drop constraint if exists equipment_service_logs_voided_by_fkey;

alter table public.equipment_service_logs
  add constraint equipment_service_logs_created_by_fkey
    foreign key (created_by) references public.profiles (id) on delete set null,
  add constraint equipment_service_logs_updated_by_fkey
    foreign key (updated_by) references public.profiles (id) on delete set null,
  add constraint equipment_service_logs_voided_by_fkey
    foreign key (voided_by) references public.profiles (id) on delete set null;

-- A void is defined by when it happened and why. voided_by is excluded from the
-- paired state above because it is released to null when its account is
-- deleted, and a check demanding it would refuse that delete.
alter table public.equipment_service_logs
  drop constraint if exists equipment_service_logs_void_state_check;
alter table public.equipment_service_logs
  add constraint equipment_service_logs_void_state_check check (
    (voided_at is null and voided_by is null and void_reason is null)
    or (
      voided_at is not null
      and btrim(coalesce(void_reason, '')) <> ''
    )
  );

-- ---------------------------------------------------------------------------
-- 3) Archive authorship on the three inventory tables
-- ---------------------------------------------------------------------------

alter table public.equipment
  drop constraint if exists equipment_archived_by_fkey;
alter table public.equipment
  add constraint equipment_archived_by_fkey
  foreign key (archived_by) references auth.users (id) on delete set null;

alter table public.accessories
  drop constraint if exists accessories_archived_by_fkey;
alter table public.accessories
  add constraint accessories_archived_by_fkey
  foreign key (archived_by) references auth.users (id) on delete set null;

alter table public.consumables
  drop constraint if exists consumables_archived_by_fkey;
alter table public.consumables
  add constraint consumables_archived_by_fkey
  foreign key (archived_by) references auth.users (id) on delete set null;
