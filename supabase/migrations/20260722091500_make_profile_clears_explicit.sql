-- PostgREST callers need an unambiguous distinction between an omitted field
-- and an optional field that the user intentionally cleared.
drop function public.update_own_profile_v1(text, text, text, text);

create function public.update_own_profile_v1(
  p_first_name text default null,
  p_last_name text default null,
  p_department text default null,
  p_availability text default null,
  p_clear_first_name boolean default false,
  p_clear_last_name boolean default false,
  p_clear_department boolean default false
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

  if p_clear_first_name is true then
    next_first := '';
  elsif p_first_name is not null then
    next_first := left(btrim(p_first_name), 60);
  end if;

  if p_clear_last_name is true then
    next_last := '';
  elsif p_last_name is not null then
    next_last := left(btrim(p_last_name), 60);
  end if;

  if p_clear_department is true then
    next_department := '';
  elsif p_department is not null then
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

revoke all on function public.update_own_profile_v1(
  text, text, text, text, boolean, boolean, boolean
) from public, anon;
grant execute on function public.update_own_profile_v1(
  text, text, text, text, boolean, boolean, boolean
) to authenticated;
