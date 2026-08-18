-- The inventory views run with security_invoker = true, so the base-table
-- SELECT policies are the real access control, not decoration. They were
-- written as `using (true)` before profiles gained an active flag, which lets a
-- deactivated account still read every inventory table straight through
-- PostgREST even though get_inventory_workspace_v1 refuses it.
--
-- inventory_has_capability already joins profiles and checks is_active, so
-- routing every read policy through it makes the direct table path agree with
-- the workspace path.

drop policy if exists "Authenticated users read equipment" on public.equipment;
create policy "Authenticated users read equipment"
on public.equipment for select
to authenticated
using (
  archived_at is null
  and (select private.inventory_has_capability('inventory.read'))
);

drop policy if exists "Authenticated users read accessories" on public.accessories;
create policy "Authenticated users read accessories"
on public.accessories for select
to authenticated
using (
  archived_at is null
  and (select private.inventory_has_capability('inventory.read'))
);

drop policy if exists "Authenticated users read consumables" on public.consumables;
create policy "Authenticated users read consumables"
on public.consumables for select
to authenticated
using (
  archived_at is null
  and (select private.inventory_has_capability('inventory.read'))
);

drop policy if exists "Authenticated users read field definitions" on public.inventory_field_definitions;
create policy "Authenticated users read field definitions"
on public.inventory_field_definitions for select
to authenticated
using ((select private.inventory_has_capability('inventory.read')));

drop policy if exists "Authenticated users read staff" on public.staff;
create policy "Authenticated users read staff"
on public.staff for select
to authenticated
using ((select private.inventory_has_capability('inventory.read')));

drop policy if exists "Authenticated users read vendors" on public.vendors;
create policy "Authenticated users read vendors"
on public.vendors for select
to authenticated
using ((select private.inventory_has_capability('inventory.read')));

drop policy if exists "Authenticated users read equipment financial" on public.equipment_financial;
create policy "Authenticated users read equipment financial"
on public.equipment_financial for select
to authenticated
using ((select private.inventory_has_capability('inventory.read')));

drop policy if exists "Authenticated users read equipment maintenance" on public.equipment_maintenance;
create policy "Authenticated users read equipment maintenance"
on public.equipment_maintenance for select
to authenticated
using ((select private.inventory_has_capability('inventory.read')));

drop policy if exists "Authenticated users read equipment compliance" on public.equipment_compliance;
create policy "Authenticated users read equipment compliance"
on public.equipment_compliance for select
to authenticated
using ((select private.inventory_has_capability('inventory.read')));

drop policy if exists "Authenticated users read equipment service logs" on public.equipment_service_logs;
create policy "Authenticated users read equipment service logs"
on public.equipment_service_logs for select
to authenticated
using ((select private.inventory_has_capability('inventory.read')));

drop policy if exists "Authenticated users read equipment documents" on public.equipment_documents;
create policy "Authenticated users read equipment documents"
on public.equipment_documents for select
to authenticated
using ((select private.inventory_has_capability('inventory.read')));

drop policy if exists "Authenticated users read equipment consumables" on public.equipment_consumables;
create policy "Authenticated users read equipment consumables"
on public.equipment_consumables for select
to authenticated
using ((select private.inventory_has_capability('inventory.read')));

-- Direct write privileges were revoked in 20260715171000, which left the write
-- policies behind as dead weight. Some of them exist only in the hosted project
-- from earlier dashboard edits, so drop by lookup rather than by guessed name.
do $reconcile$
declare
  dormant record;
begin
  for dormant in
    select schemaname, tablename, policyname
      from pg_policies
     where schemaname = 'public'
       and cmd <> 'SELECT'
       and tablename in (
         'equipment', 'accessories', 'consumables', 'inventory_field_definitions',
         'staff', 'vendors', 'equipment_financial', 'equipment_maintenance',
         'equipment_compliance', 'equipment_service_logs', 'equipment_documents',
         'equipment_consumables'
       )
  loop
    execute format(
      'drop policy %I on %I.%I',
      dormant.policyname, dormant.schemaname, dormant.tablename
    );
  end loop;
end
$reconcile$;

revoke insert, update, delete, truncate on
  public.equipment,
  public.accessories,
  public.consumables,
  public.inventory_field_definitions,
  public.staff,
  public.vendors,
  public.equipment_financial,
  public.equipment_maintenance,
  public.equipment_compliance,
  public.equipment_service_logs,
  public.equipment_documents,
  public.equipment_consumables
from authenticated, anon, public;
