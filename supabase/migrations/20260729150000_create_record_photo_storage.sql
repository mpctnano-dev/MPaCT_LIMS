-- Storage for the photo shown in a record's popover header. The
-- equipment_photo / accessory_photo / consumable_photo columns already exist
-- and already pass through the save pipelines; this is the bucket the paths
-- they hold refer to.

-- Private, because everything else about the register is behind
-- inventory.read and a public bucket would serve these to anyone holding a URL.
-- Reads go through short-lived signed URLs.
--
-- Uploads normally arrive as WebP, so the size ceiling is generous relative to
-- what a normalized photo weighs. JPEG remains an encoder compatibility path;
-- PNG remains accepted for photos stored before normalization became strict.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'record-photos',
  'record-photos',
  false,
  3145728,
  array['image/webp', 'image/jpeg', 'image/png']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- The read counterpart of is_inventory_editor(), in the same shape: invoker
-- rights over the security definer that owns the capability lookup.
create or replace function public.is_inventory_reader()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select private.inventory_has_capability('inventory.read');
$$;

revoke all on function public.is_inventory_reader() from public, anon;
grant execute on function public.is_inventory_reader() to authenticated;

drop policy if exists "record photos readable by inventory readers" on storage.objects;
create policy "record photos readable by inventory readers"
  on storage.objects for select to authenticated
  using (bucket_id = 'record-photos' and public.is_inventory_reader());

drop policy if exists "record photos written by inventory editors" on storage.objects;
create policy "record photos written by inventory editors"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'record-photos' and public.is_inventory_editor());

drop policy if exists "record photos replaced by inventory editors" on storage.objects;
create policy "record photos replaced by inventory editors"
  on storage.objects for update to authenticated
  using (bucket_id = 'record-photos' and public.is_inventory_editor())
  with check (bucket_id = 'record-photos' and public.is_inventory_editor());

drop policy if exists "record photos removed by inventory editors" on storage.objects;
create policy "record photos removed by inventory editors"
  on storage.objects for delete to authenticated
  using (bucket_id = 'record-photos' and public.is_inventory_editor());
