create or replace function public.save_equipment_record_v1(
  p_id bigint,
  p_expected_updated_at timestamptz,
  p_patch jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  equipment_input public.equipment%rowtype;
  financial_input public.equipment_financial%rowtype;
  maintenance_input public.equipment_maintenance%rowtype;
  compliance_input public.equipment_compliance%rowtype;
  current_updated_at timestamptz;
  linked_consumable_ids bigint[];
  linked_accessory_ids bigint[];
  requested_link_count integer;
  existing_link_count integer;
  saved_id bigint;
  before_record jsonb;
  after_record jsonb;
  change_action text;
  document_key text;
  document_value jsonb;
  document_url text;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if not private.inventory_has_capability('inventory.write') then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  perform private.assert_inventory_patch(
    p_patch,
    array[
      'equipment_photo', 'asset_tag', 'equipment_name', 'equipment_type',
      'manufacturer', 'model', 'serial_number', 'equipment_description',
      'status', 'current_physical_location', 'department_college_owner',
      'current_owner_id', 'custodian_id', 'lab_director_id', 'technician_id',
      'physical_dimensions', 'specialized_tables_benches', 'equipment_weight',
      'power_type', 'ups_requirement', 'cleanroom_classification_required',
      'humidity', 'temperature_range', 'vibration_table_needs', 'noise_level',
      'samples_required', 'installation_type', 'installation_status',
      'installation_notes', 'loan_status', 'date_of_training_scheduled',
      'additional_requirements', 'custom_fields', 'financial', 'maintenance',
      'compliance', 'documents', 'consumable_ids', 'accessory_ids'
    ],
    'equipment'
  );

  equipment_input := jsonb_populate_record(null::public.equipment, p_patch);

  if p_patch ? 'equipment_name'
     and nullif(btrim(equipment_input.equipment_name), '') is null then
    raise exception 'Equipment name is required' using errcode = '22023';
  end if;

  if p_patch ? 'equipment_name'
     and char_length(btrim(equipment_input.equipment_name)) > 250 then
    raise exception 'Equipment name must be 250 characters or fewer'
      using errcode = '22023';
  end if;

  if p_id is null then
    if not (p_patch ? 'equipment_name') then
      raise exception 'Equipment name is required' using errcode = '22023';
    end if;

    insert into public.equipment (
      equipment_photo, asset_tag, equipment_name, equipment_type, manufacturer,
      model, serial_number, equipment_description, status,
      current_physical_location, department_college_owner, current_owner_id,
      custodian_id, lab_director_id, technician_id, physical_dimensions,
      specialized_tables_benches, equipment_weight, power_type, ups_requirement,
      cleanroom_classification_required, humidity, temperature_range,
      vibration_table_needs, noise_level, samples_required, installation_type,
      installation_status, installation_notes, loan_status,
      date_of_training_scheduled, additional_requirements, custom_fields
    ) values (
      equipment_input.equipment_photo, equipment_input.asset_tag,
      btrim(equipment_input.equipment_name), equipment_input.equipment_type,
      equipment_input.manufacturer, equipment_input.model,
      equipment_input.serial_number, equipment_input.equipment_description,
      equipment_input.status, equipment_input.current_physical_location,
      equipment_input.department_college_owner, equipment_input.current_owner_id,
      equipment_input.custodian_id, equipment_input.lab_director_id,
      equipment_input.technician_id, equipment_input.physical_dimensions,
      equipment_input.specialized_tables_benches, equipment_input.equipment_weight,
      equipment_input.power_type, equipment_input.ups_requirement,
      equipment_input.cleanroom_classification_required, equipment_input.humidity,
      equipment_input.temperature_range, equipment_input.vibration_table_needs,
      equipment_input.noise_level, equipment_input.samples_required,
      equipment_input.installation_type, equipment_input.installation_status,
      equipment_input.installation_notes, equipment_input.loan_status,
      equipment_input.date_of_training_scheduled,
      equipment_input.additional_requirements,
      coalesce(equipment_input.custom_fields, '{}'::jsonb)
    )
    returning equipment_id into saved_id;

    change_action := 'create';
  else
    if p_expected_updated_at is null then
      raise exception 'Expected updated_at is required' using errcode = '22023';
    end if;

    select to_jsonb(v), v.updated_at
      into before_record, current_updated_at
      from public.inventory_equipment_records_v1 v
     where v.equipment_id = p_id;

    if not found then
      raise exception 'Equipment record not found' using errcode = 'P0002';
    end if;

    perform 1
      from public.equipment e
     where e.equipment_id = p_id
     for update;

    select e.updated_at
      into current_updated_at
      from public.equipment e
     where e.equipment_id = p_id;

    if current_updated_at is distinct from p_expected_updated_at then
      raise exception 'Equipment record changed since it was loaded'
        using errcode = '40001';
    end if;

    update public.equipment e
       set equipment_photo = case when p_patch ? 'equipment_photo' then equipment_input.equipment_photo else e.equipment_photo end,
           asset_tag = case when p_patch ? 'asset_tag' then equipment_input.asset_tag else e.asset_tag end,
           equipment_name = case when p_patch ? 'equipment_name' then btrim(equipment_input.equipment_name) else e.equipment_name end,
           equipment_type = case when p_patch ? 'equipment_type' then equipment_input.equipment_type else e.equipment_type end,
           manufacturer = case when p_patch ? 'manufacturer' then equipment_input.manufacturer else e.manufacturer end,
           model = case when p_patch ? 'model' then equipment_input.model else e.model end,
           serial_number = case when p_patch ? 'serial_number' then equipment_input.serial_number else e.serial_number end,
           equipment_description = case when p_patch ? 'equipment_description' then equipment_input.equipment_description else e.equipment_description end,
           status = case when p_patch ? 'status' then equipment_input.status else e.status end,
           current_physical_location = case when p_patch ? 'current_physical_location' then equipment_input.current_physical_location else e.current_physical_location end,
           department_college_owner = case when p_patch ? 'department_college_owner' then equipment_input.department_college_owner else e.department_college_owner end,
           current_owner_id = case when p_patch ? 'current_owner_id' then equipment_input.current_owner_id else e.current_owner_id end,
           custodian_id = case when p_patch ? 'custodian_id' then equipment_input.custodian_id else e.custodian_id end,
           lab_director_id = case when p_patch ? 'lab_director_id' then equipment_input.lab_director_id else e.lab_director_id end,
           technician_id = case when p_patch ? 'technician_id' then equipment_input.technician_id else e.technician_id end,
           physical_dimensions = case when p_patch ? 'physical_dimensions' then equipment_input.physical_dimensions else e.physical_dimensions end,
           specialized_tables_benches = case when p_patch ? 'specialized_tables_benches' then equipment_input.specialized_tables_benches else e.specialized_tables_benches end,
           equipment_weight = case when p_patch ? 'equipment_weight' then equipment_input.equipment_weight else e.equipment_weight end,
           power_type = case when p_patch ? 'power_type' then equipment_input.power_type else e.power_type end,
           ups_requirement = case when p_patch ? 'ups_requirement' then equipment_input.ups_requirement else e.ups_requirement end,
           cleanroom_classification_required = case when p_patch ? 'cleanroom_classification_required' then equipment_input.cleanroom_classification_required else e.cleanroom_classification_required end,
           humidity = case when p_patch ? 'humidity' then equipment_input.humidity else e.humidity end,
           temperature_range = case when p_patch ? 'temperature_range' then equipment_input.temperature_range else e.temperature_range end,
           vibration_table_needs = case when p_patch ? 'vibration_table_needs' then equipment_input.vibration_table_needs else e.vibration_table_needs end,
           noise_level = case when p_patch ? 'noise_level' then equipment_input.noise_level else e.noise_level end,
           samples_required = case when p_patch ? 'samples_required' then equipment_input.samples_required else e.samples_required end,
           installation_type = case when p_patch ? 'installation_type' then equipment_input.installation_type else e.installation_type end,
           installation_status = case when p_patch ? 'installation_status' then equipment_input.installation_status else e.installation_status end,
           installation_notes = case when p_patch ? 'installation_notes' then equipment_input.installation_notes else e.installation_notes end,
           loan_status = case when p_patch ? 'loan_status' then equipment_input.loan_status else e.loan_status end,
           date_of_training_scheduled = case when p_patch ? 'date_of_training_scheduled' then equipment_input.date_of_training_scheduled else e.date_of_training_scheduled end,
           additional_requirements = case when p_patch ? 'additional_requirements' then equipment_input.additional_requirements else e.additional_requirements end,
           custom_fields = case when p_patch ? 'custom_fields' then coalesce(equipment_input.custom_fields, '{}'::jsonb) else e.custom_fields end
     where e.equipment_id = p_id
    returning e.equipment_id into saved_id;

    change_action := 'update';
  end if;

  if p_patch ? 'financial' then
    if jsonb_typeof(p_patch->'financial') = 'null' then
      delete from public.equipment_financial where equipment_id = saved_id;
    else
      if jsonb_typeof(p_patch->'financial') <> 'object' then
        raise exception 'equipment financial patch must be a JSON object or null'
          using errcode = '22023';
      end if;

      perform private.assert_inventory_patch(
        p_patch->'financial',
        array[
          'purchase_order', 'date_po_placed', 'actual_delivery_date',
          'equipment_price', 'funding_source_type', 'primary_vendor_id',
          'warranty_expiration_date', 'quotation',
          'associated_project_or_grant'
        ],
        'equipment financial'
      );

      financial_input := jsonb_populate_record(
        null::public.equipment_financial,
        p_patch->'financial'
      );

      insert into public.equipment_financial as financial (
        equipment_id, purchase_order, date_po_placed, actual_delivery_date,
        equipment_price, funding_source_type, primary_vendor_id,
        warranty_expiration_date, quotation, associated_project_or_grant
      ) values (
        saved_id, financial_input.purchase_order, financial_input.date_po_placed,
        financial_input.actual_delivery_date, financial_input.equipment_price,
        financial_input.funding_source_type, financial_input.primary_vendor_id,
        financial_input.warranty_expiration_date, financial_input.quotation,
        financial_input.associated_project_or_grant
      )
      on conflict (equipment_id) do update
        set purchase_order = case when (p_patch->'financial') ? 'purchase_order' then excluded.purchase_order else financial.purchase_order end,
            date_po_placed = case when (p_patch->'financial') ? 'date_po_placed' then excluded.date_po_placed else financial.date_po_placed end,
            actual_delivery_date = case when (p_patch->'financial') ? 'actual_delivery_date' then excluded.actual_delivery_date else financial.actual_delivery_date end,
            equipment_price = case when (p_patch->'financial') ? 'equipment_price' then excluded.equipment_price else financial.equipment_price end,
            funding_source_type = case when (p_patch->'financial') ? 'funding_source_type' then excluded.funding_source_type else financial.funding_source_type end,
            primary_vendor_id = case when (p_patch->'financial') ? 'primary_vendor_id' then excluded.primary_vendor_id else financial.primary_vendor_id end,
            warranty_expiration_date = case when (p_patch->'financial') ? 'warranty_expiration_date' then excluded.warranty_expiration_date else financial.warranty_expiration_date end,
            quotation = case when (p_patch->'financial') ? 'quotation' then excluded.quotation else financial.quotation end,
            associated_project_or_grant = case when (p_patch->'financial') ? 'associated_project_or_grant' then excluded.associated_project_or_grant else financial.associated_project_or_grant end;
    end if;
  end if;

  if p_patch ? 'maintenance' then
    if jsonb_typeof(p_patch->'maintenance') = 'null' then
      delete from public.equipment_maintenance where equipment_id = saved_id;
    else
      if jsonb_typeof(p_patch->'maintenance') <> 'object' then
        raise exception 'equipment maintenance patch must be a JSON object or null'
          using errcode = '22023';
      end if;

      perform private.assert_inventory_patch(
        p_patch->'maintenance',
        array[
          'pm_schedule_frequency', 'next_pm_due_date', 'last_calibration_date',
          'next_calibration_due_date', 'additional_notes'
        ],
        'equipment maintenance'
      );

      maintenance_input := jsonb_populate_record(
        null::public.equipment_maintenance,
        p_patch->'maintenance'
      );

      insert into public.equipment_maintenance as maintenance (
        equipment_id, pm_schedule_frequency, next_pm_due_date,
        last_calibration_date, next_calibration_due_date, additional_notes
      ) values (
        saved_id, maintenance_input.pm_schedule_frequency,
        maintenance_input.next_pm_due_date, maintenance_input.last_calibration_date,
        maintenance_input.next_calibration_due_date,
        maintenance_input.additional_notes
      )
      on conflict (equipment_id) do update
        set pm_schedule_frequency = case when (p_patch->'maintenance') ? 'pm_schedule_frequency' then excluded.pm_schedule_frequency else maintenance.pm_schedule_frequency end,
            next_pm_due_date = case when (p_patch->'maintenance') ? 'next_pm_due_date' then excluded.next_pm_due_date else maintenance.next_pm_due_date end,
            last_calibration_date = case when (p_patch->'maintenance') ? 'last_calibration_date' then excluded.last_calibration_date else maintenance.last_calibration_date end,
            next_calibration_due_date = case when (p_patch->'maintenance') ? 'next_calibration_due_date' then excluded.next_calibration_due_date else maintenance.next_calibration_due_date end,
            additional_notes = case when (p_patch->'maintenance') ? 'additional_notes' then excluded.additional_notes else maintenance.additional_notes end;
    end if;
  end if;

  if p_patch ? 'compliance' then
    if jsonb_typeof(p_patch->'compliance') = 'null' then
      delete from public.equipment_compliance where equipment_id = saved_id;
    else
      if jsonb_typeof(p_patch->'compliance') <> 'object' then
        raise exception 'equipment compliance patch must be a JSON object or null'
          using errcode = '22023';
      end if;

      perform private.assert_inventory_patch(
        p_patch->'compliance',
        array[
          'required_regulatory_body', 'safety_inspection_date',
          'next_inspection_due_date', 'license_expiration_date',
          'required_operator_training'
        ],
        'equipment compliance'
      );

      compliance_input := jsonb_populate_record(
        null::public.equipment_compliance,
        p_patch->'compliance'
      );

      insert into public.equipment_compliance as compliance (
        equipment_id, required_regulatory_body, safety_inspection_date,
        next_inspection_due_date, license_expiration_date,
        required_operator_training
      ) values (
        saved_id, compliance_input.required_regulatory_body,
        compliance_input.safety_inspection_date,
        compliance_input.next_inspection_due_date,
        compliance_input.license_expiration_date,
        compliance_input.required_operator_training
      )
      on conflict (equipment_id) do update
        set required_regulatory_body = case when (p_patch->'compliance') ? 'required_regulatory_body' then excluded.required_regulatory_body else compliance.required_regulatory_body end,
            safety_inspection_date = case when (p_patch->'compliance') ? 'safety_inspection_date' then excluded.safety_inspection_date else compliance.safety_inspection_date end,
            next_inspection_due_date = case when (p_patch->'compliance') ? 'next_inspection_due_date' then excluded.next_inspection_due_date else compliance.next_inspection_due_date end,
            license_expiration_date = case when (p_patch->'compliance') ? 'license_expiration_date' then excluded.license_expiration_date else compliance.license_expiration_date end,
            required_operator_training = case when (p_patch->'compliance') ? 'required_operator_training' then excluded.required_operator_training else compliance.required_operator_training end;
    end if;
  end if;

  if p_patch ? 'documents' then
    if jsonb_typeof(p_patch->'documents') = 'null' then
      delete from public.equipment_documents where equipment_id = saved_id;
    else
      if jsonb_typeof(p_patch->'documents') <> 'object' then
        raise exception 'equipment documents patch must be a JSON object or null'
          using errcode = '22023';
      end if;

      perform private.assert_inventory_patch(
        p_patch->'documents',
        array['safety_data_sheet', 'manual', 'spec_sheet', 'installation_docs'],
        'equipment documents'
      );

      if exists (
        select 1
        from jsonb_each(p_patch->'documents') document
        where jsonb_typeof(document.value) not in ('string', 'null')
      ) then
        raise exception 'equipment document values must be URLs or null'
          using errcode = '22023';
      end if;

      for document_key, document_value in
        select key, value from jsonb_each(p_patch->'documents')
      loop
        document_url := nullif(btrim(document_value #>> '{}'), '');

        if document_url is null then
          delete from public.equipment_documents
           where equipment_id = saved_id
             and document_type = document_key;
        else
          if char_length(document_url) > 2048 then
            raise exception 'Equipment document URL must be 2048 characters or fewer'
              using errcode = '22023';
          end if;

          insert into public.equipment_documents as document (
            equipment_id, document_type, document_url
          ) values (
            saved_id, document_key, document_url
          )
          on conflict (equipment_id, document_type) do update
            set document_url = excluded.document_url;
        end if;
      end loop;
    end if;
  end if;

  if p_patch ? 'consumable_ids' then
    if jsonb_typeof(p_patch->'consumable_ids') <> 'array' then
      raise exception 'consumable_ids must be an array' using errcode = '22023';
    end if;

    if jsonb_array_length(p_patch->'consumable_ids') > 1000 then
      raise exception 'consumable_ids cannot contain more than 1000 values'
        using errcode = '22023';
    end if;

    if exists (
      select 1
      from jsonb_array_elements(p_patch->'consumable_ids') value
      where jsonb_typeof(value) not in ('number', 'string')
         or trim(both '"' from value::text) !~ '^[1-9][0-9]*$'
    ) then
      raise exception 'consumable_ids must contain positive integer IDs'
        using errcode = '22023';
    end if;

    select coalesce(array_agg(distinct value::bigint), '{}'::bigint[]),
           count(distinct value::bigint)
      into linked_consumable_ids, requested_link_count
      from jsonb_array_elements_text(p_patch->'consumable_ids') value;

    select count(*)
      into existing_link_count
      from public.consumables c
     where c.consumable_id = any (linked_consumable_ids);

    if existing_link_count <> requested_link_count then
      raise exception 'One or more linked consumable records do not exist'
        using errcode = '23503';
    end if;

    delete from public.equipment_consumables ec
     where ec.equipment_id = saved_id
       and not (ec.consumable_id = any (linked_consumable_ids));

    insert into public.equipment_consumables (equipment_id, consumable_id)
    select saved_id, consumable_id
      from unnest(linked_consumable_ids) consumable_id
    on conflict (equipment_id, consumable_id) do nothing;
  end if;

  if p_patch ? 'accessory_ids' then
    if jsonb_typeof(p_patch->'accessory_ids') <> 'array' then
      raise exception 'accessory_ids must be an array' using errcode = '22023';
    end if;

    if jsonb_array_length(p_patch->'accessory_ids') > 1000 then
      raise exception 'accessory_ids cannot contain more than 1000 values'
        using errcode = '22023';
    end if;

    if exists (
      select 1
      from jsonb_array_elements(p_patch->'accessory_ids') value
      where jsonb_typeof(value) not in ('number', 'string')
         or trim(both '"' from value::text) !~ '^[1-9][0-9]*$'
    ) then
      raise exception 'accessory_ids must contain positive integer IDs'
        using errcode = '22023';
    end if;

    select coalesce(array_agg(distinct value::bigint), '{}'::bigint[]),
           count(distinct value::bigint)
      into linked_accessory_ids, requested_link_count
      from jsonb_array_elements_text(p_patch->'accessory_ids') value;

    select count(*)
      into existing_link_count
      from public.accessories a
     where a.accessory_id = any (linked_accessory_ids);

    if existing_link_count <> requested_link_count then
      raise exception 'One or more linked accessory records do not exist'
        using errcode = '23503';
    end if;

    if exists (
      select 1
      from public.accessories a
      where a.accessory_id = any (linked_accessory_ids)
        and a.equipment_id is not null
        and a.equipment_id is distinct from saved_id
    ) then
      raise exception 'One or more accessories belong to another equipment record'
        using errcode = '23505';
    end if;

    update public.accessories a
       set equipment_id = null
     where a.equipment_id = saved_id
       and not (a.accessory_id = any (linked_accessory_ids));

    update public.accessories a
       set equipment_id = saved_id
     where a.accessory_id = any (linked_accessory_ids)
       and a.equipment_id is distinct from saved_id;
  end if;

  select to_jsonb(v)
    into after_record
    from public.inventory_equipment_records_v1 v
   where v.equipment_id = saved_id;

  insert into public.inventory_change_log (
    entity_type, entity_id, action, changed_by, before_record, after_record
  ) values (
    'equipment', saved_id, change_action, (select auth.uid()),
    before_record, after_record
  );

  return after_record;
end;
$$;

revoke all on function public.save_equipment_record_v1(bigint, timestamptz, jsonb)
  from public, anon;
grant execute on function public.save_equipment_record_v1(bigint, timestamptz, jsonb)
  to authenticated;
