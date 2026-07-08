import { getFields, setFields } from './storage.js';

const STATUS_OPTIONS = [
  { value: 'Operational', color: '#007A33' },
  { value: 'Stored in Crate', color: '#CF4527' },
  { value: 'Ordered / In Progress', color: '#00ADB5' },
];

// Status and photo are seeded-only, one per category; staff-added fields
// stay deliberately simple.
const ADDABLE_KINDS = ['text', 'number', 'date'];

// Source of truth for "what ships on first load". Equipment photos render on
// the homescreen so a thumbnail is visible without opening each item.
const DEFAULT_FIELDS = {
  equipment: [
    { key: 'photo', label: 'Photo', kind: 'image', showOnHome: true },
    { key: 'name', label: 'Equipment Name', kind: 'text', showOnHome: true },
    { key: 'description', label: 'Description', kind: 'text', showOnHome: false },
    { key: 'assetTag', label: 'Asset Tag', kind: 'text', showOnHome: true },
    { key: 'status', label: 'Status', kind: 'status', showOnHome: true, options: STATUS_OPTIONS },
    { key: 'catalogCategory', label: 'Catalog Category', kind: 'text', showOnHome: true },
    { key: 'location', label: 'Current Physical Location', kind: 'text', showOnHome: true },
    { key: 'equipmentType', label: 'Equipment Type', kind: 'text', showOnHome: true },
    { key: 'manufacturer', label: 'Manufacturer', kind: 'text', showOnHome: true },
    { key: 'model', label: 'Model', kind: 'text', showOnHome: true },
    { key: 'deliveryDate', label: 'Actual Delivery Date', kind: 'date', showOnHome: true },
  ],
  consumable: [
    { key: 'name', label: 'Name', kind: 'text', showOnHome: true },
    { key: 'description', label: 'Description', kind: 'text', showOnHome: false },
    { key: 'quantityOnHand', label: 'Quantity on Hand', kind: 'number', showOnHome: true },
    { key: 'unit', label: 'Unit', kind: 'text', showOnHome: true },
    { key: 'supplier', label: 'Supplier', kind: 'text', showOnHome: true },
    { key: 'status', label: 'Status', kind: 'status', showOnHome: true, options: STATUS_OPTIONS },
    { key: 'photo', label: 'Photo', kind: 'image', showOnHome: false },
  ],
  accessory: [
    { key: 'name', label: 'Name', kind: 'text', showOnHome: true },
    { key: 'description', label: 'Description', kind: 'text', showOnHome: false },
    { key: 'manufacturer', label: 'Manufacturer', kind: 'text', showOnHome: true },
    { key: 'model', label: 'Model', kind: 'text', showOnHome: true },
    { key: 'status', label: 'Status', kind: 'status', showOnHome: true, options: STATUS_OPTIONS },
    { key: 'photo', label: 'Photo', kind: 'image', showOnHome: false },
  ],
};

export function ensureFieldsSeeded() {
  const current = getFields();
  let changed = false;

  const seeded = Object.fromEntries(
    Object.entries(DEFAULT_FIELDS).map(([category, defaults]) => {
      const existing = current[category] ?? [];
      const byKey = new Map(existing.map((field) => [field.key, field]));
      const merged = [...existing];

      for (const defaultField of defaults) {
        const existingField = byKey.get(defaultField.key);
        if (!existingField) {
          merged.push({ id: crypto.randomUUID(), ...defaultField });
          changed = true;
          continue;
        }

        const patched = {
          ...existingField,
          label: defaultField.label,
          kind: defaultField.kind,
          showOnHome: defaultField.showOnHome,
          ...(defaultField.options ? { options: defaultField.options } : {}),
        };
        if (JSON.stringify(patched) !== JSON.stringify(existingField)) {
          const index = merged.findIndex((field) => field.id === existingField.id);
          merged[index] = patched;
          changed = true;
        }
      }

      return [category, orderSeededFields(category, merged)];
    })
  );

  if (changed) {
    setFields(seeded);
  }
  return changed ? seeded : current;
}

function orderSeededFields(category, fields) {
  const defaultOrder = new Map(
    (DEFAULT_FIELDS[category] ?? []).map((field, index) => [field.key, index])
  );
  return [...fields].sort((a, b) => {
    const aOrder = defaultOrder.get(a.key);
    const bOrder = defaultOrder.get(b.key);
    if (aOrder == null && bOrder == null) return 0;
    if (aOrder == null) return 1;
    if (bOrder == null) return -1;
    return aOrder - bOrder;
  });
}

export function getFieldsForCategory(category) {
  return getFields()[category] ?? [];
}

export function addField(category, { label, kind, options }) {
  if (!ADDABLE_KINDS.includes(kind)) {
    throw new Error(`Field kind "${kind}" is not allowed for staff-added fields`);
  }

  const fields = getFields();
  const categoryFields = fields[category] ?? [];
  const key = toFieldKey(label);
  if (!key) {
    throw new Error('Field label must include at least one letter or number');
  }

  const isDuplicate = categoryFields.some(
    (field) => field.label.toLowerCase() === label.toLowerCase()
  );
  if (isDuplicate) {
    throw new Error(`A field named "${label}" already exists in this category`);
  }
  const keyExists = categoryFields.some((field) => field.key === key);
  if (keyExists) {
    throw new Error(`A similar field name already exists in this category`);
  }

  const field = {
    id: crypto.randomUUID(),
    key,
    label,
    kind,
    showOnHome: false,
    ...(options ? { options } : {}),
  };
  fields[category] = [...fields[category], field];
  setFields(fields);
  return field;
}

export function setFieldShowOnHome(category, fieldId, showOnHome) {
  const fields = getFields();
  fields[category] = fields[category].map((field) =>
    field.id === fieldId ? { ...field, showOnHome } : field
  );
  setFields(fields);
}

// Column width is a property of the field, not a separate view-state store,
// so a resized home column survives reload without a fourth localStorage key.
export function setFieldWidth(category, fieldId, width) {
  const fields = getFields();
  fields[category] = fields[category].map((field) =>
    field.id === fieldId ? { ...field, width } : field
  );
  setFields(fields);
}

// orderedFieldIds is the full field id list for the category in its new
// order (as dragged in the home table header). Anything missing from it
// (shouldn't happen, but storage.js's contract makes no guarantee) is kept
// at the end so a field can never silently disappear from the popup.
export function reorderFields(category, orderedFieldIds) {
  const fields = getFields();
  const byId = new Map(fields[category].map((field) => [field.id, field]));
  const reordered = orderedFieldIds.map((id) => byId.get(id)).filter(Boolean);
  const missing = fields[category].filter((field) => !orderedFieldIds.includes(field.id));
  fields[category] = [...reordered, ...missing];
  setFields(fields);
}

// Turns a user-typed label like "Wavelength (nm)" into a stable camelCase
// object key ("wavelengthNm") so values can be looked up by key later
// regardless of how the label is capitalized/punctuated.
export function toFieldKey(label) {
  return label
    .trim()
    .replace(/[^a-zA-Z0-9 ]/g, '')
    .split(' ')
    .filter(Boolean)
    .map((word, i) => (i === 0 ? word.toLowerCase() : word[0].toUpperCase() + word.slice(1).toLowerCase()))
    .join('');
}
