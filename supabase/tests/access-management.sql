begin;

select plan(31);

select has_column('public', 'profiles', 'first_name', 'profiles stores first name');
select has_column('public', 'profiles', 'last_name', 'profiles stores last name');
select has_column('public', 'profiles', 'department', 'profiles stores department');
select has_column('public', 'profiles', 'email', 'profiles stores email');
select has_column('public', 'profiles', 'availability', 'profiles stores availability');
select has_column('public', 'profiles', 'is_active', 'profiles stores active state');

select results_eq(
  $$
    select capability
    from private.inventory_role_capabilities
    where role = 'editor'
    order by capability
  $$,
  $$
    values
      ('fields.manage'::text),
      ('financial.read'::text),
      ('inventory.read'::text),
      ('inventory.write'::text)
  $$,
  'editors have every admin capability except access management'
);

select results_eq(
  $$
    select capability
    from private.inventory_role_capabilities
    where role = 'admin'
    order by capability
  $$,
  $$
    values
      ('access.manage'::text),
      ('fields.manage'::text),
      ('financial.read'::text),
      ('inventory.read'::text),
      ('inventory.write'::text)
  $$,
  'administrators have the complete capability set'
);

select results_eq(
  $$
    select capability
    from private.inventory_role_capabilities
    where role = 'viewer'
    order by capability
  $$,
  $$ values ('inventory.read'::text) $$,
  'viewers only have general inventory read access'
);

select is(
  has_table_privilege('authenticated', 'public.profiles', 'UPDATE'),
  false,
  'authenticated users cannot update profiles directly'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.update_own_profile_v1(text,text,text,text,boolean,boolean,boolean)',
    'EXECUTE'
  ),
  'authenticated users can call the bounded own-profile RPC'
);

select ok(
  position(
    'p.is_active = true'
    in pg_get_functiondef('private.inventory_has_capability(text)'::regprocedure)
  ) > 0,
  'capability checks require an active profile'
);

select ok(
  position(
    'Access revoked'
    in pg_get_functiondef('public.get_inventory_workspace_v1()'::regprocedure)
  ) > 0,
  'workspace load fails clearly for revoked users'
);

insert into auth.users (
  instance_id, id, aud, role, email, created_at, updated_at
) values
  (
    '00000000-0000-0000-0000-000000000000',
    '40000000-0000-4000-8000-000000000001',
    'authenticated',
    'authenticated',
    'access-editor@example.invalid',
    now(),
    now()
  ),
  (
    '00000000-0000-0000-0000-000000000000',
    '40000000-0000-4000-8000-000000000002',
    'authenticated',
    'authenticated',
    'access-viewer@example.invalid',
    now(),
    now()
  ),
  (
    '00000000-0000-0000-0000-000000000000',
    '40000000-0000-4000-8000-000000000003',
    'authenticated',
    'authenticated',
    'access-revoked@example.invalid',
    now(),
    now()
  );

select is(
  (select email from public.profiles where id = '40000000-0000-4000-8000-000000000001'),
  'access-editor@example.invalid',
  'Auth trigger copies email into the profile'
);

select is(
  (select role from public.profiles where id = '40000000-0000-4000-8000-000000000001'),
  'viewer',
  'Auth trigger defaults new profiles to viewer'
);

select is(
  (select is_active from public.profiles where id = '40000000-0000-4000-8000-000000000001'),
  true,
  'Auth trigger activates new profiles'
);

update public.profiles
set role = case id
  when '40000000-0000-4000-8000-000000000001' then 'editor'
  when '40000000-0000-4000-8000-000000000003' then 'editor'
  else 'viewer'
end,
is_active = id <> '40000000-0000-4000-8000-000000000003'
where id in (
  '40000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000002',
  '40000000-0000-4000-8000-000000000003'
);

create temporary table access_management_context (
  created_record jsonb
) on commit drop;

insert into access_management_context values (null);
grant select, update on access_management_context to authenticated;

set local role authenticated;

select set_config(
  'request.jwt.claims',
  '{"sub":"40000000-0000-4000-8000-000000000001","role":"authenticated"}',
  true
);

select ok(
  private.inventory_has_capability('inventory.read'),
  'active editor can read inventory'
);

select ok(
  private.inventory_has_capability('inventory.write'),
  'active editor can write inventory'
);

select ok(
  private.inventory_has_capability('fields.manage'),
  'active editor can manage inventory field definitions'
);

select ok(
  private.inventory_has_capability('financial.read'),
  'active editor can read financial data'
);

select is(
  public.update_own_profile_v1('Ada', 'Lovelace', 'MPaCT', 'busy')->>'department',
  'MPaCT',
  'active editor can update bounded profile fields'
);

select is(
  public.update_own_profile_v1(null, null, null, null, true, false, false)->>'first_name',
  '',
  'active editor can clear an optional name field'
);

select is(
  public.update_own_profile_v1(null, null, null, null, false, false, true)->>'department',
  '',
  'active editor can clear the optional department field'
);

update access_management_context
set created_record = public.save_equipment_record_v1(
  null,
  null,
  '{"equipment_name":"Access editor write test","status":"Ordered"}'::jsonb
);

select ok(
  (select (created_record->>'equipment_id')::bigint > 0 from access_management_context),
  'editor can create an equipment record'
);

update access_management_context
set created_record = public.save_equipment_record_v1(
  (created_record->>'equipment_id')::bigint,
  (created_record->>'updated_at')::timestamptz,
  '{"manufacturer":"Access editor verified"}'::jsonb
);

select is(
  (select created_record->>'manufacturer' from access_management_context),
  'Access editor verified',
  'editor can edit an equipment record'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"40000000-0000-4000-8000-000000000003","role":"authenticated"}',
  true
);

select is(
  private.inventory_has_capability('inventory.write'),
  false,
  'revoked editor loses inventory write capability'
);

select throws_ok(
  $$ select public.update_own_profile_v1('Blocked', null, null, null) $$,
  '42501',
  'Access revoked',
  'revoked editor cannot update their own profile'
);

select throws_ok(
  $$ select public.get_inventory_workspace_v1() $$,
  '42501',
  'Access revoked',
  'revoked editor cannot load inventory with an existing session'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"40000000-0000-4000-8000-000000000002","role":"authenticated"}',
  true
);

select is(
  private.inventory_has_capability('inventory.write'),
  false,
  'viewer cannot write inventory'
);

select is(
  private.inventory_has_capability('financial.read'),
  false,
  'viewer cannot read financial data'
);

select throws_ok(
  $$
    select public.save_equipment_record_v1(
      null,
      null,
      '{"equipment_name":"Viewer write attempt"}'::jsonb
    )
  $$,
  '42501',
  'Editor access required',
  'viewer cannot create equipment'
);

select * from finish();
rollback;
