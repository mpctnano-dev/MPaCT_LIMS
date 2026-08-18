const RECORD_ID_KEYS = Object.freeze({
  equipment: 'equipment_id',
  accessory: 'accessory_id',
  consumable: 'consumable_id',
  software: 'software_id',
});

const RECORD_ARRAY_KEYS = Object.freeze({
  equipment: 'equipment',
  accessory: 'accessories',
  consumable: 'consumables',
  software: 'software',
});

const INVENTORY_ROLES = new Set(['admin', 'editor', 'viewer']);
const PROFILE_AVAILABILITY = new Set(['free', 'busy', 'away']);

export function validateWorkspace(payload) {
  assertObject(payload, 'workspace');
  if (payload.contract_version !== 2) {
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
    financialRead: payload.capabilities.financial_read === true,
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
    profile: normalizeProfile(payload.profile),
    capabilities,
    fieldDefinitions: assertArray(payload.field_definitions, 'workspace field definitions'),
    records,
    serviceTypes: assertArray(payload.service_types, 'workspace service types'),
    staff: assertArray(payload.staff, 'workspace staff'),
    vendors: assertArray(payload.vendors, 'workspace vendors'),
  };
}

function normalizeProfile(profile) {
  const availability = typeof profile.availability === 'string'
    ? profile.availability
    : 'free';

  return {
    id: profile.id,
    email: typeof profile.email === 'string' ? profile.email : '',
    role: profile.role,
    firstName: typeof profile.first_name === 'string' ? profile.first_name : '',
    lastName: typeof profile.last_name === 'string' ? profile.last_name : '',
    department: typeof profile.department === 'string' ? profile.department : '',
    availability: PROFILE_AVAILABILITY.has(availability) ? availability : 'free',
    isActive: profile.is_active !== false,
  };
}

export function recordId(category, record) {
  return String(record?.[RECORD_ID_KEYS[category]] ?? '');
}

export function validateCanonicalRecord(category, payload) {
  assertObject(payload, `${category} item`);
  if (!RECORD_ID_KEYS[category]) throw new Error(`Unknown inventory category: ${category}`);
  if (!recordId(category, payload)) {
    throw new Error(`The saved ${category} item is missing its database ID.`);
  }
  if (typeof payload.updated_at !== 'string' || !payload.updated_at) {
    throw new Error(`The saved ${category} item is missing its update timestamp.`);
  }
  return payload;
}

function assertUniqueRecordIds(category, rows) {
  const seen = new Set();
  for (const row of rows) {
    assertObject(row, `${category} item`);
    const id = recordId(category, row);
    if (!id) throw new Error(`An ${category} item is missing its database ID.`);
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
