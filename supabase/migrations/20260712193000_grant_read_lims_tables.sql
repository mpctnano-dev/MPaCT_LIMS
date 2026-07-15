pyenv: cannot rehash: /Users/akhilkinnera/.pyenv/shims isn't writable
-- Read access for the tables lims_mvp_fields joins.
--
-- The view is defined with security_invoker = true, so it runs as the calling
-- browser user (Postgres role: authenticated), not as the view owner. Those
-- tables have RLS enabled but no SELECT policy, so the joins return null and a
-- direct read of consumables returns nothing. These policies mirror the
-- existing "Authenticated users read equipment" policy exactly: viewing is open
-- to every signed-in inventory user; writes remain out of scope.

drop policy if exists "Authenticated users read staff" on public.staff;
create policy "Authenticated users read staff"
on public.staff for select to authenticated using (true);

drop policy if exists "Authenticated users read vendors" on public.vendors;
create policy "Authenticated users read vendors"
on public.vendors for select to authenticated using (true);

drop policy if exists "Authenticated users read consumables" on public.consumables;
create policy "Authenticated users read consumables"
on public.consumables for select to authenticated using (true);

drop policy if exists "Authenticated users read equipment financial" on public.equipment_financial;
create policy "Authenticated users read equipment financial"
on public.equipment_financial for select to authenticated using (true);

drop policy if exists "Authenticated users read equipment maintenance" on public.equipment_maintenance;
create policy "Authenticated users read equipment maintenance"
on public.equipment_maintenance for select to authenticated using (true);

drop policy if exists "Authenticated users read equipment compliance" on public.equipment_compliance;
create policy "Authenticated users read equipment compliance"
on public.equipment_compliance for select to authenticated using (true);

drop policy if exists "Authenticated users read equipment service logs" on public.equipment_service_logs;
create policy "Authenticated users read equipment service logs"
on public.equipment_service_logs for select to authenticated using (true);

drop policy if exists "Authenticated users read equipment documents" on public.equipment_documents;
create policy "Authenticated users read equipment documents"
on public.equipment_documents for select to authenticated using (true);

drop policy if exists "Authenticated users read equipment consumables" on public.equipment_consumables;
create policy "Authenticated users read equipment consumables"
on public.equipment_consumables for select to authenticated using (true);

grant select on public.staff to authenticated;
grant select on public.vendors to authenticated;
grant select on public.consumables to authenticated;
grant select on public.equipment_financial to authenticated;
grant select on public.equipment_maintenance to authenticated;
grant select on public.equipment_compliance to authenticated;
grant select on public.equipment_service_logs to authenticated;
grant select on public.equipment_documents to authenticated;
grant select on public.equipment_consumables to authenticated;

revoke all on public.staff from anon;
revoke all on public.vendors from anon;
revoke all on public.consumables from anon;
revoke all on public.equipment_financial from anon;
revoke all on public.equipment_maintenance from anon;
revoke all on public.equipment_compliance from anon;
revoke all on public.equipment_service_logs from anon;
revoke all on public.equipment_documents from anon;
revoke all on public.equipment_consumables from anon;
