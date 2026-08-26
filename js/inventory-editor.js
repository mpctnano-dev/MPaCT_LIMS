import {
  MAINTENANCE_SECTION_TITLE,
  isFieldVisible,
  readPath,
} from './workspace-schema.js';

const field = (label, path, type = 'text', options = {}) => Object.freeze({
  label,
  path,
  type,
  ...options,
});

const equipmentSections = [
  {
    title: 'Overview',
    fields: [
      field('Equipment name', 'equipment_name', 'text', { required: true, maxLength: 250 }),
      field('Asset tag', 'asset_tag'),
      field('Status', 'status', 'status'),
      field('Equipment type', 'equipment_type'),
      field('Manufacturer', 'manufacturer'),
      field('Model', 'model'),
      field('Serial number', 'serial_number'),
      field('Description', 'equipment_description', 'textarea'),
    ],
  },
  {
    title: 'Location & owner',
    fields: [
      field('Current physical location', 'current_physical_location'),
      field('Department or college owner', 'department_college_owner'),
      field('Current owner', 'current_owner_id', 'staff'),
      field('Custodian', 'custodian_id', 'staff'),
      field('Lab director', 'lab_director_id', 'staff'),
      field('Technician', 'technician_id', 'staff'),
    ],
  },
  {
    title: 'Specs & environment',
    fields: [
      field('Physical dimensions', 'physical_dimensions'),
      field('Specialized tables or benches', 'specialized_tables_benches'),
      field('Equipment weight', 'equipment_weight'),
      field('Power types', 'power_type', 'text-list', {
        help: 'Separate multiple values with commas.',
      }),
      field('UPS requirement', 'ups_requirement', 'boolean'),
      field('Cleanroom classification required', 'cleanroom_classification_required', 'boolean'),
      field('Humidity', 'humidity'),
      field('Temperature range', 'temperature_range'),
      field('Vibration table needs', 'vibration_table_needs'),
      field('Noise level', 'noise_level'),
      field('Samples required', 'samples_required', 'boolean'),
    ],
  },
  {
    title: 'Installation',
    fields: [
      field('Installation type', 'installation_type', 'select', {
        options: [
          { value: 'vendor', label: 'Vendor' },
          { value: 'self', label: 'Self' },
        ],
      }),
      field('Installation status', 'installation_status'),
      field('Installation notes', 'installation_notes', 'textarea'),
      field('Loan status', 'loan_status'),
      field('Training scheduled', 'date_of_training_scheduled', 'date'),
      field('Additional requirements', 'additional_requirements', 'textarea'),
    ],
  },
  {
    title: 'Financial',
    fields: [
      field('Purchase order', 'financial.purchase_order'),
      field('PO placed', 'financial.date_po_placed', 'date'),
      field('Actual delivery', 'financial.actual_delivery_date', 'date'),
      field('Equipment price', 'financial.equipment_price', 'number', {
        step: '0.01',
        help: 'Stored as entered. No value is calculated from this field.',
      }),
      field('Funding source type', 'financial.funding_source_type'),
      field('Primary vendor', 'financial.primary_vendor_id', 'vendor'),
      field('Warranty expiration', 'financial.warranty_expiration_date', 'date'),
      field('Quotation URL', 'financial.quotation', 'url'),
      field('Associated project or grant', 'financial.associated_project_or_grant'),
    ],
  },
  {
    title: MAINTENANCE_SECTION_TITLE,
    fields: [
      field('PM schedule frequency', 'maintenance.pm_schedule_frequency'),
      field('Last PM completed', 'maintenance.last_pm_completed_date', 'date'),
      field('Next PM due', 'maintenance.next_pm_due_date', 'date'),
      field('Last calibration', 'maintenance.last_calibration_date', 'date'),
      field('Next calibration due', 'maintenance.next_calibration_due_date', 'date'),
      field('Additional notes', 'maintenance.additional_notes', 'textarea'),
    ],
  },
  {
    title: 'Compliance',
    fields: [
      field('Required regulatory body', 'compliance.required_regulatory_body'),
      field('Safety inspection', 'compliance.safety_inspection_date', 'date'),
      field('Next inspection due', 'compliance.next_inspection_due_date', 'date'),
      field('License expiration', 'compliance.license_expiration_date', 'date'),
      field('Required operator training', 'compliance.required_operator_training', 'boolean'),
    ],
  },
  {
    title: 'Document links',
    fields: [
      field('Safety data sheet URL', 'documents.safety_data_sheet', 'url'),
      field('Manual URL', 'documents.manual', 'url'),
      field('Specification sheet URL', 'documents.spec_sheet', 'url'),
      field('Installation documents URL', 'documents.installation_docs', 'url'),
    ],
  },
  {
    title: 'Related inventory',
    fields: [
      field('Linked consumables', 'consumable_ids', 'consumable-list'),
      field('Linked accessories', 'accessory_ids', 'accessory-list'),
    ],
  },
];

