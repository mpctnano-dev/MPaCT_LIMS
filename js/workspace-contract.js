const RECORD_ID_KEYS = Object.freeze({
  equipment: 'equipment_id',
  accessory: 'accessory_id',
  consumable: 'consumable_id',
});

const RECORD_ARRAY_KEYS = Object.freeze({
  equipment: 'equipment',
  accessory: 'accessories',
  consumable: 'consumables',
});

const INVENTORY_ROLES = new Set(['admin', 'editor', 'viewer']);

export function validateWorkspace(payload) {
  assertObject(payload, 'workspace');
  if (payload.contract_version !== 1) {
    throw new Error('The inventory data contract is not supported by this site version.');
  }

  assertObject(payload.profile, 'workspace profile');
  if (typeof payload.profile.id !== 'string' || !INVENTORY_ROLES.has(payload.profile.role)) {
    throw new Error('The inventory profile returned by the database is invalid.');
  }

  assertObject(payload.capabilities, 'workspace capabilities');
  const capabilities = {
    inventoryWrite: payload.capabilities.inventory_write === true,
    fieldsManage: payload.capabilities.fields_manage === true,
    accessManage: payload.capabilities.access_manage === true,
  };

  const records = {};
  for (const category of Object.keys(RECORD_ID_KEYS)) {
    const arrayKey = RECORD_ARRAY_KEYS[category];
    const rows = assertArray(payload[arrayKey], `workspace ${arrayKey}`);
    assertUniqueRecordIds(category, rows);
    records[category] = rows;
  }

  return {
    contractVersion: payload.contract_version,
    profile: { id: payload.profile.id, role: payload.profile.role },
    capabilities,
    fieldDefinitions: assertArray(payload.field_definitions, 'workspace field definitions'),
    records,
    staff: assertArray(payload.staff, 'workspace staff'),
    vendors: assertArray(payload.vendors, 'workspace vendors'),
  };
}

export function recordId(category, record) {
  return String(record?.[RECORD_ID_KEYS[category]] ?? '');
}

export function validateCanonicalRecord(category, payload) {
  assertObject(payload, `${category} record`);
  if (!RECORD_ID_KEYS[category]) throw new Error(`Unknown inventory category: ${category}`);
  if (!recordId(category, payload)) {
    throw new Error(`The saved ${category} record is missing its database ID.`);
  }
  if (typeof payload.updated_at !== 'string' || !payload.updated_at) {
    throw new Error(`The saved ${category} record is missing its update timestamp.`);
  }
  return payload;
}

function assertUniqueRecordIds(category, rows) {
  const seen = new Set();
  for (const row of rows) {
    assertObject(row, `${category} record`);
    const id = recordId(category, row);
    if (!id) throw new Error(`An ${category} record is missing its database ID.`);
    if (seen.has(id)) throw new Error(`The inventory response contains a duplicate ${category} ID.`);
    seen.add(id);
  }
}

function assertObject(value, label) {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`The ${label} returned by the database is invalid.`);
  }
  return value;
}

function assertArray(value, label) {
  if (!Array.isArray(value)) {
    throw new Error(`The ${label} returned by the database is invalid.`);
  }
  return value;
}
