const field = (label, path, type = 'text') => Object.freeze({ label, path, type });
const column = (label, path, type = 'text', primary = false) => (
  Object.freeze({ label, path, type, primary })
);

const equipmentSections = [
  {
    title: 'Identification',
    fields: [
      field('Record ID', 'equipment_id', 'id'),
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
    title: 'Location and ownership',
    fields: [
      field('Current physical location', 'current_physical_location'),
      field('Department or college owner', 'department_college_owner'),
      field('Current owner', 'current_owner_name'),
      field('Current owner ID', 'current_owner_id', 'id'),
      field('Custodian', 'custodian_name'),
      field('Custodian ID', 'custodian_id', 'id'),
      field('Lab director', 'lab_director_name'),
      field('Lab director ID', 'lab_director_id', 'id'),
      field('Technician', 'technician_name'),
      field('Technician ID', 'technician_id', 'id'),
    ],
  },
  {
    title: 'Physical and environmental requirements',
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
    title: 'Installation and training',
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
      field('Primary vendor ID', 'financial.primary_vendor_id', 'id'),
      field('Warranty expiration', 'financial.warranty_expiration_date', 'date'),
      field('Quotation', 'financial.quotation', 'url'),
      field('Associated project or grant', 'financial.associated_project_or_grant'),
      field('Financial record updated', 'financial.updated_at', 'timestamp'),
    ],
  },
  {
    title: 'Maintenance',
    fields: [
      field('PM schedule frequency', 'maintenance.pm_schedule_frequency'),
      field('Next PM due', 'maintenance.next_pm_due_date', 'date'),
      field('Last calibration', 'maintenance.last_calibration_date', 'date'),
      field('Next calibration due', 'maintenance.next_calibration_due_date', 'date'),
      field('Additional notes', 'maintenance.additional_notes', 'longtext'),
      field('Maintenance record updated', 'maintenance.updated_at', 'timestamp'),
    ],
  },
  {
    title: 'Compliance and safety',
    fields: [
      field('Required regulatory body', 'compliance.required_regulatory_body'),
      field('Safety inspection', 'compliance.safety_inspection_date', 'date'),
      field('Next inspection due', 'compliance.next_inspection_due_date', 'date'),
      field('License expiration', 'compliance.license_expiration_date', 'date'),
      field('Required operator training', 'compliance.required_operator_training', 'boolean'),
      field('Compliance record updated', 'compliance.updated_at', 'timestamp'),
    ],
  },
  {
    title: 'Record metadata',
    fields: [
      field('Created', 'created_at', 'timestamp'),
      field('Last updated', 'updated_at', 'timestamp'),
    ],
  },
];

const accessorySections = [
  {
    title: 'Identification',
    fields: [
      field('Record ID', 'accessory_id', 'id'),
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
    title: 'Equipment and ownership',
    fields: [
      field('Linked equipment', 'equipment_name'),
      field('Linked equipment ID', 'equipment_id', 'id'),
      field('Current physical location', 'current_physical_location'),
      field('Department or college owner', 'department_college_owner'),
      field('Current owner', 'current_owner_name'),
      field('Current owner ID', 'current_owner_id', 'id'),
      field('Custodian', 'custodian_name'),
      field('Custodian ID', 'custodian_id', 'id'),
      field('Team', 'team'),
      field('Campus', 'campus'),
      field('Storage location', 'storage_location'),
    ],
  },
  {
    title: 'Inventory and cost',
    fields: [
      field('Quantity on hand', 'quantity_on_hand', 'number'),
      field('Unit of measure', 'unit_of_measure'),
      field('Unit cost', 'unit_cost', 'currency'),
      field('Total cost', 'total_cost', 'currency'),
      field('Vendor', 'vendor_name'),
      field('Vendor ID', 'vendor_id', 'id'),
      field('Funding source', 'funding_source'),
    ],
  },
  {
    title: 'Links and notes',
    fields: [
      field('Item link', 'item_link_url', 'url'),
      field('Remarks or notes', 'remarks_notes', 'longtext'),
    ],
  },
  {
    title: 'Record metadata',
    fields: [
      field('Created', 'created_at', 'timestamp'),
      field('Last updated', 'updated_at', 'timestamp'),
    ],
  },
];

const consumableSections = [
  {
    title: 'Identification',
    fields: [
      field('Record ID', 'consumable_id', 'id'),
      field('Consumable photo', 'consumable_photo', 'image'),
      field('Name', 'name'),
      field('Type', 'consumable_type'),
      field('Model or part number', 'model_part_number', 'id'),
      field('Status', 'status', 'status'),
      field('Description', 'description', 'longtext'),
    ],
  },
  {
    title: 'Inventory and location',
    fields: [
      field('Equipment asset ID', 'equipment_asset_id', 'id'),
      field('Team', 'team'),
      field('Campus', 'campus'),
      field('Storage location', 'storage_location'),
      field('Custodian', 'custodian_name'),
      field('Custodian ID', 'custodian_id', 'id'),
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
      field('Vendor ID', 'vendor_id', 'id'),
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
    title: 'Record metadata',
    fields: [
      field('Created', 'created_at', 'timestamp'),
      field('Last updated', 'updated_at', 'timestamp'),
    ],
  },
];

export const CATEGORY_ORDER = Object.freeze(['equipment', 'accessory', 'consumable']);

export const CATEGORY_SCHEMAS = Object.freeze({
  equipment: Object.freeze({
    singular: 'Equipment',
    plural: 'Equipment',
    namePath: 'equipment_name',
    statusPath: 'status',
    photoPath: 'equipment_photo',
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
});

export const DOCUMENT_FIELDS = Object.freeze([
  field('Document ID', 'document_id', 'id'),
  field('Document type', 'document_type'),
  field('Document URL', 'document_url', 'url'),
  field('Last updated', 'updated_at', 'timestamp'),
]);

export const SERVICE_LOG_FIELDS = Object.freeze([
  field('Service log ID', 'service_log_id', 'id'),
  field('Work order ID', 'work_order_id', 'id'),
  field('Service date', 'date_service_performed', 'date'),
  field('Service type', 'type_of_service'),
  field('Vendor', 'vendor_name'),
  field('Vendor ID', 'vendor_id', 'id'),
  field('Downtime period', 'downtime_period'),
  field('Cost of service', 'cost_of_service', 'currency'),
  field('Parts used or replaced', 'parts_used_replaced', 'longtext'),
  field('Resolution notes', 'notes_brief_resolution', 'longtext'),
  field('Full service report', 'link_to_full_service_report', 'url'),
  field('Last updated', 'updated_at', 'timestamp'),
]);

export function getCategorySchema(category) {
  const schema = CATEGORY_SCHEMAS[category];
  if (!schema) throw new Error(`Unknown inventory category: ${category}`);
  return schema;
}

export function readPath(record, path) {
  return path.split('.').reduce((value, key) => value?.[key], record);
}