const accessorySections = [
  {
    title: 'Overview',
    fields: [
      field('Accessory name', 'accessory_name', 'text', { required: true, maxLength: 250 }),
      field('Asset tag', 'asset_tag'),
      field('Status', 'status', 'status'),
      field('Manufacturer', 'manufacturer'),
      field('Model', 'model'),
      field('Accessory type', 'accessory_type'),
      field('Serial number', 'serial_number'),
      field('Description', 'description', 'textarea'),
    ],
  },
  {
    title: 'Equipment & owner',
    fields: [
      field('Linked equipment', 'equipment_id', 'equipment'),
      field('Current physical location', 'current_physical_location'),
      field('Department or college owner', 'department_college_owner'),
      field('Current owner', 'current_owner_id', 'staff'),
      field('Custodian', 'custodian_id', 'staff'),
      field('Team', 'team'),
      field('Campus', 'campus'),
      field('Storage location', 'storage_location'),
    ],
  },
  {
    title: 'Stock & cost',
    fields: [
      field('Quantity on hand', 'quantity_on_hand', 'number', { step: '0.01' }),
      field('Unit of measure', 'unit_of_measure'),
      field('Unit cost', 'unit_cost', 'number', {
        step: '0.01',
        help: 'Stored independently from quantity and total cost.',
      }),
      field('Total cost', 'total_cost', 'number', {
        step: '0.01',
        help: 'Stored independently from quantity and unit cost.',
      }),
      field('Vendor', 'vendor_id', 'vendor'),
      field('Funding source', 'funding_source'),
    ],
  },
  {
    title: 'Links & notes',
    fields: [
      field('Item URL', 'item_link_url', 'url'),
      field('Remarks or notes', 'remarks_notes', 'textarea'),
    ],
  },
];

const consumableSections = [
  {
    title: 'Overview',
    fields: [
      field('Name', 'name', 'text', { required: true, maxLength: 250 }),
      field('Type', 'consumable_type'),
      field('Model or part number', 'model_part_number'),
      field('Status', 'status', 'status'),
      field('Description', 'description', 'textarea'),
    ],
  },
  {
    title: 'Stock & location',
    fields: [
      field('Equipment asset ID', 'equipment_asset_id'),
      field('Team', 'team'),
      field('Campus', 'campus'),
      field('Storage location', 'storage_location'),
      field('Custodian', 'custodian_id', 'staff'),
      field('Quantity on hand', 'quantity_on_hand', 'number', { step: '0.01' }),
      field('Minimum required quantity', 'minimum_required_quantity', 'number', { step: '0.01' }),
      field('Unit of measure', 'unit_of_measure'),
      field('Expiry date', 'expiry_date', 'date'),
    ],
  },
  {
    title: 'Cost and sourcing',
    fields: [
      field('Unit cost', 'unit_cost', 'number', {
        step: '0.01',
        help: 'Stored independently from quantity and total cost.',
      }),
      field('Total cost', 'total_cost', 'number', {
        step: '0.01',
        help: 'Stored independently from quantity and unit cost.',
      }),
      field('Vendor', 'vendor_id', 'vendor'),
      field('Seller', 'seller'),
      field('Funding source', 'funding_source'),
      field('Item URL', 'item_link_url', 'url'),
    ],
  },
  {
    title: 'Notes',
    fields: [
      field('Remarks or notes', 'remarks_notes', 'textarea'),
    ],
  },
  {
    title: 'Related inventory',
    fields: [
      field('Linked equipment', 'equipment_ids', 'equipment-list'),
    ],
  },
];

