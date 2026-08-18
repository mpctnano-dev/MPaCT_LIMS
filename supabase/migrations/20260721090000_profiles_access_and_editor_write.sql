-- Profiles become the system of record for staff identity and presence.
-- Invite minimum is email + role (names/department optional at invite or later).
-- Clients never update role, email, or is_active; those stay Edge Function / service role.

-- ---------------------------------------------------------------------------
-- 1) Profile columns
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column if not exists first_name text not null default '',
  add column if not exists last_name text not null default '',
  add column if not exists department text not null default '',
  add column if not exists email text not null default '',
  add column if not exists availability text not null default 'free',
  add column if not exists is_active boolean not null default true;

alter table public.profiles
  drop constraint if exists profiles_first_name_len,
  drop constraint if exists profiles_last_name_len,
  drop constraint if exists profiles_department_len,
  drop constraint if exists profiles_email_len,
  drop constraint if exists profiles_availability_check;

alter table public.profiles
  add constraint profiles_first_name_len
    check (char_length(first_name) <= 60),
  add constraint profiles_last_name_len
    check (char_length(last_name) <= 60),
  add constraint profiles_department_len
    check (char_length(department) <= 120),
  add constraint profiles_email_len
    check (char_length(email) <= 254),
  add constraint profiles_availability_check
    check (availability in ('free', 'busy', 'away'));

-- Pre-registered email copy for admin lists / reporting (Auth remains login identity).
update public.profiles p
set email = lower(coalesce(u.email, ''))
from auth.users u
where u.id = p.id
  and (p.email is null or p.email = '');

create unique index if not exists profiles_email_unique_idx
  on public.profiles (lower(email))
  where email <> '';

-- ---------------------------------------------------------------------------
-- 2) New Auth users get a profile with email; role defaults to viewer
-- ---------------------------------------------------------------------------

create or replace function public.handle_inventory_user_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, role, email, is_active)
  values (
    new.id,
    'viewer',
    lower(coalesce(new.email, '')),
    true
  )
  on conflict (id) do update
    set email = excluded.email
  where public.profiles.email = '';

  return new;
end;
$$;

revoke all on function public.handle_inventory_user_created() from public;

-- ---------------------------------------------------------------------------
-- 3) Editor can write inventory
-- ---------------------------------------------------------------------------

insert into private.inventory_role_capabilities (role, capability)
values ('editor', 'inventory.write')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 4) Capabilities require an active profile (revoke fails closed everywhere)
-- ---------------------------------------------------------------------------

create or replace function private.inventory_has_capability(p_capability text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    join private.inventory_role_capabilities c on c.role = p.role
    where p.id = (select auth.uid())
      and p.is_active = true
      and c.capability = p_capability
  );
$$;

revoke all on function private.inventory_has_capability(text) from public, anon;
grant execute on function private.inventory_has_capability(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5) No free client writes on profiles (names/availability via RPC only)
-- ---------------------------------------------------------------------------

revoke insert, update, delete on public.profiles from authenticated, anon, public;
grant select on public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- 6) Own profile: names, department, availability only
--    Not role, not email, not is_active.
-- ---------------------------------------------------------------------------

create or replace function public.update_own_profile_v1(
  p_first_name text default null,
  p_last_name text default null,
  p_department text default null,
  p_availability text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  updated public.profiles%rowtype;
  next_first text;
  next_last text;
  next_department text;
  next_availability text;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select p.*
    into updated
    from public.profiles p
   where p.id = (select auth.uid());

  if not found then
    raise exception 'Profile unavailable' using errcode = '42501';
  end if;

  if updated.is_active is not true then
    raise exception 'Access revoked' using errcode = '42501';
  end if;

  next_first := updated.first_name;
  next_last := updated.last_name;
  next_department := updated.department;
  next_availability := updated.availability;

  if p_first_name is not null then
    next_first := left(btrim(p_first_name), 60);
  end if;

  if p_last_name is not null then
    next_last := left(btrim(p_last_name), 60);
  end if;

  if p_department is not null then
    next_department := left(btrim(p_department), 120);
  end if;

  if p_availability is not null then
    next_availability := lower(btrim(p_availability));
    if next_availability not in ('free', 'busy', 'away') then
      raise exception 'Availability must be free, busy, or away' using errcode = '22023';
    end if;
  end if;

  update public.profiles
     set first_name = next_first,
         last_name = next_last,
         department = next_department,
         availability = next_availability
   where id = (select auth.uid())
     and is_active = true
  returning * into updated;

  if not found then
    raise exception 'Profile unavailable' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'id', updated.id,
    'email', updated.email,
    'role', updated.role,
    'first_name', updated.first_name,
    'last_name', updated.last_name,
    'department', updated.department,
    'availability', updated.availability,
    'is_active', updated.is_active
  );
end;
$$;

revoke all on function public.update_own_profile_v1(text, text, text, text) from public, anon;
grant execute on function public.update_own_profile_v1(text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 7) Workspace profile payload + clear revoked error
-- ---------------------------------------------------------------------------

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
    'contract_version', 1,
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
