pyenv: cannot rehash: /Users/akhilkinnera/.pyenv/shims isn't writable
-- Local-only seed for card-catalog verification.
-- Applied by `supabase db reset` / first `supabase start` when configured.

-- Demo editor (password set via Auth Admin in docs; profile role here if user exists).
-- Prefer creating the auth user after start; this seed only inserts sample rows.

insert into public.equipment
  (equipment_name, asset_tag, status, manufacturer, model, equipment_photo, custom_fields)
values
  ('XRD', '158441', 'Stored in Crate', 'Rigaku', 'SmartLab', null, '{}'::jsonb),
  ('LPKF ProtoLaser R4', '158414', 'Operational', 'LPKF', 'ProtoLaser R4', 'assets/equipment/mask-aligner.webp', '{}'::jsonb),
  ('TEM - Transmission Electron Microscope', null, 'Ordered / In Procurement', 'JEOL', 'JEM-F200', 'assets/equipment/tem.webp', '{}'::jsonb)
on conflict do nothing;
insert into public.accessories
  (accessory_name, status, manufacturer, model, asset_tag, custom_fields)
values
  ('TEM Accessory - Backscattered Detector', 'Unordered', 'JEOL', null, null, '{}'::jsonb),
  ('TEM Accessory - Electron Biprism', 'Unordered', 'JEOL', null, null, '{}'::jsonb),
  ('Disc Grippers', 'Available', null, '1669', '158295', '{}'::jsonb)
on conflict do nothing;

insert into public.consumables
  (name, consumable_type, status, quantity_on_hand, storage_location, custom_fields)
values
  ('AFM Probes', 'AFM Probes', 'In Use', 2, 'Room 145', '{}'::jsonb),
  ('99% Isopropyl', 'Solvent', 'Available', 1, 'Cabinet A', '{}'::jsonb)
on conflict do nothing;