const softwareSections = [
  {
    title: 'Overview',
    fields: [
      field('Software name', 'software_name', 'text', { required: true, maxLength: 250 }),
      field('Status', 'status', 'status'),
      field('IT approval', 'it_approval_status', 'status'),
      field('Description', 'description', 'textarea', { maxLength: 4000 }),
    ],
  },
  {
    title: 'License & quantity',
    fields: [
      field('Vendor', 'vendor_id', 'vendor'),
      field('License term', 'license_term', 'text', { maxLength: 120 }),
      field('Quantity', 'quantity', 'number', {
        step: '1',
        integer: true,
        help: 'How many of this license the lab holds.',
      }),
      field('Seats', 'seat_count', 'number', {
        step: '1',
        integer: true,
        help: 'How many people one license covers.',
      }),
      field('Purchase order', 'purchase_order', 'text', { maxLength: 100 }),
      field('Price', 'price', 'number', { step: '0.01' }),
    ],
  },
  {
    title: 'Related inventory',
    fields: [
      field('Linked equipment', 'equipment_ids', 'equipment-list'),
    ],
  },
];

const sectionsByCategory = Object.freeze({
  equipment: equipmentSections,
  accessory: accessorySections,
  consumable: consumableSections,
  software: softwareSections,
});

const relationTypes = new Set(['equipment-list', 'consumable-list', 'accessory-list']);

export function getEditorSections(category, workspace, record = {}) {
  const sections = sectionsByCategory[category];
  if (!sections) throw new Error(`Unknown inventory category: ${category}`);

  const visibleSections = sections
    .map((section) => ({
      ...section,
      fields: section.fields.filter((definition) => (
        isFieldVisible(category, definition.path, workspace.capabilities)
      )),
    }))
    .filter((section) => section.fields.length > 0);
  const configured = visibleSections.map((section) => ({
    title: section.title,
    fields: section.fields.map((definition) => configureField(definition, category, workspace, record)),
  }));

  const customFields = workspace.fieldDefinitions
    .filter((definition) => definition.entity_type === category && definition.storage_kind === 'jsonb')
    .sort((left, right) => left.display_order - right.display_order)
    .map((definition) => configureCustomField(definition, record));

  if (customFields.length) configured.push({ title: 'Custom fields', fields: customFields });
  return configured;
}

export function getEditorValue(fieldDefinition, record = {}) {
  if (fieldDefinition.path.startsWith('documents.')) {
    const documentType = fieldDefinition.path.split('.')[1];
    return record.documents?.find((document) => document.document_type === documentType)?.document_url ?? null;
  }
  if (fieldDefinition.path === 'consumable_ids') {
    return (record.consumables ?? []).map((item) => String(item.consumable_id));
  }
  if (fieldDefinition.path === 'accessory_ids') {
    return (record.accessories ?? []).map((item) => String(item.accessory_id));
  }
  if (fieldDefinition.path === 'equipment_ids') {
    return (record.equipment ?? []).map((item) => String(item.equipment_id));
  }
  return readPath(record, fieldDefinition.path);
}

export function fieldValueForInput(fieldDefinition, record = {}) {
  const value = getEditorValue(fieldDefinition, record);
  if (value == null) return '';
  if (fieldDefinition.type === 'text-list') {
    return Array.isArray(value) ? value.join(', ') : String(value);
  }
  if (fieldDefinition.type === 'boolean') return value === true ? 'true' : 'false';
  return value;
}

export function buildInventoryPatch(category, record, sections, rawValues, { creating = false } = {}) {
  if (!sectionsByCategory[category]) throw new Error(`Unknown inventory category: ${category}`);
  const patch = {};
  const currentCustomFields = { ...(record?.custom_fields ?? {}) };
  const nextCustomFields = { ...currentCustomFields };
  let hasCustomFields = false;

  for (const fieldDefinition of sections.flatMap((section) => section.fields)) {
    const rawValue = rawValues[fieldDefinition.path];
    if (creating && isAbsent(rawValue)) continue;
    const nextValue = coerceFieldValue(fieldDefinition, rawValue);

    if (fieldDefinition.custom) {
      hasCustomFields = true;
      if (nextValue == null) delete nextCustomFields[fieldDefinition.customKey];
      else nextCustomFields[fieldDefinition.customKey] = nextValue;
      continue;
    }

    const currentValue = normalizeExistingValue(fieldDefinition, getEditorValue(fieldDefinition, record));
    if (!creating && valuesEqual(nextValue, currentValue)) continue;
    if (creating && isAbsent(nextValue)) continue;
    setPatchValue(patch, fieldDefinition.path, nextValue);
  }

  if (hasCustomFields && (creating || !valuesEqual(nextCustomFields, currentCustomFields))) {
    patch.custom_fields = nextCustomFields;
  }

  return patch;
}

