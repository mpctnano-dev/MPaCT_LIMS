-- SQLSTATE 40001 is reserved for serialization failures. PostgREST maps it
-- to HTTP 500, which makes deterministic stale-edit conflicts look retryable.
do $migration$
declare
  target record;
  function_definition text;
  stale_error_count integer;
begin
  for target in
    select *
    from (
      values
        (
          'public.save_accessory_record_v1(bigint,timestamptz,jsonb)'::regprocedure,
          1
        ),
        (
          'public.save_consumable_record_v1(bigint,timestamptz,jsonb)'::regprocedure,
          1
        ),
        (
          'public.save_equipment_record_v1(bigint,timestamptz,jsonb)'::regprocedure,
          1
        ),
        (
          'public.archive_inventory_record_v1(text,bigint,timestamptz)'::regprocedure,
          3
        )
    ) expected(function_oid, expected_stale_error_count)
  loop
    function_definition := pg_get_functiondef(target.function_oid);
    stale_error_count := (
      char_length(function_definition)
      - char_length(replace(function_definition, 'errcode = ''40001''', ''))
    ) / char_length('errcode = ''40001''');

    if stale_error_count <> target.expected_stale_error_count then
      raise exception
        'Expected % stale-conflict errors in %, found %',
        target.expected_stale_error_count,
        target.function_oid,
        stale_error_count;
    end if;

    execute replace(
      function_definition,
      'errcode = ''40001''',
      'errcode = ''PT409'''
    );

    function_definition := pg_get_functiondef(target.function_oid);
    if function_definition like '%errcode = ''40001''%'
       or (
         char_length(function_definition)
         - char_length(replace(function_definition, 'errcode = ''PT409''', ''))
       ) / char_length('errcode = ''PT409''')
          <> target.expected_stale_error_count then
      raise exception 'Failed to update stale-conflict errors in %', target.function_oid;
    end if;
  end loop;
end
$migration$;
