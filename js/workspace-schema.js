// The read view, the editor, and the service history all key off this one
// title so they resolve to the same section instead of matching on a literal
// that only one of them would get renamed with.
export const MAINTENANCE_SECTION_TITLE = 'Maintenance & service';

// Resolves the section the version history panel attaches to.
export const SOFTWARE_VERSION_SECTION_TITLE = 'Version history';

const field = (label, path, type = 'text') => Object.freeze({ label, path, type });
const column = (label, path, type = 'text', primary = false) => (
  Object.freeze({ label, path, type, primary })
);
const financialPaths = Object.freeze({
  equipment: new Set([
    'financial.purchase_order',
    'financial.date_po_placed',
    'financial.actual_delivery_date',
    'financial.equipment_price',
    'financial.funding_source_type',
    'financial.primary_vendor_id',
    'financial.primary_vendor_name',
    'financial.warranty_expiration_date',
    'financial.quotation',
    'financial.associated_project_or_grant',
    'financial.updated_at',
  ]),
  accessory: new Set(['unit_cost', 'total_cost', 'vendor_id', 'vendor_name', 'funding_source']),
  consumable: new Set(['unit_cost', 'total_cost', 'vendor_id', 'vendor_name', 'funding_source']),
  software: new Set(['purchase_order', 'price', 'vendor_id', 'vendor_name']),
  service: new Set(['cost_of_service']),
});

const equipmentSections = [
  {
    title: 'Overview',
    fields: [
      field('Equipment photo', 'equipment_photo', 'image'),
      field('Asset tag', 'asset_tag', 'id'),
      field('Equipment name', 'equipment_name'),
      field('Equipment type', 'equipment_type'),
      field('Manufacturer', 'manufacturer'),
      field('Model', 'model'),
      field('Serial number', 'serial_number', 'id'),
      field('Status', 'status', 'status'),
      field('Description', 'equipment_description', 'longtext'),
    ],
  },
  {
    title: 'Location & owner',
    fields: [
      field('Current physical location', 'current_physical_location'),
      field('Department or college owner', 'department_college_owner'),
      field('Current owner', 'current_owner_name'),
      field('Custodian', 'custodian_name'),
      field('Lab director', 'lab_director_name'),
      field('Technician', 'technician_name'),
    ],
  },
  {
    title: 'Specs & environment',
    fields: [
      field('Physical dimensions', 'physical_dimensions'),
      field('Specialized tables or benches', 'specialized_tables_benches'),
      field('Equipment weight', 'equipment_weight'),
      field('Power type', 'power_type', 'json'),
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
      field('Installation type', 'installation_type'),
      field('Installation status', 'installation_status'),
      field('Installation notes', 'installation_notes', 'longtext'),
      field('Loan status', 'loan_status'),
      field('Training scheduled', 'date_of_training_scheduled', 'date'),
      field('Additional requirements', 'additional_requirements', 'longtext'),
    ],
  },
  {
    title: 'Financial',
    fields: [
      field('Purchase order', 'financial.purchase_order', 'id'),
      field('PO placed', 'financial.date_po_placed', 'date'),
      field('Actual delivery', 'financial.actual_delivery_date', 'date'),
      field('Equipment price', 'financial.equipment_price', 'currency'),
      field('Funding source type', 'financial.funding_source_type'),
      field('Primary vendor', 'financial.primary_vendor_name'),
      field('Warranty expiration', 'financial.warranty_expiration_date', 'date'),
      field('Quotation', 'financial.quotation', 'url'),
      field('Associated project or grant', 'financial.associated_project_or_grant'),
      field('Financial information updated', 'financial.updated_at', 'timestamp'),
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
      field('Additional notes', 'maintenance.additional_notes', 'longtext'),
      field('Last service performed', 'service_summary.last_service_date', 'date'),
      field('Last service type', 'service_summary.last_service_type_label'),
      field('Maintenance information updated', 'maintenance.updated_at', 'timestamp'),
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
      field('Compliance information updated', 'compliance.updated_at', 'timestamp'),
    ],
  },
  {
    title: 'History',
    fields: [
      field('Created', 'created_at', 'timestamp'),
      field('Last updated', 'updated_at', 'timestamp'),
    ],
  },
];