// Service records are written through their own database function rather than
// the inventory patch, so they carry their own field list instead of joining
// the section definitions above.
export const SERVICE_RECORD_EDITOR_FIELDS = Object.freeze([
  field('Service date', 'date_service_performed', 'date', { required: true }),
  field('Service type', 'service_type_code', 'service-type', { required: true }),
  field('Work order ID', 'work_order_id', 'text', { maxLength: 100 }),
  field('Vendor', 'vendor_id', 'vendor'),
  field('Performed by', 'performed_by_staff_id', 'staff'),
  field('Downtime', 'downtime_minutes', 'downtime'),
  field('Cost of service', 'cost_of_service', 'number'),
  field('Parts used or replaced', 'parts_used_replaced', 'textarea', { maxLength: 2000 }),
  field('Resolution notes', 'notes_brief_resolution', 'textarea', { maxLength: 4000 }),
  field('Full service report', 'link_to_full_service_report', 'url', { maxLength: 2048 }),
]);

// Matches the floor the database enforces, so a mistyped year is named as such
// here instead of coming back as a rejected save.
export const SERVICE_DATE_FLOOR = '1900-01-01';

export const DOWNTIME_UNITS = Object.freeze([
  { label: 'Minutes', minutes: 1 },
  { label: 'Hours', minutes: 60 },
  { label: 'Days', minutes: 1440 },
]);

export function buildServiceRecordPatch(rawValues, serviceRecord = null) {
  const patch = {};
  for (const fieldDefinition of SERVICE_RECORD_EDITOR_FIELDS) {
    const nextValue = coerceServiceValue(fieldDefinition, rawValues[fieldDefinition.path]);
    if (!serviceRecord) {
      if (nextValue != null) patch[fieldDefinition.path] = nextValue;
      continue;
    }
    const currentValue = normalizeServiceValue(fieldDefinition, serviceRecord[fieldDefinition.path]);
    if (nextValue !== currentValue) patch[fieldDefinition.path] = nextValue;
  }
  return patch;
}

// Downtime is stored in minutes but entered as an amount plus a unit, so the
// form picks the largest unit the stored value divides into evenly.
export function splitDowntime(minutes) {
  const total = Number(minutes);
  if (minutes == null || minutes === '' || !Number.isInteger(total) || total < 0) {
    return { amount: null, unitMinutes: 1 };
  }
  const unit = [...DOWNTIME_UNITS]
    .reverse()
    .find((candidate) => total !== 0 && total % candidate.minutes === 0) ?? DOWNTIME_UNITS[0];
  return { amount: total / unit.minutes, unitMinutes: unit.minutes };
}

export function combineDowntime(rawAmount, rawUnit) {
  const amount = String(rawAmount ?? '').trim();
  if (amount === '') return '';
  const minutes = Number(amount) * Number(rawUnit);
  if (!Number.isFinite(minutes) || minutes < 0) throw new Error('Downtime must be zero or greater.');
  if (!Number.isInteger(minutes)) throw new Error('Downtime must come out to a whole number of minutes.');
  return minutes;
}

function coerceServiceValue(fieldDefinition, rawValue) {
  const value = typeof rawValue === 'string' ? rawValue.trim() : rawValue;
  if (value === '' || value == null) {
    if (fieldDefinition.required) throw new Error(`${fieldDefinition.label} is required.`);
    return null;
  }

  if (fieldDefinition.type === 'downtime') {
    return Number(value);
  }
  if (fieldDefinition.type === 'number') {
    const number = Number(value);
    if (!Number.isFinite(number)) throw new Error(`${fieldDefinition.label} must be a number.`);
    if (number < 0) throw new Error(`${fieldDefinition.label} must be 0 or greater.`);
    return number;
  }
  if (['vendor', 'staff'].includes(fieldDefinition.type)) {
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number <= 0) throw new Error(`${fieldDefinition.label} selection is invalid.`);
    return number;
  }
  if (fieldDefinition.type === 'date') {
    const date = String(value);
    if (date < SERVICE_DATE_FLOOR) {
      throw new Error(`${fieldDefinition.label} must be on or after 1 January 1900.`);
    }
    if (date > new Date().toLocaleDateString('en-CA')) {
      throw new Error(`${fieldDefinition.label} cannot be in the future.`);
    }
  }
  if (fieldDefinition.type === 'url') {
    // The database rejects anything but https for report links, so the form has
    // to hold the same line rather than let the save round-trip and fail.
    let url;
    try {
      url = new URL(String(value));
    } catch {
      throw new Error(`${fieldDefinition.label} must be an https URL.`);
    }
    if (url.protocol !== 'https:') throw new Error(`${fieldDefinition.label} must be an https URL.`);
  }
  if (fieldDefinition.maxLength && String(value).length > fieldDefinition.maxLength) {
    throw new Error(`${fieldDefinition.label} must be ${fieldDefinition.maxLength} characters or fewer.`);
  }
  return String(value);
}

