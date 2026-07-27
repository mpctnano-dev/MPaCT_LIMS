do $migration$
declare
  target regprocedure;
  definition text;
  occurrences integer;
begin
  foreach target in array array[
    'public.save_equipment_record_v1(bigint,timestamptz,jsonb)'::regprocedure,
    'public.save_accessory_record_v1(bigint,timestamptz,jsonb)'::regprocedure,
    'public.save_consumable_record_v1(bigint,timestamptz,jsonb)'::regprocedure,
    'public.archive_inventory_record_v1(text,bigint,timestamptz)'::regprocedure
  ]
  loop
    definition := pg_get_functiondef(target);
    occurrences := (
      char_length(definition)
      - char_length(replace(definition, 'Administrator access required', ''))
    ) / char_length('Administrator access required');

    if occurrences <> 1 then
      raise exception 'Expected one outdated access message in %, found %',
        target, occurrences;
    end if;

    execute replace(
      definition,
      'Administrator access required',
      'Editor access required'
    );
  end loop;
end
$migration$;