const accessorySections = [
  {
    title: 'Overview',
    fields: [
      field('Accessory photo', 'accessory_photo', 'image'),
      field('Accessory name', 'accessory_name'),
      field('Asset tag', 'asset_tag', 'id'),
      field('Status', 'status', 'status'),
      field('Manufacturer', 'manufacturer'),
      field('Model', 'model'),
      field('Accessory type', 'accessory_type'),
      field('Serial number', 'serial_number', 'id'),
      field('Description', 'description', 'longtext'),
    ],
  },
  {
    title: 'Equipment & owner',
    fields: [
      field('Linked equipment', 'equipment_name'),
      field('Current physical location', 'current_physical_location'),
      field('Department or college owner', 'department_college_owner'),
      field('Current owner', 'current_owner_name'),
      field('Custodian', 'custodian_name'),
      field('Team', 'team'),
      field('Campus', 'campus'),
      field('Storage location', 'storage_location'),
    ],
  },
  {
    title: 'Stock & cost',
    fields: [
      field('Quantity on hand', 'quantity_on_hand', 'number'),
      field('Unit of measure', 'unit_of_measure'),
      field('Unit cost', 'unit_cost', 'currency'),
      field('Total cost', 'total_cost', 'currency'),
      field('Vendor', 'vendor_name'),
      field('Funding source', 'funding_source'),
    ],
  },
  {
    title: 'Links & notes',
    fields: [
      field('Item link', 'item_link_url', 'url'),
      field('Remarks or notes', 'remarks_notes', 'longtext'),
    ],
  },
  {
    title: 'History',
    fields: [
      field('Created', 'created_at', 'timestamp'),
      field('Last updated', 'updated_at', 'timestamp'),
    ],
  },
];

const consumableSections = [
  {
    title: 'Overview',
    fields: [
      field('Consumable photo', 'consumable_photo', 'image'),
      field('Name', 'name'),
      field('Type', 'consumable_type'),
      field('Model or part number', 'model_part_number', 'id'),
      field('Status', 'status', 'status'),
      field('Description', 'description', 'longtext'),
    ],
  },
  {
    title: 'Stock & location',
    fields: [
      field('Equipment asset ID', 'equipment_asset_id', 'id'),
      field('Team', 'team'),
      field('Campus', 'campus'),
      field('Storage location', 'storage_location'),
      field('Custodian', 'custodian_name'),
      field('Quantity on hand', 'quantity_on_hand', 'number'),
      field('Minimum required quantity', 'minimum_required_quantity', 'number'),
      field('Unit of measure', 'unit_of_measure'),
      field('Expiry date', 'expiry_date', 'date'),
    ],
  },
  {
    title: 'Cost and sourcing',
    fields: [
      field('Unit cost', 'unit_cost', 'currency'),
      field('Total cost', 'total_cost', 'currency'),
      field('Vendor', 'vendor_name'),
      field('Seller', 'seller'),
      field('Funding source', 'funding_source'),
      field('Item link', 'item_link_url', 'url'),
    ],
  },
  {
    title: 'Notes',
    fields: [
      field('Remarks or notes', 'remarks_notes', 'longtext'),
    ],
  },
  {
    title: 'History',
    fields: [
      field('Created', 'created_at', 'timestamp'),
      field('Last updated', 'updated_at', 'timestamp'),
    ],
  },
];

const softwareSections = [
  {
    title: 'Overview',
    fields: [
      field('Software photo', 'software_photo', 'image'),
      field('Software name', 'software_name'),
      field('Status', 'status', 'status'),
      field('IT approval', 'it_approval_status', 'status'),
      field('Description', 'description', 'longtext'),
    ],
  },
  {
    title: 'License & quantity',
    fields: [
      field('Vendor', 'vendor_name'),
      field('License term', 'license_term'),
      field('Quantity', 'quantity', 'number'),
      field('Seats', 'seat_count', 'number'),
      field('Purchase order', 'purchase_order', 'id'),
      field('Price', 'price', 'currency'),
    ],
  },
  {
    title: SOFTWARE_VERSION_SECTION_TITLE,
    fields: [
      field('Present version', 'version_summary.current_version'),
      field('In service since', 'version_summary.current_version_adopted_on', 'date'),
      field('Versions recorded', 'version_summary.version_count', 'number'),
    ],
  },
  {
    title: 'History',
    fields: [
      field('Created', 'created_at', 'timestamp'),
      field('Last updated', 'updated_at', 'timestamp'),
    ],
  },
];

export const CATEGORY_ORDER = Object.freeze(['equipment', 'accessory', 'consumable', 'software']);