function normalizeServiceValue(fieldDefinition, value) {
  if (value == null || value === '') return null;
  if (['downtime', 'number', 'vendor', 'staff'].includes(fieldDefinition.type)) return Number(value);
  return String(value);
}

function configureField(definition, category, workspace, record) {
  const configured = { ...definition };
  if (definition.type === 'staff') configured.options = lookupOptions(workspace.staff, 'staff_id');
  if (definition.type === 'vendor') configured.options = lookupOptions(workspace.vendors, 'vendor_id');
  if (definition.type === 'equipment') {
    configured.options = recordOptions('equipment', workspace.records.equipment)
      .map((option) => ({ ...option, selectLabel: `${option.label} · ${option.note}` }));
  }
  if (definition.type === 'equipment-list') {
    configured.options = recordOptions('equipment', workspace.records.equipment);
  }
  if (definition.type === 'consumable-list') {
    configured.options = recordOptions('consumable', workspace.records.consumable);
  }
  if (definition.type === 'accessory-list') {
    configured.options = recordOptions('accessory', workspace.records.accessory).map((option) => {
      const accessory = workspace.records.accessory.find((candidate) => (
        String(candidate.accessory_id) === option.value
      ));
      const assignedElsewhere = category === 'equipment'
        && accessory.equipment_id != null
        && String(accessory.equipment_id) !== String(record.equipment_id ?? '');
      return {
        ...option,
        disabled: assignedElsewhere,
        note: joinOptionDetails(
          option.note,
          assignedElsewhere ? `Assigned to ${accessory.equipment_name || 'other equipment'}` : null
        ),
      };
    });
  }
  if (definition.type === 'status') {
    configured.options = statusOptions(
      workspace,
      category,
      definition.path,
      readPath(record, definition.path)
    );
  }
  return configured;
}

function configureCustomField(definition, record) {
  const type = definition.data_type === 'image' ? 'url' : definition.data_type;
  const configured = {
    label: definition.label,
    path: `custom_fields.${definition.field_key}`,
    type,
    custom: true,
    customKey: definition.field_key,
  };
  if (type === 'status') {
    configured.options = optionValues(definition.options);
    const currentValue = record.custom_fields?.[definition.field_key];
    if (currentValue && !configured.options.includes(String(currentValue))) {
      configured.options.push(String(currentValue));
    }
  }
  return configured;
}

function lookupOptions(records, idKey) {
  return records.map((record) => ({ value: String(record[idKey]), label: record.name }));
}

function recordOptions(category, records) {
  const identity = {
    equipment: {
      idKey: 'equipment_id',
      nameKey: 'equipment_name',
      details: (record) => [
        record.asset_tag || `Equipment #${record.equipment_id}`,
        joinOptionDetails(record.manufacturer, record.model),
        record.status,
        record.current_physical_location,
      ],
    },
    accessory: {
      idKey: 'accessory_id',
      nameKey: 'accessory_name',
      details: (record) => [
        record.asset_tag || `Accessory #${record.accessory_id}`,
        joinOptionDetails(record.manufacturer, record.model),
        record.status,
        record.current_physical_location || record.storage_location,
      ],
    },
    consumable: {
      idKey: 'consumable_id',
      nameKey: 'name',
      details: (record) => [
        record.equipment_asset_id || `Consumable #${record.consumable_id}`,
        record.model_part_number,
        record.consumable_type,
        record.status,
        record.storage_location,
      ],
    },
  }[category];

  return records.map((record) => {
    const label = record[identity.nameKey] || 'Unnamed item';
    const details = identity.details(record).filter(Boolean);
    return {
      value: String(record[identity.idKey]),
      label,
      note: details.join(' · '),
      searchText: [label, ...details].join(' ').toLocaleLowerCase(),
    };
  });
}

