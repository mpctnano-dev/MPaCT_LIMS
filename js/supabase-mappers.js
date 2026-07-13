const FIELD_KIND_BY_DATA_TYPE = Object.freeze({
  text: 'text',
  number: 'number',
  date: 'date',
  status: 'status',
  image: 'image',
  boolean: 'boolean',
});

export function definitionFromRow(row) {
  return {
    id: row.id,
    category: row.entity_type,
    key: row.field_key,
    label: row.label,
    kind: FIELD_KIND_BY_DATA_TYPE[row.data_type],
    storageKind: row.storage_kind,
    columnName: row.column_name,
    showOnHome: row.show_on_home,
    position: row.display_order,
    width: row.width_px,
    options: row.options ?? undefined,
    isSystem: row.is_system,
  };
}

export function equipmentFromRow(row, definitions) {
  const values = {};
  const customFields = row.custom_fields ?? {};

  for (const field of definitions) {
    values[field.key] = field.storageKind === 'fixed'
      ? row[field.columnName]
      : customFields[field.key];
  }

  return {
    id: String(row.equipment_id),
    category: 'equipment',
    values,
    links: [],
  };
}

export function equipmentToRow(values, definitions) {
  const row = {};
  const customFields = {};

  if (!String(values.name ?? '').trim()) {
    throw new Error('Equipment Name is required');
  }

  for (const field of definitions) {
    const value = normalizeFieldValue(field, values[field.key]);
    if (field.storageKind === 'fixed') {
      row[field.columnName] = value;
    } else if (value !== null) {
      customFields[field.key] = value;
    }
  }

  row.custom_fields = customFields;
  return row;
}

export function fieldToInsert(category, input, userId) {
  if (!userId) throw new Error('An authenticated profile is required to create fields');
  return {
    entity_type: category,
    field_key: input.key,
    label: input.label.trim(),
    data_type: input.kind,
    storage_kind: 'jsonb',
    column_name: null,
    show_on_home: Boolean(input.showOnHome),
    display_order: input.position,
    options: input.options ?? null,
    is_system: false,
    created_by: userId,
  };
}

export function normalizeFieldValue(field, rawValue) {
  if (rawValue == null || rawValue === '') return null;
  if (field.kind === 'number') {
    const value = Number(rawValue);
    if (!Number.isFinite(value)) throw new Error(`${field.label} must be a valid number`);
    return value;
  }
  if (field.kind === 'boolean') return Boolean(rawValue);
  return String(rawValue).trim();
}

function moneyValue(value) {
  if (value == null) return null;
  const number = Number(value);
  return Number.isFinite(number)
    ? `$${number.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : null;
}

function yesNoValue(value) {
  return value == null ? null : (value ? 'Yes' : 'No');
}

// Flattens a lims_mvp_fields row into the record's read-only sections. The view
// LEFT-JOINs financial, maintenance, compliance, vendor and staff, so any group
// can be entirely null when no related row exists yet — the renderer collapses
// such a group to "Not recorded yet." The view exposes staff NAMES only (no
// emails, no technician), so `staff` carries name + role and nothing more.
// `mono: true` marks values the record sets in monospace (ids, dates, figures).
export function detailsFromViewRow(row) {
  return {
    assetTag: row.asset_tag ?? null,
    equipmentType: row.equipment_type ?? null,
    staff: [
      { role: 'Lab Director', name: row.lab_director_name ?? null },
      { role: 'Current Owner', name: row.current_owner_name ?? null },
      { role: 'Custodian', name: row.custodian_name ?? null },
    ],
    ownership: [
      { label: 'Department / College', value: row.department_college_owner },
      { label: 'Installation Type', value: row.installation_type },
    ],
    physical: [
      { label: 'Required Utilities / Power', value: row.required_utilities_power, mono: true },
      { label: 'Physical Dimensions', value: row.physical_dimensions, mono: true },
      { label: 'Weight', value: row.equipment_weight, mono: true },
      { label: 'Cleanroom Classification Required', value: yesNoValue(row.cleanroom_classification_required) },
      { label: 'Temperature Range', value: row.temperature_range, mono: true },
      { label: 'Vibration Table Needs', value: row.vibration_table_needs },
    ],
    price: moneyValue(row.equipment_price),
    acquisition: [
      { label: 'Purchase Order', value: row.purchase_order, mono: true },
      { label: 'Payment Status', value: row.payment_status },
      { label: 'Warranty Expiration', value: row.warranty_expiration_date, mono: true },
      { label: 'Funding Source', value: row.funding_source_type },
      { label: 'Project / Grant', value: row.associated_project_or_grant },
    ],
    vendor: [
      { label: 'Primary Vendor', value: row.primary_vendor_name },
      { label: 'Support Phone', value: row.vendor_support_phone },
      { label: 'Support Email', value: row.vendor_support_email, href: row.vendor_support_email ? `mailto:${row.vendor_support_email}` : null },
    ],
    maintenance: [
      { label: 'Next PM Due', value: row.next_pm_due_date, mono: true },
      { label: 'Last Calibration', value: row.last_calibration_date, mono: true },
      { label: 'Next Calibration Due', value: row.next_calibration_due_date, mono: true },
    ],
    compliance: [
      { label: 'Safety Inspection', value: row.safety_inspection_date, mono: true },
      { label: 'Next Inspection Due', value: row.next_inspection_due_date, mono: true },
      { label: 'Operator Training Required', value: yesNoValue(row.required_operator_training) },
      { label: 'License Expiration', value: row.license_expiration_date, mono: true },
    ],
    docs: [
      { label: 'Safety Data Sheet', value: row.safety_data_sheet_url ? 'View SDS' : null, href: row.safety_data_sheet_url ?? null },
      { label: 'User Manual', value: row.manual_url ? 'View manual' : null, href: row.manual_url ?? null },
      { label: 'Spec Sheet', value: row.spec_sheet_url ? 'View spec sheet' : null, href: row.spec_sheet_url ?? null },
    ],
    consumablesCount: row.linked_consumables_count ?? 0,
  };
}

export function consumableFromRow(row) {
  return {
    id: String(row.consumable_id),
    category: 'consumable',
    values: { name: row.name, description: row.description ?? '' },
    links: [],
  };
}