export const CATEGORY_SCHEMAS = Object.freeze({
  equipment: Object.freeze({
    singular: 'Equipment',
    plural: 'Equipment',
    namePath: 'equipment_name',
    statusPath: 'status',
    photoPath: 'equipment_photo',
    locationPath: 'current_physical_location',
    columns: [
      column('Equipment', 'equipment_name', 'text', true),
      column('Asset tag', 'asset_tag', 'id'),
      column('Type', 'equipment_type'),
      column('Status', 'status', 'status'),
      column('Location', 'current_physical_location'),
      column('Manufacturer', 'manufacturer'),
      column('Model', 'model'),
    ],
    sections: equipmentSections,
  }),
  accessory: Object.freeze({
    singular: 'Accessory',
    plural: 'Accessories',
    namePath: 'accessory_name',
    statusPath: 'status',
    photoPath: 'accessory_photo',
    locationPath: 'current_physical_location',
    columns: [
      column('Accessory', 'accessory_name', 'text', true),
      column('Asset tag', 'asset_tag', 'id'),
      column('Status', 'status', 'status'),
      column('Equipment', 'equipment_name'),
      column('Type', 'accessory_type'),
      column('Location', 'current_physical_location'),
      column('Quantity', 'quantity_on_hand', 'number'),
    ],
    sections: accessorySections,
  }),
  consumable: Object.freeze({
    singular: 'Consumable',
    plural: 'Consumables',
    namePath: 'name',
    statusPath: 'status',
    photoPath: 'consumable_photo',
    locationPath: 'storage_location',
    columns: [
      column('Consumable', 'name', 'text', true),
      column('Type', 'consumable_type'),
      column('Status', 'status', 'status'),
      column('Quantity', 'quantity_on_hand', 'number'),
      column('Minimum', 'minimum_required_quantity', 'number'),
      column('Unit', 'unit_of_measure'),
      column('Storage location', 'storage_location'),
      column('Expiry', 'expiry_date', 'date'),
    ],
    sections: consumableSections,
  }),
  software: Object.freeze({
    singular: 'Software',
    plural: 'Software',
    namePath: 'software_name',
    statusPath: 'status',
    approvalPath: 'it_approval_status',
    photoPath: 'software_photo',
    locationPath: 'license_term',
    locationFilterLabel: 'License term',
    locationFilterAllLabel: 'All license terms',
    columns: [
      column('Software', 'software_name', 'text', true),
      column('Status', 'status', 'status'),
      column('IT approval', 'it_approval_status', 'status'),
      column('Version', 'version_summary.current_version'),
      column('Quantity', 'quantity', 'number'),
      column('Seats', 'seat_count', 'number'),
      column('License term', 'license_term'),
    ],
    sections: softwareSections,
  }),
});

export const DOCUMENT_FIELDS = Object.freeze([
  field('Document type', 'document_type'),
  field('Document URL', 'document_url', 'url'),
  field('Last updated', 'updated_at', 'timestamp'),
]);

export const SERVICE_RECORD_FIELDS = Object.freeze([
  field('Service date', 'date_service_performed', 'date'),
  field('Service type', 'service_type_label'),
  field('Work order ID', 'work_order_id', 'id'),
  field('Vendor', 'vendor_name'),
  field('Performed by', 'performed_by_staff_name'),
  field('Downtime', 'downtime_minutes', 'duration'),
  field('Cost of service', 'cost_of_service', 'currency'),
  field('Parts used or replaced', 'parts_used_replaced', 'longtext'),
  field('Resolution notes', 'notes_brief_resolution', 'longtext'),
  field('Full service report', 'link_to_full_service_report', 'url'),
  field('Recorded by', 'created_by_name'),
  field('Last updated', 'updated_at', 'timestamp'),
]);

export function getCategorySchema(category) {
  const schema = CATEGORY_SCHEMAS[category];
  if (!schema) throw new Error(`Unknown inventory category: ${category}`);
  return schema;
}

export function getVisibleSections(category, capabilities = {}) {
  const sections = getCategorySchema(category).sections;
  if (capabilities.financialRead !== false) return sections;
  return sections
    .map((section) => ({
      ...section,
      fields: section.fields.filter((definition) => (
        isFieldVisible(category, definition.path, capabilities)
      )),
    }))
    .filter((section) => section.fields.length > 0);
}

export function isFieldVisible(category, path, capabilities = {}) {
  return capabilities.financialRead !== false
    || !financialPaths[category]?.has(path);
}

export function readPath(record, path) {
  return path.split('.').reduce((value, key) => value?.[key], record);
}

export function distinctValues(records, path) {
  const values = new Set();
  for (const record of records) {
    const value = readPath(record, path);
    if (value != null && String(value).trim() !== '') values.add(String(value));
  }
  return [...values].sort((left, right) => left.localeCompare(right));
}

export function filterRecords(records, { query = '', location = '', status = '' } = {}, schema) {
  return records.filter((record) => {
    if (location && String(readPath(record, schema.locationPath) ?? '') !== location) return false;
    if (status && String(readPath(record, schema.statusPath) ?? '') !== status) return false;
    if (query && !recordSearchText(record).includes(query)) return false;
    return true;
  });
}

function recordSearchText(record) {
  const values = [];
  collectSearchValues(record, values);
  return values.join(' ').toLocaleLowerCase();
}

function collectSearchValues(value, values) {
  if (value == null) return;
  if (Array.isArray(value)) {
    value.forEach((item) => collectSearchValues(item, values));
    return;
  }
  if (typeof value === 'object') {
    Object.values(value).forEach((item) => collectSearchValues(item, values));
    return;
  }
  values.push(String(value));
}
