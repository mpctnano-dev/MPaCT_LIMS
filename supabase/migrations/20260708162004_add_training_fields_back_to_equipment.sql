-- Restore training fields (technician_id intentionally remains removed)
alter table public.equipment
  add column date_of_training_scheduled date,
  add column additional_requirements text;