function joinOptionDetails(...values) {
  return values.filter((value) => typeof value === 'string' && value.trim()).join(' · ');
}

function statusOptions(workspace, category, columnName, currentValue) {
  const definition = workspace.fieldDefinitions.find((candidate) => (
    candidate.entity_type === category
    && candidate.storage_kind === 'fixed'
    && candidate.column_name === columnName
  ));
  const values = new Set(optionValues(definition?.options));
  for (const record of workspace.records[category]) {
    const value = record[columnName];
    if (value) values.add(String(value));
  }
  if (currentValue) values.add(String(currentValue));
  return [...values];
}

function optionValues(options) {
  if (!Array.isArray(options)) return [];
  return options
    .map((option) => typeof option === 'string' ? option : option?.value)
    .filter((value) => typeof value === 'string' && value.trim())
    .map((value) => value.trim());
}

function coerceFieldValue(fieldDefinition, rawValue) {
  if (fieldDefinition.required && (rawValue == null || String(rawValue).trim() === '')) {
    throw new Error(`${fieldDefinition.label} is required.`);
  }

  if (relationTypes.has(fieldDefinition.type)) {
    const values = Array.isArray(rawValue) ? rawValue : [];
    return [...new Set(values.map(positiveInteger))].sort((left, right) => left - right);
  }

  const value = typeof rawValue === 'string' ? rawValue.trim() : rawValue;
  if (value === '' || value == null) return null;

  if (fieldDefinition.type === 'number') {
    const number = Number(value);
    if (!Number.isFinite(number)) throw new Error(`${fieldDefinition.label} must be a number.`);
    // Every number field here is a quantity, cost, or price, so negatives are invalid.
    // A future field that genuinely allows negatives can opt out with min: null.
    const minimum = fieldDefinition.min === undefined ? 0 : fieldDefinition.min;
    if (minimum != null && number < minimum) {
      throw new Error(`${fieldDefinition.label} must be ${minimum} or greater.`);
    }
    if (fieldDefinition.integer && !Number.isInteger(number)) {
      throw new Error(`${fieldDefinition.label} must be a whole number.`);
    }
    return number;
  }
  if (fieldDefinition.type === 'boolean') {
    if (value === true || value === 'true') return true;
    if (value === false || value === 'false') return false;
    throw new Error(`${fieldDefinition.label} must be Yes, No, or Not provided.`);
  }
  if (['staff', 'vendor', 'equipment'].includes(fieldDefinition.type)) return positiveInteger(value);
  if (fieldDefinition.type === 'text-list') {
    const values = String(value).split(',').map((item) => item.trim()).filter(Boolean);
    return values.length ? [...new Set(values)] : null;
  }
  if (fieldDefinition.type === 'url') {
    if (String(value).length > 2048) throw new Error(`${fieldDefinition.label} must be 2048 characters or fewer.`);
    try {
      const url = new URL(String(value));
      if (!['https:', 'http:'].includes(url.protocol)) throw new Error();
    } catch {
      throw new Error(`${fieldDefinition.label} must use an http or https URL.`);
    }
  }
  if (fieldDefinition.maxLength && String(value).length > fieldDefinition.maxLength) {
    throw new Error(`${fieldDefinition.label} must be ${fieldDefinition.maxLength} characters or fewer.`);
  }
  return value;
}

function normalizeExistingValue(fieldDefinition, value) {
  if (relationTypes.has(fieldDefinition.type)) {
    return (value ?? []).map(positiveInteger).sort((left, right) => left - right);
  }
  if (value == null || value === '') return null;
  if (fieldDefinition.type === 'number') return Number(value);
  if (fieldDefinition.type === 'boolean') return Boolean(value);
  if (['staff', 'vendor', 'equipment'].includes(fieldDefinition.type)) return positiveInteger(value);
  if (fieldDefinition.type === 'text-list') return Array.isArray(value) ? value : [String(value)];
  return String(value);
}

function positiveInteger(value) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) throw new Error('A related item selection is invalid.');
  return number;
}

function setPatchValue(patch, path, value) {
  const parts = path.split('.');
  let target = patch;
  for (const part of parts.slice(0, -1)) {
    if (!target[part]) target[part] = {};
    target = target[part];
  }
  target[parts.at(-1)] = value;
}

function valuesEqual(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function isAbsent(value) {
  return (
    value == null
    || (typeof value === 'string' && value.trim() === '')
    || (Array.isArray(value) && value.length === 0)
  );
}
